import * as THREE from 'three'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js'
import { RAPIER, type Physics } from '../engine/physics'
import type { Assets } from '../engine/assets'
import { MODEL_CLIPS, MODEL_URLS } from './assetUrls'
import { CONFIG } from './config'
import type { Particles } from './fx'
import { MAT } from './props'
import type { EnemyKind, EnemySpec, Theme } from './types'

/**
 * MÓDULO B — Enemigos de CHIRUZ: esqueleto, slime, murciélago y guardián jefe.
 *
 * Arquitectura
 * - Esqueleto y guardián: GLB animado clonado con `SkeletonUtils.clone` (geometría y materiales se
 *   comparten por referencia) + un `AnimationMixer` por instancia. Los clips se NORMALIZAN UNA SOLA
 *   VEZ por tipo (`normalizeClip`) y todas las instancias comparten esos mismos `AnimationClip`.
 * - Slime y murciélago: 100 % procedurales, sin mixer. El slime clona la malla de `slime.glb`; el
 *   murciélago se construye con primitivas y aletea rotando las alas.
 * - Toda la simulación vive en `step(dt)` (lazo fijo a 60 Hz): IA, cuerpo kinematic, proyectiles,
 *   disolución y `mixer.update`. En `render` no se toca nada.
 * - El módulo no reproduce audio ni modifica las reglas de la partida: solo emite `EnemyEvent`.
 *
 * Datos medidos sobre los GLB de `assets/models` (de ahí salen las constantes de abajo)
 * - Rig común tipo Tripo/Mixamo: 78 joints, cadena `BoneRoot` → `Hip` → `Pelvis` …, una sola malla
 *   y clips `idle 15.37 s`, `walk 2.37 s`, `run 1.27 s`, `slash 6.60 s`, `hurt 13.87 s`, todos con
 *   keyframes densos a 30 fps: recortar con `subclip` queda limpio.
 * - El motion de raíz está SOLO en la traslación de `Hip`: en `walk` llega a +1.21 en X, -0.95 en Z
 *   y +0.68 en Y, o sea que el preset camina y además flota. Por eso se fijan X/Z al reposo y la Y
 *   se recorta a una ventana de rebote (`ROOT_Y_WINDOW`) en vez de conservarla tal cual.
 * - Los GLB animados vienen normalizados a ~1 unidad de alto (`POSITION.min.y = 0`, `max.y ≈ 0.99`)
 *   y con la A-pose abierta en Z (manos en z ≈ ±0.37): el frente real del rig es **+X**, no ±Z. Por
 *   eso `MODEL_FACING` vale `-PI/2` y la escala se deduce midiendo el `Box3` contra una altura meta.
 */

/**
 * Compensación de yaw por tipo. La fórmula usada es
 * `root.rotation.y = atan2(dir.x, dir.z) + MODEL_FACING[kind]`, con `dir` = hacia donde queremos
 * que mire. Equivalencias del valor: `0` = el modelo mira a +Z · `-PI/2` = mira a +X ·
 * `PI/2` = mira a -X · `PI` = mira a -Z.
 * Medido en los GLB (huesos `L_*`/`R_*` separados a lo largo de Z) → frente = +X → `-PI/2`.
 * Si en pantalla se ven de perfil o del revés, cambia SOLO este número, tipo por tipo.
 */
export const MODEL_FACING: Record<EnemyKind, number> = {
  skeleton: -Math.PI / 2,
  boss: -Math.PI / 2,
  // El slime es casi simétrico (x ±0.47 / z ±0.50): su valor solo orienta el salto.
  slime: -Math.PI / 2,
  // El murciélago se construye aquí apuntando a +Z, así que no necesita compensación.
  bat: 0,
}

/**
 * Altura final en metros. El contrato fija esqueleto 1.0 y guardián 1.55, pero como los GLB miden
 * ~1 unidad de alto, esos números se reinterpretan como RATIO relativo: el jefe mide 1.72 × 1.55.
 */
export const MODEL_TARGET_HEIGHT: Record<EnemyKind, number> = {
  skeleton: 1.72,
  boss: 2.66,
  slime: 0.78,
  bat: 0.46,
}

/** Tinte del enemigo: partículas de disolución, destello de daño y proyectiles. */
const TINT: Record<EnemyKind, string> = {
  skeleton: '#d9d2b6',
  boss: '#e8b25a',
  slime: '#5fd68c',
  bat: '#8f7ac4',
}

/** Radio de la cápsula kinematic; la parte cilíndrica se deduce de la altura objetivo. */
const BODY_RADIUS: Record<EnemyKind, number> = { skeleton: 0.36, boss: 0.56, slime: 0.42, bat: 0.3 }

const FPS = 30
/** Duración de la disolución al morir (s). */
const DISSOLVE_TIME = 0.7
/** Duración normalizada de un ataque: `setEffectiveTimeScale(ventana / ATTACK_TIME)`. */
const ATTACK_TIME = 0.7
/** Fracción de `ATTACK_TIME` en la que conecta el golpe (coincide con el pico del recorte). */
const ATTACK_IMPACT = 0.55
/** Deriva vertical (unidades locales del rig) que se tolera a `Hip` antes de recortarla. */
const ROOT_Y_WINDOW = 0.14
/** Por encima de este número de mixers activos se simplifica la animación (un solo clip). */
const MIXER_BUDGET = 8
/** El guardián solo dispara si CHIRUZ está entre estas distancias. */
const SHOOT_MIN = 3.4
const SHOOT_MAX = 15
const SHOOT_INTERVAL = 4.2
const PROJECTILE_LIFE = 4
/** Empuje de separación entre enemigos (m/s) para que no se apilen. */
const SEPARATION = 2.4

export type EnemyEvent =
  | { type: 'hitPlayer'; damage: number; from: THREE.Vector3 }
  | { type: 'died'; kind: EnemyKind; at: THREE.Vector3; fragment: boolean }
  | { type: 'shoot'; from: THREE.Vector3; dir: THREE.Vector3; damage: number }
  | { type: 'sound'; name: 'swing' | 'growl' | 'die' | 'shoot' | 'hurt' }

export type EnemyDeps = { scene: THREE.Scene; physics: Physics; assets: Assets; fx: Particles }

type ClipName = 'idle' | 'walk' | 'run' | 'slash' | 'hurt'
type EnemyState = 'idle' | 'patrol' | 'chase' | 'attack' | 'recover' | 'dead'
type Mode = 'cycle' | 'burst'

/** Clip ya recortado + la velocidad a la que hay que reproducirlo. */
type ClipRecipe = { clip: THREE.AnimationClip; timeScale: number; loop: boolean }

/** Lo que se calcula UNA vez por tipo al terminar la descarga del GLB. */
type RigSpec = {
  source: THREE.Object3D
  clips: Partial<Record<ClipName, ClipRecipe>>
  /** Escala para pasar de ~1 unidad del GLB a los metros de `MODEL_TARGET_HEIGHT`. */
  fit: number
  /** Desplazamiento Y que apoya los pies en el suelo (los GLB estáticos vienen centrados). */
  footOffset: number
}

/** Hueso inmovilizado en X/Z contra el motion de raíz, con su reposo guardado. */
type BoneLock = { node: THREE.Object3D; x: number; z: number; restY: number }
type RigAccent = { chest?: THREE.Bone; head?: THREE.Bone; leftArm?: THREE.Bone; rightArm?: THREE.Bone }

type DissolvePart = { mesh: THREE.Mesh; at: THREE.Vector3; order: number; done: boolean }

type Unit = {
  kind: EnemyKind
  /** Objeto anclado al suelo y sincronizado con el cuerpo kinematic. */
  root: THREE.Group
  /** Grupo de orientación (yaw) dentro de `root`. */
  visual: THREE.Group
  /** Grupo con la escala del modelo: aquí se aplica el aplastar/estirar y la disolución. */
  bodyNode: THREE.Group
  body: RAPIER.RigidBody | null
  mixer: THREE.AnimationMixer | null
  actions: Partial<Record<ClipName, THREE.AnimationAction>>
  scales: Partial<Record<ClipName, number>>
  current: ClipName | null
  locks: BoneLock[]
  accent: RigAccent
  glow: THREE.Sprite
  parts: DissolvePart[]
  /** Posición autoritativa de la IA (el cuerpo kinematic la persigue). */
  pos: THREE.Vector3
  vel: THREE.Vector3
  yaw: number
  home: THREE.Vector3
  wander: THREE.Vector3
  /** Dirección bloqueada en el salto/picado; también sirve de impulso del ataque. */
  lunge: THREE.Vector3
  state: EnemyState
  stateTime: number
  cooldown: number
  flinch: number
  flash: number
  growlCd: number
  hitDone: boolean
  aggro: boolean
  dying: number
  radius: number
  height: number
  footOffset: number
  fit: number
  squash: number
  hopT: number
  phase: number
  cruiseY: number
  shootCd: number
  maxHealth: number
  health: number
  speed: number
  aggroRange: number
  attackRange: number
  attackDamage: number
  attackCooldown: number
}

type Projectile = { obj: THREE.Group; pos: THREE.Vector3; vel: THREE.Vector3; life: number; damage: number }

/** Posiciones de huesos muestreadas a 30 fps, para detectar ciclos y el pico de un golpe. */
type Signal = { frames: number; comps: number; data: Float32Array }

/** Muestra hasta 12 tracks `.position` del clip (los huesos que se desplazan de verdad). */
function samplePositions(clip: THREE.AnimationClip): Signal | null {
  const tracks: THREE.KeyframeTrack[] = []
  for (const t of clip.tracks) {
    if (t.name.endsWith('.position') && t.getValueSize() === 3 && t.times.length > 3) tracks.push(t)
    if (tracks.length === 12) break
  }
  if (tracks.length === 0) return null
  const frames = Math.max(4, Math.round(clip.duration * FPS))
  const comps = tracks.length * 3
  const data = new Float32Array(frames * comps)
  const cursor = new Int32Array(tracks.length)
  for (let f = 0; f < frames; f += 1) {
    const time = f / FPS
    for (let k = 0; k < tracks.length; k += 1) {
      const tr = tracks[k]
      const times = tr.times
      const values = tr.values
      let i = cursor[k]
      while (i < times.length - 2 && times[i + 1] <= time) i += 1
      cursor[k] = i
      const span = times[i + 1] - times[i]
      const w = span > 1e-6 ? THREE.MathUtils.clamp((time - times[i]) / span, 0, 1) : 0
      const base = k * 3
      for (let c = 0; c < 3; c += 1) {
        data[f * comps + base + c] = values[i * 3 + c] + (values[(i + 1) * 3 + c] - values[i * 3 + c]) * w
      }
    }
  }
  return { frames, comps, data }
}

/** Desviación media de la señal: escala para poder comparar errores entre clips. */
function spreadOf(sig: Signal): number {
  let sum = 0
  for (let i = 0; i < sig.data.length; i += 1) sum += Math.abs(sig.data[i])
  return sum / sig.data.length
}

/** Distancia media entre `sig` y `sig` desplazado `lag` frames (0 = idénticos). */
function lagError(sig: Signal, lag: number): number {
  const { frames, comps, data } = sig
  const span = frames - lag
  if (span <= 1) return Infinity
  let acc = 0
  for (let f = 0; f < span; f += 1) {
    const a = f * comps
    const b = (f + lag) * comps
    for (let c = 0; c < comps; c += 1) acc += Math.abs(data[a + c] - data[b + c])
  }
  return acc / (span * comps)
}

/**
 * Periodo real del ciclo, en frames, o `null` si el clip no es periódico en 0.5–4 s.
 * Búsqueda gruesa + refinado: es trabajo de carga, no de bucle.
 */
function detectPeriod(sig: Signal): number | null {
  const mad = spreadOf(sig)
  if (mad < 1e-5) return null
  const minLag = Math.round(0.5 * FPS)
  const maxLag = Math.min(Math.round(4 * FPS), Math.max(minLag + 1, sig.frames - 4))
  let best = Infinity
  let bestLag = -1
  for (let lag = minLag; lag <= maxLag; lag += 3) {
    const err = lagError(sig, lag)
    if (err < best) {
      best = err
      bestLag = lag
    }
  }
  if (bestLag < 0) return null
  for (let lag = Math.max(minLag, bestLag - 3); lag <= Math.min(maxLag, bestLag + 3); lag += 1) {
    const err = lagError(sig, lag)
    if (err < best) {
      best = err
      bestLag = lag
    }
  }
  return best / mad < 0.25 ? bestLag : null
}

/** Corte que minimiza la discontinuidad entre el último y el primer frame del bucle. */
function detectStart(sig: Signal, len: number): number {
  const { frames, comps, data } = sig
  const maxStart = Math.max(0, Math.min(len, frames - len - 1))
  let best = Infinity
  let bestStart = 0
  for (let start = 0; start <= maxStart; start += 2) {
    const a = start * comps
    const b = (start + len) * comps
    let err = 0
    for (let c = 0; c < comps; c += 1) err += Math.abs(data[a + c] - data[b + c])
    if (err < best) {
      best = err
      bestStart = start
    }
  }
  return bestStart
}

/** Frame donde el rig se mueve más rápido: el instante del golpe dentro de `slash`/`hurt`. */
function peakFrame(sig: Signal): number {
  const { frames, comps, data } = sig
  let best = -1
  let bestF = Math.floor(frames / 2)
  for (let f = 1; f < frames; f += 1) {
    const a = (f - 1) * comps
    const b = f * comps
    let d = 0
    for (let c = 0; c < comps; c += 1) d += Math.abs(data[b + c] - data[a + c])
    if (d > best) {
      best = d
      bestF = f
    }
  }
  return bestF
}

/** Un recorte solo es usable si conserva movimiento real (varias tracks densas). */
function usable(sub: THREE.AnimationClip): boolean {
  if (sub.duration < 0.3 || sub.tracks.length === 0) return false
  let dense = 0
  for (const t of sub.tracks) if (t.times.length >= 4) dense += 1
  return dense >= 3
}

function targetFor(name: ClipName): { mode: Mode; target: number } {
  switch (name) {
    case 'slash':
      return { mode: 'burst', target: ATTACK_TIME }
    case 'hurt':
      return { mode: 'burst', target: 0.55 }
    case 'run':
      return { mode: 'cycle', target: 1.2 }
    case 'walk':
      return { mode: 'cycle', target: 1.9 }
    default:
      return { mode: 'cycle', target: 2.2 }
  }
}

/**
 * Normaliza un clip de los presets para que quepa en el juego.
 * - `cycle` (idle/walk/run): si dura ≤ 3 s ya es un ciclo legible (`walk` 2.37 s, `run` 1.27 s) y se
 *   deja entero con `LoopRepeat`. Si pasa de 3 s (`idle` 15.37 s) se busca el periodo real con
 *   autocorrelación y se recorta con `subclip`; si no hay periodo claro se toma una ventana de
 *   `target` segundos en el punto de corte más suave. Solo se comprime con `setEffectiveTimeScale`
 *   si el resultado supera 2 × target, para no acelerar respiraciones y zancadas.
 * - `burst` (slash/hurt): se recorta la ventana del golpe alrededor del pico de velocidad y SIEMPRE
 *   se normaliza a `target` segundos con `setEffectiveTimeScale(dur/target)` (regla del contrato).
 *   Si el recorte sale inviable, se reproduce el clip entero comprimido a 0.7 s.
 */
function normalizeClip(src: THREE.AnimationClip): ClipRecipe {
  const name = (src.name || 'clip').toLowerCase() as ClipName
  const { mode, target } = targetFor(name)
  const whole = (): ClipRecipe => ({
    clip: src,
    timeScale: mode === 'burst' && src.duration > 0.9 ? src.duration / target : 1,
    loop: mode === 'cycle',
  })
  if (mode === 'cycle' && src.duration <= 3) return whole()
  const sig = samplePositions(src)
  if (!sig) return whole()
  let start = 0
  let len = 0
  if (mode === 'cycle') {
    const period = detectPeriod(sig)
    if (period !== null && period >= 4 && period <= Math.round(3.4 * FPS)) {
      len = period
      start = detectStart(sig, len)
    } else {
      len = Math.round(target * FPS)
      start = detectStart(sig, len)
    }
    len = Math.min(len, Math.max(4, sig.frames - start - 2))
  } else {
    len = Math.min(sig.frames, Math.round(1.15 * FPS))
    const peak = peakFrame(sig)
    start = THREE.MathUtils.clamp(Math.round(peak - len * ATTACK_IMPACT), 0, Math.max(0, sig.frames - len - 1))
  }
  const sub = THREE.AnimationUtils.subclip(src, `${src.name}_cut`, start, start + len, FPS)
  if (!usable(sub)) return whole()
  const timeScale = mode === 'burst' ? sub.duration / target : sub.duration > target * 2 ? sub.duration / target : 1
  return { clip: sub, timeScale, loop: mode === 'cycle' }
}

/** Huesos que hay que inmovilizar contra el motion de raíz. */
function rootMotionBones(bones: THREE.Bone[]): THREE.Bone[] {
  const pattern = /(hip|pelvis|lowerbody|boneroot|root)/i
  const hits = bones.filter(b => pattern.test(b.name))
  if (hits.length > 0) return hits
  // Sin coincidencias: el hueso con más descendientes es la raíz del esqueleto.
  let best: THREE.Bone | null = null
  let bestCount = -1
  for (const b of bones) {
    let n = 0
    b.traverse(() => {
      n += 1
    })
    if (n > bestCount) {
      bestCount = n
      best = b
    }
  }
  return best ? [best] : []
}

function findRigAccent(bones: THREE.Bone[]): RigAccent {
  const accent: RigAccent = {}
  for (const bone of bones) {
    const name = bone.name.toLowerCase()
    if (!accent.chest && /(chest|spine|torso|upperbody)/.test(name)) accent.chest = bone
    if (!accent.head && /(head|neck)/.test(name)) accent.head = bone
    const left = /(^|[_:. -])(l|left)([_:. -]|$)/.test(name) || /left/.test(name)
    const right = /(^|[_:. -])(r|right)([_:. -]|$)/.test(name) || /right/.test(name)
    if (/arm|shoulder|clavicle/.test(name)) {
      if (left && !accent.leftArm) accent.leftArm = bone
      if (right && !accent.rightArm) accent.rightArm = bone
    }
  }
  return accent
}

/**
 * Biblioteca de enemigos de la mazmorra. `game.ts` la construye una vez, llama `preload()` durante
 * la pantalla de carga, `spawn()` al entrar en una sala, `step()` en cada paso fijo y `hitCone()`
 * cuando CHIRUZ golpea la espada. Todos los sucesos se devuelven como `EnemyEvent[]`.
 */
export class Enemies {
  private readonly deps: EnemyDeps
  /** Contenedor de todo lo visible: se quita de la escena en `dispose`. */
  private readonly group = new THREE.Group()
  private readonly rigs = new Map<EnemyKind, RigSpec | null>()
  private readonly pending = new Map<EnemyKind, Promise<RigSpec | null>>()
  private units: Unit[] = []
  private projectiles: Projectile[] = []
  private readonly room = { w: 12, d: 12, h: 4.6 }
  /** Con más de `MIXER_BUDGET` mixers solo se mezcla un clip a la vez (sin fundidos). */
  private lowBudget = false
  private time = 0
  private ready = false
  private disposed = false
  /** Geometría propia (murciélago, proyectiles, sustitutos): se libera en `dispose`. */
  private readonly owned: THREE.BufferGeometry[] = []
  private readonly geo = {
    proj: new THREE.SphereGeometry(0.16, 10, 8),
    batBody: new THREE.ConeGeometry(0.15, 0.36, 7),
    batHead: new THREE.ConeGeometry(0.09, 0.16, 6),
    batEar: new THREE.ConeGeometry(0.035, 0.12, 5),
    batWing: new THREE.PlaneGeometry(0.46, 0.3, 3, 2),
    batEye: new THREE.SphereGeometry(0.022, 6, 5),
  }
  private readonly fallbackGeo = new Map<string, THREE.BufferGeometry>()
  // Rasurros de simulación: el bucle fijo no debe asignar vectores por enemigo y por frame.
  private readonly s1 = new THREE.Vector3()
  private readonly s2 = new THREE.Vector3()
  private readonly s3 = new THREE.Vector3()
  private readonly s4 = new THREE.Vector3()
  private readonly s5 = new THREE.Vector3()

  constructor(deps: EnemyDeps) {
    this.deps = deps
    this.group.name = 'enemies'
    deps.scene.add(this.group)
    this.owned.push(...Object.values(this.geo))
  }

  /** Descarga los GLB y deja listas las recetas de animación (lo que mide la barra de carga). */
  async preload(): Promise<void> {
    // `chiruz_anim` y `espada` se piden aquí porque comparten la caché de `Assets` con `player.ts`:
    // así el jugador no espera al entrar en la primera sala. El contrato del módulo lo requiere.
    const extra = [MODEL_URLS.chiruzAnim, MODEL_URLS.espada].map(url =>
      this.deps.assets.gltf(url).then(() => null, () => null),
    )
    await Promise.all([this.ensureRig('skeleton'), this.ensureRig('boss'), this.ensureRig('slime'), this.ensureRig('bat'), ...extra])
    this.ready = true
  }

  private ensureRig(kind: EnemyKind): Promise<RigSpec | null> {
    const known = this.rigs.get(kind)
    if (known !== undefined) return Promise.resolve(known)
    const inflight = this.pending.get(kind)
    if (inflight) return inflight
    const url =
      kind === 'skeleton' ? MODEL_URLS.esqueletoAnim : kind === 'boss' ? MODEL_URLS.guardianAnim : kind === 'slime' ? MODEL_URLS.slime : null
    // El murciélago no tiene GLB: receta nula significa "visual procedural".
    const job = url === null ? Promise.resolve(null) : this.buildRig(kind, url)
    this.pending.set(kind, job)
    job.then(
      spec => this.rigs.set(kind, spec),
      () => this.rigs.set(kind, null),
    )
    return job
  }

  private async buildRig(kind: EnemyKind, url: string): Promise<RigSpec | null> {
    let gltf: GLTF
    try {
      gltf = await this.deps.assets.gltf(url)
    } catch {
      return null
    }
    const source = gltf.scene
    source.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(source)
    const size = new THREE.Vector3()
    box.getSize(size)
    // Los GLB animados miden ~1 unidad: la escala se deduce de la altura meta en metros.
    const fit = MODEL_TARGET_HEIGHT[kind] / Math.max(0.05, size.y > 1e-3 ? size.y : 1)
    const clips: Partial<Record<ClipName, ClipRecipe>> = {}
    const wanted: readonly ClipName[] = kind === 'skeleton' ? MODEL_CLIPS.esqueleto : MODEL_CLIPS.guardian
    for (const name of wanted) {
      const src = gltf.animations.find(c => (c.name || '').toLowerCase() === name)
      if (!src) continue
      clips[name] = normalizeClip(src)
    }
    return { source, clips, fit, footOffset: Math.max(0, -box.min.y * fit) }
  }

  /**
   * Población de la sala. Reemplaza a la camada anterior (así un `spawn` doble no acumula cuerpos).
   * `specs` se recorta a 10 enemigos por el presupuesto de mixers.
   */
  spawn(specs: EnemySpec[], theme: Theme, room: { w: number; d: number; h: number }): void {
    this.clear()
    this.room.w = room.w
    this.room.d = room.d
    this.room.h = room.h
    const margin = 0.7
    for (const spec of specs.slice(0, 10)) {
      const kind = spec.kind
      // Si `preload` no acabó, se lanza la receta y esta instancia sale con el sustituto procedural.
      if (!this.rigs.has(kind)) void this.ensureRig(kind)
      const rig = this.rigs.get(kind) ?? null
      const stats = CONFIG.enemies[kind]
      const height = MODEL_TARGET_HEIGHT[kind]
      const radius = BODY_RADIUS[kind]
      const x = THREE.MathUtils.clamp(spec.x, -room.w / 2 + margin, room.w / 2 - margin)
      const z = THREE.MathUtils.clamp(spec.z, -room.d / 2 + margin, room.d / 2 - margin)
      const groundY = Math.max(0, spec.y ?? 0)

      const root = new THREE.Group()
      root.name = `enemy:${kind}`
      const visual = new THREE.Group()
      const bodyNode = new THREE.Group()
      bodyNode.scale.setScalar(rig?.fit ?? 1)
      root.add(visual)
      visual.add(bodyNode)
      // Sprite con material COMPARTIDO: el destello de daño se hace con la escala, nunca con la
      // opacidad, para no romper a las demás instancias.
      const glow = new THREE.Sprite(MAT.glow(TINT[kind]))
      glow.scale.setScalar(0)
      visual.add(glow)

      const rigRoot = rig && (kind === 'skeleton' || kind === 'boss') ? this.attachRig(bodyNode, rig, visual) : null
      const mixer: THREE.AnimationMixer | null = rigRoot ? new THREE.AnimationMixer(rigRoot) : null
      const actions: Partial<Record<ClipName, THREE.AnimationAction>> = {}
      const scales: Partial<Record<ClipName, number>> = {}
      const locks: BoneLock[] = []
      const accent: RigAccent = {}
      if (mixer && rigRoot) {
        // Reposo capturado ANTES del primer `mixer.update`, con el rig aún en pose de ligamento.
        let bones: THREE.Bone[] = []
        rigRoot.traverse((o: THREE.Object3D) => {
          const mesh = o as THREE.SkinnedMesh
          if (mesh.isSkinnedMesh && bones.length === 0) bones = mesh.skeleton.bones
        })
        for (const bone of rootMotionBones(bones)) {
          locks.push({ node: bone, x: bone.position.x, z: bone.position.z, restY: bone.position.y })
        }
        if (locks.length === 0 && bones.length > 0) {
          const rootBone = bones[0]
          locks.push({ node: rootBone, x: rootBone.position.x, z: rootBone.position.z, restY: rootBone.position.y })
        }
        Object.assign(accent, findRigAccent(bones))
        for (const entry of Object.entries(rig?.clips ?? {}) as [ClipName, ClipRecipe][]) {
          const [name, recipe] = entry
          const action = mixer.clipAction(recipe.clip)
          action.setEffectiveTimeScale(recipe.timeScale)
          action.setLoop(recipe.loop ? THREE.LoopRepeat : THREE.LoopOnce, recipe.loop ? Infinity : 1)
          action.clampWhenFinished = true
          actions[name] = action
          scales[name] = recipe.timeScale
        }
      } else if (kind === 'slime' && rig) {
        // El GLB llega con un material casi blanco: se tiñe al verde del slime y se le da
        // medio cuerpo translúcido, que es como se lee una masa gelatinosa con luz dentro.
        const blob = rig.source.clone()
        blob.traverse(o => {
          const mesh = o as THREE.Mesh
          if (!mesh.isMesh) return
          const base = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial
          const mat = (base ?? new THREE.MeshStandardMaterial()).clone()
          mat.color = new THREE.Color(TINT.slime)
          mat.emissive = new THREE.Color(TINT.slime)
          mat.emissiveIntensity = 0.42
          mat.roughness = 0.3
          mat.metalness = 0
          mat.transparent = true
          mat.opacity = 0.88
          mesh.material = mat
        })
        bodyNode.add(blob)
        bodyNode.position.y = rig.footOffset
      } else if (kind === 'slime' || kind === 'skeleton' || kind === 'boss') {
        bodyNode.add(this.fallbackMesh(kind, height))
      } else {
        bodyNode.add(this.buildBat(theme))
      }

      // Cápsula kinematic apoyada en el origen de `root` (suelo); el murciélago va centrada en vuelo.
      const half = Math.max(0.05, height / 2 - radius)
      const desc =
        kind === 'bat'
          ? RAPIER.ColliderDesc.capsule(0.06, radius).setTranslation(0, 0, 0)
          : RAPIER.ColliderDesc.capsule(half, radius).setTranslation(0, half + radius - 0.05, 0)
      root.position.set(x, kind === 'bat' ? Math.min(2.6, room.h - 1) : groundY, z)
      this.group.add(root)
      const body = this.deps.physics.addKinematic(root, desc)

      const unit: Unit = {
        kind,
        root,
        visual,
        bodyNode,
        body,
        mixer,
        actions,
        scales,
        current: null,
        locks,
        accent,
        glow,
        parts: [],
        pos: root.position.clone(),
        vel: new THREE.Vector3(),
        yaw: Math.random() * Math.PI * 2,
        home: new THREE.Vector3(x, groundY, z),
        wander: new THREE.Vector3(x, groundY, z),
        lunge: new THREE.Vector3(),
        state: 'idle',
        stateTime: Math.random() * 1.5,
        cooldown: Math.random() * 0.6,
        flinch: 0,
        flash: 0,
        growlCd: 0,
        hitDone: false,
        aggro: false,
        dying: 0,
        radius,
        height,
        footOffset: rig?.footOffset ?? 0,
        fit: rig?.fit ?? 1,
        squash: 1,
        hopT: Math.random(),
        phase: Math.random() * Math.PI * 2,
        cruiseY: 2.4 + Math.random() * 0.8,
        shootCd: 1.6 + Math.random() * 2.4,
        maxHealth: stats.health,
        health: stats.health,
        speed: stats.speed,
        aggroRange: stats.aggroRange,
        attackRange: stats.attackRange,
        attackDamage: stats.attackDamage,
        attackCooldown: stats.attackCooldown,
      }
      // El primer clip arranca sin fundido para que el modelo no se vea en A-pose un frame.
      this.setClip(unit, 'idle', 0)
      this.units.push(unit)
    }
    this.lowBudget = this.units.filter(u => u.mixer !== null).length > MIXER_BUDGET
  }

  /** Clona el rig del GLB dentro de `bodyNode` y devuelve el nodo que manda el mixer. */
  private attachRig(bodyNode: THREE.Group, rig: RigSpec, visual: THREE.Group): THREE.Object3D {
    void visual
    const model = cloneRig(rig.source)
    // Las animaciones desplazan huesos fuera de la bounding sphere calculada en la pose T.
    // En ese caso Three.js puede descartar el SkinnedMesh aunque siga dentro de la sala.
    // El modelo ya está limitado a unas pocas instancias y el coste de este culling incorrecto
    // era peor que revisar el frustum para cada enemigo animado.
    model.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh
      if (mesh.isSkinnedMesh) {
        mesh.frustumCulled = false
        mesh.castShadow = true
        mesh.receiveShadow = true
      }
    })
    bodyNode.add(model)
    return model
  }

  /** Malla de sustituto si el GLB no se pudo descargar: el enemigo sigue siendo jugable. */
  private fallbackMesh(kind: EnemyKind, height: number): THREE.Object3D {
    const g = new THREE.Group()
    const mat = kind === 'boss' ? MAT.iron() : kind === 'slime' ? MAT.emit(TINT[kind], 0.4) : MAT.bone()
    if (kind === 'slime') {
      const blob = new THREE.Mesh(this.own(`slime:${height}`, () => new THREE.SphereGeometry(0.5, 12, 9)), mat)
      blob.position.y = 0.5
      g.add(blob)
    } else {
      const r = height * 0.22
      const torso = new THREE.Mesh(this.own(`torso:${height}`, () => new THREE.CapsuleGeometry(r, Math.max(0.05, height - r * 2), 5, 10)), mat)
      torso.position.y = height / 2
      const head = new THREE.Mesh(this.own(`head:${height}`, () => new THREE.SphereGeometry(r * 0.8, 10, 8)), mat)
      head.position.y = height - r * 0.55
      g.add(torso, head)
    }
    g.traverse(o => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.receiveShadow = false
      }
    })
    return g
  }

  /** Murciélago procedural: dos conos, orejas, ojos emisivos y alas de plano con `DoubleSide`. */
  private buildBat(theme: Theme): THREE.Object3D {
    const g = new THREE.Group()
    const hide = MAT.cloth('#2b2438')
    const body = new THREE.Mesh(this.geo.batBody, hide)
    body.rotation.x = Math.PI / 2
    const head = new THREE.Mesh(this.geo.batHead, hide)
    head.rotation.x = Math.PI / 2
    head.position.set(0, 0.02, 0.2)
    const earL = new THREE.Mesh(this.geo.batEar, hide)
    earL.position.set(-0.05, 0.1, 0.16)
    earL.rotation.z = 0.4
    const earR = earL.clone()
    earR.position.x = 0.05
    earR.rotation.z = -0.4
    const eyeMat = MAT.emit(theme.torch, 2.2)
    const eyeL = new THREE.Mesh(this.geo.batEye, eyeMat)
    eyeL.position.set(-0.035, 0.04, 0.27)
    const eyeR = eyeL.clone()
    eyeR.position.x = 0.035
    // Alas: plano con `DoubleSide` (material de `props.ts`) anclado a un pivote de aleteo.
    const wingMat = MAT.cloth(theme.id === 'guardian' ? '#3a2030' : '#241d33')
    const pivotL = new THREE.Group()
    pivotL.position.set(-0.08, 0.03, 0)
    const wingL = new THREE.Mesh(this.geo.batWing, wingMat)
    wingL.position.set(-0.23, 0, 0)
    wingL.rotation.x = -Math.PI / 2
    pivotL.add(wingL)
    const pivotR = new THREE.Group()
    pivotR.position.set(0.08, 0.03, 0)
    const wingR = new THREE.Mesh(this.geo.batWing, wingMat)
    wingR.position.set(0.23, 0, 0)
    wingR.rotation.x = -Math.PI / 2
    pivotR.add(wingR)
    g.add(body, head, earL, earR, eyeL, eyeR, pivotL, pivotR)
    g.userData.wings = [pivotL, pivotR]
    g.traverse(o => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh) mesh.castShadow = true
    })
    return g
  }

  /** Geometría de sustituto compartida entre instancias y registrada para `dispose`. */
  private own(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    let geo = this.fallbackGeo.get(key)
    if (!geo) {
      geo = make()
      this.fallbackGeo.set(key, geo)
      this.owned.push(geo)
    }
    return geo
  }

  /**
   * Paso fijo de simulación. `player.timeScale` permite hit-stop/ralentí: se propaga a la IA, a los
   * mixers y a los proyectiles, nunca al reloj del lazo. Devuelve los sucesos de este paso.
   */
  step(dt: number, player: { position: THREE.Vector3; alive: boolean; timeScale?: number }): EnemyEvent[] {
    const events: EnemyEvent[] = []
    if (this.units.length === 0 && this.projectiles.length === 0) return events
    const sdt = dt * THREE.MathUtils.clamp(player.timeScale ?? 1, 0, 4)
    this.time += sdt
    // Punto de referencia del jugador, dentro de la sala (evita que un golpe contra la puerta
    // haga teletransportar a toda la IA).
    const focus = this.s1.set(
      THREE.MathUtils.clamp(player.position.x, -this.room.w / 2 + 0.2, this.room.w / 2 - 0.2),
      player.position.y,
      THREE.MathUtils.clamp(player.position.z, -this.room.d / 2 + 0.2, this.room.d / 2 - 0.2),
    )
    for (let i = this.units.length - 1; i >= 0; i -= 1) {
      const u = this.units[i]
      if (u.state === 'dead') {
        this.stepDissolve(u, sdt)
        if (u.dying <= 0) {
          this.units.splice(i, 1)
          this.destroy(u)
        }
        continue
      }
      this.stepUnit(u, sdt, focus, player.alive, events)
    }
    this.stepProjectiles(sdt, focus, events)
    return events
  }

  private stepUnit(u: Unit, dt: number, player: THREE.Vector3, alive: boolean, events: EnemyEvent[]): void {
    u.cooldown = Math.max(0, u.cooldown - dt)
    u.growlCd = Math.max(0, u.growlCd - dt)
    u.flinch = Math.max(0, u.flinch - dt)
    u.flash = Math.max(0, u.flash - dt * 2.5)
    u.stateTime += dt
    const off = this.s2.set(player.x - u.pos.x, player.y - u.pos.y, player.z - u.pos.z)
    const flat = Math.hypot(off.x, off.z)

    // --- Aggro: distancia + cono frontal (sin raycast, como pide el contrato) ------------------
    if (u.aggro) {
      if (!alive || flat > u.aggroRange * 1.35) {
        u.aggro = false
        u.wander.copy(u.home)
        this.to(u, 'patrol')
      }
    } else if (alive && flat < u.aggroRange) {
      // Solo por el frente, salvo que CHIRUZ esté muy cerca: así las salas se ven vivas sin
      // que todos los enemigos salgan corriendo a la vez.
      const fx = Math.sin(u.yaw)
      const fz = Math.cos(u.yaw)
      const facing = flat > 0.01 ? (off.x * fx + off.z * fz) / flat : 1
      if (facing > 0.15 || flat < 3.5) {
        u.aggro = true
        if (u.state === 'idle' || u.state === 'patrol') this.to(u, 'chase')
        if (u.growlCd <= 0) {
          u.growlCd = 4
          events.push({ type: 'sound', name: 'growl' })
        }
      }
    }

    const desired = this.s3.set(0, 0, 0)
    let clip: ClipName = 'idle'

    switch (u.state) {
      case 'idle': {
        // 2.5–4 s quieto y un paseo corto por la zona de origen.
        if (u.stateTime > 2.5 + (u.phase % 1.5)) {
          this.pickWander(u)
          this.to(u, 'patrol')
        }
        break
      }
      case 'patrol': {
        const dx = u.wander.x - u.pos.x
        const dz = u.wander.z - u.pos.z
        const dist = Math.hypot(dx, dz)
        if (dist < 0.4) this.to(u, 'idle')
        else {
          desired.set((dx / dist) * u.speed * 0.45, 0, (dz / dist) * u.speed * 0.45)
          clip = 'walk'
          this.face(dx, dz, u)
        }
        break
      }
      case 'chase': {
        // El murciélago no puede aterrizar en el pecho del jugador: se queda algo más alto.
        const stop = u.attackRange * (u.kind === 'bat' ? 0.55 : u.kind === 'boss' ? 1.05 : 0.8)
        if (flat > stop) {
          const nx = off.x / flat
          const nz = off.z / flat
          const approach = u.kind === 'boss' ? THREE.MathUtils.clamp((flat - stop) * 0.7, 0.35, 1) : 1
          // El guardián no corre en línea recta: mantiene distancia, gira alrededor de CHIRUZ
          // y cambia de lado lentamente, haciendo sus ataques más legibles y menos robóticos.
          const orbit = u.kind === 'boss' ? Math.sin(this.time * 0.9 + u.phase) * 0.62 : 0
          desired.set((nx * approach - nz * orbit) * u.speed, 0, (nz * approach + nx * orbit) * u.speed)
          this.face(off.x, off.z, u)
          clip = u.kind === 'boss' && flat > u.attackRange * 2.2 ? 'run' : 'walk'
        } else {
          this.face(off.x, off.z, u)
        }
        if (alive && flat <= u.attackRange && u.cooldown <= 0) {
          u.cooldown = u.attackCooldown
          u.lunge.set(off.x, 0, off.z)
          if (u.lunge.lengthSq() > 1e-6) u.lunge.normalize()
          this.to(u, 'attack')
          clip = 'slash'
          events.push({ type: 'sound', name: 'swing' })
        }
        break
      }
      case 'attack': {
        clip = 'slash'
        // Medio segundo de fijeza: el golpe se ve venir y se puede esquivar.
        const push = Math.sin(THREE.MathUtils.clamp(u.stateTime / ATTACK_TIME, 0, 1) * Math.PI) * 0.55
        desired.set(u.lunge.x * u.speed * (0.3 + push), 0, u.lunge.z * u.speed * (0.3 + push))
        this.face(off.x, off.z, u)
        if (!u.hitDone && u.stateTime >= ATTACK_TIME * ATTACK_IMPACT) {
          u.hitDone = true
          if (alive && flat <= u.attackRange * 1.35) {
            const at = this.chest(u, this.s4).clone()
            events.push({ type: 'hitPlayer', damage: u.attackDamage, from: at })
            this.deps.fx.emit({ at, color: TINT[u.kind], count: 10, speed: 2.6, spread: 1, life: 0.45, size: 0.12 })
          }
        }
        if (u.stateTime >= ATTACK_TIME) this.to(u, 'recover')
        break
      }
      case 'recover': {
        this.face(off.x, off.z, u)
        if (u.stateTime > 0.24) this.to(u, u.aggro ? 'chase' : 'idle')
        break
      }
      case 'dead':
        break
    }

    // --- Separación: que no se apilen sobre CHIRUZ ni entre ellos ------------------------------
    for (const other of this.units) {
      if (other === u || other.state === 'dead') continue
      const dx = u.pos.x - other.pos.x
      const dz = u.pos.z - other.pos.z
      const gap = u.radius + other.radius
      const d2 = dx * dx + dz * dz
      if (d2 > 1e-6 && d2 < gap * gap) {
        const d = Math.sqrt(d2)
        const push = ((gap - d) / gap) * SEPARATION
        desired.x += (dx / d) * push
        desired.z += (dz / d) * push
      }
    }

    // --- Cómo se mueve cada tipo (y su animación propia) ---------------------------------------
    if (u.kind === 'slime') this.slimeMotion(u, dt, desired)
    else if (u.kind === 'bat') this.batMotion(u, dt, desired, player, flat)
    else this.walkMotion(u, desired)
    if (u.mixer) {
      this.setClip(u, clip)
      const halfRate = this.lowBudget && flat > 6
      if (!halfRate || Math.floor(this.time * 30 + u.phase * 10) % 2 === 0) {
        u.mixer.update(halfRate ? dt * 2 : dt)
        this.animateRigAccent(u)
      }
    }

    this.move(u, dt, desired)
    if (u.kind === 'boss' && u.state !== 'attack') this.bossShoot(u, dt, player, alive, events)

    // Destello: solo escala (el material del sprite está compartido entre instancias).
    u.glow.position.set(0, u.height * 0.55, 0)
    u.glow.scale.setScalar(u.flash > 0 ? 0.45 + u.flash * 1.6 : 0)
  }

  /** Esqueleto y guardián: pies en el suelo y motion de raíz neutralizado en cada paso. */
  private walkMotion(u: Unit, desired: THREE.Vector3): void {
    void desired
    u.squash = 1
    u.bodyNode.scale.setScalar(u.fit)
    u.bodyNode.position.y = u.footOffset
    for (const lock of u.locks) {
      lock.node.position.x = lock.x
      lock.node.position.z = lock.z
      // Se conserva la Y animada, pero recortada: el preset de `walk` sube `Hip` 0.68 unidades.
      lock.node.position.y = lock.restY + THREE.MathUtils.clamp(lock.node.position.y - lock.restY, -ROOT_Y_WINDOW, ROOT_Y_WINDOW)
    }
  }

  /**
   * Capa secundaria barata sobre los clips GLB. Al no crear huesos ni materiales conserva el coste
   * de los assets pesados, pero evita poses rígidas: respiración, anticipación, retroceso e impacto.
   */
  private animateRigAccent(u: Unit): void {
    const accent = u.accent
    const breathing = Math.sin(this.time * 2.2 + u.phase) * 0.018
    const attack = u.state === 'attack' ? Math.sin(THREE.MathUtils.clamp(u.stateTime / ATTACK_TIME, 0, 1) * Math.PI) : 0
    const hurt = u.flinch > 0 ? Math.min(1, u.flinch / 0.35) : 0
    const boss = u.kind === 'boss'
    const telegraph = boss && u.shootCd > 0 && u.shootCd < 0.7 ? 1 - u.shootCd / 0.7 : 0
    u.visual.position.y = Math.sin(this.time * (boss ? 1.7 : 2.2) + u.phase) * (boss ? 0.014 : 0.008)
    u.visual.rotation.z = (u.state === 'attack' ? -attack * (boss ? 0.1 : 0.055) : breathing * (boss ? 0.55 : 0.35)) + hurt * 0.06
    if (boss) u.visual.rotation.x = Math.sin(this.time * 1.4 + u.phase) * 0.018 - telegraph * 0.05
    if (accent.chest) accent.chest.rotation.x += breathing * (boss ? 0.65 : 0.35) - attack * (boss ? 0.14 : 0.08) + hurt * 0.12
    if (accent.head) accent.head.rotation.z += breathing * (boss ? 0.42 : 0.25) - hurt * 0.08
    if (accent.leftArm) accent.leftArm.rotation.x += attack * (boss ? 0.28 : 0.16) + hurt * 0.05 + telegraph * 0.1
    if (accent.rightArm) accent.rightArm.rotation.x += attack * (boss ? 0.34 : 0.22) + hurt * 0.05 + telegraph * 0.1
  }

  /** Slime: saltos parabólicos con aplastar/estirar que conserva el volumen. */
  private slimeMotion(u: Unit, dt: number, desired: THREE.Vector3): void {
    const attacking = u.state === 'attack'
    const speed = desired.length()
    if (attacking) {
      // Estirón del zarpazo a lo largo del impulso ya bloqueado al empezar el ataque.
      const k = THREE.MathUtils.clamp(u.stateTime / ATTACK_TIME, 0, 1)
      u.squash = 1 + Math.sin(k * Math.PI) * 0.5
      desired.copy(u.lunge).multiplyScalar(u.speed * (0.4 + Math.sin(k * Math.PI) * 1.2))
      u.pos.y = u.home.y
    } else if (speed > 0.05) {
      const hop = u.state === 'chase' ? 0.62 : 0.95
      u.hopT += dt / hop
      if (u.hopT >= 1) {
        u.hopT -= 1
        u.lunge.copy(desired).normalize()
        this.deps.fx.dust(this.s4.set(u.pos.x, u.home.y, u.pos.z), 1, '#b9c9a8')
      }
      const arc = Math.sin(u.hopT * Math.PI)
      u.pos.y = u.home.y + arc * 0.42
      u.squash = 0.72 + arc * 0.58
      desired.copy(u.lunge).multiplyScalar(speed)
    } else {
      u.hopT = 0
      u.pos.y = u.home.y
      u.squash = 1 + Math.sin(this.time * 2.2 + u.phase) * 0.07
    }
    // Volumen aproximado: si estira en Y, se estrecha en X/Z.
    const lat = 1 / Math.max(0.4, Math.sqrt(u.squash))
    u.bodyNode.scale.set(u.fit * lat, u.fit * u.squash, u.fit * lat)
    // El pivote está en el centro del GLB: se compensa la Y para que la base no se hunda ni flote.
    u.bodyNode.position.y = u.footOffset * u.squash
  }

  /** Murciélago: vuelo senoidal con tejedor y picado de 0.5 s hacia el jugador. */
  private batMotion(u: Unit, dt: number, desired: THREE.Vector3, player: THREE.Vector3, flat: number): void {
    const ceil = Math.max(1.4, this.room.h - 0.7)
    const cruise = Math.min(u.cruiseY, ceil)
    let target = cruise + Math.sin(this.time * 2.6 + u.phase) * 0.3
    if (u.state === 'attack') {
      const k = THREE.MathUtils.clamp(u.stateTime / 0.5, 0, 1)
      const dive = Math.max(0.9, player.y + 0.15)
      target = THREE.MathUtils.lerp(cruise, Math.min(dive, ceil), Math.sin(k * Math.PI))
      desired.copy(u.lunge).multiplyScalar(u.speed * 1.5)
    } else if (u.state === 'chase') {
      // Teje lateralmente para no entrar en línea recta y no taparse entre ellos.
      const weave = Math.sin(this.time * 3.1 + u.phase) * 0.6
      desired.x += -Math.cos(u.yaw) * weave
      desired.z += Math.sin(u.yaw) * weave
      target = Math.max(cruise, player.y + 0.9)
      if (flat < 1.6) target = cruise
    } else if (u.state === 'patrol') {
      target = cruise
    }
    u.pos.y += (target - u.pos.y) * Math.min(1, dt * 4)
    u.squash = 1
    const wings = u.bodyNode.userData.wings as THREE.Object3D[] | undefined
    if (wings && wings.length === 2) {
      const flap = Math.sin(this.time * (u.state === 'attack' || u.state === 'chase' ? 24 : 14) + u.phase)
      wings[0].rotation.z = flap * 0.95
      wings[1].rotation.z = -flap * 0.95
      wings[0].rotation.y = flap * 0.22
      wings[1].rotation.y = -flap * 0.22
    }
  }

  /** Integra la velocidad, acota dentro de la sala y mueve el cuerpo kinematic. */
  private move(u: Unit, dt: number, desired: THREE.Vector3): void {
    const damp = Math.min(1, dt * 9)
    u.vel.x += (desired.x - u.vel.x) * damp
    u.vel.z += (desired.z - u.vel.z) * damp
    // Los muros bloquean de verdad por el clamp (un cuerpo kinematic no recibe pushback de estáticos).
    const margin = u.radius + 0.12
    const next = this.s4.set(
      THREE.MathUtils.clamp(u.pos.x + u.vel.x * dt, -this.room.w / 2 + margin, this.room.w / 2 - margin),
      u.kind === 'bat' ? THREE.MathUtils.clamp(u.pos.y, 0.6, Math.max(0.9, this.room.h - 0.5)) : Math.max(0, u.pos.y),
      THREE.MathUtils.clamp(u.pos.z + u.vel.z * dt, -this.room.d / 2 + margin, this.room.d / 2 - margin),
    )
    u.pos.copy(next)
    if (u.body) u.body.setNextKinematicTranslation({ x: next.x, y: next.y, z: next.z })
    else u.root.position.copy(next)
    u.root.rotation.y = u.yaw + MODEL_FACING[u.kind]
  }

  /** Gira solo en yaw hacia `dir`, interpolado para que no parezca un torniquete. */
  private face(x: number, z: number, u: Unit): void {
    if (x * x + z * z < 1e-6) return
    const want = Math.atan2(x, z)
    let delta = want - u.yaw
    while (delta > Math.PI) delta -= Math.PI * 2
    while (delta < -Math.PI) delta += Math.PI * 2
    u.yaw += delta * 0.16
  }

  /** Nuevo destino de paseo, siempre dentro de la sala y cerca del punto de origen. */
  private pickWander(u: Unit): void {
    const r = 2 + (u.phase % 2)
    u.wander.set(
      THREE.MathUtils.clamp(u.home.x + Math.cos(u.phase * 3.7) * r, -this.room.w / 2 + 0.9, this.room.w / 2 - 0.9),
      u.home.y,
      THREE.MathUtils.clamp(u.home.z + Math.sin(u.phase * 2.9) * r, -this.room.d / 2 + 0.9, this.room.d / 2 - 0.9),
    )
    u.stateTime = 0
  }

  private to(u: Unit, state: EnemyState): void {
    if (u.state === state) return
    u.state = state
    u.stateTime = 0
    if (state === 'attack') u.hitDone = false
  }

  /** Punto de impacto del torso, para eventos y partículas. */
  private chest(u: Unit, out: THREE.Vector3): THREE.Vector3 {
    return out.set(u.pos.x, u.pos.y + u.height * 0.6, u.pos.z)
  }

  /**
   * Cambio de clip con fundido corto. Con pocos mixers se usan `crossFadeTo`; con más de
   * `MIXER_BUDGET` se corta en seco y solo hay un clip activo (bajada de calidad del contrato).
   */
  private setClip(u: Unit, name: ClipName, fade = 0.22): void {
    let key = name
    let next = u.actions[key]
    if (!next) {
      key = u.actions.walk ? 'walk' : 'idle'
      next = u.actions[key]
    }
    if (!next || u.current === key) return
    const prev = u.current ? u.actions[u.current] : undefined
    u.current = key
    next.reset()
    // `reset()` vuelve a timeScale 1: hay que reaplicar el normalizado del recorte.
    next.setEffectiveTimeScale(u.scales[key] ?? 1)
    if (this.lowBudget || !prev) {
      if (prev && prev !== next) prev.stop()
      next.play()
      return
    }
    next.play()
    prev.crossFadeTo(next, fade, false)
  }

  /** Proyectil lento del guardián: esfera emisiva + halo, avance manual y 4 s de vida. */
  private bossShoot(u: Unit, dt: number, player: THREE.Vector3, alive: boolean, events: EnemyEvent[]): void {
    u.shootCd -= dt
    if (!alive || u.shootCd > 0) return
    const dist = Math.hypot(player.x - u.pos.x, player.z - u.pos.z)
    if (dist < SHOOT_MIN || dist > SHOOT_MAX) return
    // Al bajar de la mitad de vida entra en una segunda fase: dispara un poco antes,
    // pero conserva una pausa suficiente para que el proyectil pueda esquivarse.
    const enrage = u.health / Math.max(1, u.maxHealth) < 0.5
    u.shootCd = (enrage ? SHOOT_INTERVAL * 0.78 : SHOOT_INTERVAL) * (0.9 + Math.random() * 0.2)
    const from = this.chest(u, this.s4).clone()
    const dir = this.s5.set(player.x - from.x, player.y + 0.1 - from.y, player.z - from.z)
    if (dir.lengthSq() < 1e-8) return
    dir.normalize()
    const obj = new THREE.Group()
    // Geometría y materiales compartidos: cada proyectil solo añade dos nodos.
    const core = new THREE.Mesh(this.geo.proj, MAT.emit(TINT.boss, 2.6))
    const halo = new THREE.Sprite(MAT.glow(TINT.boss))
    halo.scale.setScalar(0.95)
    obj.add(core, halo)
    obj.position.copy(from)
    this.group.add(obj)
    const damage = CONFIG.run.projectileDamage
    this.projectiles.push({ obj, pos: from.clone(), vel: dir.clone().multiplyScalar(CONFIG.enemies.boss.projectileSpeed), life: PROJECTILE_LIFE, damage })
    events.push({ type: 'shoot', from, dir: dir.clone(), damage })
  }

  /** Avance manual (sin cuerpo físico): muere al tocar los límites de sala o a los 4 s. */
  private stepProjectiles(dt: number, player: THREE.Vector3, events: EnemyEvent[]): void {
    const half = CONFIG.player.halfHeight
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i]
      p.life -= dt
      p.pos.addScaledVector(p.vel, dt)
      p.obj.position.copy(p.pos)
      p.obj.rotation.y += dt * 3
      // Estela barata: una partícula por paso; el sistema de FX ya las recicla.
      this.deps.fx.emit({ at: p.pos, count: 1, color: TINT.boss, speed: 0.15, spread: 1, life: 0.35, size: 0.1 })
      // Cápsula del jugador: se compara contra el punto más cercano del segmento vertical.
      const nearY = THREE.MathUtils.clamp(p.pos.y, player.y - half, player.y + half)
      const reached = Math.hypot(p.pos.x - player.x, p.pos.y - nearY, p.pos.z - player.z) < 0.45
      const out =
        Math.abs(p.pos.x) > this.room.w / 2 - 0.2 ||
        Math.abs(p.pos.z) > this.room.d / 2 - 0.2 ||
        p.pos.y < 0.1 ||
        p.pos.y > this.room.h - 0.2
      if (reached || out || p.life <= 0) {
        this.deps.fx.emit({ at: p.pos, color: TINT.boss, count: reached ? 18 : 10, speed: reached ? 3.4 : 1.6, spread: 1, life: 0.55, size: 0.16 })
        if (reached) events.push({ type: 'hitPlayer', damage: p.damage, from: p.pos.clone() })
        this.group.remove(p.obj)
        this.projectiles.splice(i, 1)
      }
    }
  }

  /**
   * Golpe de espada: recorre los enemigos vivos y filtra por distancia y ángulo
   * (`dist <= reach` y `ángulo <= atan2(radius, dist)`), aplica daño, lanza chispas y emite
   * `died` si llega a 0. `game.ts` pasa `CONFIG.player.attack*`.
   */
  hitCone(origin: THREE.Vector3, dir: THREE.Vector3, reach: number, radius: number, damage: number): EnemyEvent[] {
    const events: EnemyEvent[] = []
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1
    const dx = dir.x / len
    const dy = dir.y / len
    const dz = dir.z / len
    let sounded = false
    for (const u of this.units) {
      if (u.state === 'dead') continue
      const chest = this.chest(u, this.s4)
      const ox = chest.x - origin.x
      const oy = chest.y - origin.y
      const oz = chest.z - origin.z
      const dist = Math.hypot(ox, oy, oz)
      if (dist > reach + u.radius) continue
      // A bocajarro el cono no define nada: se acepta directo.
      if (dist > radius * 0.5) {
        const cos = THREE.MathUtils.clamp((ox * dx + oy * dy + oz * dz) / Math.max(1e-6, dist), -1, 1)
        const limit = Math.atan2(radius, Math.max(0.25, dist - u.radius))
        if (Math.acos(cos) > limit) continue
      }
      this.applyDamage(u, damage, events)
      if (!sounded) {
        sounded = true
        events.push({ type: 'sound', name: 'hurt' })
      }
      this.deps.fx.emit({ at: chest, color: '#ffd9a0', count: 14, speed: 3.1, spread: 0.95, life: 0.45, size: 0.14 })
      this.deps.fx.emit({ at: chest, color: TINT[u.kind], count: 8, speed: 1.7, spread: 1, life: 0.7, size: 0.11 })
    }
    return events
  }

  /** Daño recibido por un enemigo: destello, flinch, reacción y muerte si llega a 0. */
  private applyDamage(u: Unit, damage: number, events: EnemyEvent[]): void {
    u.health -= damage
    u.flash = 1
    u.flinch = 0.35
    u.aggro = true
    if (u.state === 'idle' || u.state === 'patrol') this.to(u, 'chase')
    if (u.actions.hurt && !this.lowBudget) {
      this.setClip(u, 'hurt')
      // El azote interrumpe el golpe en curso: da margen para esquivar el siguiente.
      if (u.state === 'attack') this.to(u, 'recover')
    }
    if (u.health <= 0) this.kill(u, events)
  }

  /**
   * Muerte: se emite `died` en el instante (con el fragmento ya sorteado) y el cuerpo se disuelve
   * durante `DISSOLVE_TIME`. El collider se libera aquí mismo para que el cadáver no estorbe.
   */
  private kill(u: Unit, events: EnemyEvent[]): void {
    if (u.state === 'dead') return
    u.state = 'dead'
    u.dying = DISSOLVE_TIME
    u.health = 0
    u.aggro = false
    const at = this.chest(u, this.s5).clone()
    const fragment = u.kind === 'boss' ? true : Math.random() < CONFIG.loot.fragmentChance
    events.push({ type: 'died', kind: u.kind, at, fragment })
    events.push({ type: 'sound', name: 'die' })
    this.deps.fx.emit({ at, color: TINT[u.kind], count: u.kind === 'boss' ? 46 : 24, speed: 2.6, spread: 1, life: 0.9, size: 0.16, lift: 0.6 })
    // Trocea la malla en partes y las ordena de arriba abajo: la disolución se come el cuerpo por
    // capas. Se ocultan mallas (no se baja la opacidad) porque los materiales son compartidos.
    const parts: DissolvePart[] = []
    u.bodyNode.traverse(o => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      parts.push({ mesh, at: mesh.getWorldPosition(new THREE.Vector3()), order: 0, done: false })
    })
    const top = u.pos.y + u.height
    for (const part of parts) {
      const h = THREE.MathUtils.clamp((part.at.y - u.pos.y) / Math.max(0.2, top - u.pos.y), 0, 1)
      part.order = 1 - h + Math.random() * 0.3
    }
    parts.sort((a, b) => a.order - b.order)
    for (let i = 0; i < parts.length; i += 1) parts[i].order = (i + 0.5) / parts.length
    u.parts = parts
    if (u.mixer) u.mixer.stopAllAction()
    if (u.body) {
      this.deps.physics.removeBody(u.body)
      u.body = null
    }
  }

  /** Disolución: oculta capas, encoge hacia el suelo y suelta brasas. No emite sucesos. */
  private stepDissolve(u: Unit, dt: number): void {
    u.dying -= dt
    const k = THREE.MathUtils.clamp(1 - u.dying / DISSOLVE_TIME, 0, 1)
    for (const part of u.parts) {
      if (part.done || part.order > k) continue
      part.done = true
      part.mesh.visible = false
      this.deps.fx.emit({ at: part.at, color: TINT[u.kind], count: 3, speed: 1.1, spread: 1, life: 0.6, size: 0.1, lift: 0.5 })
    }
    const lat = u.fit * (1 - k * 0.3)
    u.bodyNode.scale.set(lat, Math.max(0.02, u.fit * (1 - k)), lat)
    u.bodyNode.position.y = u.footOffset * (1 - k) - k * 0.1
    // Antes llegaba a 2,2 unidades de halo: una bola blanca tapando la sala. Se queda en ~1,4.
    u.glow.scale.setScalar(0.35 + (1 - k) * 1.05)
    u.root.rotation.y += dt * 0.5
  }

  /** Enemigos que siguen en pie (los que se están disolviendo ya cuentan como muertos). */
  alive(): number {
    let n = 0
    for (const u of this.units) if (u.state !== 'dead') n += 1
    return n
  }

  /** Vida del guardián, o `null` si no hay jefe vivo en la sala. */
  bossHealth(): { current: number; max: number } | null {
    for (const u of this.units) {
      if (u.kind === 'boss' && u.state !== 'dead') return { current: Math.max(0, Math.round(u.health)), max: u.maxHealth }
    }
    return null
  }

  /** Vacía la sala: visuales, cuerpos físicos y proyectiles. Las recetas de clip se conservan. */
  clear(): void {
    for (const u of this.units) this.destroy(u)
    this.units = []
    for (const p of this.projectiles) this.group.remove(p.obj)
    this.projectiles = []
  }

  private destroy(u: Unit): void {
    if (u.body) {
      this.deps.physics.removeBody(u.body)
      u.body = null
    }
    if (u.mixer) {
      u.mixer.stopAllAction()
      const rig = this.rigs.get(u.kind)
      if (rig) {
        for (const recipe of Object.values(rig.clips)) if (recipe) u.mixer.uncacheClip(recipe.clip)
      }
    }
    u.root.removeFromParent()
  }

  /** Libera lo propio: cuerpos, nodos y geometrías creadas por este módulo. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clear()
    for (const geo of this.owned) geo.dispose()
    this.owned.length = 0
    this.fallbackGeo.clear()
    this.rigs.clear()
    this.pending.clear()
    this.deps.scene.remove(this.group)
    this.ready = false
  }

  /** True cuando `preload()` terminó; útil si el padre quiere poblar salas en paralelo. */
  get preloaded(): boolean {
    return this.ready
  }
}
