/**
 * Punto de entrada de CHIRUZ: monta la interfaz, el juego y el cable online (sesión Manus +
 * clasificación por tiempo de escape). Aquí no hay reglas de juego: solo orquestación.
 */
import './styles/main.css'
import { Audio } from './engine/audio'
import { I18n } from './engine/i18n'
import { SaveStore, type Quality } from './engine/save'
import { initPhysics } from './engine/physics'
import { ManusAuth } from '../manus-auth.js'
import { createLeaderboardClient } from '../leaderboard.js'
import { UI, type BoardRow } from './ui/ui'
import { TouchControls } from './ui/touch'
import { Game, type Online } from './game/game'
import { formatClock } from './game/rules'

/** Tablero de escapadas: la puntuación son los milisegundos del tiempo total (menor = mejor). */
const BOARD_ID = 'escape-time-v1'
const RULES_VERSION = 'v1'
const APP_VERSION = '0.2.2'
const UPDATE_MANIFEST = '/update.json'

function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] => value.replace(/^v/iu, '').split('.').map(part => Number.parseInt(part, 10) || 0)
  const a = parse(left)
  const b = parse(right)
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0) ? 1 : -1
  }
  return 0
}

const root = (): HTMLElement => document.getElementById('ui') ?? document.body

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#game')
  if (!canvas) throw new Error('Falta el lienzo #game')

  const i18n = new I18n()
  const save = new SaveStore()
  const audio = new Audio()
  audio.fromSave(save.data)

  // Rapier (WASM), las fuentes y el chunk del juego se cargan en paralelo: el navegador
  // ya pudo pintar la pantalla de carga que trae index.html.
  const [{ Game: GameClass }] = await Promise.all([import('./game/game'), initPhysics(), document.fonts.ready])

  const leaderboard = createLeaderboardClient({ identity: 'account', boardId: BOARD_ID, rulesVersion: RULES_VERSION, auth: ManusAuth })
  let me: { name: string | null; id: string | null } = { name: null, id: null }
  const readSession = (): void => {
    const s = ManusAuth.get_session()
    me = s && s.status === 'authenticated' ? { name: s.user.name || `#${s.user.id}`, id: String(s.user.id) } : { name: null, id: null }
  }
  try {
    await ManusAuth.prepare()
  } catch {
    /* sin sesión: se juega en local y no se envía nada */
  }
  readSession()

  const online: Online = {
    who: async () => me.name,
    async signIn() {
      try {
        await ManusAuth.login()
      } catch {
        /* el jugador cerró el diálogo de acceso */
      }
      readSession()
      return me.name
    },
    async signOut() {
      try {
        await ManusAuth.logout()
      } catch {
        /* ya estaba fuera */
      }
      readSession()
    },
    async begin() {
      if (!me.name) return null
      const res = await leaderboard.beginRun()
      return res.ok ? res.value.runId : null
    },
    async submit(ticket, ms) {
      if (!ticket) return { error: true }
      const res = await leaderboard.submitRun({ runId: ticket }, ms, ms)
      if (!res.ok) return { error: true }
      const lb = res.value.leaderboard
      if (!lb.ok) return { error: true }
      return { rank: lb.value.myRank?.rank, total: lb.value.entries.length || undefined }
    },
    async top(limit) {
      if (!me.name) return []
      const res = await leaderboard.list(limit)
      if (!res.ok) return []
      return res.value.entries.map((e): BoardRow => ({
        rank: e.rank,
        name: e.displayName,
        value: formatClock(e.score / 1000),
        you: me.id !== null && String(e.playerId) === me.id,
      }))
    },
  }

  // Las acciones se resuelven contra `game`, que se construye justo después: se enlazan por referencia.
  let game!: Game
  const ui = new UI(root(), i18n, save, {
    onPlay: () => void game.start(true),
    onVersus: () => void game.openVersus(),
    onCreateVersus: () => void game.createVersusRoom(),
    onJoinVersus: room => void game.joinVersusRoom(room),
    onRematchVersus: () => game.rematchVersus(),
    onContinue: () => void game.start(false),
    onOpenLeaderboard: () => {
      ui.openPanel('board')
      void game.refreshBoard().then(rows => ui.setBoard(rows))
    },
    onOpenSettings: () => ui.openPanel('settings'),
    onResume: () => game.resume(),
    onRestart: () => void game.restart(),
    onQuit: () => game.quitToTitle(),
    onRetryRank: () => void game.retrySubmit(),
    onSignIn: () => {
      void online.signIn().then(name => {
        ui.setSignedIn(name)
        if (name) ui.toast(i18n.t('online.signed', { name }), 'good')
        else ui.showOnlineError()
      })
    },
    onSignOut: () => {
      void online.signOut().then(() => ui.setSignedIn(null))
    },
    onSaveName: name => {
      save.update({ playerName: name })
      game.applySettings()
    },
    onQuality: (q: Quality) => {
      save.update({ quality: q })
      game.setQuality(q)
    },
    onVolumes: (music, sfx, muted) => {
      save.update({ musicVolume: music, sfxVolume: sfx, muted })
      audio.fromSave(save.data)
    },
    onSensitivity: (v, invertY) => {
      save.update({ sensitivity: v, invertY })
      game.applySettings()
    },
    onReducedMotion: b => {
      save.update({ reducedMotion: b })
      game.applySettings()
    },
    onCheckUpdate: () => {
      ui.setUpdateStatus('checking')
      void fetch(UPDATE_MANIFEST, { cache: 'no-store' }).then(async response => {
        if (!response.ok) throw new Error('manifest')
        const manifest = await response.json() as { latestVersion?: string; downloadUrl?: string }
        const latest = manifest.latestVersion ?? APP_VERSION
        if (compareVersions(latest, APP_VERSION) > 0 && manifest.downloadUrl) {
          ui.setUpdateStatus('available', manifest.downloadUrl)
        } else {
          ui.setUpdateStatus('current')
        }
      }).catch(() => ui.setUpdateStatus('error'))
    },
  })

  game = new GameClass({ canvas, ui, save, i18n, audio, online })
  game.applySettings()
  ui.setSignedIn(me.name)
  ui.setContinueVisible(game.hasSave())

  // La barra de carga: 10 % hasta tener el motor, el resto lo informa `Game.boot`.
  ui.setLoading(0.1, i18n.t('load.loading'))
  await game.boot(f => ui.setLoading(0.1 + f * 0.89, i18n.t('load.world')))
  ui.setLoading(1, i18n.t('load.ready'))

  const coarse = matchMedia('(pointer: coarse)').matches
  const touch = new TouchControls(game.input, root(), {
    enabled: coarse,
    labels: {
      attack: i18n.t('touch.attack'),
      dash: i18n.t('touch.dash'),
      jump: i18n.t('touch.jump'),
      interact: i18n.t('touch.interact'),
    },
  })
  ui.setTouchEnabled(coarse)
  ui.hideLoading()

  // El navegador suelta el puntero con Esc sin entregar la tecla: eso es una pausa.
  let lockLostAt = 0
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement || game.screen !== 'playing' || game.input.method !== 'keyboard') return
    if (game.input.consumeVoluntaryUnlock()) return
    const now = performance.now()
    if (now - lockLostAt < 400) return
    lockLostAt = now
    game.pause()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.screen === 'playing') game.pause()
  })
  canvas.addEventListener('click', () => {
    if (game.screen === 'playing') game.input.lockPointer()
  })
  window.addEventListener('game:pause', () => game.pause())

  // Gancho de solo lectura para las pruebas de humo de Playwright.
  ;(window as unknown as { __game: Record<string, unknown> }).__game = { game, ui, input: game.input, touch, save, i18n, audio }
}

boot().catch((err: unknown) => {
  const msg = String((err as Error)?.message ?? err).replace(/[<>&]/g, '')
  const el = document.getElementById('boot') ?? root()
  el.innerHTML = `<div class="boot-fatal"><p>${msg}</p></div>`
  el.hidden = false
})
