// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { I18n } from '../src/engine/i18n'
import { SAVE_KEY, SaveStore, defaultSave, type SaveData } from '../src/engine/save'
import { UI, type BoardRow, type HudState, type RunSummary, type UIActions } from '../src/ui/ui'

/**
 * La maqueta mínima que `UI` necesita: el lienzo, el contenedor de interfaz y la pantalla de
 * carga de `index.html` (vive fuera de `#ui` y se maneja por esos tres ids).
 */
const BODY = '<canvas id="game"></canvas><div id="ui"></div><div id="boot"><div id="boot-bar-track"><i id="boot-bar"></i></div><div id="boot-label"></div></div>'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { dump(): Record<string, string> }

function createStore(seed: Record<string, string> = {}): Store {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    dump: () => Object.fromEntries(map),
  }
}

/** `UIActions` con las funciones convertidas en espías, para poder leer sus llamadas tipadas. */
type ActionMocks = { [K in keyof UIActions]: Mock<UIActions[K]> }

function makeActions(): ActionMocks {
  return {
    onPlay: vi.fn<UIActions['onPlay']>(),
    onVersus: vi.fn<UIActions['onVersus']>(),
    onCreateVersus: vi.fn<UIActions['onCreateVersus']>(),
    onJoinVersus: vi.fn<UIActions['onJoinVersus']>(),
    onRematchVersus: vi.fn<UIActions['onRematchVersus']>(),
    onContinue: vi.fn<UIActions['onContinue']>(),
    onOpenLeaderboard: vi.fn<UIActions['onOpenLeaderboard']>(),
    onOpenSettings: vi.fn<UIActions['onOpenSettings']>(),
    onResume: vi.fn<UIActions['onResume']>(),
    onRestart: vi.fn<UIActions['onRestart']>(),
    onQuit: vi.fn<UIActions['onQuit']>(),
    onRetryRank: vi.fn<UIActions['onRetryRank']>(),
    onSignIn: vi.fn<UIActions['onSignIn']>(),
    onSignOut: vi.fn<UIActions['onSignOut']>(),
    onSaveName: vi.fn<UIActions['onSaveName']>(),
    onQuality: vi.fn<UIActions['onQuality']>(),
    onVolumes: vi.fn<UIActions['onVolumes']>(),
    onSensitivity: vi.fn<UIActions['onSensitivity']>(),
    onReducedMotion: vi.fn<UIActions['onReducedMotion']>(),
    onCheckUpdate: vi.fn<UIActions['onCheckUpdate']>(),
  }
}

const hud = (patch: Partial<HudState> = {}): HudState => ({
  health: 80,
  maxHealth: 100,
  fragments: 1,
  fragmentsNeeded: 3,
  crystals: 2,
  coins: 12,
  kills: 3,
  puzzles: 1,
  level: 2,
  levelName: 'Cripta de hierro',
  room: 4,
  rooms: 12,
  enemies: 2,
  time: '01:23',
  objective: 'Recoge 2 fragmento(s) de llave',
  prompt: null,
  boss: null,
  transition: 1,
  ...patch,
})

const summary = (patch: Partial<RunSummary> = {}): RunSummary => ({
  time: '02:34',
  score: 1234,
  stars: 2,
  coins: 9,
  kills: 4,
  puzzles: 3,
  levels: 2,
  ...patch,
})

/** Nodo obligatorio: si el selector no existe, el test falla diciendo cuál faltaba. */
function q<T extends HTMLElement>(sel: string): T {
  const el = document.querySelector(sel) as T | null
  if (!el) throw new Error(`Falta el nodo ${sel}`)
  return el
}

function qa<T extends HTMLElement>(sel: string): T[] {
  return [...document.querySelectorAll(sel)] as T[]
}

/** `--propiedad` de la hoja de estilos en línea (jsdom no siempre la expone con getPropertyValue). */
function cssVar(el: HTMLElement, name: string): string {
  const direct = el.style.getPropertyValue(name)
  if (direct) return direct
  const match = new RegExp(`${name}: *([^;]+)`).exec(el.getAttribute('style') ?? '')
  return (match?.[1] ?? '').trim()
}

let store!: Store
let save!: SaveStore
let i18n!: I18n
let actions!: ActionMocks
let root!: HTMLElement
let ui!: UI

/** Monta la interfaz sobre un DOM limpio; `seed` es lo que hubiera en el guardado. */
function mount(seed: Partial<SaveData> = {}): void {
  document.body.innerHTML = BODY
  store = createStore({ [SAVE_KEY]: JSON.stringify({ ...defaultSave(), ...seed }) })
  save = new SaveStore(store)
  i18n = new I18n()
  actions = makeActions()
  root = q<HTMLElement>('#ui')
  ui = new UI(root, i18n, save, actions)
}

beforeEach(() => {
  // `UI` encola el foco con requestAnimationFrame: se ejecuta en el acto para poder medirlo.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {})
  mount()
})

afterEach(() => {
  if (ui) ui.dispose()
  vi.unstubAllGlobals()
})

describe('ui: pantallas', () => {
  it('arranca en el título con el logo y el lema traducidos', () => {
    expect(ui.screen).toBe('title')
    expect(root.dataset.activeScreen).toBe('title')
    expect(root.hasAttribute('data-ui')).toBe(true)
    expect(q<HTMLElement>('[data-screen="title"]').classList.contains('is-active')).toBe(true)
    expect(q<HTMLElement>('[data-screen="title"]').getAttribute('aria-hidden')).toBe('false')
    expect(q<HTMLElement>('.logo-text').textContent).toBe('CHIRUZ')
    expect(q<HTMLElement>('.logo-text').dataset.text).toBe('CHIRUZ')
    expect(q<HTMLElement>('.tagline').textContent).toBe(i18n.t('title.tagline'))
    expect((q<HTMLElement>('.tagline').textContent ?? '').trim().length).toBeGreaterThan(0)
    expect(q<HTMLElement>('[data-i18n="title.intro"]').textContent).toBe(i18n.t('title.intro'))
    expect(document.documentElement.lang).toBe('es')
  })

  it('la maqueta no deja ningún data-i18n sin traducir', () => {
    const sinTraducir = qa<HTMLElement>('[data-i18n]').filter(el => (el.textContent ?? '').trim() === '')
    expect(sinTraducir.map(el => el.dataset.i18n)).toEqual([])
    const sinAria = qa<HTMLElement>('[data-i18n-aria]').filter(el => !el.getAttribute('aria-label'))
    expect(sinAria.map(el => el.dataset.i18nAria)).toEqual([])
  })

  it('jugar activa el HUD, apaga el título y solo quita la pista al salir de la partida', () => {
    ui.setHint('Pisa las cuatro placas')
    ui.setScreen('playing')
    expect(ui.screen).toBe('playing')
    expect(root.dataset.activeScreen).toBe('playing')
    expect(q<HTMLElement>('[data-hud]').classList.contains('is-active')).toBe(true)
    expect(q<HTMLElement>('[data-hud]').getAttribute('aria-hidden')).toBe('false')
    expect(q<HTMLElement>('[data-screen="title"]').classList.contains('is-active')).toBe(false)
    expect(q<HTMLElement>('[data-screen="title"]').getAttribute('aria-hidden')).toBe('true')
    // `setScreen` limpia la pista cuando el destino NO es «playing»: dentro de la sala manda el juego.
    expect(q<HTMLElement>('[data-hud-hint]').classList.contains('is-active')).toBe(true)
    ui.setScreen('paused')
    expect(q<HTMLElement>('[data-hud-hint]').classList.contains('is-active')).toBe(false)
  })

  it('la pausa deja el HUD visible debajo del menú', () => {
    ui.setScreen('playing')
    ui.setScreen('paused')
    expect(q<HTMLElement>('[data-hud]').classList.contains('is-active')).toBe(true)
    expect(q<HTMLElement>('[data-screen="paused"]').classList.contains('is-active')).toBe(true)
    expect(ui.screen).toBe('paused')
  })

  it('victoria y derrota son pantallas excluyentes', () => {
    for (const screen of ['won', 'lost'] as const) {
      ui.setScreen(screen)
      expect(q<HTMLElement>(`[data-screen="${screen}"]`).classList.contains('is-active')).toBe(true)
      expect(qa<HTMLElement>('[data-screen="playing"]').every(el => !el.classList.contains('is-active'))).toBe(true)
      expect(qa<HTMLElement>('[data-screen="title"]').every(el => !el.classList.contains('is-active'))).toBe(true)
      expect(root.dataset.activeScreen).toBe(screen)
    }
  })

  it('abre y cierra paneles por encima de la pantalla actual', () => {
    ui.openPanel('settings')
    expect(ui.panel).toBe('settings')
    expect(q<HTMLElement>('[data-panel="settings"]').classList.contains('is-active')).toBe(true)
    expect(q<HTMLElement>('[data-panel="board"]').classList.contains('is-active')).toBe(false)
    ui.openPanel('board')
    // Abrir la tabla con el estado «idle» arranca la carga, como hace `main.ts`.
    expect(q<HTMLElement>('[data-board-status]').hidden).toBe(false)
    expect(q<HTMLElement>('[data-board-status]').textContent).toBe(i18n.t('board.loading'))
    ui.closePanel()
    expect(ui.panel).toBe('none')
    expect(qa<HTMLElement>('[data-panel]').every(el => !el.classList.contains('is-active'))).toBe(true)
  })

  it('Escape cierra el panel abierto', () => {
    ui.openPanel('settings')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(ui.panel).toBe('none')
  })

  it('el botón continuar solo se ve si hay partida guardada', () => {
    expect(q<HTMLElement>('[data-action="continue"]').hidden).toBe(true)
    ui.setContinueVisible(true)
    expect(q<HTMLElement>('[data-action="continue"]').hidden).toBe(false)
    ui.setContinueVisible(false)
    expect(q<HTMLElement>('[data-action="continue"]').hidden).toBe(true)
  })

  it('con progreso en el guardado, continuar nace visible y la marca local se pinta', () => {
    ui.dispose()
    mount({ bestTime: 90_456, progress: { level: 1, room: 0, health: 100, fragments: 0, crystalsIn: 0, coins: 0, kills: 0, puzzlesSolved: 0, elapsed: 1000, unranked: false } })
    expect(q<HTMLElement>('[data-action="continue"]').hidden).toBe(false)
    const best = q<HTMLElement>('[data-title-best]')
    expect(best.hidden).toBe(false)
    expect(best.textContent).toBe(`${i18n.t('win.time')} · 01:30`)
  })

  it('sin marca local, la placa del título se oculta', () => {
    expect(q<HTMLElement>('[data-title-best]').hidden).toBe(true)
  })
})

describe('ui: HUD', () => {
  beforeEach(() => ui.setScreen('playing'))

  it('pinta tiempo, objetivo, salud y placa de nivel', () => {
    ui.setHud(hud())
    expect(q<HTMLElement>('[data-hud-time]').textContent).toBe('01:23')
    expect(q<HTMLElement>('[data-hud-objective]').textContent).toBe('Recoge 2 fragmento(s) de llave')
    expect(q<HTMLElement>('[data-hud-health]').textContent).toBe('80')
    expect(q<HTMLElement>('[data-hud-level]').textContent).toBe('Cripta de hierro')
    expect(q<HTMLElement>('[data-hud-room]').textContent).toBe('4/12')
    expect(cssVar(q<HTMLElement>('[data-hud-health-ratio]'), '--health')).toBe('80%')
    expect(q<HTMLElement>('[data-hud]').classList.contains('is-hurt')).toBe(false)
  })

  it('redondea la salud y marca el estado bajo y herido', () => {
    ui.setHud(hud({ health: 25.4 }))
    expect(q<HTMLElement>('[data-hud-health]').textContent).toBe('25')
    expect(q<HTMLElement>('[data-hud-health]').classList.contains('is-low')).toBe(true)
    expect(cssVar(q<HTMLElement>('[data-hud-health-ratio]'), '--health')).toBe('25%')

    ui.setHud(hud({ health: 0 }))
    expect(q<HTMLElement>('[data-hud]').classList.contains('is-hurt')).toBe(true)
    expect(q<HTMLElement>('[data-hud-health]').classList.contains('is-low')).toBe(false)
    expect(cssVar(q<HTMLElement>('[data-hud-health-ratio]'), '--health')).toBe('0%')
  })

  it('marca los fragmentos del cinto', () => {
    ui.setHud(hud({ fragments: 2 }))
    const slots = qa<HTMLElement>('[data-hud-fragment]')
    expect(slots).toHaveLength(3)
    expect(q<HTMLElement>('[data-hud-fragments]').textContent).toBe('2/3')
    expect(slots.map(el => el.classList.contains('is-on'))).toEqual([true, true, false])
    expect(slots.map(el => el.classList.contains('is-open'))).toEqual([false, false, true])

    ui.setHud(hud({ fragments: 0 }))
    expect(qa<HTMLElement>('[data-hud-fragment]').every(el => !el.classList.contains('is-on'))).toBe(true)
    expect(qa<HTMLElement>('[data-hud-fragment]')[0]?.classList.contains('is-open')).toBe(true)
  })

  it('escribe el resto de contadores y la placa de enemigos', () => {
    ui.setHud(hud({ coins: 41, kills: 7, puzzles: 2, crystals: 3, enemies: 5 }))
    expect(q<HTMLElement>('[data-hud-coins]').textContent).toBe('41')
    expect(q<HTMLElement>('[data-hud-kills]').textContent).toBe('7')
    expect(q<HTMLElement>('[data-hud-puzzles]').textContent).toBe('2')
    expect(q<HTMLElement>('[data-hud-crystals]').textContent).toBe('3')
    expect(q<HTMLElement>('[data-hud-enemies]').textContent).toBe('5')
    expect(q<HTMLElement>('[data-hud-enemy-plate]').hidden).toBe(false)

    ui.setHud(hud({ enemies: 0 }))
    expect(q<HTMLElement>('[data-hud-enemy-plate]').hidden).toBe(true)
  })

  it('el prompt activo ilumina la retícula', () => {
    ui.setHud(hud({ prompt: 'Palanca' }))
    expect(q<HTMLElement>('[data-hud-prompt]').textContent).toBe('Palanca')
    expect(q<HTMLElement>('[data-hud-prompt]').classList.contains('is-active')).toBe(true)
    expect(q<HTMLElement>('[data-hud-crosshair]').classList.contains('is-interact')).toBe(true)

    ui.setHud(hud({ prompt: null }))
    expect(q<HTMLElement>('[data-hud-prompt]').textContent).toBe('')
    expect(q<HTMLElement>('[data-hud-crosshair]').classList.contains('is-interact')).toBe(false)
  })

  it('sin jefe la barra se oculta; con jefe se rellena y se lee su vida', () => {
    ui.setHud(hud({ boss: null }))
    expect(q<HTMLElement>('[data-hud-boss]').hidden).toBe(true)

    ui.setHud(hud({ boss: { current: 210, max: 420 } }))
    const boss = q<HTMLElement>('[data-hud-boss]')
    expect(boss.hidden).toBe(false)
    expect(boss.classList.contains('is-low')).toBe(false)
    expect(cssVar(q<HTMLElement>('[data-hud-boss-fill]'), '--boss')).toBe('50%')
    expect(q<HTMLElement>('[data-hud-boss-value]').textContent).toBe('210')

    ui.setHud(hud({ boss: { current: 40, max: 420 } }))
    expect(q<HTMLElement>('[data-hud-boss]').classList.contains('is-low')).toBe(true)
    expect(cssVar(q<HTMLElement>('[data-hud-boss-fill]'), '--boss')).toBe('10%')
    expect(q<HTMLElement>('[data-hud-boss-value]').textContent).toBe('40')

    ui.setHud(hud({ boss: null }))
    expect(q<HTMLElement>('[data-hud-boss]').hidden).toBe(true)
  })

  it('el velo negro sigue la convención del juego: 1 tapado, 0 despejado', () => {
    // `game.ts` arranca el fundido en 1 al entrar en una sala y lo baja a 0 con el tiempo.
    ui.setHud(hud({ transition: 0.25 }))
    const fade = q<HTMLElement>('[data-hud-fade]')
    expect(Number.parseFloat(fade.style.opacity)).toBeCloseTo(0.25, 3)
    expect(fade.classList.contains('is-clear')).toBe(false)

    ui.setHud(hud({ transition: 1 }))
    expect(Number.parseFloat(fade.style.opacity)).toBeCloseTo(1, 3)
    expect(fade.classList.contains('is-clear')).toBe(false)

    ui.setHud(hud({ transition: 0 }))
    expect(Number.parseFloat(fade.style.opacity)).toBeCloseTo(0, 3)
    expect(fade.classList.contains('is-clear')).toBe(true)
  })

  it('setHint deja o quita la pista larga', () => {
    ui.setHint('Observa el orden de las runas y repítelo.')
    expect(q<HTMLElement>('[data-hud-hint]').textContent).toBe('Observa el orden de las runas y repítelo.')
    expect(q<HTMLElement>('[data-hud-hint]').classList.contains('is-active')).toBe(true)
    ui.setHint(null)
    expect(q<HTMLElement>('[data-hud-hint]').classList.contains('is-active')).toBe(false)
    // Con texto null no se pinta «null»: conserva el último mensaje.
    expect(q<HTMLElement>('[data-hud-hint]').textContent).toBe('Observa el orden de las runas y repítelo.')
  })

  it('setRoomTitle escribe la cartela y la muestra', () => {
    ui.setRoomTitle('Sala 5 de 12', 'Cámara de batalla')
    expect(q<HTMLElement>('[data-hud-roomcard-title]').textContent).toBe('Sala 5 de 12')
    expect(q<HTMLElement>('[data-hud-roomcard-sub]').textContent).toBe('Cámara de batalla')
    expect(q<HTMLElement>('[data-hud-roomcard]').classList.contains('is-show')).toBe(true)
  })
})

describe('ui: avisos en pantalla', () => {
  it('toast crea el aviso dentro de su caja, con su clase y su texto', () => {
    const box = q<HTMLElement>('[data-toasts]')
    expect(box.childElementCount).toBe(0)
    ui.toast('Fragmento de llave 1/3', 'good')
    expect(box.childElementCount).toBe(1)
    const first = box.firstElementChild as HTMLElement
    expect(first.classList.contains('toast')).toBe(true)
    expect(first.classList.contains('is-good')).toBe(true)
    expect(first.textContent).toBe('Fragmento de llave 1/3')

    ui.toast('La puerta no cede', 'bad')
    ui.toast('En pausa')
    const kinds = [...box.children] as HTMLElement[]
    expect(kinds.map(el => el.className)).toEqual(['toast is-good', 'toast is-bad', 'toast is-info'])
  })

  it('toast no acumula más de cuatro avisos', () => {
    const box = q<HTMLElement>('[data-toasts]')
    for (let i = 0; i < 8; i++) ui.toast(`Aviso ${i}`, 'info')
    expect(box.childElementCount).toBe(4)
    expect((box.lastElementChild as HTMLElement).textContent).toBe('Aviso 7')
  })

  it('flash enciende la capa del tipo pedido', () => {
    for (const kind of ['damage', 'pickup', 'solve'] as const) {
      const el = q<HTMLElement>(`[data-hud-flash="${kind}"]`)
      expect(el.classList.contains('is-on')).toBe(false)
      expect(() => ui.flash(kind)).not.toThrow()
      expect(el.classList.contains('is-on')).toBe(true)
    }
  })

  it('hitMarker enciende la marca de acierto de la retícula', () => {
    const el = q<HTMLElement>('[data-hud-hit]')
    expect(el.classList.contains('is-on')).toBe(false)
    expect(() => ui.hitMarker()).not.toThrow()
    expect(el.classList.contains('is-on')).toBe(true)
  })
})

describe('ui: resumen y clasificación', () => {
  it('showSummary pinta la tarjeta de victoria', () => {
    ui.showSummary(summary())
    const won = q<HTMLElement>('[data-screen="won"]')
    expect((won.querySelector('[data-sum-time]') as HTMLElement).textContent).toBe('02:34')
    expect((won.querySelector('[data-sum-coins]') as HTMLElement).textContent).toBe('9')
    expect((won.querySelector('[data-sum-kills]') as HTMLElement).textContent).toBe('4')
    expect((won.querySelector('[data-sum-puzzles]') as HTMLElement).textContent).toBe('3')
    expect((won.querySelector('[data-sum-levels]') as HTMLElement).textContent).toBe('2')
    const score = (won.querySelector('[data-sum-score]') as HTMLElement).textContent ?? ''
    expect(Number(score.replace(/\D/g, ''))).toBe(1234)
    const stars = qa<HTMLElement>('[data-sum-star]').map(el => el.classList.contains('is-on'))
    expect(stars).toEqual([true, true, false])
    // Sin marca guardada, la cabecera de récord no se muestra.
    expect(q<HTMLElement>('[data-sum-best]').hidden).toBe(true)
  })

  it('showSummary enseña la marca local cuando existe', () => {
    ui.dispose()
    mount({ bestTime: 93_000 })
    ui.showSummary(summary({ stars: 3 }))
    const best = q<HTMLElement>('[data-sum-best]')
    expect(best.hidden).toBe(false)
    expect(best.textContent).toBe(`${i18n.t('hud.time')} · 01:33`)
    expect(qa<HTMLElement>('[data-sum-star]').every(el => el.classList.contains('is-on'))).toBe(true)
  })

  it('el resumen también llega a la tarjeta de derrota', () => {
    // Victoria y derrota comparten los atributos `data-sum-*` a propósito, y `UI.set()` escribe
    // en todos los nodos de una clave: si no, la derrota se quedaría en 0 para siempre.
    ui.showSummary(summary())
    ui.setScreen('lost')
    const lost = q<HTMLElement>('[data-screen="lost"]')
    expect((lost.querySelector('[data-sum-coins]') as HTMLElement).textContent).toBe('9')
    expect((lost.querySelector('[data-sum-kills]') as HTMLElement).textContent).toBe('4')
  })

  it('showRank escribe el puesto y ofrece reintentar cuando no es clasificable', () => {
    ui.showRank(3, 128)
    const line = q<HTMLElement>('[data-rank-line]')
    expect(line.textContent).toBe(i18n.t('win.rank', { rank: 3, total: 128 }))
    expect(line.classList.contains('is-neutral')).toBe(false)
    expect(q<HTMLElement>('[data-action="retry"]').hidden).toBe(true)

    ui.showRank(undefined, undefined)
    expect(line.textContent).toBe(i18n.t('win.rankNone'))
    expect(line.classList.contains('is-neutral')).toBe(true)
    expect(q<HTMLElement>('[data-action="retry"]').hidden).toBe(false)
  })

  it('setBoard renderiza las filas y marca la del jugador', () => {
    const rows: BoardRow[] = [
      { rank: 1, name: 'Latén', value: '01:42' },
      { rank: 2, name: 'CHIRUZ', value: '02:03', you: true },
      { rank: 3, name: 'Piedra', value: '02:31' },
    ]
    ui.setBoard(rows)
    const list = q<HTMLElement>('[data-board-rows]')
    expect(list.hidden).toBe(false)
    const items = [...list.children] as HTMLElement[]
    expect(items).toHaveLength(3)
    expect(items.map(el => el.className)).toEqual(['board-row', 'board-row is-you', 'board-row'])
    expect(items[1]?.querySelector('b')?.textContent).toBe('2')
    expect(items[1]?.querySelector('span')?.textContent).toBe('CHIRUZ')
    expect(items[1]?.querySelector('em')?.textContent).toBe('02:03')
    expect(q<HTMLElement>('[data-board-title]').textContent).toBe(i18n.t('board.title'))
    expect(q<HTMLElement>('[data-board-status]').hidden).toBe(true)

    ui.setBoard(rows, 'Mejores escapadas de la semana')
    expect(q<HTMLElement>('[data-board-title]').textContent).toBe('Mejores escapadas de la semana')
  })

  it('setBoard sin filas enseña el aviso de tabla vacía', () => {
    ui.setBoard([])
    const status = q<HTMLElement>('[data-board-status]')
    expect(status.hidden).toBe(false)
    expect(status.textContent).toBe(i18n.t('board.empty'))
    expect(q<HTMLElement>('[data-board-rows]').hidden).toBe(true)
    expect(q<HTMLElement>('[data-board-rows]').childElementCount).toBe(0)
  })

  it('setBoardStatus cuenta cargando y error', () => {
    ui.setBoard([{ rank: 1, name: 'Latén', value: '01:42' }])
    ui.setBoardStatus('loading')
    const status = q<HTMLElement>('[data-board-status]')
    expect(status.hidden).toBe(false)
    expect(status.textContent).toBe(i18n.t('board.loading'))
    expect(q<HTMLElement>('[data-board-rows]').hidden).toBe(true)

    ui.setBoardStatus('error')
    expect(status.textContent).toBe(i18n.t('board.error'))

    ui.setBoardStatus('idle')
    expect(status.hidden).toBe(true)
  })
})

describe('ui: sesión y pantalla de carga', () => {
  it('setSignedIn alterna los botones de sesión y el texto de estado', () => {
    const inButtons = qa<HTMLElement>('[data-action="signin"]')
    const outButtons = qa<HTMLElement>('[data-action="signout"]')
    expect(inButtons.length).toBeGreaterThan(1)
    expect(outButtons.length).toBe(inButtons.length)

    ui.setSignedIn('Latén')
    expect(inButtons.every(el => el.hidden)).toBe(true)
    expect(outButtons.every(el => !el.hidden)).toBe(true)
    for (const el of qa<HTMLElement>('[data-online]')) {
      expect(el.textContent).toBe(i18n.t('online.signed', { name: 'Latén' }))
    }
    // El nombre también se refleja en los campos de clasificación.
    for (const input of qa<HTMLInputElement>('[data-field="name"]')) {
      expect(input.value).toBe('Latén')
    }

    ui.setSignedIn(null)
    expect(inButtons.every(el => !el.hidden)).toBe(true)
    expect(outButtons.every(el => el.hidden)).toBe(true)
    expect(qa<HTMLElement>('[data-online]')[0]?.textContent).toBe(i18n.t('online.out'))
  })

  it('showOnlineError pinta el fallo y lanza un aviso', () => {
    expect(() => ui.showOnlineError()).not.toThrow()
    expect(qa<HTMLElement>('[data-online]')[0]?.textContent).toBe(i18n.t('online.error'))
    const box = q<HTMLElement>('[data-toasts]')
    const last = box.lastElementChild as HTMLElement
    expect(last.textContent).toBe(i18n.t('online.error'))
    expect(last.classList.contains('is-bad')).toBe(true)
  })

  it('setLoading mueve la barra y el texto de #boot', () => {
    const boot = q<HTMLElement>('#boot')
    const bar = q<HTMLElement>('#boot-bar')
    const label = q<HTMLElement>('#boot-label')
    // El constructor ya deja la etiqueta traducida.
    expect(label.textContent).toBe(i18n.t('load.loading'))

    ui.setLoading(0.5, 'tallando')
    expect(bar.style.width).toBe('50%')
    expect(label.textContent).toBe('tallando')
    expect(boot.classList.contains('is-done')).toBe(false)

    ui.setLoading(0, 'cero')
    expect(bar.style.width).toBe('0%')

    ui.setLoading(1, 'listo')
    expect(bar.style.width).toBe('100%')
    expect(boot.classList.contains('is-done')).toBe(true)
  })

  it('hideLoading termina la pantalla de carga', async () => {
    const boot = q<HTMLElement>('#boot')
    ui.setLoading(0.2, 'aún cargando')
    ui.hideLoading()
    expect(boot.classList.contains('is-done')).toBe(true)
    // El `hidden` llega con un retardo para dejar acabar la transición.
    await vi.waitFor(() => expect(boot.hidden).toBe(true))
  })

  it('setTouchEnabled marca táctil en html, en el root y en la capa', () => {
    expect(q<HTMLElement>('[data-touch-layer]').getAttribute('aria-hidden')).toBe('true')
    ui.setTouchEnabled(true)
    expect(document.documentElement.classList.contains('is-touch')).toBe(true)
    expect(root.classList.contains('is-touch')).toBe(true)
    expect(q<HTMLElement>('[data-touch-layer]').getAttribute('aria-hidden')).toBe('false')
    ui.setTouchEnabled(false)
    expect(document.documentElement.classList.contains('is-touch')).toBe(false)
    expect(q<HTMLElement>('[data-touch-layer]').getAttribute('aria-hidden')).toBe('true')
  })
})

describe('ui: ajustes', () => {
  it('el constructor refleja el guardado en los controles', () => {
    ui.dispose()
    mount({ quality: 'medium', musicVolume: 0.4, sfxVolume: 0.25, muted: true, sensitivity: 1.5, invertY: true, reducedMotion: true, playerName: 'Latén' })

    expect(q<HTMLElement>('[data-quality="medium"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLElement>('[data-quality="high"]').getAttribute('aria-pressed')).toBe('false')
    expect(q<HTMLInputElement>('[data-range="music"]').value).toBe('40')
    expect(q<HTMLElement>('[data-out="music"]').textContent).toBe('40')
    expect(q<HTMLInputElement>('[data-range="sfx"]').value).toBe('25')
    expect(q<HTMLInputElement>('[data-range="sensitivity"]').value).toBe('150')
    expect(q<HTMLElement>('[data-toggle="muted"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLElement>('[data-toggle="invertY"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLElement>('[data-toggle="reducedMotion"]').getAttribute('aria-pressed')).toBe('true')
    expect(document.documentElement.classList.contains('no-motion')).toBe(true)
    for (const input of qa<HTMLInputElement>('[data-field="name"]')) expect(input.value).toBe('Latén')
  })

  it('pulsar la calidad avisa al juego y pinta el segmento', () => {
    q<HTMLElement>('[data-quality="low"]').click()
    expect(actions.onQuality).toHaveBeenCalledWith('low')
    expect(q<HTMLElement>('[data-quality="low"]').getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLElement>('[data-quality="medium"]').getAttribute('aria-pressed')).toBe('false')
  })

  it('los deslizadores normalizan los volúmenes a 0..1', () => {
    const music = q<HTMLInputElement>('[data-range="music"]')
    music.value = '20'
    music.dispatchEvent(new Event('input', { bubbles: true }))
    expect(q<HTMLElement>('[data-out="music"]').textContent).toBe('20')
    // El deslizador va en 0..100 y se divide entre 100: así `parseSave` ya no recorta la música
    // a 1 (100 %) al recargar. `sfx` viene del guardado en 0.85 → deslizador 85 → de vuelta 0.85.
    expect(actions.onVolumes).toHaveBeenCalledWith(0.2, 0.85, false)

    const sfx = q<HTMLInputElement>('[data-range="sfx"]')
    sfx.value = '25'
    sfx.dispatchEvent(new Event('input', { bubbles: true }))
    expect(actions.onVolumes.mock.calls.at(-1)?.[1]).toBe(0.25)
    expect(actions.onVolumes.mock.calls.at(-1)?.[0]).toBe(0.2)
  })

  it('la sensibilidad sí se normaliza a 0.25..3', () => {
    const sens = q<HTMLInputElement>('[data-range="sensitivity"]')
    sens.value = '150'
    sens.dispatchEvent(new Event('input', { bubbles: true }))
    expect(actions.onSensitivity).toHaveBeenCalledWith(1.5, false)
    sens.value = '25'
    sens.dispatchEvent(new Event('input', { bubbles: true }))
    expect(actions.onSensitivity).toHaveBeenCalledWith(0.25, false)
  })

  it('los conmutadores avisan de mute, invertir y movimiento reducido', () => {
    q<HTMLElement>('[data-toggle="muted"]').click()
    expect(q<HTMLElement>('[data-toggle="muted"]').getAttribute('aria-pressed')).toBe('true')
    expect(actions.onVolumes.mock.calls.at(-1)?.[2]).toBe(true)

    q<HTMLElement>('[data-toggle="invertY"]').click()
    expect(actions.onSensitivity.mock.calls.at(-1)?.[1]).toBe(true)

    q<HTMLElement>('[data-toggle="reducedMotion"]').click()
    expect(actions.onReducedMotion).toHaveBeenCalledWith(true)
    expect(document.documentElement.classList.contains('no-motion')).toBe(true)
  })

  it('escribir el nombre lo recorta y lo envía; vacío no se envía', () => {
    const name = q<HTMLInputElement>('[data-field="name"]')
    name.value = '  Latén  '
    name.dispatchEvent(new Event('change', { bubbles: true }))
    expect(actions.onSaveName).toHaveBeenCalledWith('Latén')
    for (const input of qa<HTMLInputElement>('[data-field="name"]')) expect(input.value).toBe('Latén')

    name.value = 'CHIRUZCHIRUZCHIRUZCHIRUZCHIRUZ'
    name.dispatchEvent(new Event('change', { bubbles: true }))
    expect(actions.onSaveName.mock.calls.at(-1)?.[0]).toHaveLength(16)

    name.value = '   '
    name.dispatchEvent(new Event('change', { bubbles: true }))
    expect(actions.onSaveName).toHaveBeenCalledTimes(2)

    // El botón de guardar nombre hace la misma ruta desde el campo en foco.
    name.value = 'Piedra'
    q<HTMLElement>('[data-action="save-name"]').click()
    expect(actions.onSaveName).toHaveBeenCalledTimes(3)
    expect(actions.onSaveName.mock.calls.at(-1)?.[0]).toBe('Piedra')
  })

  it('la interfaz no escribe el guardado por su cuenta: solo informa', () => {
    const before = store.dump()[SAVE_KEY]
    q<HTMLElement>('[data-quality="low"]').click()
    q<HTMLInputElement>('[data-range="music"]').dispatchEvent(new Event('input', { bubbles: true }))
    expect(store.dump()[SAVE_KEY]).toBe(before)
    expect(save.data.quality).toBe('high')
  })
})

describe('ui: interacciones', () => {
  it('Jugar y Continuar llaman a sus acciones', () => {
    q<HTMLElement>('[data-action="play"]').click()
    expect(actions.onPlay).toHaveBeenCalledTimes(1)
    expect(actions.onContinue).not.toHaveBeenCalled()

    ui.setContinueVisible(true)
    q<HTMLElement>('[data-action="continue"]').click()
    expect(actions.onContinue).toHaveBeenCalledTimes(1)
  })

  it('reiniciar, desde la pausa y desde el resultado, vuelve a la partida', () => {
    q<HTMLElement>('[data-action="restart"]').click()
    expect(actions.onRestart).toHaveBeenCalledTimes(1)
    // Reiniciar cierra el panel que estuviera abierto.
    ui.openPanel('settings')
    q<HTMLElement>('[data-action="restart"]').click()
    expect(ui.panel).toBe('none')
    expect(actions.onRestart).toHaveBeenCalledTimes(2)

    ui.setScreen('won')
    q<HTMLElement>('[data-screen="won"] [data-action="again"]').click()
    expect(actions.onRestart).toHaveBeenCalledTimes(3)
  })

  it('los botones de menú abren su panel y avisan al juego', () => {
    q<HTMLElement>('[data-screen="title"] [data-action="leaderboard"]').click()
    expect(ui.panel).toBe('board')
    expect(actions.onOpenLeaderboard).toHaveBeenCalledTimes(1)

    q<HTMLElement>('[data-screen="title"] [data-action="settings"]').click()
    expect(ui.panel).toBe('settings')
    expect(actions.onOpenSettings).toHaveBeenCalledTimes(1)

    q<HTMLElement>('[data-action="close-settings"]').click()
    expect(ui.panel).toBe('none')
    q<HTMLElement>('[data-action="leaderboard"]').click()
    q<HTMLElement>('[data-action="close-board"]').click()
    expect(ui.panel).toBe('none')
  })

  it('seguir, salir y reintentar el envío llegan al juego', () => {
    ui.openPanel('settings')
    q<HTMLElement>('[data-action="resume"]').click()
    expect(actions.onResume).toHaveBeenCalledTimes(1)
    expect(ui.panel).toBe('none')

    q<HTMLElement>('[data-action="quit"]').click()
    expect(actions.onQuit).toHaveBeenCalledTimes(1)

    ui.showRank(undefined, undefined)
    q<HTMLElement>('[data-action="retry"]').click()
    expect(actions.onRetryRank).toHaveBeenCalledTimes(1)
  })

  it('iniciar y cerrar sesión se reenvían tal cual', () => {
    q<HTMLElement>('[data-action="signin"]').click()
    expect(actions.onSignIn).toHaveBeenCalledTimes(1)
    q<HTMLElement>('[data-action="signout"]').click()
    expect(actions.onSignOut).toHaveBeenCalledTimes(1)
  })

  it('el botón de pausa del HUD avisa al juego con el evento de siempre', () => {
    const onPause = vi.fn()
    window.addEventListener('game:pause', onPause)
    ui.setScreen('playing')
    q<HTMLElement>('[data-action="pause"]').click()
    window.removeEventListener('game:pause', onPause)
    expect(onPause).toHaveBeenCalledTimes(1)
  })

  it('un clic fuera de un data-action no invoca nada', () => {
    q<HTMLElement>('.tagline').click()
    expect(actions.onPlay).not.toHaveBeenCalled()
    expect(actions.onQuit).not.toHaveBeenCalled()
  })
})

describe('ui: dispose', () => {
  it('deja el contenedor sin nodos del juego y sin efectos en el documento', () => {
    ui.setScreen('playing')
    ui.setHud(hud())
    ui.toast('Aviso pendiente', 'info')
    ui.setTouchEnabled(true)
    q<HTMLElement>('[data-toggle="reducedMotion"]').click()
    expect(document.documentElement.classList.contains('no-motion')).toBe(true)

    ui.dispose()

    expect(root.childElementCount).toBe(0)
    expect(root.hasChildNodes()).toBe(false)
    expect(root.hasAttribute('data-ui')).toBe(false)
    expect(qa<HTMLElement>('[data-screen]').length).toBe(0)
    expect(document.querySelector('.logo-text')).toBeNull()
    expect(document.querySelector('[data-hud]')).toBeNull()
    expect(document.documentElement.classList.contains('is-touch')).toBe(false)
    expect(document.documentElement.classList.contains('no-motion')).toBe(false)

    // Ni los clics ni el teclado siguen llegando después de desmontar.
    root.innerHTML = '<button type="button" data-action="play">ir</button>'
    q<HTMLElement>('button[data-action="play"]').click()
    expect(actions.onPlay).not.toHaveBeenCalled()
    ui.openPanel('settings')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(ui.panel).toBe('settings')
  })
})
