import * as THREE from 'three'
import { GameLoop } from '../engine/loop'
import { Input } from '../engine/input'
import { Physics } from '../engine/physics'
import { Renderer } from '../engine/renderer'
import { Audio } from '../engine/audio'
import { Assets } from '../engine/assets'
import type { I18n } from '../engine/i18n'
import type { SaveStore, Progress } from '../engine/save'
import type { Quality } from '../engine/save'
import { CONFIG } from './config'
import {
  advanceRoom,
  createRun,
  damage,
  escape,
  escapeTimeMs,
  finalScore,
  formatClock,
  levelName,
  onKill,
  pickup,
  roomsForLevel,
  runFromSave,
  stars,
  tick,
  type PuzzleKind,
  type RoomKind,
  type RunState,
} from './rules'
import { Dungeon, type WorldInteractionEvent } from './world'
import { EASTER_EGG_PART } from './easterEgg'
import { Player } from './player'
import { Particles } from './fx'
import { tuning } from './tuning'
import type { EnemyEvent } from './enemies'
import type { PuzzleEvent } from './puzzles'
import type { PickupKind } from './pickups'
import type { BoardRow, HudState, RunSummary, UI } from '../ui/ui'
import { VersusArena } from './versusArena'
import { VersusClient, type VersusConnectionStatus } from './versusClient'
import type { VersusRoom, VersusState } from './versusProtocol'
import type { TechniqueId } from './versusTechniques'

/**
 * El director de orquesta de CHIRUZ: bucle fijo, reglas puras, salas generadas, cámara en primera
 * persona, guardado local y envío del tiempo de escape a la clasificación. La UI solo muestra y
 * manda intentos; nunca escribe el estado de la partida.
 */
export type Screen = 'title' | 'playing' | 'paused' | 'won' | 'lost' | 'versus-lobby' | 'versus' | 'versus-result'

/** Puerto que implementa `main.ts` sobre `manus-auth.js` y `leaderboard.js`. */
export type Online = {
  /** Nombre de la cuenta Manus conectada o null si se juega sin sesión. */
  who(): Promise<string | null>
  signIn(): Promise<string | null>
  signOut(): Promise<void>
  begin(): Promise<string | null>
  submit(ticket: string | null, ms: number): Promise<{ rank?: number; total?: number; error?: boolean }>
  top(limit: number): Promise<BoardRow[]>
}

export type GameDeps = {
  canvas: HTMLCanvasElement
  ui: UI
  save: SaveStore
  i18n: I18n
  audio: Audio
  online: Online
}

/** Semilla fija: todos los jugadores recorren la misma mazmorra, así el tiempo es comparable. */
const RUN_SEED = 20261122

export class Game {
  readonly scene = new THREE.Scene()
  readonly physics: Physics
  readonly renderer: Renderer
  readonly input: Input
  readonly assets = new Assets()
  readonly fx: Particles
  readonly world: Dungeon
  readonly player: Player
  readonly versusClient: VersusClient
  readonly versusArena: VersusArena
  readonly loop: GameLoop
  run: RunState = createRun()

  screen: Screen = 'title'
  /** Donde CHIRUZ aparece en la sala actual (los pies). Sirve para reenquadrar capturas. */
  readonly entryPoint = new THREE.Vector3()
  reducedMotion = false
  /** Última marca enviada (ms) para compararla en la pantalla de victoria. */
  lastSubmittedMs = 0
  private ticket: string | null = null
  /** true si el último envío a la clasificación falló (lo lee la pantalla de victoria). */
  submitError = false
  private time = 0
  private aimPrompt: string | null = null
  private saveTimer = 0
  private fade = 0
  private fadeDir = 0
  private hudTimer = 0
  private fpsElapsed = 0
  private fpsFrames = 0
  private fpsVisible = false
  private orbit = 0
  private orbitCenter = new THREE.Vector3(0, 1.5, -4)
  private pendingPuzzle: PuzzleKind | undefined
  private roomPlan: RoomKind[] = []
  private easterEggVoice?: AudioBuffer
  private versusConnection: VersusConnectionStatus = 'idle'
  private versusRevision = -1
  /** Última pieza de puzle pulsada con E: sirve para no repetir el aviso. */
  lastPart: string | null = null

  constructor(private readonly deps: GameDeps) {
    this.renderer = new Renderer(deps.canvas, deps.save.data.quality)
    this.physics = new Physics(CONFIG.player.gravity)
    this.input = new Input(deps.canvas)
    this.input.sensitivity = deps.save.data.sensitivity
    this.input.invertY = deps.save.data.invertY
    this.fx = new Particles(this.scene)
    this.fx.setQuality(deps.save.data.quality)
    this.world = new Dungeon({ scene: this.scene, physics: this.physics, assets: this.assets, fx: this.fx })
    this.player = new Player({ input: this.input, physics: this.physics, assets: this.assets })
    this.versusClient = new VersusClient({
      onStatus: (status, detail) => {
        this.versusConnection = status
        if (this.screen === 'versus-lobby' || this.screen === 'versus') this.deps.ui.setVersusStatus(this.versusStatusText(status, detail), status === 'error' || status === 'unavailable' ? 'bad' : 'info')
      },
      onRoom: room => this.onVersusRoom(room),
      onState: state => this.onVersusState(state),
      onError: message => { this.deps.ui.setVersusStatus(message, 'bad'); this.deps.ui.toast(message, 'bad') },
    })
    this.versusArena = new VersusArena({ scene: this.scene, physics: this.physics, player: this.player, fx: this.fx, client: this.versusClient, assets: this.assets })
    // La cámara vive en la escena: su hijo (la espada en primera persona) solo se dibuja así.
    this.scene.add(this.player.camera)
    this.renderer.gl.toneMappingExposure = 1.18
    this.loop = new GameLoop(
      {
        beforeFrame: frame => this.beforeFrame(frame),
        step: dt => this.step(dt),
        render: (alpha, frame) => this.render(alpha, frame),
      },
      60,
    )
  }

  /** Carga modelos y deja en pantalla la sala de inicio con la cámara orbitando. */
  async boot(onProgress: (fraction: number) => void): Promise<void> {
    onProgress(0.35)
    await Promise.all([
      this.world.preload(),
      this.player.load(this.assets),
      this.deps.audio.load('/audio/chiruz-secret-dialogue.ogg').then(buffer => { this.easterEggVoice = buffer }).catch(() => undefined),
    ])
    onProgress(0.85)
    this.buildTitleScene()
    onProgress(1)
    this.loop.start()
  }

  setQuality(quality: Quality): void {
    this.renderer.applyQuality(quality)
    this.fx.setQuality(quality)
    this.world.applyQuality(quality)
    const size = this.renderer.shadowMapSize
    const shadow = this.world.shaft.shadow
    shadow.map?.dispose()
    shadow.map = null
    shadow.mapSize.set(size, size)
    this.scene.traverse(obj => {
      const material = (obj as THREE.Mesh).material
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true
    })
  }

  applySettings(): void {
    const d = this.deps.save.data
    this.input.sensitivity = d.sensitivity
    this.input.invertY = d.invertY
    this.deps.audio.fromSave(d)
    this.reducedMotion = d.reducedMotion
    this.player.reducedMotion = d.reducedMotion
    this.setQuality(d.quality)
  }

  // --- Pantallas ---------------------------------------------------------------------

  private buildTitleScene(): void {
    const built = this.world.build(1, 0, RUN_SEED)
    this.roomPlan = roomsForLevel(1)
    this.orbitCenter.set(0, 1.5, -built.spec.d / 4)
    this.player.spawn(built.entry, built.entryYaw)
    // Se guarda para que las capturas de prueba puedan reenquadrar la sala entera.
    this.entryPoint.copy(built.entry)
    this.player.setAimParts([])
    this.world.setHeroMode('idle', new THREE.Vector3(0, 0, -built.spec.d / 4 + 1))
    this.world.openExit(false)
    this.input.unlockPointer()
    this.deps.ui.setScreen('title')
    this.screen = 'title'
  }

  /** `fresh = false` reanuda el progreso guardado (esa run no puntúa en la clasificación). */
  async start(fresh = true): Promise<void> {
    this.versusClient.leave()
    this.versusArena.clear()
    this.world.resume()
    this.deps.audio.unlock()
    this.deps.audio.startMusic('dungeon')
    this.applySettings()
    tuning.activate('run')
    this.world.setHeroMode('off')
    this.run = fresh ? createRun() : this.resumeSaved()
    this.run.unranked = !fresh || tuning.unranked
    this.ticket = null
    this.submitError = false
    this.screen = 'playing'
    this.loop.paused = false
    this.loop.resetAccumulator()
    this.deps.ui.setScreen('playing')
    this.deps.ui.setContinueVisible(false)
    this.enterRoom(this.run.level, this.run.room)
    this.deps.ui.toast(this.deps.i18n.t('run.entered', { level: levelName(this.run.level) }), 'info')
    this.input.lockPointer()
    if (!this.run.unranked) this.ticket = await this.deps.online.begin().catch(() => null)
  }

  pause(): void {
    if (this.screen !== 'playing') return
    this.screen = 'paused'
    this.loop.paused = true
    this.input.unlockPointer()
    this.persist()
    this.deps.ui.setScreen('paused')
    this.deps.audio.play('ui')
  }

  resume(): void {
    if (this.screen !== 'paused') return
    this.screen = 'playing'
    this.loop.paused = false
    this.loop.resetAccumulator()
    this.deps.ui.setScreen('playing')
    this.input.lockPointer()
    this.deps.audio.play('ui')
  }

  quitToTitle(): void {
    if (this.screen === 'versus-lobby' || this.screen === 'versus' || this.screen === 'versus-result') { this.leaveVersus(); return }
    if (this.run.phase === 'playing') this.persist()
    this.screen = 'title'
    this.loop.paused = false
    this.buildTitleScene()
    this.deps.ui.setContinueVisible(this.hasSave())
  }

  async restart(): Promise<void> {
    this.clearSave()
    await this.start(true)
  }

  hasSave(): boolean {
    return !!this.deps.save.data.progress
  }

  async openVersus(): Promise<void> {
    this.input.unlockPointer()
    this.world.suspend()
    this.versusArena.clear()
    this.screen = 'versus-lobby'
    this.loop.paused = false
    this.deps.ui.setScreen('versus-lobby')
    const available = await this.versusClient.prepare()
    this.deps.ui.setVersusStatus(available ? this.deps.i18n.t('versus.ready') : this.deps.i18n.t('versus.hostPending'), available ? 'info' : 'bad')
  }

  async createVersusRoom(): Promise<void> {
    this.deps.ui.setVersusStatus(this.deps.i18n.t('versus.connecting'), 'info')
    await this.versusClient.createRoom()
  }

  async joinVersusRoom(room: string): Promise<void> {
    this.deps.ui.setVersusStatus(this.deps.i18n.t('versus.connecting'), 'info')
    await this.versusClient.joinRoom(room)
  }

  rematchVersus(): void { this.versusClient.sendAction({ kind: 'rematch' }) }

  private leaveVersus(): void {
    this.versusClient.leave()
    this.versusArena.clear()
    this.world.resume()
    this.buildTitleScene()
    this.deps.ui.setContinueVisible(this.hasSave())
  }

  private onVersusRoom(room: VersusRoom): void {
    this.versusRevision = -1
    this.versusArena.enter(room.seat)
    this.screen = 'versus'
    this.deps.ui.setScreen('versus')
    this.deps.ui.setVersusStatus(this.deps.i18n.t('versus.waiting'), 'info')
    this.input.lockPointer()
  }

  private onVersusState(state: VersusState): void {
    if (state.revision <= this.versusRevision) return
    this.versusRevision = state.revision
    this.versusArena.syncState(state)
    const event = state.event
    if (event?.kind === 'hit' || event?.kind === 'hurt') {
      const target = state.players.find(player => player.seat === event.target)
      if (target) this.versusArena.effect(event.kind, new THREE.Vector3(target.x, target.y + 0.9, target.z))
      if (event.target === this.versusClient.seat) this.deps.ui.flash('damage')
      if (event.kind === 'hit' && event.source === this.versusClient.seat) this.deps.ui.hitMarker()
    } else if (event?.kind === 'technique' && event.technique) {
      const target = state.players.find(player => player.seat === (event.target ?? event.source))
      const at = target ? new THREE.Vector3(target.x, target.y + 0.9, target.z) : this.player.position.clone().setY(this.player.feet + 0.9)
      this.versusArena.techniqueEffect(event.technique as TechniqueId, at, event.target !== undefined)
      if (event.target === this.versusClient.seat) this.deps.ui.flash('damage')
    } else if (event?.kind === 'pickup') this.deps.ui.flash('pickup')
    if (state.phase === 'match-over') {
      this.screen = 'versus-result'
      this.input.unlockPointer()
      this.deps.ui.setVersusResult(state.wins[0] === state.wins[1] ? 'draw' : state.wins[this.versusClient.seat ?? 0] > state.wins[this.versusClient.seat === 0 ? 1 : 0] ? 'win' : 'lose')
      this.deps.ui.setScreen('versus-result')
    }
  }

  private versusStatusText(status: VersusConnectionStatus, detail?: string): string {
    if (status === 'unavailable' || detail === 'host-pending') return this.deps.i18n.t('versus.hostPending')
    if (status === 'connected') return this.deps.i18n.t('versus.connected')
    if (status === 'reconnecting') return this.deps.i18n.t('versus.reconnecting')
    if (status === 'error') return this.deps.i18n.t('versus.connectionError')
    return this.deps.i18n.t('versus.connecting')
  }

  /** Reenvía el tiempo de la última escapada (por si falló la red al terminar). */
  async retrySubmit(): Promise<void> {
    if (!this.lastSubmittedMs) return
    const res = await this.deps.online.submit(this.ticket, this.lastSubmittedMs)
    this.submitError = !!res.error
    if (!res.error) this.deps.ui.showRank(res.rank, res.total)
  }

  async refreshBoard(limit = 10): Promise<BoardRow[]> {
    const rows = await this.deps.online.top(limit)
    this.deps.ui.setBoard(rows, this.deps.i18n.t('board.title'))
    return rows
  }

  // --- Bucle -------------------------------------------------------------------------

  private beforeFrame(frameSeconds: number): void {
    this.input.update(frameSeconds)
    if (this.input.consume('cursorLock') && (this.screen === 'playing' || this.screen === 'versus')) {
      this.input.togglePointerLock()
    }
    if (this.input.consume('pause')) {
      if (this.screen === 'playing') this.pause()
      else if (this.screen === 'paused') this.resume()
    }
    if (this.screen === 'title' && this.input.consume('confirm')) void this.start(true)
    if (this.screen === 'won' || this.screen === 'lost') this.input.consume('confirm')
  }

  private step(dt: number): void {
    this.time += dt
    // El fundido de sala avanza con tiempo real: si dependiera de `pushHud` (10 Hz)
    // se estiraría unos segundos en máquinas con pocos FPS y la sala quedaría en negro.
    if (this.fadeDir !== 0) {
      this.fade = Math.max(0, Math.min(1, this.fade + this.fadeDir * dt * 2.6))
      if (this.fade <= 0.001) {
        this.fade = 0
        this.fadeDir = 0
      }
    }
    if (this.screen === 'versus') {
      if (this.input.consume('technique1')) this.versusArena.castTechnique(0)
      if (this.input.consume('technique2')) this.versusArena.castTechnique(1)
      if (this.input.consume('technique3')) this.versusArena.castTechnique(2)
      const ev = this.versusArena.step(dt)
      this.deps.audio.unlock()
      if (ev.strike) this.deps.audio.play('swing')
      this.physics.step(dt)
      this.fx.update(dt)
      return
    }
    if (this.screen !== 'playing') {
      // En el título la mazmorra sigue viva: llamas, polvo, héroe animado.
      this.world.step(dt, this.player.position, false)
      this.fx.update(dt)
      this.physics.step(dt)
      return
    }

    this.run = tick(this.run, dt)
    const ev = this.player.step(dt)
    this.handlePlayerEvents(ev)

    const wstep = this.world.step(dt, this.player.position, this.run.phase === 'playing')
    // Los cuerpos cinemáticos (CHIRUZ y los enemigos) solo se materializan al avanzar Rapier:
    // `player.step` y `world.step` piden su siguiente traslación, aquí se integra.
    this.physics.step(dt)
    this.applyEnemyEvents(wstep.enemy)
    this.applyPuzzleEvents(wstep.puzzle)
    for (const picked of wstep.picked) this.collect(picked.kind, picked.at)
    if (wstep.crossed) this.crossDoor()

    // Objetivo cumplido: el cerrojo cede solo.
    if (this.world.current && !this.world.current.isExit && this.world.solved) this.world.openExit(true)
    if (this.world.current?.isExit && this.world.solved) this.world.openExit(true)

    this.world.syncCarry('crystal', this.run.crystalsIn)
    this.fx.update(dt)

    if (this.run.phase === 'lost') this.onLost()

    this.saveTimer += dt
    if (this.saveTimer > 6) {
      this.saveTimer = 0
      this.persist()
    }
  }

  private handlePlayerEvents(ev: ReturnType<Player['step']>): void {
    if (ev.jumped) {
      tuning.activate('jump')
      this.deps.audio.play('jump')
      this.fx.emit({ at: this.player.position.clone().setY(this.player.feet + 0.1), count: 8, color: '#b9a888', speed: 1.2, spread: 0.4, life: 0.4, gravity: -2, size: 0.12 })
    }
    if (ev.landed > 0.2) {
      this.deps.audio.play('land')
      this.fx.emit({ at: this.player.position.clone().setY(this.player.feet + 0.06), count: 10, color: '#a89a7a', speed: 1.4, spread: 0.3, life: 0.35, gravity: -2.5, size: 0.14 })
    }
    if (ev.dashed) {
      tuning.activate('dash')
      this.deps.audio.play('dash')
      this.fx.emit({ at: this.player.eye.clone(), count: 16, color: this.accent(), speed: 2.4, spread: 0.9, life: 0.45, gravity: -0.5, size: 0.14 })
    }
    if (ev.strike) {
      tuning.activate('strike')
      this.deps.audio.play('swing')
      const events = this.world.strike(this.player.eye, this.player.forward)
      this.applyEnemyEvents(events)
    }
    if (ev.interacted && ev.aim) {
      this.lastPart = ev.aim.part
      this.applyWorldInteractionEvents(this.world.interact(ev.aim.part, this.player.position))
      this.player.setAimParts(this.world.aimParts())
    }
    this.aimPrompt = ev.aim && !(ev.interacted && ev.aim.part === EASTER_EGG_PART) ? this.promptFor(ev.aim.part) : null
  }

  private applyEnemyEvents(events: EnemyEvent[]): void {
    for (const e of events) {
      if (e.type === 'hitPlayer') {
        this.hurt(e.damage, e.from)
      } else if (e.type === 'died') {
        const res = onKill(this.run, e.fragment)
        this.run = res.state
        this.world.dropLoot(e.at, e.fragment, res.coins)
        this.deps.audio.play('die')
        this.deps.ui.hitMarker()
        this.fx.emit({ at: e.at.clone().setY(e.at.y + 0.9), count: 24, color: this.enemyColor(e.kind), speed: 2.4, spread: 1, life: 0.9, gravity: -2, size: 0.18 })
        if (e.kind === 'boss') {
          this.deps.ui.toast(this.deps.i18n.t('boss.down'), 'good')
          this.deps.audio.setMusicMood('dungeon')
        }
      } else if (e.type === 'shoot') {
        this.deps.audio.play('shoot')
      } else if (e.type === 'sound') {
        if (e.name === 'hurt') this.deps.audio.play('hit')
        else if (e.name === 'die') this.deps.audio.play('die')
        else if (e.name === 'swing' || e.name === 'growl') this.deps.audio.play(e.name)
        else this.deps.audio.play('ui')
      }
    }
  }

  private applyPuzzleEvents(events: PuzzleEvent[]): void {
    for (const e of events) {
      if (e.type === 'solved') {
        this.run = { ...this.run, puzzlesSolved: this.run.puzzlesSolved + 1 }
        this.world.openExit(true)
        this.deps.audio.play('solve')
        this.deps.ui.setHint(null)
        this.deps.ui.toast(this.deps.i18n.t('puzzle.solved'), 'good')
        this.deps.ui.flash('solve')
        this.fx.emit({ at: new THREE.Vector3(0, 1.4, -(this.world.current?.d ?? 12) / 2), count: 40, color: this.accent(), speed: 3, spread: 0.6, life: 1.2, gravity: -1, size: 0.2 })
      } else if (e.type === 'hint') {
        this.deps.ui.toast(this.deps.i18n.t(e.key), 'info')
      } else if (e.type === 'progress') {
        this.deps.ui.flash('pickup')
        this.deps.audio.play('ui')
      } else {
        this.deps.audio.play(e.name)
      }
    }
  }

  private applyWorldInteractionEvents(events: WorldInteractionEvent[]): void {
    const puzzles: PuzzleEvent[] = []
    for (const event of events) {
      if (event.type === 'easterEgg') {
        if (this.easterEggVoice) this.deps.audio.playBufferWithEcho(this.easterEggVoice, 'sfx')
        else this.deps.audio.play('ui')
        this.fx.emit({ at: event.at, count: 18, color: this.accent(), speed: 1.8, spread: 0.6, life: 0.8, gravity: -0.8, size: 0.13 })
      } else {
        puzzles.push(event)
      }
    }
    if (puzzles.length > 0) this.applyPuzzleEvents(puzzles)
  }

  private collect(kind: PickupKind, at: THREE.Vector3): void {
    if (kind === 'coin') {
      this.run = pickup(this.run, 'coin')
      this.deps.audio.play('pickup')
      this.fx.emit({ at, count: 6, color: '#ffd27a', speed: 1.4, life: 0.4, gravity: -1, size: 0.12 })
    } else if (kind === 'fragment') {
      const before = this.run.fragments
      this.run = pickup(this.run, 'fragment')
      if (this.run.fragments > before) {
        this.deps.audio.play('fragment')
        this.deps.ui.flash('solve')
        this.deps.ui.toast(this.deps.i18n.t('run.fragment', { n: this.run.fragments, total: this.run.fragmentsNeeded }), 'good')
      }
    } else {
      // El tope lo ponen las reglas (3 por sala), no los fragmentos de la llave.
      this.run = pickup(this.run, 'crystal')
      this.deps.audio.play('crystal')
      this.deps.ui.flash('pickup')
    }
  }

  private hurt(amount: number, from: THREE.Vector3): void {
    if (this.run.phase !== 'playing') return
    const res = damage(this.run, amount)
    if (!res.hurt) return
    this.run = res.state
    this.player.knockback(from)
    this.deps.audio.play('hurt')
    this.deps.ui.flash('damage')
    this.fx.emit({ at: this.player.eye.clone(), count: 14, color: '#ff5a4a', speed: 1.8, spread: 1, life: 0.5, gravity: -2, size: 0.14 })
  }

  // --- Salas -------------------------------------------------------------------------

  private enterRoom(level: number, room: number): void {
    const built = this.world.build(level, room, RUN_SEED)
    this.roomPlan = roomsForLevel(level)
    this.pendingPuzzle = built.puzzleKind
    this.player.spawn(built.entry, built.entryYaw)
    this.player.setAimParts(this.world.aimParts())
    this.orbitCenter.copy(built.entry)
    // Misma posición de aparición, guardada: las capturas de la prueba de humo vuelven aquí
    // después de andar, para enseñar la sala entera en vez de un primer plano del muro.
    this.entryPoint.copy(built.entry)
    this.deps.ui.setHint(built.hintKey ? this.deps.i18n.t(built.hintKey) : null)
    this.deps.ui.setRoomTitle(this.deps.i18n.t('hud.room') + ` ${room + 1}/${this.run.rooms}`, this.deps.i18n.t(`room.${built.spec.kind}`))
    this.fade = 1
    this.fadeDir = -1

    if (built.spec.kind === 'boss') {
      this.deps.audio.setMusicMood('boss')
      this.deps.audio.play('growl')
    } else {
      this.deps.audio.setMusicMood('dungeon')
    }

    // En la última puerta, si faltan fragmentos aparecen en la propia sala: nunca hay bloqueo duro.
    if (built.spec.isExit && level >= CONFIG.run.maxLevel && this.run.fragments < this.run.fragmentsNeeded) {
      const missing = this.run.fragmentsNeeded - this.run.fragments
      this.world.placeKeyFragments(missing)
      this.deps.ui.toast(this.deps.i18n.t('run.fragmentsMissing', { n: missing }), 'info')
    }
  }

  private crossDoor(): void {
    const spec = this.world.current
    if (!spec) return
    const lastLevel = this.run.level >= CONFIG.run.maxLevel

    if (spec.isExit && lastLevel) {
      if (this.run.fragments < this.run.fragmentsNeeded) {
        this.deps.ui.toast(this.deps.i18n.t('run.fragmentsMissing', { n: this.run.fragmentsNeeded - this.run.fragments }), 'bad')
        this.deps.audio.play('door')
        return
      }
      this.run = escape(this.run)
      this.onWon()
      return
    }

    const next = advanceRoom(this.run, this.roomPlan)
    if (next.entered) {
      this.run = next.state
      this.enterRoom(this.run.level, this.run.room)
      this.deps.audio.play('door')
      return
    }

    // Se cruzó la puerta del nivel: se desciende al siguiente.
    if (spec.isExit) {
      this.run = { ...this.run, levelTimes: [...this.run.levelTimes, Math.round(this.run.elapsed)] }
      this.deps.audio.play('win')
    }
    const level = Math.min(CONFIG.run.maxLevel, this.run.level + 1)
    const plan = roomsForLevel(level)
    this.run = { ...this.run, level, room: spec.isExit ? 0 : this.run.room, rooms: plan.length, roomKind: plan[spec.isExit ? 0 : this.run.room], crystalsIn: 0 }
    this.deps.ui.toast(this.deps.i18n.t('run.newLevel', { level: levelName(level) }), 'good')
    this.enterRoom(this.run.level, this.run.room)
    this.deps.audio.play('door')
  }

  private onWon(): void {
    if (this.screen === 'won') return
    this.screen = 'won'
    this.loop.paused = true
    this.input.unlockPointer()
    this.deps.audio.play('win')
    this.clearSave()
    const ms = escapeTimeMs(this.run)
    this.lastSubmittedMs = ms
    if (this.run.bestTime === 0 || ms < this.run.bestTime) {
      this.run = { ...this.run, bestTime: ms }
      this.deps.save.update({ bestTime: ms })
    }
    const summary: RunSummary = {
      time: formatClock(this.run.elapsed),
      score: finalScore(this.run),
      stars: stars(this.run),
      coins: this.run.coins,
      kills: this.run.kills,
      puzzles: this.run.puzzlesSolved,
      levels: this.run.level,
    }
    this.deps.ui.showSummary(summary)
    this.deps.ui.setScreen('won')
    if (this.run.unranked) {
      this.deps.ui.showRank(undefined, undefined)
      return
    }
    void this.deps.online.submit(this.ticket, ms).then(res => {
      this.submitError = !!res.error
      if (res.error) this.deps.ui.showRank(undefined, undefined)
      else this.deps.ui.showRank(res.rank, res.total)
    })
  }

  private onLost(): void {
    if (this.screen === 'lost') return
    this.screen = 'lost'
    this.loop.paused = true
    this.input.unlockPointer()
    this.deps.audio.play('lose')
    this.deps.ui.showSummary({
      time: formatClock(this.run.elapsed),
      score: finalScore(this.run),
      stars: 0,
      coins: this.run.coins,
      kills: this.run.kills,
      puzzles: this.run.puzzlesSolved,
      levels: this.run.level,
    })
    this.deps.ui.setScreen('lost')
    this.clearSave()
  }

  // --- HUD / persistencia ------------------------------------------------------------

  private pushHud(): void {
    const boss = this.world.bossHealth()
    const state: HudState = {
      health: Math.round(this.run.health),
      maxHealth: this.run.maxHealth,
      stamina: this.player.stamina,
      maxStamina: this.player.maxStamina,
      fragments: this.run.fragments,
      fragmentsNeeded: this.run.fragmentsNeeded,
      crystals: this.run.crystalsIn,
      coins: this.run.coins,
      kills: this.run.kills,
      puzzles: this.run.puzzlesSolved,
      level: this.run.level,
      levelName: levelName(this.run.level),
      room: this.run.room + 1,
      rooms: this.run.rooms,
      enemies: this.world.alive,
      time: formatClock(this.run.elapsed),
      objective: this.objective(),
      prompt: this.aimPrompt,
      boss: boss ? { current: Math.round(boss.current), max: boss.max } : null,
      transition: this.fade,
    }
    this.deps.ui.setHud(state)
  }

  private objective(): string {
    const spec = this.world.current
    if (!spec) return ''
    if (spec.isExit && this.run.level >= CONFIG.run.maxLevel) {
      return this.run.fragments >= this.run.fragmentsNeeded ? this.deps.i18n.t('obj.escape') : this.deps.i18n.t('obj.fragments', { n: this.run.fragmentsNeeded - this.run.fragments })
    }
    if (this.pendingPuzzle && !this.world.puzzleSolved) return this.deps.i18n.t('obj.puzzle')
    if (this.world.alive > 0) return this.deps.i18n.t('obj.enemies', { n: this.world.alive })
    return this.deps.i18n.t('obj.open')
  }

  private promptFor(part: string): string | null {
    const kind = part.split(':')[0]
    const key = `prompt.${kind}`
    const text = this.deps.i18n.t(key)
    return text === key ? this.deps.i18n.t('prompt.slot') : text
  }

  private accent(): string {
    return this.world.current?.theme.rune ?? '#7ef9ff'
  }

  private enemyColor(kind: string): string {
    if (kind === 'skeleton') return '#e6dfc4'
    if (kind === 'slime') return '#8ef0a0'
    if (kind === 'bat') return '#b78cff'
    return '#ff7a45'
  }

  private render(alpha: number, frameSeconds: number): void {
    const fpsActive = this.screen === 'playing' || this.screen === 'versus'
    if (fpsActive) {
      if (!this.fpsVisible) {
        this.fpsVisible = true
        this.fpsElapsed = 0
        this.fpsFrames = 0
      }
      // No contamos pausas largas ni muestras inválidas: no son FPS de render reales.
      if (frameSeconds > 0 && frameSeconds <= 1) {
        this.fpsElapsed += frameSeconds
        this.fpsFrames += 1
      }
      if (this.fpsElapsed >= 0.4 && this.fpsFrames > 0) {
        this.deps.ui.setFps(this.fpsFrames / this.fpsElapsed)
        this.fpsElapsed = 0
        this.fpsFrames = 0
      }
    } else if (this.fpsVisible) {
      this.fpsVisible = false
      this.fpsElapsed = 0
      this.fpsFrames = 0
      this.deps.ui.setFps(null)
    }
    this.physics.sync(alpha)
    if (this.screen === 'versus' || this.screen === 'versus-result') this.versusArena.render(frameSeconds)
    if (this.screen === 'title') {
      // Órbita lenta alrededor de la sala de inicio con el héroe animado en el centro.
      this.orbit += frameSeconds * 0.16
      const r = 6.2
      this.player.camera.position.set(
        this.orbitCenter.x + Math.sin(this.orbit) * r,
        2.4 + Math.sin(this.orbit * 0.8) * 0.4,
        this.orbitCenter.z + Math.cos(this.orbit) * r,
      )
      this.player.camera.lookAt(this.orbitCenter)
      if (Math.abs(this.player.camera.fov - 58) > 0.1) {
        this.player.camera.fov = 58
        this.player.camera.updateProjectionMatrix()
      }
      this.world.setHeroMode('idle')
    } else if (this.screen === 'won') {
      this.world.setHeroMode('win')
      this.player.render(alpha, frameSeconds)
    } else {
      this.player.render(alpha, frameSeconds)
    }
    this.renderer.render(this.scene, this.player.camera, frameSeconds)

    this.hudTimer += frameSeconds
    if (this.hudTimer > 0.1) {
      this.hudTimer = 0
      if (this.screen === 'playing' || this.screen === 'paused') this.pushHud()
      if (this.screen === 'versus' || this.screen === 'versus-result') this.deps.ui.setVersusHud(this.versusArena.hud(this.versusConnection))
    }
  }

  private persist(): void {
    if (this.run.phase !== 'playing') return
    const progress: Progress = {
      level: this.run.level,
      room: this.run.room,
      health: Math.round(this.run.health),
      fragments: this.run.fragments,
      crystalsIn: this.run.crystalsIn,
      coins: this.run.coins,
      kills: this.run.kills,
      puzzlesSolved: this.run.puzzlesSolved,
      elapsed: Math.round(this.run.elapsed * 10) / 10,
      unranked: true,
    }
    this.deps.save.update({ progress })
    this.deps.ui.setContinueVisible(true)
  }

  private clearSave(): void {
    this.deps.save.update({ progress: undefined })
    this.deps.ui.setContinueVisible(false)
  }

  private resumeSaved(): RunState {
    const raw = this.deps.save.data.progress
    if (!raw) return createRun()
    return runFromSave(raw)
  }

  get hudScreen(): Screen {
    return this.screen
  }

  dispose(): void {
    this.loop.stop()
    this.versusClient.leave()
    this.versusArena.clear()
    this.deps.audio.stopMusic()
    this.input.dispose()
    this.world.dispose()
    this.player.dispose()
    this.fx.dispose(this.scene)
    this.physics.dispose()
    this.renderer.gl.dispose()
  }
}
