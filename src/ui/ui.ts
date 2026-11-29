/**
 * UI de CHIRUZ: título, HUD de mazmorra, pausa, victoria, derrota, panel de ajustes y tabla de
 * clasificación, todo en DOM por encima del lienzo.
 *
 * Dos reglas de oro para quien integre:
 *  - Todo texto visible sale de `i18n.t()`; no hay ni una cadena literal en este archivo.
 *  - El HUD se construye una sola vez y se actualiza por texto/atributos: nada de `innerHTML`
 *    dentro del bucle de juego.
 *
 * No importa three.js ni toca la red: `main.ts` empuja los datos con `setBoard()`, `setSignedIn()`
 * y `showRank()`.
 */
import type { I18n } from '../engine/i18n'
import type { Quality, SaveStore } from '../engine/save'
import type { VersusHudState } from '../game/versusArena'
import { techniqueDefinition } from '../game/versusTechniques'

export type Screen = 'title' | 'playing' | 'paused' | 'won' | 'lost' | 'versus-lobby' | 'versus' | 'versus-result'
export type PanelName = 'none' | 'settings' | 'board'
export type FlashKind = 'damage' | 'pickup' | 'solve'
export type ToastKind = 'info' | 'good' | 'bad'
export type BoardStatus = 'idle' | 'loading' | 'error' | 'ok'

export type HudState = {
  health: number
  maxHealth: number
  stamina?: number
  maxStamina?: number
  fragments: number
  fragmentsNeeded: number
  crystals: number
  coins: number
  kills: number
  puzzles: number
  level: number
  levelName: string
  room: number
  rooms: number
  enemies: number
  time: string
  objective: string
  prompt: string | null
  boss: { current: number; max: number } | null
  /** 0..1 de velo negro al cambiar de sala: 1 = tapada, 0 = vista despejada. */
  transition: number
}

export type RunSummary = {
  time: string
  score: number
  stars: number
  coins: number
  kills: number
  puzzles: number
  levels: number
}

export type BoardRow = { rank: number; name: string; value: string; you?: boolean }

export type UIActions = {
  onPlay(): void
  onVersus(): void
  onCreateVersus(): void
  onJoinVersus(room: string): void
  onRematchVersus(): void
  onContinue(): void
  onOpenLeaderboard(): void
  onOpenSettings(): void
  onResume(): void
  onRestart(): void
  onQuit(): void
  onRetryRank(): void
  onSignIn(): void
  onSignOut(): void
  onSaveName(name: string): void
  onQuality(q: 'low' | 'medium' | 'high'): void
  onVolumes(music: number, sfx: number, muted: boolean): void
  onSensitivity(v: number, invertY: boolean): void
  onReducedMotion(b: boolean): void
  onCheckUpdate(): void
}

/** Valores de `data-action`: los que reenvían a `UIActions` y los que resuelve la propia UI. */
type ActionName =
  | 'play'
  | 'continue'
  | 'leaderboard'
  | 'settings'
  | 'resume'
  | 'restart'
  | 'again'
  | 'quit'
  | 'retry'
  | 'signin'
  | 'signout'
  | 'save-name'
  | 'close-settings'
  | 'close-board'
  | 'pause'
  | 'versus'
  | 'versus-create'
  | 'versus-join'
  | 'versus-rematch'
  | 'versus-back'
  | 'fullscreen'
  | 'check-update'

const ICON = {
  fragment:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M12 2 19 9 12 22 5 9Z"/><path d="M12 6.5 15.5 10 12 17 8.5 10Z" fill="rgba(0,0,0,.3)"/></svg>',
  coin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="currentColor"/><path d="M12 6.5a5.5 5.5 0 0 1 0 11a2.6 2.6 0 0 1 0-5.2a2.6 2.6 0 0 0 0-5.2Z" fill="rgba(0,0,0,.35)"/></svg>',
  skull:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c4.6 0 7.6 3 7.6 7.4 0 2.7-1.1 4-2.2 4.9l-.4 2.9a2 2 0 0 1-2 1.8h-6a2 2 0 0 1-2-1.8l-.4-2.9C3.5 13.4 2.4 12.1 2.4 9.4 2.4 5 5.4 2 12 2Z" fill="currentColor"/><circle cx="8.6" cy="10" r="2.2" fill="rgba(0,0,0,.55)"/><circle cx="15.4" cy="10" r="2.2" fill="rgba(0,0,0,.55)"/><path d="M10.6 19h2.8v2.6h-2.8Zm-3.2 0h2.2v2.2H7.4Zm6.8 0h2.2v2.2h-2.2Z" fill="currentColor"/></svg>',
  rune: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8 21 7v10L12 22.2 3 17V7Z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.4V17M8 9.2l8 4.4" stroke="currentColor" stroke-width="2"/></svg>',
  crystal:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 18 9.6 12 22 6 9.6Z" fill="currentColor"/><path d="M12 2v20l6-12.4Z" fill="rgba(255,255,255,.28)"/></svg>',
  heart:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21S3.4 15.4 3.4 9.6A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.6 2.6C20.6 15.4 12 21 12 21Z" fill="currentColor"/></svg>',
  sword:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.6 3.4 9.8 14.2l-2.4-2.4L3 16.2l4.8 4.8 4.4-4.4-2.4-2.4 7.8-7.8Z" fill="currentColor"/></svg>',
  dash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 3 21 12l-7.5 9-3.2-2.4L13 13.6H3.4V10.4H13L10.3 5.4Z" fill="currentColor"/></svg>',
  jump: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 19 10h-4v5h-6v-5H5Z" fill="currentColor"/><path d="M5 18.5h14V21.5H5Z" fill="currentColor" opacity=".7"/></svg>',
  hand: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 12.4V5.2a1.6 1.6 0 0 1 3.2 0v5.4l1-1.2a1.7 1.7 0 0 1 2.9 1.6l.6-1a1.7 1.7 0 0 1 3 1.3v2.5c0 3.4-2.4 6.2-6 6.2-3.8 0-6.3-2.1-7.6-5.1L5 16a1.7 1.7 0 0 1 2.9-1.7Z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="4" width="4.6" height="16" rx="1" fill="currentColor"/><rect x="13.9" y="4" width="4.6" height="16" rx="1" fill="currentColor"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm0 5.9a2.1 2.1 0 1 1 0-4.2 2.1 2.1 0 0 1 0 4.2Z" fill="currentColor"/><path d="M10.2 2.4h3.6l.5 2.5 2.3 1 2-1.6 2.5 2.5-1.6 2 1 2.3 2.5.5v3.6l-2.5.5-1 2.3 1.6 2-2.5 2.5-2-1.6-2.3 1-.5 2.5h-3.6l-.5-2.5-2.3-1-2 1.6L2.4 19l1.6-2-1-2.3-2.5-.5V10.6l2.5-.5 1-2.3-1.6-2 2.5-2.5 2 1.6 2.3-1Z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  board: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.6 20V9.5h4.6V20Zm7.7 0V4h4.6v16Zm7.7 0v-8h4.6v8Z" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13.6 9.4 19 20 6.6l-2.2-2.2-8.4 9-3-2.8Z" fill="currentColor"/></svg>',
}

const numberFormat = new Intl.NumberFormat('es-ES')
const pct = (v: number): string => `${Math.round(clamp(v, 0, 1) * 100)}%`
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

/** `mm:ss` a partir de milisegundos (solo para la marca local del guardado). */
function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const mm = Math.floor(total / 60)
  const ss = total % 60
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}

export class UI {
  /** Pantalla actual; `main.ts` la lee para decidir si Esc debe reanudar. */
  screen: Screen = 'title'
  /** Panel superpuesto abierto desde la pantalla actual. */
  panel: PanelName = 'none'

  private readonly els: HTMLCollectionOf<Element>
  private readonly cache = new Map<string, string>()
  private readonly timers = new Set<number>()
  private readonly toasts: HTMLElement[] = []
  private touchEnabled = false
  private boardStatus: BoardStatus = 'idle'
  /** Campo de nombre en el que escribe el jugador (hay dos: ajustes y victoria). */
  private nameField: HTMLInputElement | null = null

  constructor(
    private readonly root: HTMLElement,
    private readonly i18n: I18n,
    private readonly save: SaveStore,
    private readonly actions: UIActions,
  ) {
    this.root.innerHTML = this.template()
    this.root.setAttribute('data-ui', '')
    this.els = this.root.getElementsByTagName('*')
    this.translate()
    this.bind()
    this.syncSettings()
    this.setContinueVisible(Boolean(this.save.data.progress))
    // La pantalla de carga vive en index.html: se traduce aquí para no duplicar literales.
    const bootLabel = document.getElementById('boot-label')
    if (bootLabel) bootLabel.textContent = this.t('load.loading')
    this.setScreen('title')
  }

  // ─── pantallas ───────────────────────────────────────────────────────────

  setScreen(s: Screen): void {
    this.screen = s
    for (const el of this.qa('[data-screen]')) {
      // El HUD forma parte de la partida: sigue visible debajo del menú de pausa.
      const on = el.dataset.screen === s || (el.hasAttribute('data-hud') && s === 'paused')
      el.classList.toggle('is-active', on)
      el.setAttribute('aria-hidden', String(!on))
    }
    this.root.dataset.activeScreen = s
    this.show('[data-fps]', s === 'playing' || s === 'versus')
    const layer = this.touchLayer()
    if (layer) {
      layer.classList.toggle('is-live', s === 'playing')
      layer.setAttribute('aria-hidden', String(!this.touchEnabled && !this.coarse))
    }
    if (s !== 'playing') this.setHint(null)
    // Las tarjetas de pausa/victoria/derrota van centradas: los avisos pendientes las taparían.
    if (s !== 'playing') this.clearToasts()
    if (s === 'title') this.renderBest()
    this.focusFirst(s)
  }

  /** El botón "Continuar" solo se ve si hay partida guardada (lo llama `main.ts`). */
  setContinueVisible(b: boolean): void {
    const btn = this.q<HTMLElement>('[data-action="continue"]')
    if (btn) btn.hidden = !b
  }

  /** Abre un panel por encima de la pantalla actual (extra para `main.ts`). */
  openPanel(p: PanelName): void {
    if (p === 'settings') this.syncSettings()
    if (p === 'board' && this.boardStatus === 'idle') this.setBoardStatus('loading')
    this.panel = p
    for (const el of this.qa('[data-panel]')) {
      const on = el.dataset.panel === p
      el.classList.toggle('is-active', on)
      el.setAttribute('aria-hidden', String(!on))
    }
    if (p !== 'none') {
      requestAnimationFrame(() => {
        const head = this.q<HTMLElement>(`[data-panel="${p}"] .modal-title`)
        head?.focus?.()
      })
    }
  }

  closePanel(): void {
    this.openPanel('none')
  }

  // ─── HUD ─────────────────────────────────────────────────────────────────

  /** Actualiza el indicador de rendimiento sin forzar repintados innecesarios. */
  setFps(fps: number | null): void {
    const el = this.q<HTMLElement>('[data-fps]')
    if (!el) return
    if (fps === null || !Number.isFinite(fps) || fps <= 0) {
      el.hidden = true
      return
    }
    const value = Math.max(1, Math.round(fps))
    const text = `${value} FPS`
    if (el.textContent !== text) el.textContent = text
    el.hidden = false
  }

  setHud(s: HudState): void {
    const ratio = clamp(s.health / Math.max(1, s.maxHealth), 0, 1)
    this.set('hud-health', String(Math.max(0, Math.round(s.health))))
    this.style('[data-hud-health-ratio]', '--health', pct(ratio))
    if (s.stamina !== undefined && s.maxStamina !== undefined) {
      this.style('[data-hud-stamina-ratio]', '--stamina', pct(s.stamina / Math.max(1, s.maxStamina)))
      this.set('hud-stamina', String(Math.max(0, Math.round(s.stamina))))
    }
    this.toggle('[data-hud-health]', 'is-low', s.health > 0 && ratio <= 0.3)
    this.toggle('[data-hud]', 'is-hurt', s.health <= 0)

    this.set('hud-fragments', `${s.fragments}/${s.fragmentsNeeded}`)
    for (const [i, slot] of this.qa('[data-hud-fragment]').entries()) {
      slot.classList.toggle('is-on', i < s.fragments)
      slot.classList.toggle('is-open', i === s.fragments)
    }

    this.set('hud-time', s.time)
    this.set('hud-level', s.levelName)
    this.set('hud-room', `${s.room}/${s.rooms}`)
    this.set('hud-coins', String(s.coins))
    this.set('hud-kills', String(s.kills))
    this.set('hud-puzzles', String(s.puzzles))
    this.set('hud-crystals', String(s.crystals))
    this.set('hud-enemies', String(s.enemies))
    this.show('[data-hud-enemy-plate]', s.enemies > 0)
    if (this.set('hud-objective', s.objective)) this.pulse('[data-hud-objective]')

    const prompt = s.prompt ?? ''
    this.set('hud-prompt', prompt)
    this.toggle('[data-hud-prompt]', 'is-active', prompt !== '')
    this.toggle('[data-hud-crosshair]', 'is-interact', prompt !== '')

    if (s.boss) {
      const bossRatio = clamp(s.boss.current / Math.max(1, s.boss.max), 0, 1)
      this.show('[data-hud-boss]', true)
      this.style('[data-hud-boss-fill]', '--boss', pct(bossRatio))
      this.set('hud-boss-value', String(Math.max(0, Math.round(s.boss.current))))
      this.toggle('[data-hud-boss]', 'is-low', bossRatio <= 0.25)
    } else this.show('[data-hud-boss]', false)

    const fade = clamp(s.transition, 0, 1)
    this.style('[data-hud-fade]', 'opacity', fade.toFixed(3))
    this.toggle('[data-hud-fade]', 'is-clear', fade <= 0.002)
  }

  /** Pista larga del puzle activo, en el pie de pantalla. */
  setVersusStatus(text: string, kind: 'info' | 'bad' = 'info'): void {
    const el = this.q<HTMLElement>('[data-versus-status]')
    if (el) { el.textContent = text; el.dataset.kind = kind }
  }

  setVersusHud(s: VersusHudState): void {
    this.set('versus-room', s.room || '—')
    this.set('versus-phase', s.objective)
    this.set('versus-round', `${s.round}`)
    this.set('versus-my-health', `${Math.max(0, Math.round(s.myHealth))}`)
    this.set('versus-enemy-health', `${Math.max(0, Math.round(s.enemyHealth))}`)
    this.set('versus-score', `${s.myWins} — ${s.enemyWins}`)
    this.set('versus-weapon', s.myWeapon ?? 'sin arma')
    this.set('versus-connection', s.connection)
    this.set('versus-stamina', `${Math.max(0, Math.round(s.stamina))}`)
    this.style('[data-versus-stamina-bar]', '--stamina', pct(s.stamina / Math.max(1, s.maxStamina)))
    this.style('[data-versus-my-health-bar]', '--health', pct(s.myHealth / Math.max(1, s.myMaxHealth)))
    this.style('[data-versus-enemy-health-bar]', '--health', pct(s.enemyHealth / Math.max(1, s.enemyMaxHealth)))
    this.set('versus-style', s.style ? this.t(s.style === 'limitless' ? 'versus.styleLimitless' : 'versus.styleShrine') : this.t('versus.roulettePending'))
    for (const [i, slot] of this.qa<HTMLElement>('[data-versus-technique]').entries()) {
      const ability = s.techniques[i]
      const name = slot.querySelector<HTMLElement>('[data-versus-technique-name]')
      const cooldown = slot.querySelector<HTMLElement>('[data-versus-technique-cooldown]')
      const key = slot.querySelector<HTMLElement>('[data-versus-technique-key]')
      if (!ability) { slot.hidden = true; continue }
      const definition = techniqueDefinition(ability.id)
      slot.hidden = false
      if (name) name.textContent = this.t(`versus.technique.${ability.id}`)
      if (cooldown) cooldown.textContent = ability.cooldownMs > 0 ? `${(ability.cooldownMs / 1000).toFixed(1)} s` : this.t(`versus.techniqueShort.${ability.id}`)
      if (key) key.textContent = String(i + 1)
      slot.classList.toggle('is-cooling', ability.cooldownMs > 0)
      slot.style.setProperty('--technique-color', definition.color)
    }
  }

  setVersusResult(result: 'win' | 'lose' | 'draw'): void {
    const el = this.q<HTMLElement>('[data-versus-result]')
    if (el) el.textContent = this.t(`versus.${result}`)
  }

  setHint(text: string | null): void {
    const el = this.q<HTMLElement>('[data-hud-hint]')
    if (!el) return
    if (text) el.textContent = text
    el.classList.toggle('is-active', Boolean(text))
  }

  /** Cartela de entrada a sala: título grande + subtítulo. */
  setRoomTitle(title: string, subtitle: string): void {
    const card = this.q<HTMLElement>('[data-hud-roomcard]')
    if (!card) return
    const first = this.q<HTMLElement>('[data-hud-roomcard-title]')
    const second = this.q<HTMLElement>('[data-hud-roomcard-sub]')
    if (first) first.textContent = title
    if (second) second.textContent = subtitle
    card.classList.remove('is-show')
    void card.offsetWidth
    card.classList.add('is-show')
    this.later(this.save.data.reducedMotion ? 1500 : 2800, () => card.classList.remove('is-show'))
  }

  toast(text: string, kind: ToastKind = 'info'): void {
    const box = this.q<HTMLElement>('[data-toasts]')
    if (!box) return
    const el = document.createElement('div')
    el.className = `toast is-${kind}`
    el.textContent = text
    box.append(el)
    this.toasts.push(el)
    while (this.toasts.length > 4) this.dropToast(this.toasts.shift())
    this.later(4200, () => {
      el.classList.add('is-out')
      this.later(420, () => this.dropToast(el))
    })
  }

  flash(kind: FlashKind): void {
    const el = this.q<HTMLElement>(`[data-hud-flash="${kind}"]`)
    if (!el) return
    el.classList.remove('is-on')
    void el.offsetWidth
    el.classList.add('is-on')
    const ms = this.save.data.reducedMotion ? 220 : kind === 'damage' ? 620 : kind === 'pickup' ? 480 : 780
    this.later(ms, () => el.classList.remove('is-on'))
  }

  hitMarker(): void {
    const el = this.q<HTMLElement>('[data-hud-hit]')
    if (!el) return
    el.classList.remove('is-on')
    void el.offsetWidth
    el.classList.add('is-on')
    this.later(260, () => el.classList.remove('is-on'))
  }

  // ─── resultados y clasificación ──────────────────────────────────────────

  showSummary(s: RunSummary): void {
    this.set('sum-time', s.time)
    this.set('sum-score', numberFormat.format(Math.round(s.score)))
    this.set('sum-coins', String(s.coins))
    this.set('sum-kills', String(s.kills))
    this.set('sum-puzzles', String(s.puzzles))
    this.set('sum-levels', String(s.levels))
    for (const [i, star] of this.qa('[data-sum-star]').entries()) {
      star.classList.toggle('is-on', i < clamp(s.stars, 0, 3))
      star.style.setProperty('--delay', `${(0.1 + i * 0.18).toFixed(2)}s`)
    }
    const best = this.save.data.bestTime
    const flag = this.q<HTMLElement>('[data-sum-best]')
    if (flag) {
      const shown = best > 0 ? `${this.t('hud.time')} · ${clock(best)}` : ''
      flag.hidden = shown === ''
      flag.textContent = shown
    }
  }

  /** Sin `rank` = puntuación no clasificada; entonces se ofrece reintentar el envío. */
  showRank(rank?: number, total?: number): void {
    const line = this.q<HTMLElement>('[data-rank-line]')
    if (line) {
      line.textContent = rank === undefined ? this.t('win.rankNone') : this.t('win.rank', { rank, total: total ?? 0 })
      line.classList.toggle('is-neutral', rank === undefined)
    }
    this.show('[data-action="retry"]', rank === undefined)
  }

  setBoard(rows: BoardRow[], title?: string): void {
    this.boardStatus = 'ok'
    const heading = this.q<HTMLElement>('[data-board-title]')
    if (heading) heading.textContent = title ?? this.t('board.title')
    const status = this.q<HTMLElement>('[data-board-status]')
    if (status) status.hidden = true
    const list = this.q<HTMLElement>('[data-board-rows]')
    if (!list) return
    list.replaceChildren()
    if (rows.length === 0) {
      this.boardStatus = 'idle'
      if (status) {
        status.hidden = false
        status.textContent = this.t('board.empty')
      }
    }
    for (const row of rows) {
      const li = document.createElement('li')
      li.className = 'board-row'
      if (row.you) li.classList.add('is-you')
      const rank = document.createElement('b')
      rank.textContent = String(row.rank)
      const name = document.createElement('span')
      name.textContent = row.name
      const value = document.createElement('em')
      value.textContent = row.value
      li.append(rank, name, value)
      list.append(li)
    }
    list.hidden = rows.length === 0
  }

  /** Cargando / error de la tabla (extra: lo usa `main.ts` mientras consulta el servidor). */
  setBoardStatus(state: Exclude<BoardStatus, 'ok'>): void {
    this.boardStatus = state
    const status = this.q<HTMLElement>('[data-board-status]')
    if (status) {
      status.hidden = state === 'idle'
      status.textContent = state === 'error' ? this.t('board.error') : this.t('board.loading')
    }
    const list = this.q<HTMLElement>('[data-board-rows]')
    if (list && state !== 'idle') list.hidden = true
  }

  setSignedIn(name: string | null): void {
    const text = name ? this.t('online.signed', { name }) : this.t('online.out')
    for (const el of this.qa('[data-online]')) el.textContent = text
    for (const el of this.qa('[data-action="signin"]')) el.hidden = Boolean(name)
    for (const el of this.qa('[data-action="signout"]')) el.hidden = !name
    if (name) {
      for (const input of this.qa<HTMLInputElement>('[data-field="name"]')) {
        if (!input.matches(':focus')) input.value = name
      }
    }
  }

  /** Aviso de sesión fallida (extra: `main.ts` no necesita tocar el DOM). */
  showOnlineError(): void {
    for (const el of this.qa('[data-online]')) el.textContent = this.t('online.error')
    this.toast(this.t('online.error'), 'bad')
  }

  // ─── carga ───────────────────────────────────────────────────────────────

  setLoading(progress: number, label: string): void {
    const bar = document.getElementById('boot-bar')
    if (bar) bar.style.width = pct(progress)
    const text = document.getElementById('boot-label')
    if (text) text.textContent = label
    const boot = document.getElementById('boot')
    if (boot) boot.classList.toggle('is-done', progress >= 1)
  }

  hideLoading(): void {
    const boot = document.getElementById('boot')
    if (!boot) return
    boot.classList.add('is-done')
    this.later(460, () => {
      boot.hidden = true
    })
  }

  // ─── táctil y accesibilidad ──────────────────────────────────────────────

  setTouchEnabled(on: boolean): void {
    this.touchEnabled = on
    document.documentElement.classList.toggle('is-touch', on)
    this.root.classList.toggle('is-touch', on)
    const layer = this.touchLayer()
    if (layer) layer.setAttribute('aria-hidden', String(!on && !this.coarse))
  }

  /** Refleja en los controles el estado guardado (extra si `main.ts` cambia ajustes por su cuenta). */
  refreshSettings(): void {
    this.syncSettings()
  }

  setUpdateStatus(status: 'idle' | 'checking' | 'current' | 'available' | 'error', downloadUrl?: string): void {
    const button = this.q<HTMLButtonElement>('[data-action="check-update"]')
    const label = this.q<HTMLElement>('[data-update-status]')
    if (!button || !label) return
    button.disabled = status === 'checking'
    button.textContent = this.t(status === 'available' ? 'action.downloadUpdate' : 'action.checkUpdate')
    label.dataset.state = status
    label.textContent = this.t(`update.${status}`)
    if (status === 'available' && downloadUrl) {
      button.dataset.downloadUrl = downloadUrl
    } else {
      delete button.dataset.downloadUrl
    }
  }

  private readonly coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

  private touchLayer(): HTMLElement | null {
    return this.root.querySelector<HTMLElement>('[data-touch-layer]') ?? document.querySelector<HTMLElement>('[data-touch-layer]')
  }

  /** Sincroniza calidad, volúmenes, ratón y nombre con lo que hay en el guardado. */
  private syncSettings(): void {
    const d = this.save.data
    for (const el of this.qa<HTMLButtonElement>('[data-quality]')) {
      el.setAttribute('aria-pressed', String(el.dataset.quality === d.quality))
    }
    this.slider('music', Math.round(d.musicVolume * 100), d.musicVolume)
    this.slider('sfx', Math.round(d.sfxVolume * 100), d.sfxVolume)
    this.slider('sensitivity', Math.round(d.sensitivity * 100), (d.sensitivity - 0.25) / 2.75)
    this.press('[data-toggle="muted"]', d.muted)
    this.press('[data-toggle="invertY"]', d.invertY)
    this.press('[data-toggle="reducedMotion"]', d.reducedMotion)
    for (const input of this.qa<HTMLInputElement>('[data-field="name"]')) {
      if (!input.matches(':focus')) input.value = d.playerName
    }
    document.documentElement.classList.toggle('no-motion', d.reducedMotion)
    this.syncFullscreenButton()
  }

  private syncFullscreenButton(): void {
    const button = this.q<HTMLButtonElement>('[data-action="fullscreen"]')
    if (!button) return
    const supported = typeof document.documentElement.requestFullscreen === 'function'
    button.hidden = !supported
    button.textContent = this.t(document.fullscreenElement ? 'fullscreen.exit' : 'fullscreen.enter')
    button.setAttribute('aria-pressed', String(Boolean(document.fullscreenElement)))
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      this.toast(this.t('fullscreen.unsupported'), 'bad')
    }
    this.syncFullscreenButton()
  }

  private slider(name: string, value: number, fill: number): void {
    const input = this.q<HTMLInputElement>(`[data-range="${name}"]`)
    if (input) {
      input.value = String(value)
      input.style.setProperty('--fill', pct(fill))
    }
    const out = this.q<HTMLElement>(`[data-out="${name}"]`)
    if (out) out.textContent = `${value}`
  }

  private press(sel: string, on: boolean): void {
    const el = this.q<HTMLButtonElement>(sel)
    if (el) el.setAttribute('aria-pressed', String(on))
  }

  private renderBest(): void {
    const best = this.save.data.bestTime
    const out = this.q<HTMLElement>('[data-title-best]')
    if (!out) return
    out.hidden = best <= 0
    if (best > 0) out.textContent = `${this.t('win.time')} · ${clock(best)}`
  }

  // ─── eventos ─────────────────────────────────────────────────────────────

  private bind(): void {
    this.root.addEventListener('click', this.onClick)
    this.root.addEventListener('input', this.onInput)
    this.root.addEventListener('change', this.onChange)
    document.addEventListener('keydown', this.onKey, true)
    document.addEventListener('fullscreenchange', this.onFullscreenChange)
  }

  private onFullscreenChange = (): void => {
    this.syncFullscreenButton()
  }

  private onClick = (e: Event): void => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action],[data-quality],[data-toggle]')
    if (!target) return
    const a = target.dataset.action as ActionName | undefined

    if (target.dataset.quality) {
      const q = target.dataset.quality as Quality
      for (const el of this.qa('[data-quality]')) el.setAttribute('aria-pressed', String(el === target))
      this.actions.onQuality(q)
      return
    }

    if (target.dataset.toggle) {
      const on = target.getAttribute('aria-pressed') !== 'true'
      target.setAttribute('aria-pressed', String(on))
      if (target.dataset.toggle === 'muted') this.emitVolumes()
      else if (target.dataset.toggle === 'invertY') this.emitSensitivity()
      else if (target.dataset.toggle === 'reducedMotion') {
        document.documentElement.classList.toggle('no-motion', on)
        this.actions.onReducedMotion(on)
      }
      return
    }

    switch (a) {
      case 'pause':
        // El botón del HUD avisa al juego con el mismo evento que escucha `main.ts`.
        window.dispatchEvent(new CustomEvent('game:pause'))
        break
      case 'play':
        this.actions.onPlay()
        break
      case 'versus':
        this.actions.onVersus()
        break
      case 'versus-create':
        this.actions.onCreateVersus()
        break
      case 'versus-join': {
        const input = this.q<HTMLInputElement>('[data-versus-room-input]')
        this.actions.onJoinVersus(input?.value ?? '')
        break
      }
      case 'versus-rematch':
        this.actions.onRematchVersus()
        break
      case 'versus-back':
        this.actions.onQuit()
        break
      case 'continue':
        this.actions.onContinue()
        break
      case 'leaderboard':
        this.openPanel('board')
        this.actions.onOpenLeaderboard()
        break
      case 'settings':
        this.openPanel('settings')
        this.actions.onOpenSettings()
        break
      case 'fullscreen':
        void this.toggleFullscreen()
        break
      case 'check-update':
        if (target.dataset.downloadUrl) window.open(target.dataset.downloadUrl, '_blank', 'noopener,noreferrer')
        else this.actions.onCheckUpdate()
        break
      case 'close-settings':
      case 'close-board':
        this.closePanel()
        break
      case 'resume':
        this.closePanel()
        this.actions.onResume()
        break
      case 'restart':
      case 'again':
        this.closePanel()
        this.actions.onRestart()
        break
      case 'quit':
        this.closePanel()
        this.actions.onQuit()
        break
      case 'retry':
        this.actions.onRetryRank()
        break
      case 'signin':
        this.actions.onSignIn()
        break
      case 'signout':
        this.actions.onSignOut()
        break
      case 'save-name':
        this.saveName()
        break
      default:
        break
    }
  }

  private onInput = (e: Event): void => {
    const el = e.target as HTMLElement | null
    if (el && el.matches('[data-field="name"]')) {
      this.nameField = el as HTMLInputElement
      return
    }
    if (!el || !el.matches('[data-range]')) return
    const input = el as HTMLInputElement
    const min = Number.parseFloat(input.min || '0')
    const max = Number.parseFloat(input.max || '100')
    const value = Number.parseFloat(input.value || '0')
    input.style.setProperty('--fill', pct(max > min ? (value - min) / (max - min) : 0))
    const out = this.q<HTMLElement>(`[data-out="${input.dataset.range}"]`)
    if (out) out.textContent = input.value
    if (input.dataset.range === 'sensitivity') this.emitSensitivity()
    else this.emitVolumes()
  }

  private onChange = (e: Event): void => {
    const el = e.target as HTMLElement | null
    if (el && el.matches('[data-field="name"]')) {
      this.nameField = el as HTMLInputElement
      this.saveName()
    }
  }

  private onKey = (e: KeyboardEvent): void => {
    const typing = (e.target as HTMLElement | null)?.matches?.('input, textarea') === true
    if (e.key === 'Escape' && this.panel !== 'none') {
      this.closePanel()
      return
    }
    if (typing && e.key === 'Enter') this.saveName(e.target as HTMLElement)
  }

  /** Guarda el nombre escrito en la clasificación y lo refleja en todos los campos. */
  private saveName(from?: HTMLElement): void {
    const inputs = this.qa<HTMLInputElement>('[data-field="name"]')
    if (inputs.length === 0) return
    const source = inputs.find(el => el === from || el === document.activeElement || el === this.nameField) ?? inputs[0]
    const value = source.value.trim().slice(0, 16)
    for (const el of inputs) if (el !== document.activeElement) el.value = value
    if (!value) {
      source.focus()
      return
    }
    source.value = value
    this.actions.onSaveName(value)
  }

  private emitVolumes(): void {
    // El deslizador va en 0..100; `SaveData` y el motor esperan 0..1 (parseSave recorta a 1).
    this.actions.onVolumes(this.volume('music'), this.volume('sfx'), this.isOn('[data-toggle="muted"]'))
  }
  private volume(name: string): number {
    const stored = name === 'sfx' ? this.save.data.sfxVolume : this.save.data.musicVolume
    return clamp(this.range(name, stored * 100) / 100, 0, 1)
  }

  private emitSensitivity(): void {
    const raw = this.range('sensitivity', this.save.data.sensitivity * 100)
    this.actions.onSensitivity(clamp(raw / 100, 0.25, 3), this.isOn('[data-toggle="invertY"]'))
  }

  private range(name: string, fallback: number): number {
    const input = this.q<HTMLInputElement>(`[data-range="${name}"]`)
    const v = input ? Number.parseFloat(input.value || '') : Number.NaN
    return Number.isFinite(v) ? v : fallback
  }

  private isOn(sel: string): boolean {
    return this.q<HTMLElement>(sel)?.getAttribute('aria-pressed') === 'true'
  }

  // ─── utilidades de DOM ───────────────────────────────────────────────────

  private t(key: string, vars: Record<string, string | number> = {}): string {
    return this.i18n.t(key, vars)
  }

  /** Pasa las maquetas por el diccionario; duplica el texto en `data-text` para el filo metálico. */
  private translate(): void {
    for (const el of this.qa('[data-i18n]')) {
      const text = this.t(el.dataset.i18n as string)
      el.textContent = text
      if (el.dataset.text !== undefined) el.dataset.text = text
    }
    for (const el of this.qa('[data-i18n-aria]')) el.setAttribute('aria-label', this.t(el.dataset.i18nAria as string))
  }

  /** Da el foco al botón principal para que Enter y el pad funcionen de forma nativa. */
  private focusFirst(s: Screen): void {
    if (s === 'playing') {
      ;(document.activeElement as HTMLElement | null)?.blur?.()
      return
    }
    requestAnimationFrame(() => {
      const list = this.qa<HTMLElement>(`[data-screen="${s}"] [data-action]:not([hidden])`)
      const first = list.find(el => !el.matches('[data-secondary]')) ?? list[0]
      if (first) first.focus({ preventScroll: true })
      else (document.activeElement as HTMLElement | null)?.blur?.()
    })
  }

  private q<K extends keyof HTMLElementTagNameMap>(sel: K): HTMLElementTagNameMap[K] | null
  private q<T extends HTMLElement>(sel: string): T | null
  private q<T extends HTMLElement>(sel: string): T | null {
    for (const el of this.els) if (el.matches(sel)) return el as unknown as T
    return null
  }

  private qa<T extends HTMLElement>(sel: string): T[] {
    const out: T[] = []
    for (const el of this.els) if (el.matches(sel)) out.push(el as unknown as T)
    return out
  }

  /** Devuelve `true` si el texto ha cambiado (dispara el destello del objetivo). */
 private set(key: string, value: string): boolean {
    // Hay claves repetidas a propósito (victoria y derrota comparten `data-sum-*`): se escribe
    // en todos los nodos, si no la tarjeta de derrota se quedaría en 0 para siempre.
    const els = this.qa<HTMLElement>(`[data-${key}]`)
    if (els.length === 0 || this.cache.get(key) === value) return false
    this.cache.set(key, value)
    for (const el of els) el.textContent = value
    return true
  }

  private style(sel: string, prop: string, value: string): void {
    const el = this.q<HTMLElement>(sel)
    if (el) el.style.setProperty(prop, value)
  }

  private toggle(sel: string, cls: string, on: boolean): void {
    const el = this.q<HTMLElement>(sel)
    if (el) el.classList.toggle(cls, on)
  }

  private show(sel: string, on: boolean): void {
    const el = this.q<HTMLElement>(sel)
    if (el) el.hidden = !on
  }

  private pulse(sel: string): void {
    const el = this.q<HTMLElement>(sel)
    if (!el || this.save.data.reducedMotion) return
    el.classList.remove('is-pulse')
    void el.offsetWidth
    el.classList.add('is-pulse')
    this.later(760, () => el.classList.remove('is-pulse'))
  }

  private dropToast(el: HTMLElement | undefined): void {
    if (!el) return
    const i = this.toasts.indexOf(el)
    if (i >= 0) this.toasts.splice(i, 1)
    el.remove()
  }

  /** Vacía la cola de avisos (los temporizadores pendientes caen en `dropToast`, idempotente). */
  private clearToasts(): void {
    for (const el of this.toasts.splice(0, this.toasts.length)) this.dropToast(el)
  }

  private later(ms: number, fn: () => void): void {
    const id = window.setTimeout(() => {
      this.timers.delete(id)
      fn()
    }, ms)
    this.timers.add(id)
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick)
    this.root.removeEventListener('input', this.onInput)
    this.root.removeEventListener('change', this.onChange)
    document.removeEventListener('keydown', this.onKey, true)
    for (const id of this.timers) window.clearTimeout(id)
    this.timers.clear()
    this.toasts.length = 0
    this.cache.clear()
    document.documentElement.classList.remove('is-touch', 'no-motion')
    this.root.removeAttribute('data-ui')
    this.root.replaceChildren()
  }

  // ─── maqueta ─────────────────────────────────────────────────────────────

  private template(): string {
    const controls = (['controls.move', 'controls.look', 'controls.sprint', 'controls.jump', 'controls.attack', 'controls.dash', 'controls.interact'] as const)
      .map(k => `<li class="ctl"><i class="ctl-rune" aria-hidden="true"></i><span data-i18n="${k}"></span></li>`)
      .join('')

    const fragments = [0, 1, 2].map(() => `<i class="fragment" data-hud-fragment>${ICON.fragment}</i>`).join('')

    const stat = (name: string, icon: string, label: string): string =>
      `<div class="stat"><i class="stat-icon" aria-hidden="true">${icon}</i><b data-hud-${name}>0</b><small data-i18n="${label}"></small></div>`

    const row = (label: string, name: string): string =>
      `<div class="sum-row"><dt data-i18n="${label}"></dt><dd data-sum-${name}>0</dd></div>`

    return `
<div class="ui-stage">
  <div class="vignette" data-hud-vignette aria-hidden="true"></div>
  <div class="flash flash-damage" data-hud-flash="damage" aria-hidden="true"></div>
  <div class="flash flash-pickup" data-hud-flash="pickup" aria-hidden="true"></div>
  <div class="flash flash-solve" data-hud-flash="solve" aria-hidden="true"></div>
  <div class="fade" data-hud-fade aria-hidden="true"></div>
  <div class="fps-meter" data-fps hidden aria-hidden="true">— FPS</div>

  <div class="screen screen-title is-active" data-screen="title">
    <div class="stone-bg" aria-hidden="true"></div>
    <div class="rust-bg" aria-hidden="true"></div>
    <div class="dust" aria-hidden="true"></div>
    <div class="torch torch-left" aria-hidden="true"><i class="torch-glow"></i><i class="torch-flame"></i><i class="torch-iron"></i></div>
    <div class="torch torch-right" aria-hidden="true"><i class="torch-glow"></i><i class="torch-flame"></i><i class="torch-iron"></i></div>
    <div class="rune-row" aria-hidden="true"></div>
    <div class="title-grid">
      <div class="title-main">
        <div class="crest" aria-hidden="true"><i class="crest-ring"></i><i class="crest-shard"></i><i class="crest-shard b"></i><i class="crest-shard c"></i></div>
        <h1 class="logo-text" data-i18n="title.name" data-text="CHIRUZ">CHIRUZ</h1>
        <p class="tagline" data-i18n="title.tagline"></p>
        <p class="title-intro" data-i18n="title.intro"></p>
        <nav class="menu">
          <button class="btn btn-primary" type="button" data-action="play"><span class="btn-rivet" aria-hidden="true"></span><span data-i18n="action.play"></span></button>
          <button class="btn btn-versus" type="button" data-action="versus"><span class="btn-rivet" aria-hidden="true"></span><span data-i18n="action.versus"></span></button>
          <button class="btn" type="button" data-action="continue"><span class="btn-rivet" aria-hidden="true"></span><span data-i18n="action.continue"></span></button>
          <button class="btn" type="button" data-action="leaderboard"><span class="btn-rivet" aria-hidden="true"></span><span data-i18n="action.leaderboard"></span></button>
          <button class="btn" type="button" data-action="settings"><span class="btn-rivet" aria-hidden="true"></span><span data-i18n="action.settings"></span></button>
        </nav>
        <div class="title-cue" aria-hidden="true"><span data-i18n="load.ready"></span></div>
      </div>
      <aside class="tablet">
        <div class="tablet-head">
          <h2 class="tablet-title" data-i18n="controls.title"></h2>
          <i class="tablet-seal" aria-hidden="true">${ICON.rune}</i>
        </div>
        <ul class="ctl-list">${controls}</ul>
        <div class="tablet-foot">
          <p class="online" data-online></p>
          <p class="best" data-title-best hidden></p>
          <small class="credits" data-i18n="load.credits"></small>
        </div>
      </aside>
    </div>
    <div class="bottom-bar">
      <p class="hotkey" data-i18n="back.help"></p>
      <div class="menu menu-row">
        <button class="btn btn-small" type="button" data-action="signin" data-secondary><span data-i18n="action.signin"></span></button>
        <button class="btn btn-small" type="button" data-action="signout" data-secondary><span data-i18n="action.signout"></span></button>
      </div>
    </div>
  </div>

  <div class="screen screen-hud" data-screen="playing" data-hud aria-hidden="true">
    <div class="hud-top">
      <div class="plate plate-where">
        <small class="plate-label" data-i18n="hud.level"></small>
        <div class="plate-value" data-hud-level></div>
        <div class="plate-sub"><small data-i18n="hud.room"></small><b data-hud-room>0/12</b></div>
      </div>
      <div class="objective" data-hud-objective></div>
      <div class="clock-box">
        <small class="plate-label" data-i18n="hud.time"></small>
        <div class="clock" data-hud-time>00:00</div>
        <button class="icon-btn icon-pause" type="button" data-action="pause" data-i18n-aria="toast.paused">${ICON.pause}</button>
      </div>
    </div>

    <div class="boss" data-hud-boss hidden>
      <div class="boss-head"><small data-i18n="room.boss"></small><b data-hud-boss-value>0</b></div>
      <div class="boss-track"><i class="boss-fill" data-hud-boss-fill></i><i class="boss-notch" aria-hidden="true"></i></div>
    </div>

    <div class="crosshair" data-hud-crosshair aria-hidden="true">
      <i class="ch-dot"></i><i class="ch-arm n"></i><i class="ch-arm s"></i><i class="ch-arm e"></i><i class="ch-arm w"></i>
      <i class="ch-key"></i>
      <i class="ch-hit" data-hud-hit></i>
    </div>

    <div class="roomcard" data-hud-roomcard>
      <i class="roomcard-rune" aria-hidden="true"></i>
      <div class="roomcard-title" data-hud-roomcard-title></div>
      <div class="roomcard-sub" data-hud-roomcard-sub></div>
    </div>

    <div class="hud-left">
      <div class="plate plate-health">
        <div class="health-top"><i class="stat-icon" aria-hidden="true">${ICON.heart}</i><small class="plate-label" data-i18n="hud.health"></small><b class="health-num" data-hud-health>100</b></div>
        <div class="health-track"><i class="health-fill" data-hud-health-ratio></i><i class="health-crack a" aria-hidden="true"></i><i class="health-crack b" aria-hidden="true"></i><i class="health-crack c" aria-hidden="true"></i></div>
        <div class="stamina-top"><small class="plate-label" data-i18n="hud.stamina"></small><b data-hud-stamina>100</b></div>
        <div class="stamina-track"><i class="stamina-fill" data-hud-stamina-ratio></i></div>
      </div>
      <div class="plate plate-fragment">
        <small class="plate-label" data-i18n="hud.fragments"></small>
        <div class="fragment-row">${fragments}</div>
        <b class="fragment-num" data-hud-fragments>0/3</b>
      </div>
      <div class="plate plate-enemy" data-hud-enemy-plate hidden>
        <i class="stat-icon" aria-hidden="true">${ICON.skull}</i><small class="plate-label" data-i18n="hud.enemies"></small><b data-hud-enemies>0</b>
      </div>
    </div>

    <div class="hud-right">
      ${stat('coins', ICON.coin, 'hud.coins')}
      ${stat('kills', ICON.skull, 'hud.kills')}
      ${stat('puzzles', ICON.rune, 'hud.puzzles')}
      ${stat('crystals', ICON.crystal, 'hud.crystals')}
    </div>

    <div class="hud-bottom">
      <div class="hint" data-hud-hint></div>
      <div class="prompt" data-hud-prompt></div>
    </div>
  </div>

  <div class="screen screen-modal" data-screen="versus-lobby" aria-hidden="true">
    <div class="modal modal-result versus-lobby">
      <h2 class="modal-title" data-i18n="versus.title"></h2>
      <p class="modal-sub" data-i18n="versus.subtitle"></p>
      <p class="versus-status" data-versus-status data-i18n="versus.hostPending"></p>
      <div class="versus-room-actions">
        <button class="btn btn-primary" type="button" data-action="versus-create" data-i18n="versus.create"></button>
        <input class="name-input" data-versus-room-input maxlength="8" placeholder="ABCDE" aria-label="Código de sala" />
        <button class="btn" type="button" data-action="versus-join" data-i18n="versus.join"></button>
      </div>
      <button class="btn" type="button" data-action="versus-back" data-i18n="action.quit"></button>
    </div>
  </div>

  <div class="screen screen-hud versus-hud" data-screen="versus" data-hud aria-hidden="true">
    <div class="versus-top"><div><small data-i18n="versus.room"></small><b data-versus-room>—</b></div><div><small data-i18n="versus.round"></small><b data-versus-round>1</b></div><div><small data-i18n="versus.score"></small><b data-versus-score>0 — 0</b></div></div>
    <div class="versus-bars"><div><small data-i18n="versus.you"></small><b data-versus-my-health>100</b><i data-versus-my-health-bar></i></div><div><small data-i18n="versus.enemy"></small><b data-versus-enemy-health>100</b><i data-versus-enemy-health-bar></i></div></div>
    <div class="versus-stamina"><small data-i18n="hud.stamina"></small><b data-versus-stamina>100</b><i data-versus-stamina-bar></i></div>
    <div class="versus-center"><div class="crosshair"><i class="ch-dot"></i></div><b data-versus-phase></b><small data-versus-weapon></small><strong data-versus-style data-i18n="versus.roulettePending"></strong></div>
    <div class="versus-techniques" aria-label="Técnicas"><div data-versus-technique><kbd data-versus-technique-key>1</kbd><b data-versus-technique-name>—</b><small data-versus-technique-cooldown>—</small></div><div data-versus-technique><kbd data-versus-technique-key>2</kbd><b data-versus-technique-name>—</b><small data-versus-technique-cooldown>—</small></div><div data-versus-technique><kbd data-versus-technique-key>3</kbd><b data-versus-technique-name>—</b><small data-versus-technique-cooldown>—</small></div></div>
    <div class="versus-connection" data-versus-connection></div>utton>
  </div>

  <div class="screen screen-modal" data-screen="versus-result" aria-hidden="true">
    <div class="modal modal-result"><h2 class="modal-title" data-i18n="versus.resultTitle"></h2><p class="modal-sub" data-versus-result></p><b class="versus-final-score" data-versus-score>0 — 0</b><nav class="menu menu-row"><button class="btn btn-primary" type="button" data-action="versus-rematch" data-i18n="versus.rematch"></button><button class="btn" type="button" data-action="versus-back" data-i18n="action.quit"></button></nav></div>
  </div>

  <div class="screen screen-modal" data-screen="paused" aria-hidden="true">
    <div class="modal modal-pause">
      <div class="modal-head"><h2 class="modal-title" data-i18n="toast.paused"></h2><i class="modal-rune" aria-hidden="true"></i></div>
      <nav class="menu">
        <button class="btn btn-primary" type="button" data-action="resume"><span data-i18n="action.resume"></span></button>
        <button class="btn" type="button" data-action="restart"><span data-i18n="action.restart"></span></button>
        <button class="btn" type="button" data-action="settings"><span data-i18n="action.settings"></span></button>
        <button class="btn" type="button" data-action="quit"><span data-i18n="action.quit"></span></button>
      </nav>
      <p class="modal-foot" data-i18n="back.help"></p>
    </div>
  </div>

  <div class="screen screen-modal" data-screen="won" aria-hidden="true">
    <div class="modal modal-result is-won">
      <h2 class="modal-title" data-i18n="win.title"></h2>
      <p class="modal-sub" data-i18n="win.subtitle"></p>
      <div class="stars"><i class="star" data-sum-star>★</i><i class="star" data-sum-star>★</i><i class="star" data-sum-star>★</i></div>
      <div class="sum-time" data-sum-time>00:00</div>
      <div class="sum-head" data-sum-best hidden></div>
      <dl class="sum">
        ${row('win.score', 'score')}${row('hud.coins', 'coins')}${row('hud.kills', 'kills')}${row('hud.puzzles', 'puzzles')}${row('hud.level', 'levels')}
      </dl>
      <div class="rank">
        <div class="rank-line" data-rank-line></div>
        <div class="rank-actions">
          <button class="btn btn-small" type="button" data-action="retry" hidden><span data-i18n="action.retry"></span></button>
          <button class="btn btn-small" type="button" data-action="leaderboard" data-secondary><span data-i18n="action.leaderboard"></span></button>
        </div>
      </div>
      <div class="name-row">
        <label class="name-label" data-i18n="settings.name" for="chiruz-name-won"></label>
        <input id="chiruz-name-won" class="name-input" data-field="name" type="text" maxlength="16" autocomplete="off" spellcheck="false" />
      </div>
      <nav class="menu menu-row">
        <button class="btn btn-primary" type="button" data-action="again"><span data-i18n="action.again"></span></button>
        <button class="btn" type="button" data-action="quit"><span data-i18n="action.quit"></span></button>
      </nav>
    </div>
  </div>

  <div class="screen screen-modal" data-screen="lost" aria-hidden="true">
    <div class="modal modal-result is-lost">
      <h2 class="modal-title" data-i18n="lose.title"></h2>
      <p class="modal-sub" data-i18n="lose.subtitle"></p>
      <div class="sum-head" data-i18n="lose.detail"></div>
      <dl class="sum">
        ${row('hud.coins', 'coins')}${row('hud.kills', 'kills')}${row('hud.puzzles', 'puzzles')}${row('hud.level', 'levels')}
      </dl>
      <nav class="menu menu-row">
        <button class="btn btn-primary" type="button" data-action="again"><span data-i18n="action.restart"></span></button>
        <button class="btn" type="button" data-action="quit"><span data-i18n="action.quit"></span></button>
      </nav>
    </div>
  </div>

  <div class="screen screen-modal screen-panel" data-panel="settings" aria-hidden="true">
    <div class="modal modal-settings">
      <div class="modal-head">
        <h2 class="modal-title" tabindex="-1" data-i18n="settings.title"></h2>
        <button class="icon-btn" type="button" data-action="close-settings" data-i18n-aria="settings.title">${ICON.gear}</button>
      </div>
      <div class="set-grid">
        <div class="set-block">
          <div class="set-label" data-i18n="settings.quality"></div>
          <div class="seg" role="group">
            <button class="seg-btn" type="button" data-quality="low" aria-pressed="false"><span data-i18n="settings.low"></span></button>
            <button class="seg-btn" type="button" data-quality="medium" aria-pressed="false"><span data-i18n="settings.medium"></span></button>
            <button class="seg-btn" type="button" data-quality="high" aria-pressed="false"><span data-i18n="settings.high"></span></button>
          </div>
        </div>
        <div class="set-block">
          <div class="set-row"><label class="set-label" data-i18n="settings.music" for="chiruz-music"></label><output class="set-out" data-out="music">0</output></div>
          <input id="chiruz-music" class="slider" data-range="music" type="range" min="0" max="100" step="5" />
        </div>
        <div class="set-block">
          <div class="set-row"><label class="set-label" data-i18n="settings.sfx" for="chiruz-sfx"></label><output class="set-out" data-out="sfx">0</output></div>
          <input id="chiruz-sfx" class="slider" data-range="sfx" type="range" min="0" max="100" step="5" />
        </div>
        <div class="set-block set-inline">
          <span class="set-label" data-i18n="settings.mute"></span>
          <button class="toggle" type="button" data-toggle="muted" aria-pressed="false"><i class="toggle-knob" aria-hidden="true"></i></button>
        </div>
        <div class="set-block">
          <div class="set-row"><label class="set-label" data-i18n="settings.sensitivity" for="chiruz-sens"></label><output class="set-out" data-out="sensitivity">0</output></div>
          <input id="chiruz-sens" class="slider" data-range="sensitivity" type="range" min="25" max="300" step="5" />
        </div>
        <div class="set-block set-inline">
          <span class="set-label" data-i18n="settings.invert"></span>
          <button class="toggle" type="button" data-toggle="invertY" aria-pressed="false"><i class="toggle-knob" aria-hidden="true"></i></button>
        </div>
        <div class="set-block set-inline">
          <span class="set-label" data-i18n="settings.motion"></span>
          <button class="toggle" type="button" data-toggle="reducedMotion" aria-pressed="false"><i class="toggle-knob" aria-hidden="true"></i></button>
        </div>
        <div class="set-block set-inline set-fullscreen-block">
          <span class="set-label" data-i18n="settings.fullscreen"></span>
          <button class="btn btn-small set-fullscreen" type="button" data-action="fullscreen" aria-pressed="false"></button>
        </div>
        <div class="set-block update-block">
          <div class="set-row"><span class="set-label" data-i18n="settings.update"></span><span class="set-out" data-update-status data-state="idle"></span></div>
          <button class="btn btn-small" type="button" data-action="check-update" data-i18n="action.checkUpdate"></button>
        </div>
        <div class="set-block">
          <div class="name-row">
            <label class="name-label" data-i18n="settings.name" for="chiruz-name-set"></label>
            <input id="chiruz-name-set" class="name-input" data-field="name" type="text" maxlength="16" autocomplete="off" spellcheck="false" />
            <button class="icon-btn icon-check" type="button" data-action="save-name" data-i18n-aria="settings.name">${ICON.check}</button>
          </div>
          <div class="online online-mini" data-online></div>
          <div class="menu menu-row">
            <button class="btn btn-small" type="button" data-action="signin" data-secondary><span data-i18n="action.signin"></span></button>
            <button class="btn btn-small" type="button" data-action="signout" data-secondary><span data-i18n="action.signout"></span></button>
          </div>
        </div>
      </div>
      <p class="modal-foot" data-i18n="back.help"></p>
    </div>
  </div>

  <div class="screen screen-modal screen-panel" data-panel="board" aria-hidden="true">
    <div class="modal modal-board">
      <div class="modal-head">
        <h2 class="modal-title" tabindex="-1" data-board-title data-i18n="board.title"></h2>
        <button class="icon-btn" type="button" data-action="close-board" data-i18n-aria="board.title">${ICON.board}</button>
      </div>
      <div class="board-head"><b>#</b><span></span><em data-i18n="board.value"></em></div>
      <div class="board-status" data-board-status hidden></div>
      <ul class="board-rows" data-board-rows></ul>
      <p class="online online-foot" data-online></p>
    </div>
  </div>

  <div class="touch" data-touch-layer aria-hidden="true">
    <div class="touch-look" data-touch-look></div>
    <div class="touch-stick" data-touch-stick><i></i></div>
    <div class="touch-buttons">
      <button class="touch-btn touch-attack" type="button" data-touch="attack"><i class="touch-icon" aria-hidden="true">${ICON.sword}</i><span data-i18n="touch.attack"></span></button>
      <button class="touch-btn touch-dash" type="button" data-touch="dash"><i class="touch-icon" aria-hidden="true">${ICON.dash}</i><span data-i18n="touch.dash"></span></button>
      <button class="touch-btn touch-jump" type="button" data-touch="jump"><i class="touch-icon" aria-hidden="true">${ICON.jump}</i><span data-i18n="touch.jump"></span></button>
      <button class="touch-btn touch-use" type="button" data-touch="interact"><i class="touch-icon" aria-hidden="true">${ICON.hand}</i><span data-i18n="touch.interact"></span></button>
    </div>
  </div>

  <div class="toasts" data-toasts aria-live="polite" aria-atomic="false"></div>
</div>`
  }
}
