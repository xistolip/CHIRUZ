import * as THREE from 'three'
import type { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import type { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import type { Quality } from './save'

type Preset = { pixelRatio: number; shadows: boolean; shadowMap: number; bloom: boolean; antialias: boolean }
export const QUALITY_PRESETS: Record<Quality, Preset> = {
  low: { pixelRatio: 0.9, shadows: false, shadowMap: 512, bloom: false, antialias: false },
  // Medio conserva AA y sombras, pero baja el número de píxeles en teléfonos y portátiles.
  medium: { pixelRatio: 1.1, shadows: true, shadowMap: 768, bloom: false, antialias: true },
  // High sigue siendo vistoso, pero evita el coste excesivo de 1.6x y solo carga bloom si se usa.
  high: { pixelRatio: 1.35, shadows: true, shadowMap: 1024, bloom: true, antialias: true },
}

/** Pick a starting quality from device hints; the player can override it in Settings. */
export function suggestQuality(): Quality {
  const coarse = matchMedia('(pointer: coarse)').matches
  const cores = navigator.hardwareConcurrency ?? 4
  const desktop = navigator.userAgent.includes('Electron')
  if (coarse || cores <= 6) return 'low'
  if (desktop && cores >= 8) return 'high'
  if (cores <= 10) return 'medium'
  return 'high'
}

/**
 * Owns the WebGL renderer and an optional, lazily loaded post-processing chain.
 * The bloom modules are split from the initial bundle and are requested only for high quality.
 */
export class Renderer {
  readonly gl: THREE.WebGLRenderer
  private composer?: EffectComposer
  private bloom?: UnrealBloomPass
  private preset: Preset
  private adaptiveRatio = 1
  private frameEma = 1 / 60
  private performanceSamples = 0
  private effectsSuppressed = false
  private readonly mobile = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  private readonly desktop = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron')
  private scene?: THREE.Scene
  private camera?: THREE.PerspectiveCamera
  private composerPromise?: Promise<void>
  private composerGeneration = 0

  constructor(readonly canvas: HTMLCanvasElement, quality: Quality) {
    this.preset = QUALITY_PRESETS[quality]
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: this.preset.antialias, powerPreference: 'high-performance' })
    this.gl.outputColorSpace = THREE.SRGBColorSpace
    this.gl.toneMapping = THREE.ACESFilmicToneMapping
    this.gl.toneMappingExposure = 1
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap
    this.applyQuality(quality)
    window.addEventListener('resize', () => this.resize())
  }

  get shadowMapSize(): number {
    return this.preset.shadowMap
  }

  applyQuality(quality: Quality): void {
    this.preset = QUALITY_PRESETS[quality]
    // En móviles limitamos píxeles, no geometría: el detalle de los modelos se conserva
    // mientras la GPU tiene margen para sostener 60 Hz y caer de forma limpia hacia 30 Hz.
    const mobileMax = quality === 'high' ? 1.05 : quality === 'medium' ? 0.98 : 0.86
    const desktopMax = quality === 'high' ? 1.25 : quality === 'medium' ? 1.1 : 0.95
    const platformMax = this.mobile ? mobileMax : this.desktop ? desktopMax : this.preset.pixelRatio
    const pixelMax = Math.min(this.preset.pixelRatio, platformMax)
    this.adaptiveRatio = Math.min(window.devicePixelRatio || 1, pixelMax)
    this.frameEma = 1 / 60
    this.performanceSamples = 0
    this.effectsSuppressed = false
    this.gl.shadowMap.enabled = this.preset.shadows
    this.gl.setPixelRatio(this.adaptiveRatio)
    this.composerGeneration += 1
    this.bloom?.dispose()
    this.composer?.dispose()
    this.composer = undefined
    this.bloom = undefined
    this.composerPromise = undefined
    this.resize()
  }

  private ensureComposer(scene: THREE.Scene, camera: THREE.PerspectiveCamera): EffectComposer | undefined {
    if (!this.preset.bloom || this.effectsSuppressed) return undefined
    if (this.composer && this.scene === scene && this.camera === camera) return this.composer
    if (!this.composerPromise) {
      const generation = this.composerGeneration
      this.composerPromise = Promise.all([
        import('three/examples/jsm/postprocessing/EffectComposer.js'),
        import('three/examples/jsm/postprocessing/RenderPass.js'),
        import('three/examples/jsm/postprocessing/UnrealBloomPass.js'),
        import('three/examples/jsm/postprocessing/OutputPass.js'),
      ]).then(([composerModule, renderModule, bloomModule, outputModule]) => {
        if (!this.preset.bloom || generation !== this.composerGeneration) return
        this.scene = scene
        this.camera = camera
        const size = this.gl.getSize(new THREE.Vector2())
        const composer = new composerModule.EffectComposer(this.gl)
        composer.addPass(new renderModule.RenderPass(scene, camera))
        const bloom = new bloomModule.UnrealBloomPass(size, 0.38, 0.28, 1.6)
        composer.addPass(bloom)
        composer.addPass(new outputModule.OutputPass())
        composer.setSize(size.x, size.y)
        this.composer = composer
        this.bloom = bloom
      }).catch(() => undefined)
    }
    return undefined
  }

  resize(): void {
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    this.gl.setSize(w, h, false)
    this.composer?.setSize(w, h)
    if (this.camera) {
      this.camera.aspect = w / h
      this.camera.updateProjectionMatrix()
    }
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, frameSeconds = 1 / 60): void {
    this.adaptResolution(frameSeconds)
    const w = this.canvas.clientWidth || window.innerWidth
    const h = this.canvas.clientHeight || window.innerHeight
    if (Math.abs(camera.aspect - w / h) > 1e-3) {
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    const composer = this.ensureComposer(scene, camera)
    if (composer) composer.render()
    else this.gl.render(scene, camera)
  }

  /**
   * El detalle de los modelos puede mantenerse mientras se regula el número de píxeles dibujados.
   * La reducción es gradual para evitar parpadeos y solo actúa tras varias muestras consecutivas.
   */
  private adaptResolution(frameSeconds: number): void {
    if (frameSeconds <= 0.001 || frameSeconds >= 0.12) return
    this.frameEma += (frameSeconds - this.frameEma) * 0.08
    this.performanceSamples += 1
    if (this.performanceSamples < 8) return
    const mobileMax = this.preset === QUALITY_PRESETS.high ? 1.05 : this.preset === QUALITY_PRESETS.medium ? 0.98 : 0.86
    const desktopMax = this.preset === QUALITY_PRESETS.high ? 1.25 : this.preset === QUALITY_PRESETS.medium ? 1.1 : 0.95
    const platformMax = this.mobile ? mobileMax : this.desktop ? desktopMax : Infinity
    const deviceMax = Math.min(window.devicePixelRatio || 1, this.preset.pixelRatio, platformMax)
    const minRatio = this.preset === QUALITY_PRESETS.low ? (this.mobile ? 0.5 : 0.55) : this.preset === QUALITY_PRESETS.medium ? (this.mobile ? 0.58 : 0.65) : (this.mobile ? 0.64 : 0.72)
    let next = this.adaptiveRatio
    if (this.frameEma > 1 / 20) next = Math.max(minRatio, this.adaptiveRatio - 0.1)
    else if (this.frameEma > 1 / 35) next = Math.max(minRatio, this.adaptiveRatio - 0.05)
    else if (this.frameEma < 1 / 57) next = Math.min(deviceMax, this.adaptiveRatio + 0.025)
    if (Math.abs(next - this.adaptiveRatio) >= 0.01) {
      this.adaptiveRatio = next
      this.gl.setPixelRatio(next)
      this.composer?.setPixelRatio?.(next)
      this.resize()
    }
    this.performanceSamples = 0
    const shouldSuppress = this.preset !== QUALITY_PRESETS.low && this.frameEma > (this.mobile ? 1 / 27 : 1 / 24)
    const shouldRestore = this.effectsSuppressed && this.frameEma < 1 / 52
    if (shouldSuppress && !this.effectsSuppressed) {
      this.effectsSuppressed = true
      this.gl.shadowMap.enabled = false
      this.bloom?.dispose()
      this.composer = undefined
      this.bloom = undefined
      this.composerPromise = undefined
    } else if (shouldRestore) {
      this.effectsSuppressed = false
      this.gl.shadowMap.enabled = this.preset.shadows
    }
  }
}
