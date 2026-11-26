import * as THREE from 'three'
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Collider, Collider as RCollider } from '@dimforge/rapier3d-compat'
import type { Assets } from '../engine/assets'
import type { Physics } from '../engine/physics'
import { CONFIG } from './config'
import type { PuzzleKind } from './rules'
import { roomSpec } from './dungeon'
import { buildRoom } from './room'
import { createPuzzle, type Puzzle, type PuzzleEvent } from './puzzles'
import { Enemies, type EnemyEvent } from './enemies'
import { Pickups, type PickedEvent, type PickupKind } from './pickups'
import { rng } from './rng'
import { MODEL_URLS } from './assetUrls'
import type { Particles } from './fx'
import type { Gate, RoomSpec, Theme } from './types'
import { EasterEgg, type EasterEggEvent } from './easterEgg'

/**
 * La mazmorra: ensambla la sala generada (`room.ts`), su puzle (`puzzles.ts`), sus enemigos
 * (`enemies.ts`) y la iluminación/niebla del nivel. Al avanzar se construye una sala nueva en el
 * mismo sitio del mundo, por eso "las salas cambian cuando avanzas".
 */
export type WorldStep = {
  enemy: EnemyEvent[]
  puzzle: PuzzleEvent[]
  picked: PickedEvent[]
  /** CHIRUZ cruzó la puerta de salida (solo puede ser true con el objetivo cumplido). */
  crossed: boolean
}

export type WorldInteractionEvent = PuzzleEvent | EasterEggEvent

export type WorldDeps = {
  scene: THREE.Scene
  physics: Physics
  assets: Assets
  fx: Particles
}

export type BuiltLevel = {
  spec: RoomSpec
  entry: THREE.Vector3
  entryYaw: number
  puzzleKind?: PuzzleKind
  hintKey?: string
}

type HeroMode = 'off' | 'idle' | 'win'

export class Dungeon {
  readonly ambient = new THREE.AmbientLight('#2b3240', 0.95)
  readonly hemi = new THREE.HemisphereLight('#4a5f74', '#16131f', 0.65)
  /** Fajo de luz cenital: da sombra direccional sin gastar seis caras de point light. */
  readonly shaft = new THREE.DirectionalLight('#a6d0ea', 0.95)
  readonly lantern: THREE.PointLight

  private readonly group = new THREE.Group()
  private colliders: RCollider[] = []
  private blocker?: RCollider
  private room?: RoomSpec
  private theme: Theme = roomSpec(1, 0).theme
  private gateOpen = false
  private puzzle?: Puzzle
  private lights: THREE.PointLight[] = []
  private updaters: Array<(t: number, dt: number) => void> = []
  private gate?: Gate
  private time = 0
  private hero?: THREE.Group
  private heroMixer?: THREE.AnimationMixer
  private heroActions: Record<string, THREE.AnimationAction> = {}
  private heroMode: HeroMode = 'off'
  private heroClip = ''
  private readonly easterEgg: EasterEgg
  private easterEggCollider?: RCollider
  private dustTimer = 0
  private lightCullTimer = 0
  private maxLights = 6
  private readonly tmpVec = new THREE.Vector3()

  readonly enemies: Enemies
  readonly pickups: Pickups

  constructor(private readonly deps: WorldDeps) {
    const { scene, physics } = deps
    scene.add(this.group)
    scene.add(this.ambient, this.hemi, this.shaft)
    this.shaft.position.set(5, 16, 7)
    this.shaft.castShadow = true
    this.shaft.shadow.mapSize.set(1024, 1024)
    const cam = this.shaft.shadow.camera
    cam.left = cam.bottom = -18
    cam.right = cam.top = 18
    cam.near = 2
    cam.far = 60
    this.shaft.shadow.bias = -0.0006
    this.shaft.shadow.normalBias = 0.03
    scene.add(this.shaft.target)

    // Farol del propio CHIRUZ: sin él, las salas sin llama cercana serían negras.
    // Salas de hasta 17 m de fondo: con 11,5 de alcance la mitad del sala quedaba negra.
    this.lantern = new THREE.PointLight('#ffcb96', 8.6, 14.5, 1.6)
    scene.add(this.lantern)

    this.enemies = new Enemies({ scene, physics, assets: deps.assets, fx: deps.fx })
    this.pickups = new Pickups(scene, deps.fx)
    this.easterEgg = new EasterEgg(scene, deps.assets)
  }

  /** Precarga modelos de enemigos y el héroe del título (una sola vez por sesión). */
  async preload(): Promise<void> {
    const tasks: Promise<unknown>[] = [this.enemies.preload()]
    tasks.push(this.easterEgg.preload())
    tasks.push(
      this.deps.assets
        .gltf(MODEL_URLS.chiruzAnim)
        .then(gltf => this.buildHero(gltf))
        .catch(() => undefined),
    )
    await Promise.all(tasks)
  }

  get current(): RoomSpec | undefined {
    return this.room
  }

  get alive(): number {
    return this.enemies.alive()
  }

  /** El objetivo de la sala: sin puzle se cumple derrotando a los enemigos. */
  get solved(): boolean {
    return this.puzzle ? this.puzzle.solved : this.enemies.alive() === 0
  }

  bossHealth(): { current: number; max: number } | null {
    return this.enemies.bossHealth()
  }

  /**
   * Construye la sala `room` del nivel `level`: borra la anterior y deja la nueva en el mismo
   * sitio, con sus colisiones, puzle, enemigos, puertas y ambientación.
   */
  build(level: number, room: number, runSeed: number): BuiltLevel {
    this.teardown()
    const spec = roomSpec(level, room, runSeed)
    this.room = spec
    this.theme = spec.theme
    this.gateOpen = false

    const built = buildRoom(spec)
    this.group.add(built.group)
    for (const c of built.colliders) this.addCollider(c)
    this.lights = built.lights
    this.updaters = [...built.updaters]
    this.gate = built.gate
    this.group.add(built.gate.object)

    // Niebla y fondo del nivel: la profundidad se lee como temperatura de color.
    const scene = this.deps.scene
    scene.fog = new THREE.FogExp2(this.theme.fog, this.theme.fogDensity)
    scene.background = new THREE.Color(this.theme.fog).multiplyScalar(0.55)

    // Cerrojo invisible: mientras el objetivo no se cumpla, la puerta no deja pasar.
    this.blocker = this.deps.physics.addStaticBox(new THREE.Vector3(0, 1.75, -spec.d / 2 + 0.1), new THREE.Vector3(2.9, 3.5, 0.45))

    // Puzle de la sala (si el plan lo tiene).
    this.puzzle = undefined
    if (spec.puzzle) {
      const r = rng(spec.seed ^ 0x5bf0)
      const withSpots: RoomSpec & { puzzleSpots: THREE.Vector3[] } = { ...spec, puzzleSpots: built.puzzleSpots }
      const created = createPuzzle(spec.puzzle, withSpots, r, {
        scene: this.group as unknown as THREE.Scene,
        fx: this.deps.fx,
        addCollider: (center, size) => {
          this.addCollider({ center, size })
        },
      })
      if (created) {
        this.puzzle = created
        this.group.add(created.group)
      }
    }

    this.enemies.spawn(spec.enemies, this.theme, { w: spec.w, d: spec.d, h: spec.h })
    if (level === 1 && room === 0) {
      const x = -Math.min(2.6, spec.w / 2 - 1.6)
      const z = spec.d / 2 - 3
      const eggAt = new THREE.Vector3(x, 0, z)
      this.easterEgg.build(eggAt, Math.min(spec.w / 2 - 1.4, 2.8), spec.theme)
      this.easterEggCollider = this.deps.physics.addStaticBox(new THREE.Vector3(x, 0.38, z), new THREE.Vector3(0.72, 0.76, 0.72))
      this.colliders.push(this.easterEggCollider)
    }
    this.applyLights(this.shaft.shadow.mapSize.x >= 1024 ? this.maxLights : 4)

    return { spec, entry: built.entry.clone(), entryYaw: built.entryYaw, puzzleKind: spec.puzzle, hintKey: this.puzzle?.hintKey }
  }

  private addCollider(spec: { center: [number, number, number]; size: [number, number, number] }): void {
    const c = this.deps.physics.addStaticBox(new THREE.Vector3(...spec.center), new THREE.Vector3(...spec.size))
    this.colliders.push(c)
  }

  /** El objetivo de la sala se cumplió: sube el rastrillo o se abren las hojas de escape. */
  openExit(open: boolean): void {
    if (!this.gate || this.gateOpen === open) return
    this.gateOpen = open
    this.gate.setOpen(open)
    if (open && this.blocker) {
      this.deps.physics.world.removeCollider(this.blocker, true)
      this.blocker = undefined
      const d = this.room ? this.room.d / 2 : 6
      this.deps.fx.emit({
        at: new THREE.Vector3(0, 1.3, -d + 0.2),
        count: 30,
        color: this.theme.rune,
        speed: 2.6,
        spread: 0.35,
        life: 1.5,
        gravity: -1.1,
        size: 0.2,
      })
    }
  }

  /** Un paso fijo del mundo. `playerFeet` = posición de los pies de CHIRUZ. */
  step(dt: number, playerFeet: THREE.Vector3, playerAlive: boolean): WorldStep {
    this.time += dt
    const out: WorldStep = { enemy: [], puzzle: [], picked: [], crossed: false }
    const spec = this.room

    this.gate?.update(dt)
    for (const u of this.updaters) u(this.time, dt)
    this.easterEgg.step(dt)

    if (playerAlive) {
      out.enemy = this.enemies.step(dt, { position: playerFeet, alive: playerAlive })
      out.picked = this.pickups.update(dt, playerFeet)
      if (this.puzzle && !this.puzzle.solved) out.puzzle = this.puzzle.step(dt, this.time, playerFeet)
      if (spec && this.gate?.ready && playerFeet.z < -spec.d / 2 - 0.3) out.crossed = true
    } else {
      this.pickups.update(dt, playerFeet)
    }

    this.cullLights(playerFeet)
    this.dustTimer -= dt
    if (this.dustTimer <= 0) {
      this.dustTimer = 0.2
      this.deps.fx.dust(playerFeet, 5.5, this.theme.id === 'fosa' ? '#a8e06a' : '#cfc6a8')
    }
    if (this.heroMode !== 'off') this.stepHero(dt)
    return out
  }

  /** Tajo de la espada: el mundo decide a quién alcanza. */
  strike(origin: THREE.Vector3, dir: THREE.Vector3): EnemyEvent[] {
    return this.enemies.hitCone(origin, dir, CONFIG.player.attackReach, CONFIG.player.attackRadius, CONFIG.player.attackDamage)
  }

  /** Botín de un enemigo derrotado: fragmento de llave + monedas que salen despedidas. */
  dropLoot(at: THREE.Vector3, fragment: boolean, coins: number): void {
    const base = at.clone().setY(Math.max(at.y + 0.45, 0.45))
    if (fragment) this.pickups.spawn('fragment', base, this.theme)
    for (let i = 0; i < coins; i += 1) {
      const a = (i / Math.max(1, coins)) * Math.PI * 2
      const at2 = base.clone().add(new THREE.Vector3(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25))
      this.pickups.spawn('coin', at2, this.theme, new THREE.Vector3(Math.cos(a) * 1.7, 2.3 + (i % 3) * 0.3, Math.sin(a) * 1.7))
    }
  }

  /**
   * Coloca `count` fragmentos de llave bien visibles en la sala actual (se usa en la última
   * puerta si los enemigos no los han soltado: la escapada nunca puede quedar bloqueada).
   */
  placeKeyFragments(count: number): void {
    const spec = this.room
    if (!spec) return
    const spots = [
      new THREE.Vector3(0, 1.1, -spec.d / 2 + 2.4),
      new THREE.Vector3(-spec.w / 4, 1.1, -spec.d / 2 + 3.8),
      new THREE.Vector3(spec.w / 4, 1.1, -spec.d / 2 + 3.8),
      new THREE.Vector3(0, 1.1, 0),
    ]
    for (let i = 0; i < Math.min(count, spots.length); i += 1) {
      this.pickups.spawn('fragment', spots[i], this.theme)
      this.deps.fx.emit({ at: spots[i].clone(), count: 14, color: '#ffd27a', speed: 1.6, spread: 0.8, life: 1, gravity: -0.5, size: 0.16 })
    }
  }

  /** El puzle `crystals` necesita saber qué lleva encima el jugador: se lo pasa `game.ts`. */
  syncCarry(kind: PickupKind, carrying: number): void {
    const holder = this.puzzle as unknown as { setCarry?: (k: string, n: number) => void } | undefined
    if (holder && typeof holder.setCarry === 'function') holder.setCarry(kind, carrying)
  }

  /** Interacción con la pieza apuntada (tecla E). */
  interact(part: string, playerFeet: THREE.Vector3): WorldInteractionEvent[] {
    const secret = this.easterEgg.interact(part, playerFeet)
    if (secret.length > 0) {
      if (this.easterEggCollider) {
        this.deps.physics.world.removeCollider(this.easterEggCollider, true)
        this.colliders = this.colliders.filter(c => c !== this.easterEggCollider)
        this.easterEggCollider = undefined
      }
      return secret
    }
    if (!this.puzzle) return []
    return this.puzzle.interact(part, playerFeet)
  }

  /** Mallas de puzle para el raycast del jugador. */
  aimParts(): THREE.Object3D[] {
    return [...this.easterEgg.interactables, ...(this.puzzle ? this.puzzle.interactables : [])]
  }

  get easterEggPresent(): boolean { return this.easterEgg.present }
  get easterEggTriggered(): boolean { return this.easterEgg.triggered }
  get easterEggVisible(): boolean { return this.easterEgg.visible }
  get easterEggWalking(): boolean { return this.easterEgg.walking }
  get easterEggPosition(): THREE.Vector3 | null { return this.easterEgg.present ? this.easterEgg.position : null }

  get puzzleSolved(): boolean {
    return this.puzzle?.solved ?? false
  }

  /** Presupuesto de luces según la calidad elegida. */
  applyQuality(quality: 'low' | 'medium' | 'high'): void {
    this.maxLights = quality === 'high' ? 7 : quality === 'medium' ? 5 : 3
    this.shaft.castShadow = quality !== 'low'
    this.ambient.intensity = quality === 'low' ? 1.25 : 0.95
    this.hemi.intensity = quality === 'low' ? 0.85 : 0.65
    this.applyLights(this.maxLights)
  }

  private applyLights(max: number): void {
    let on = 0
    for (const l of this.lights) {
      l.visible = on < max
      on += 1
    }
  }

  /** Solo se encienden las llamas cercanas: el shader nunca paga más de `maxLights` luces. */
  private cullLights(playerFeet: THREE.Vector3): void {
    // La selección de las llamas visibles no necesita ejecutarse a 60 Hz. Mantenerla a
    // 10 Hz elimina ordenamientos y asignaciones continuos sin que el cambio sea perceptible.
    this.lightCullTimer -= 1 / 60
    if (this.lights.length > 0 && this.lightCullTimer <= 0) {
      this.lightCullTimer = 0.1
      const near = this.lights.map(l => ({ l, d: l.getWorldPosition(this.tmpVec).distanceToSquared(playerFeet) }))
      near.sort((a, b) => a.d - b.d)
      for (let i = 0; i < near.length; i += 1) near[i].l.visible = i < this.maxLights
    }
    this.lantern.position.set(playerFeet.x, playerFeet.y + 1.45, playerFeet.z)
    this.shaft.target.position.set(playerFeet.x, 0, playerFeet.z)
    this.shaft.position.set(playerFeet.x + 5, 16, playerFeet.z + 7)
  }

  // --- Héroe de la pantalla de título --------------------------------------------------

  setHeroMode(mode: HeroMode, at?: THREE.Vector3): void {
    this.heroMode = mode
    if (!this.hero) return
    this.hero.visible = mode !== 'off'
    if (at && mode !== 'off') this.hero.position.copy(at)
    if (mode === 'off') return
    this.playHero(mode === 'win' ? 'slash' : 'idle')
  }

  get heroVisible(): boolean {
    return this.heroMode !== 'off' && !!this.hero?.visible
  }

  private buildHero(gltf: GLTF): void {
    const model = cloneRig(gltf.scene)
    model.traverse((o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        // El frustum por defecto es seguro para el modelo estático y evita procesarlo cuando
        // queda fuera de cámara durante la órbita de la pantalla de título.
        mesh.frustumCulled = true
      }
    })
    const box = new THREE.Box3().setFromObject(model)
    const size = box.getSize(new THREE.Vector3())
    if (size.y > 0.01) model.scale.setScalar(1.8 / size.y)
    const grounded = new THREE.Box3().setFromObject(model)
    model.position.y -= grounded.min.y
    const group = new THREE.Group()
    group.add(model)
    group.visible = false
    this.deps.scene.add(group)
    this.hero = group
    this.heroMixer = new THREE.AnimationMixer(model)
    for (const clip of gltf.animations) {
      const action = this.heroMixer.clipAction(clip)
      // Los presets retargeteados llegan lentísimos: se normaliza la velocidad de reproducción.
      const target = clip.name === 'idle' ? 2.6 : clip.name === 'walk' ? 1.1 : clip.name === 'run' ? 0.8 : clip.name === 'slash' ? 0.7 : 1.2
      if (clip.duration > target) action.setEffectiveTimeScale(clip.duration / target)
      action.setLoop(clip.name === 'slash' || clip.name === 'hurt' ? THREE.LoopOnce : THREE.LoopRepeat, Infinity)
      action.clampWhenFinished = clip.name === 'slash'
      this.heroActions[clip.name] = action
    }
  }

  private playHero(clip: string): void {
    if (clip === this.heroClip) return
    const next = this.heroActions[clip] ?? this.heroActions.idle
    if (!next) return
    for (const a of Object.values(this.heroActions)) if (a !== next) a.stop()
    next.reset()
    next.setEffectiveWeight(1)
    next.play()
    this.heroClip = clip
  }

  private stepHero(dt: number): void {
    this.heroMixer?.update(dt)
    if (this.hero && this.heroMode === 'idle') this.hero.rotation.y += dt * 0.32
    const slash = this.heroActions.slash
    if (this.heroClip === 'slash' && slash && !slash.isRunning()) this.playHero('idle')
  }

  // --- Limpieza ----------------------------------------------------------------------

  /** Retira geometría, colisiones, enemigos y botín de la sala anterior. */
  private teardown(): void {
    const world = this.deps.physics.world
    if (this.blocker) {
      world.removeCollider(this.blocker, true)
      this.blocker = undefined
    }
    for (const c of this.colliders) world.removeCollider(c as Collider, true)
    this.colliders = []
    this.easterEggCollider = undefined
    this.enemies.clear()
    this.pickups.clear()
    this.easterEgg.clear()
    this.deps.fx.clear()
    this.disposeGroup(this.group)
    this.group.clear()
    this.lights = []
    this.updaters = []
    this.puzzle = undefined
    this.gate = undefined
    this.gateOpen = false
  }

  private disposeGroup(root: THREE.Object3D): void {
    const geos = new Set<THREE.BufferGeometry>()
    root.traverse(o => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      geos.add(mesh.geometry)
    })
    // Los materiales y las texturas son compartidos por toda la mazmorra: solo se liberan geometrías.
    for (const g of geos) if (!g.userData.shared) g.dispose()
  }

  clear(): void {
    this.teardown()
    if (this.hero) {
      this.deps.scene.remove(this.hero)
      this.heroMixer?.stopAllAction()
      this.hero = undefined
    }
    this.easterEgg.dispose()
  }

  /** Liberación definitiva del mundo y de las geometrías propias de enemigos. */
  dispose(): void {
    this.clear()
    this.enemies.dispose()
  }

  /** Retira la mazmorra durante el modo Versus, conservando el objeto Dungeon para volver a usarlo. */
  suspend(): void {
    this.teardown()
    this.group.visible = false
    this.ambient.visible = false
    this.hemi.visible = false
    this.shaft.visible = false
    this.lantern.visible = false
    if (this.hero) this.hero.visible = false
  }

  /** Reactiva la iluminación y el grupo antes de reconstruir una sala de campaña. */
  resume(): void {
    this.group.visible = true
    this.ambient.visible = true
    this.hemi.visible = true
    this.shaft.visible = true
    this.lantern.visible = true
  }
}
