import type { Input } from '../engine/input'

/** Acciones de los botones en pantalla (el ataque táctil no es tecla: es botón/clic). */
export type TouchAction = 'attack' | 'dash' | 'jump' | 'interact'

export type TouchLabels = Partial<Record<TouchAction, string>>

export type TouchOptions = {
  /** `true` fuerza los controles aunque el puntero no sea grueso. */
  enabled: boolean
  /** Etiquetas de respaldo por si `UI` aún no montó la capa (el texto debe venir de i18n). */
  labels?: TouchLabels
}

const BUTTON_ACTIONS: TouchAction[] = ['attack', 'dash', 'jump', 'interact']
/** Radio útil del joystick en px (en CSS el aro mide 120 px). */
const STICK_RADIUS = 60
/** Zona izquierda reservada al joystick; el resto de la pantalla es arrastre para mirar. */
const STICK_ZONE = 0.42

/**
 * Controles táctiles de primera persona: joystick flotante a la izquierda, arrastre para mirar en
 * el resto de la pantalla y botones de hierro (Atacar / Esquiva / Salto / Usar) a la derecha.
 *
 * La capa visual la monta `UI` con los textos de `i18n`; si todavía no existe, se construye aquí
 * con las etiquetas que pase `main.ts`. Solo se muestra con puntero grueso o `setEnabled(true)`.
 */
export class TouchControls {
  private enabled: boolean
  private readonly coarse: boolean
  private readonly layer: HTMLElement
  private readonly stick: HTMLElement | null
  private readonly knob: HTMLElement | null
  private readonly ownsLayer: boolean
  private readonly off: Array<() => void> = []
  private stickId: number | null = null
  private lookId: number | null = null
  private readonly origin = { x: 0, y: 0 }
  private readonly last = { x: 0, y: 0 }

  constructor(private readonly input: Input, private readonly uiRoot: HTMLElement, opts: TouchOptions) {
    this.coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    this.enabled = opts.enabled || this.coarse
    const found = document.querySelector<HTMLElement>('[data-touch-layer]')
    this.ownsLayer = found === null
    this.layer = found ?? this.buildLayer(opts.labels)
    this.stick = this.layer.querySelector<HTMLElement>('[data-touch-stick]')
    this.knob = this.stick?.querySelector<HTMLElement>('i') ?? null
    this.attach()
    this.sync()
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    if (!on) this.release()
    this.sync()
  }

  dispose(): void {
    this.release()
    for (const fn of this.off) fn()
    this.off.length = 0
    document.documentElement.classList.remove('is-touch')
    this.uiRoot.classList.remove('is-touch')
    if (this.ownsLayer) this.layer.remove()
  }

  // ─── interno ─────────────────────────────────────────────────────────────

  private sync(): void {
    document.documentElement.classList.toggle('is-touch', this.enabled)
    this.uiRoot.classList.toggle('is-touch', this.enabled)
    this.layer.setAttribute('aria-hidden', String(!this.enabled))
  }

  /** Los mandos solo responden con la capa en pantalla: partida en curso (o capa propia). */
  private live(): boolean {
    if (!this.enabled) return false
    if (this.ownsLayer) return true
    return this.layer.classList.contains('is-live') || this.uiRoot.dataset.activeScreen === 'playing'
  }

  private attach(): void {
    const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions): void => {
      window.addEventListener(type, fn as EventListener, opts)
      this.off.push(() => window.removeEventListener(type, fn as EventListener, opts))
    }

    listen(
      'pointerdown',
      e => {
        if (e.pointerType !== 'touch') return
        const target = e.target as HTMLElement | null
        // Los toques de menú y de los propios botones los gestionan sus oyentes.
        if (target?.closest('button, input, [data-action], [data-touch], .modal, .toast')) return
        if (!this.live()) return
        if (this.stick && e.clientX < window.innerWidth * STICK_ZONE && this.stickId === null) {
          this.stickId = e.pointerId
          this.origin.x = e.clientX
          this.origin.y = e.clientY
          this.stick.style.left = `${e.clientX}px`
          this.stick.style.top = `${e.clientY}px`
          this.stick.classList.add('is-active')
          if (this.knob) this.knob.style.transform = 'translate(0px, 0px)'
        } else if (this.lookId === null) {
          this.lookId = e.pointerId
          this.last.x = e.clientX
          this.last.y = e.clientY
        }
      },
      { passive: true },
    )

    listen(
      'pointermove',
      e => {
        if (e.pointerType !== 'touch') return
        if (e.pointerId === this.stickId) {
          let dx = e.clientX - this.origin.x
          let dy = e.clientY - this.origin.y
          const len = Math.hypot(dx, dy)
          if (len > STICK_RADIUS) {
            dx = (dx / len) * STICK_RADIUS
            dy = (dy / len) * STICK_RADIUS
          }
          if (this.knob) this.knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
          const k = len < STICK_RADIUS * 0.14 ? 0 : 1
          this.input.setTouchMove((dx / STICK_RADIUS) * k, (-dy / STICK_RADIUS) * k)
        } else if (e.pointerId === this.lookId) {
          this.input.addTouchLook(e.clientX - this.last.x, e.clientY - this.last.y)
          this.last.x = e.clientX
          this.last.y = e.clientY
        }
      },
      { passive: true },
    )

    const end = (e: PointerEvent): void => {
      if (e.pointerId === this.stickId) {
        this.stickId = null
        this.stick?.classList.remove('is-active')
        if (this.knob) this.knob.style.transform = ''
        this.input.setTouchMove(0, 0)
      }
      if (e.pointerId === this.lookId) this.lookId = null
    }
    listen('pointerup', end)
    listen('pointercancel', end)
    listen('blur', () => this.release())

    for (const btn of this.layer.querySelectorAll<HTMLElement>('[data-touch]')) {
      const down = (e: PointerEvent): void => {
        e.preventDefault()
        btn.setPointerCapture?.(e.pointerId)
        this.press(btn, true)
      }
      const up = (): void => this.press(btn, false)
      btn.addEventListener('pointerdown', down)
      btn.addEventListener('pointerup', up)
      btn.addEventListener('pointercancel', up)
      btn.addEventListener('lostpointercapture', up)
      this.off.push(() => {
        btn.removeEventListener('pointerdown', down)
        btn.removeEventListener('pointerup', up)
        btn.removeEventListener('pointercancel', up)
        btn.removeEventListener('lostpointercapture', up)
      })
    }
  }

  private press(btn: HTMLElement, down: boolean): void {
    const action = btn.dataset.touch
    if (!action) return
    btn.classList.toggle('is-down', down)
    this.input.setTouchButton(action as TouchAction, down)
  }

  private release(): void {
    this.input.setTouchMove(0, 0)
    this.stick?.classList.remove('is-active')
    if (this.knob) this.knob.style.transform = ''
    this.stickId = null
    this.lookId = null
    for (const btn of this.layer.querySelectorAll<HTMLElement>('[data-touch]')) {
      btn.classList.remove('is-down')
      const action = btn.dataset.touch
      if (action) this.input.setTouchButton(action as TouchAction, false)
    }
  }

  /** Capa de respaldo: se usa solo si `UI` no ha montado todavía la suya. */
  private buildLayer(labels?: TouchLabels): HTMLElement {
    const layer = document.createElement('div')
    layer.className = 'touch'
    layer.setAttribute('data-touch-layer', '')
    const look = document.createElement('div')
    look.className = 'touch-look'
    look.setAttribute('data-touch-look', '')
    const stick = document.createElement('div')
    stick.className = 'touch-stick'
    stick.setAttribute('data-touch-stick', '')
    stick.append(document.createElement('i'))
    const box = document.createElement('div')
    box.className = 'touch-buttons'
    for (const action of BUTTON_ACTIONS) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = `touch-btn touch-${action}`
      btn.setAttribute('data-touch', action)
      const text = document.createElement('span')
      text.textContent = labels?.[action] ?? ''
      btn.append(text)
      box.append(btn)
    }
    layer.append(look, stick, box)
    this.uiRoot.append(layer)
    return layer
  }
}
