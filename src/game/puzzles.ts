import * as THREE from 'three'
import { CONFIG } from './config'
import type { Particles } from './fx'
import { MAT, makeFlame, makePickup, stoneMat } from './props'
import { int, range, shuffle, type Random } from './rng'
import { CRYSTALS_PER_PUZZLE, type PuzzleKind } from './rules'
import type { RoomSpec, Theme } from './types'

/**
 * Los seis desafíos de las salas de CHIRUZ. Cada puzle es una caja negra: recibe la pulsación E
 * sobre una pieza (`interact`) o la posición del jugador (`step`) y devuelve eventos. Nunca abre la
 * puerta: solo emite `{ type: 'solved' }` una vez y `game.ts` se encarga del rastrillo.
 *
 * Reglas que cumplen las seis implementaciones:
 * - todo el estado avanza dentro de `step` (paso fijo a 60 Hz), sin DOM, sin fetch, sin audio;
 * - las pistas se devuelven como claves i18n (`hintKey` y eventos `{ type: 'hint' }`);
 * - solo se usa el generador `r` que aporta `dungeon.roomSpec` para lo que afecta a la resolución;
 * - materiales compartidos (`MAT` / `stoneMat`) y geometrías memoizadas a nivel de módulo;
 * - cada pieza interactiva lleva `userData.puzzlePart = '<tipo>:<índice>'` y una esfera de golpe
 *   generosa, porque el jugador apunta con la cámara y el alcance de interacción es de 2,6 m.
 */

// ------------------------------------------------------------------------------------------------
// Contrato público
// ------------------------------------------------------------------------------------------------

export type PuzzleEvent =
  | { type: 'solved' }
  | { type: 'progress' }
  | { type: 'sound'; name: 'ui' | 'hit' | 'win' }
  | { type: 'hint'; key: string }

export type Puzzle = {
  kind: PuzzleKind
  group: THREE.Group
  /** Clave i18n de la pista visible en el HUD. */
  hintKey: string
  solved: boolean
  /** Mallas que el raycast de interacción puede golpear (todas con `userData.puzzlePart = id`). */
  interactables: THREE.Object3D[]
  /** Pulsar E sobre una pieza. `part` = `userData.puzzlePart`. */
  interact(part: string, playerPosition: THREE.Vector3): PuzzleEvent[]
  /** Paso fijo: animaciones, detección por posición del jugador. */
  step(dt: number, time: number, playerPosition: THREE.Vector3): PuzzleEvent[]
  dispose(): void
}

export type PuzzleDeps = {
  scene: THREE.Scene
  fx: Particles
  addCollider: (center: [number, number, number], size: [number, number, number]) => void
}

/**
 * Los portales enlazan la sala con la repisa. Si el integrador añade `teleport` a `deps` (no forma
 * parte del contrato), cruzar el disco traslada al jugador al otro lado. Sin ese gancho la repisa
 * tiene escalones de 20 cm, así que se sube andando: el puzle nunca queda bloqueado.
 */
type PortalHook = (from: THREE.Vector3, to: THREE.Vector3) => void

// ------------------------------------------------------------------------------------------------
// Claves de pista (las traduce `game.ts`)
// ------------------------------------------------------------------------------------------------

const HINT = {
  levers: 'puzzle.levers.hint',
  leversReset: 'puzzle.levers.reset',
  plates: 'puzzle.plates.hint',
  platesLit: 'puzzle.plates.lit',
  crystals: 'puzzle.crystals.hint',
  crystalsGranted: 'puzzle.crystals.granted',
  portals: 'puzzle.portals.hint',
  runes: 'puzzle.runes.hint',
  runesDemo: 'puzzle.runes.demo',
  runesReset: 'puzzle.runes.reset',
  orbs: 'puzzle.orbs.hint',
} as const

// ------------------------------------------------------------------------------------------------
// Utilidades de colocación
// ------------------------------------------------------------------------------------------------

/** Margen lateral respecto al muro interior. */
const SIDE = 1.2
/** Distancia mínima al muro norte (puerta de salida). */
const BACK = 2.4
/** Distancia mínima al muro sur (entrada). */
const FRONT = 3.0

function clamp(v: number, lo: number, hi: number): number {
  if (hi < lo) return (lo + hi) / 2
  return Math.min(hi, Math.max(lo, v))
}

/** Distancia en plano (x, z): `playerPosition` es el centro de la cápsula, no los pies. */
function planDist(a: THREE.Vector3, b: THREE.Vector3): number {
  return Math.hypot(a.x - b.x, a.z - b.z)
}

/** Límites del centro de un conjunto de radio `rad`: x simétrico y z entre las dos puertas. */
function bounds(spec: RoomSpec, rad: number): { x: number; zLo: number; zHi: number } {
  return {
    x: Math.max(0, spec.w / 2 - SIDE - rad),
    zLo: -spec.d / 2 + BACK + rad,
    zHi: spec.d / 2 - FRONT - rad,
  }
}

/** Centro seguro: con radio `rad` todo el conjunto sigue dentro de la sala y fuera del hueco de salida. */
function safeCenter(spec: RoomSpec, p: THREE.Vector3, rad: number): THREE.Vector3 {
  const b = bounds(spec, rad)
  return new THREE.Vector3(clamp(p.x, -b.x, b.x), 0, clamp(p.z, b.zLo, Math.max(b.zLo, b.zHi)))
}

/**
 * `RoomSpec` no trae los anclajes (viven en `BuiltRoom.puzzleSpots`). Si quien llama los adjunta al
 * spec se usan tal cual; si no, se derivan de las mismas referencias geométricas de la sala.
 */
function spotsOf(spec: RoomSpec): THREE.Vector3[] {
  const extra = (spec as RoomSpec & { puzzleSpots?: THREE.Vector3[] }).puzzleSpots
  if (extra && extra.length > 0) return extra.map(p => p.clone())
  const list = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-spec.w / 3, 0, 0),
    new THREE.Vector3(spec.w / 3, 0, 0),
    new THREE.Vector3(-spec.w / 4, 0, -spec.d / 5),
    new THREE.Vector3(spec.w / 4, 0, -spec.d / 5),
    new THREE.Vector3(0, 0, -spec.d / 3),
  ]
  for (const niche of spec.niches) {
    const inward = niche.side === 'left' ? 1 : -1
    list.push(new THREE.Vector3(inward * (spec.w / 2 - Math.min(2, niche.depth + 0.8)), 0, niche.z))
  }
  return list.map(p => safeCenter(spec, p, 0.55))
}

/**
 * Anclajes para `n` piezas, recorriendo `spots` de forma cíclica. Si hay menos anclajes que piezas
 * se reparten alrededor del último con el ángulo áureo, y todo se reajusta a los márgenes.
 */
function takeSpots(spec: RoomSpec, spots: THREE.Vector3[], n: number, minGap: number, rad = 0.55): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  let guard = 0
  while (out.length < n && guard < 160) {
    guard += 1
    const i = out.length
    const base = spots[i % spots.length] ?? new THREE.Vector3(0, 0, 0)
    const ring = Math.floor(i / Math.max(1, spots.length))
    const a = i * 2.399963
    const p = new THREE.Vector3(base.x + Math.cos(a) * ring * 1.5, 0, base.z + Math.sin(a) * ring * 1.5)
    const c = safeCenter(spec, p, rad)
    if (guard > 110 || out.every(o => planDist(o, c) > minGap)) out.push(c)
  }
  while (out.length < n) out.push(safeCenter(spec, new THREE.Vector3(0, 0, 0), rad))
  return out
}

/** Fila de `n` anclajes separados `gap`, centrada en `center` y metida dentro de la sala. */
function rowOf(spec: RoomSpec, center: THREE.Vector3, n: number, gap: number, rad = 0.55): THREE.Vector3[] {
  const half = ((n - 1) * gap) / 2
  const b = bounds(spec, rad)
  const out: THREE.Vector3[] = []
  // Se elige el eje con más hueco libre para que la cadena de piezas quede en línea visible.
  if (2 * b.x >= b.zHi - b.zLo) {
    const c = half <= b.x ? clamp(center.x, -b.x + half, b.x - half) : 0
    const z = clamp(center.z, b.zLo, b.zHi)
    for (let i = 0; i < n; i += 1) out.push(new THREE.Vector3(c - half + i * gap, 0, z))
  } else {
    const c = half <= (b.zHi - b.zLo) / 2 ? clamp(center.z, b.zLo + half, b.zHi - half) : (b.zLo + b.zHi) / 2
    const x = clamp(center.x, -b.x, b.x)
    for (let i = 0; i < n; i += 1) out.push(new THREE.Vector3(x, 0, c - half + i * gap))
  }
  return out
}

// ------------------------------------------------------------------------------------------------
// Geometrías y materiales compartidos
// ------------------------------------------------------------------------------------------------

const geoCache = new Map<string, THREE.BufferGeometry>()
/** Geometrías memoizadas: las comparten todas las instancias de puzle de la partida. */
const sharedGeo = new Set<THREE.BufferGeometry>()

function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  const hit = geoCache.get(key)
  if (hit) return hit as T
  const g = make()
  geoCache.set(key, g)
  sharedGeo.add(g)
  return g
}

const unitSphere = (): THREE.BufferGeometry => geo('sphere:1', () => new THREE.SphereGeometry(1, 14, 10))

/** Material de las esferas de golpe: no pinta nada en pantalla pero sí recibe el raycast. */
let proxyMat: THREE.MeshBasicMaterial | undefined
function hitMat(): THREE.MeshBasicMaterial {
  if (!proxyMat) proxyMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false })
  return proxyMat
}

/** Marca un objeto y a toda su descendencia con el identificador de pieza. */
function tag(obj: THREE.Object3D, id: string): void {
  obj.userData.puzzlePart = id
  for (const child of obj.children) tag(child, id)
}

/** Sombras solo en piezas grandes: las diminutas y los halos no las proyectan. */
function shade(obj: THREE.Object3D): void {
  obj.traverse(o => {
    const m = o as THREE.Mesh
    if (m.isMesh) {
      m.castShadow = true
      m.receiveShadow = true
    }
  })
}

/** Esfera de golpe generosa centrada en `at` (relativa a la pieza). */
function hitSphere(parent: THREE.Object3D, id: string, at: [number, number, number], radius: number): THREE.Mesh {
  const s = new THREE.Mesh(unitSphere(), hitMat())
  s.position.set(at[0], at[1], at[2])
  s.scale.setScalar(radius)
  s.renderOrder = -1
  tag(s, id)
  parent.add(s)
  return s
}

/** Caja genérica: pedestales, marcos, muretes y plataformas. */
function box(size: [number, number, number], material: THREE.Material, at: [number, number, number]): THREE.Mesh {
  const m = new THREE.Mesh(geo(`box:${size[0]}:${size[1]}:${size[2]}`, () => new THREE.BoxGeometry(size[0], size[1], size[2])), material)
  m.position.set(at[0], at[1], at[2])
  return m
}

/** Cilindro genérico: pivotes, bases, varillas y discos. */
function cyl(rTop: number, rBottom: number, h: number, seg: number, material: THREE.Material, at: [number, number, number]): THREE.Mesh {
  const m = new THREE.Mesh(geo(`cyl:${rTop}:${rBottom}:${h}:${seg}`, () => new THREE.CylinderGeometry(rTop, rBottom, h, seg)), material)
  m.position.set(at[0], at[1], at[2])
  return m
}

/** Gemas octaédricas de todas las piezas: una sola geometría para toda la mazmorra. */
const gemGeo = (): THREE.BufferGeometry => geo('gem:0.1', () => new THREE.OctahedronGeometry(0.1, 0))

// ------------------------------------------------------------------------------------------------
// Hueso común de las seis implementaciones
// ------------------------------------------------------------------------------------------------

/** Estado interno del puzle: la bandera pública `solved` lee y escribe aquí. */
type Flag = { solved: boolean }

type Events = PuzzleEvent[]

type Ctx = {
  spec: RoomSpec
  theme: Theme
  r: Random
  deps: PuzzleDeps
  spots: THREE.Vector3[]
  parts: THREE.Object3D[]
}

/** Ensambla el objeto `Puzzle` a partir de los manejadores de cada puzle. */
function api(
  kind: PuzzleKind,
  hintKey: string,
  flag: Flag,
  group: THREE.Group,
  parts: THREE.Object3D[],
  interact: (part: string, playerPosition: THREE.Vector3, out: Events) => void,
  step: (dt: number, time: number, playerPosition: THREE.Vector3, out: Events) => void,
  dispose: () => void,
): Puzzle {
  return {
    kind,
    group,
    hintKey,
    get solved() {
      return flag.solved
    },
    set solved(value: boolean) {
      flag.solved = value
    },
    interactables: parts,
    interact(part, playerPosition) {
      const out: Events = []
      // Resuelto, el puzle ya no responde: la puerta está abierta y no se emite dos veces.
      if (!flag.solved) interact(part, playerPosition, out)
      return out
    },
    step(dt, time, playerPosition) {
      const out: Events = []
      step(dt, time, playerPosition, out)
      return out
    },
    dispose() {
      dispose()
      group.removeFromParent()
      parts.length = 0
      group.traverse(o => {
        const m = o as THREE.Mesh
        if (m.isMesh && !sharedGeo.has(m.geometry)) m.geometry.dispose()
      })
    },
  }
}

/** Grupo raíz de un puzle, añadido ya a la escena (la sala siempre está en el origen del mundo). */
function begin(deps: PuzzleDeps, kind: PuzzleKind): THREE.Group {
  const group = new THREE.Group()
  group.name = `puzzle:${kind}`
  deps.scene.add(group)
  return group
}

/** Índice numérico de un identificador `'tipo:2'`. */
function partIndex(part: string, prefix: string): number {
  if (!part.startsWith(prefix)) return -1
  const n = Number(part.slice(prefix.length))
  return Number.isInteger(n) && n >= 0 ? n : -1
}

/** Interpola un valor hacia su objetivo con velocidad máxima (animaciones en el paso fijo). */
function approach(current: number, target: number, dt: number, speed: number): number {
  const d = target - current
  if (Math.abs(d) <= dt * speed) return target
  return current + Math.sign(d) * dt * speed
}

/** Chispas y eventos de resolución comunes a los seis puzles. */
function celebrate(ctx: Ctx, at: THREE.Vector3, out: Events): void {
  ctx.deps.fx.emit({ at, count: 30, color: ctx.theme.rune, speed: 2.6, spread: 0.95, life: 1.2, gravity: -1.1, size: 0.22 })
  out.push({ type: 'sound', name: 'win' }, { type: 'solved' })
}

// ------------------------------------------------------------------------------------------------
// 1) levers — cuatro palancas encadenadas (tipo luces-apagadas)
// ------------------------------------------------------------------------------------------------

/** Vecinas de cada palanca en la cadena: la propia más las contiguas. */
const LEVER_CHAIN: number[][] = [[0, 1], [0, 1, 2], [1, 2, 3], [2, 3]]
/** Inclinación de la maneta, en radianes: caída (hacia el jugador) y alzada. */
const LEVER_DOWN = 2.3
const LEVER_UP = -0.34

function pressChain(state: boolean[], i: number): boolean[] {
  const next = [...state]
  for (const k of LEVER_CHAIN[i]) next[k] = !next[k]
  return next
}

/**
 * ¿Existe alguna combinación de pulsaciones que deje las cuatro arriba? Se prueban los 16
 * subconjuntos posibles (pulsar dos veces la misma palanca se anula), así que la resolubilidad se
 * comprueba por fuerza bruta sobre el estado inicial y no depende de la semilla. De hecho, la
 * matriz del puzle sobre GF(2) en el camino P4 es invertible: todo estado tiene solución.
 */
function chainSolvable(state: boolean[]): boolean {
  for (let mask = 0; mask < 16; mask += 1) {
    let s = state
    for (let i = 0; i < 4; i += 1) {
      if ((mask & (1 << i)) !== 0) s = pressChain(s, i)
    }
    if (s.every(Boolean)) return true
  }
  return false
}

type Lever = {
  root: THREE.Group
  arm: THREE.Group
  gem: THREE.Mesh
  halo: THREE.Sprite
  up: boolean
  angle: number
  at: THREE.Vector3
  pulse: number
}

function buildLevers(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'levers')
  const stone = stoneMat('rock', ctx.theme.wallTint, 0.55)
  const brick = stoneMat('brick', ctx.theme.wallTint, 0.5)
  const metal = MAT.iron()
  const wood = MAT.wood()
  const gemOn = MAT.emit(ctx.theme.rune, 2.4)
  const gemOff = MAT.emit(ctx.theme.rune, 0.05)
  const glow = MAT.glow(ctx.theme.rune)
  const knobGeo = geo('sphere:0.09', () => new THREE.SphereGeometry(0.09, 10, 8))

  // Estado inicial: 2 o 3 movimientos aplicados desde todo-apagado. Cada movimiento es su propio
  // inverso, así que revertirlos devuelve a todo-apagado y de ahí siempre se llega a todo-arriba.
  // Si por azar saliera ya resuelto (o sin solución), se reconstruye un estado válido conocido.
  let state = [false, false, false, false]
  for (const m of shuffle(ctx.r, [0, 1, 2, 3]).slice(0, int(ctx.r, 2, 3))) state = pressChain(state, m)
  if (state.every(Boolean) || !chainSolvable(state)) state = pressChain(pressChain([false, false, false, false], 0), 2)

  const positions = rowOf(ctx.spec, ctx.spots[0], 4, 1.7)
  const levers: Lever[] = []

  positions.forEach((p, i) => {
    const id = `lever:${i}`
    const root = new THREE.Group()
    root.position.copy(p)
    const pedestal = box([0.56, 0.86, 0.56], stone, [0, 0.43, 0])
    const cap = box([0.7, 0.1, 0.7], brick, [0, 0.9, 0])
    const pivot = cyl(0.07, 0.07, 0.44, 8, metal, [0, 0.98, 0])
    pivot.rotation.z = Math.PI / 2
    shade(pedestal)
    shade(cap)
    root.add(pedestal, cap, pivot)

    // Maneta: gira sobre el pivote de hierro; el pomo viaja entre 0,6 y 1,4 m de altura.
    const arm = new THREE.Group()
    arm.position.set(0, 0.98, 0)
    arm.rotation.x = state[i] ? LEVER_UP : LEVER_DOWN
    const rod = cyl(0.045, 0.055, 0.42, 8, wood, [0, 0.21, 0])
    const knob = new THREE.Mesh(knobGeo, metal)
    knob.position.set(0, 0.42, 0)
    arm.add(rod, knob)
    root.add(arm)

    // Gema testigo: cambia entre el material encendido y el apagado (ambos compartidos).
    const gem = new THREE.Mesh(gemGeo(), state[i] ? gemOn : gemOff)
    gem.position.set(0, 1.06, 0.32)
    const halo = new THREE.Sprite(glow)
    halo.scale.setScalar(state[i] ? 0.6 : 0.001)
    halo.position.set(0, 1.06, 0.36)
    root.add(gem, halo)

    const proxy = hitSphere(root, id, [0, 1.1, 0], 0.58)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root)
    levers.push({ root, arm, gem, halo, up: state[i], angle: arm.rotation.x, at: p.clone(), pulse: 0 })
  })

  const raised = (): number => levers.reduce((n, l) => n + (l.up ? 1 : 0), 0)

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const i = partIndex(part, 'lever:')
    if (i < 0 || i >= levers.length) return
    const l = levers[i]
    if (planDist(playerPosition, l.at) > CONFIG.player.interactDistance + 1.4) return

    const before = raised()
    state = pressChain(state, i)
    for (let k = 0; k < levers.length; k += 1) {
      if (!LEVER_CHAIN[i].includes(k)) continue
      const lv = levers[k]
      lv.up = state[k]
      lv.halo.scale.setScalar(lv.up ? 0.6 : 0.001)
      lv.gem.material = lv.up ? gemOn : gemOff
      ctx.deps.fx.emit({
        at: lv.at.clone().setY(1.15),
        count: lv === l ? 12 : 5,
        color: lv.up ? ctx.theme.rune : ctx.theme.torch,
        speed: 1.3,
        spread: 0.6,
        life: 0.55,
        size: 0.13,
      })
    }
    out.push({ type: 'sound', name: 'ui' }, { type: 'progress' })

    const after = raised()
    // Todas caídas: se avisa de que hay que volver a empezar (es factible desde ahí).
    if (after === 0 && before > 0) out.push({ type: 'hint', key: HINT.leversReset })
    if (after === levers.length) {
      flag.solved = true
      for (const lv of levers) lv.pulse = 2.2
      celebrate(ctx, levers[1].at.clone().setY(1.1), out)
    }
  }

  const step = (dt: number, _time: number, _playerPosition: THREE.Vector3, _out: Events): void => {
    for (const l of levers) {
      l.angle = approach(l.angle, l.up ? LEVER_UP : LEVER_DOWN, dt, 7)
      l.arm.rotation.x = l.angle
      if (l.pulse > 0) {
        // Latido de las gemas al cerrar el puzle.
        l.pulse = Math.max(0, l.pulse - dt)
        const k = 1 + Math.sin((2.2 - l.pulse) * 11) * 0.22 * (l.pulse / 2.2)
        l.gem.scale.setScalar(k)
        l.halo.scale.setScalar(0.6 * k)
      }
    }
  }

  return api('levers', HINT.levers, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// 2) plates — cuatro placas que se apagan a los 6 s
// ------------------------------------------------------------------------------------------------

/** Segundos que permanece encendida una placa desde que se deja de pisar. */
const PLATE_ON = 6
/** Distancia en plano para considerar la placa pisada. */
const PLATE_STEP = 0.9

type Plate = {
  disc: THREE.Mesh
  glyph: THREE.Mesh
  halo: THREE.Sprite
  at: THREE.Vector3
  lit: number
  sink: number
}

function buildPlates(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'plates')
  const stone = stoneMat('rock', ctx.theme.floorTint, 0.5)
  const frameMat = stoneMat('brick', ctx.theme.wallTint, 0.5)
  const litMat = MAT.emit(ctx.theme.rune, 1.9)
  const darkMat = MAT.rust()
  const glow = MAT.glow(ctx.theme.rune)
  const frameGeo = geo('torus:0.68:0.08', () => new THREE.TorusGeometry(0.68, 0.08, 6, 20))
  const glyphGeo = geo('ring:0.2:0.42', () => new THREE.RingGeometry(0.2, 0.42, 6))

  // Racimo compacto (2,2 m entre placas contiguas): se recorren las cuatro en unos 2 s andando,
  // muy por debajo de los 6 s de carga, así que tenerlas encendidas a la vez siempre es posible.
  const anchor = safeCenter(ctx.spec, ctx.spots[0], 1.8)
  const h = 1.1
  const offsets: Array<[number, number]> = [[-h, -h], [h, -h], [h, h], [-h, h]]
  const plates: Plate[] = []

  offsets.forEach((o, i) => {
    const id = `plate:${i}`
    const at = new THREE.Vector3(anchor.x + o[0], 0, anchor.z + o[1])
    const root = new THREE.Group()
    root.position.copy(at)
    const ring = new THREE.Mesh(frameGeo, frameMat)
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.05
    ring.receiveShadow = true
    const disc = cyl(0.6, 0.6, 0.1, 18, stone, [0, 0.06, 0])
    disc.receiveShadow = true
    const glyph = new THREE.Mesh(glyphGeo, darkMat)
    glyph.rotation.x = -Math.PI / 2
    glyph.position.y = 0.115
    const halo = new THREE.Sprite(glow)
    halo.scale.setScalar(0.001)
    halo.position.y = 0.24
    root.add(ring, disc, glyph, halo)
    const proxy = hitSphere(root, id, [0, 0.5, 0], 0.75)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root)
    plates.push({ disc, glyph, halo, at, lit: 0, sink: 0 })
  })

  const litCount = (): number => plates.reduce((n, p) => n + (p.lit > 0 ? 1 : 0), 0)

  /** Enciende o recarga una placa. Mientras se pisa no baja el reloj: hay margen de sobra. */
  const light = (i: number, out: Events): void => {
    const p = plates[i]
    const was = litCount()
    const recharging = p.lit > 0
    p.lit = PLATE_ON
    p.glyph.material = litMat
    if (recharging) return
    ctx.deps.fx.emit({
      at: p.at.clone().setY(0.22),
      count: 10,
      color: ctx.theme.rune,
      speed: 1,
      spread: 0.3,
      life: 0.7,
      gravity: 0.8,
      size: 0.15,
      lift: 0.5,
    })
    out.push({ type: 'sound', name: 'ui' })
    const now = litCount()
    if (now > was) out.push({ type: 'progress' })
    if (was === 0 && now === 1) out.push({ type: 'hint', key: HINT.platesLit })
    if (now === plates.length) {
      flag.solved = true
      celebrate(ctx, anchor.clone().setY(0.6), out)
    }
  }

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const i = partIndex(part, 'plate:')
    if (i < 0 || i >= plates.length) return
    // La placa solo responde a E si el jugador está encima o muy cerca.
    if (planDist(playerPosition, plates[i].at) > 1.5) return
    light(i, out)
  }

  const step = (dt: number, _time: number, playerPosition: THREE.Vector3, out: Events): void => {
    for (let i = 0; i < plates.length; i += 1) {
      const p = plates[i]
      if (flag.solved) {
        // Ya resuelto: las placas quedan encendidas como testigo.
        p.lit = PLATE_ON
      } else if (planDist(playerPosition, p.at) < PLATE_STEP) {
        light(i, out)
      }
      if (p.lit > 0) {
        p.lit = Math.max(0, p.lit - dt)
        if (p.lit === 0) {
          p.glyph.material = darkMat
          ctx.deps.fx.emit({ at: p.at.clone().setY(0.18), count: 6, color: ctx.theme.torch, speed: 0.5, spread: 0.4, life: 0.6, size: 0.1 })
          out.push({ type: 'sound', name: 'hit' })
        }
      }
      // La placa se hunde 6 cm cuando carga.
      p.sink = approach(p.sink, p.lit > 0 ? 0.06 : 0, dt, 0.22)
      p.disc.position.y = 0.06 - p.sink
      p.glyph.position.y = 0.115 - p.sink
      const wanted = p.lit > 0 ? 0.75 + Math.sin(p.lit * 6) * 0.06 : 0.001
      p.halo.scale.setScalar(approach(p.halo.scale.x, wanted, dt, 2.5))
    }
  }

  return api('plates', HINT.plates, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// 3) crystals — tres cristales repartidos y una ranura junto a la puerta
// ------------------------------------------------------------------------------------------------

type Crystal = { root: THREE.Group; at: THREE.Vector3; taken: boolean; spin: (time: number, dt: number) => void }

function buildCrystals(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'crystals')
  const stone = stoneMat('rock', ctx.theme.wallTint, 0.55)
  const metal = MAT.iron()
  const socketOn = MAT.emit(ctx.theme.rune, 2.2)
  const socketOff = MAT.emit(ctx.theme.rune, 0.06)
  const socketGeo = geo('gem:0.13', () => new THREE.OctahedronGeometry(0.13, 0))
  const ringGeo = geo('torus:0.34:0.05', () => new THREE.TorusGeometry(0.34, 0.05, 6, 16))

  // Mismo tope que las reglas puras y que `pickup(…, 'crystal')` en game.ts.
  const NEED = CRYSTALS_PER_PUZZLE
  /** Radio de recogida en plano: pasar cerca basta, y E también sirve. */
  const GRAB = 1.0

  const spots = takeSpots(ctx.spec, ctx.spots, NEED, 2.2, 0.6)
  const crystals: Crystal[] = []

  spots.forEach((p, i) => {
    const id = `crystal:${i}`
    // A 1,2 m de altura: a la mano con la cámara en 1,66 y dentro de los 2,6 m de alcance.
    const root = new THREE.Group()
    root.position.set(p.x, 1.2, p.z)
    const pickup = makePickup('crystal', ctx.theme)
    root.add(pickup.object)
    const proxy = hitSphere(root, id, [0, 0, 0], 0.5)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root)
    crystals.push({ root, at: root.position.clone(), taken: false, spin: pickup.update ?? (() => {}) })
  })

  // Ranura de entrega: pegada al muro de la salida pero fuera del pasillo de 2,6 m de ancho.
  const side = ctx.spots[0].x >= 0 ? 1 : -1
  const slotAt = safeCenter(ctx.spec, new THREE.Vector3(side * 2.2, 0, -ctx.spec.d / 2 + BACK + 0.7), 0.5)
  const slot = new THREE.Group()
  slot.position.copy(slotAt)
  const base = box([0.72, 0.86, 0.72], stone, [0, 0.43, 0])
  const bowl = cyl(0.36, 0.26, 0.22, 12, metal, [0, 0.95, 0])
  shade(base)
  shade(bowl)
  slot.add(base, bowl)
  const sockets: THREE.Mesh[] = []
  for (let i = 0; i < NEED; i += 1) {
    const a = (i / NEED) * Math.PI * 2 + Math.PI / 6
    const gem = new THREE.Mesh(socketGeo, socketOff)
    gem.position.set(Math.cos(a) * 0.19, 1.12, Math.sin(a) * 0.19)
    slot.add(gem)
    sockets.push(gem)
  }
  const haloRing = new THREE.Mesh(ringGeo, socketOff)
  haloRing.rotation.x = -Math.PI / 2
  haloRing.position.y = 1.06
  slot.add(haloRing)
  const slotProxy = hitSphere(slot, 'slot:0', [0, 1.1, 0], 0.62)
  tag(slot, 'slot:0')
  group.add(slot)
  ctx.parts.push(slotProxy, slot)

  let carried = 0
  let delivered = 0
  const pulses: number[] = [0, 0, 0]

  const take = (i: number, out: Events): void => {
    const c = crystals[i]
    if (c.taken) return
    c.taken = true
    c.root.visible = false
    carried += 1
    ctx.deps.fx.emit({ at: c.at.clone(), count: 16, color: ctx.theme.rune, speed: 1.4, spread: 0.85, life: 0.8, size: 0.16 })
    out.push({ type: 'sound', name: 'ui' }, { type: 'progress' })
  }

  const deliver = (out: Events): void => {
    if (carried === 0) {
      out.push({ type: 'sound', name: 'hit' }, { type: 'hint', key: HINT.crystals })
      return
    }
    const before = delivered
    delivered = Math.min(NEED, delivered + carried)
    carried = 0
    for (let i = before; i < delivered; i += 1) {
      sockets[i].material = socketOn
      pulses[i] = 1.4
    }
    ctx.deps.fx.emit({ at: slotAt.clone().setY(1.15), count: 22, color: ctx.theme.rune, speed: 1.9, spread: 0.9, life: 1, size: 0.2 })
    out.push({ type: 'sound', name: 'hit' }, { type: 'hint', key: HINT.crystalsGranted }, { type: 'progress' })
    if (delivered >= NEED) {
      flag.solved = true
      celebrate(ctx, slotAt.clone().setY(1.1), out)
    }
  }

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const reach = CONFIG.player.interactDistance + 1.4
    const c = partIndex(part, 'crystal:')
    if (c >= 0 && c < crystals.length) {
      if (planDist(playerPosition, crystals[c].at) <= reach) take(c, out)
      return
    }
    if (partIndex(part, 'slot:') === 0 && planDist(playerPosition, slotAt) <= reach) deliver(out)
  }

  const step = (dt: number, time: number, playerPosition: THREE.Vector3, out: Events): void => {
    for (let i = 0; i < crystals.length; i += 1) {
      const c = crystals[i]
      if (c.taken) continue
      c.spin(time, dt)
      if (planDist(playerPosition, c.at) < GRAB) take(i, out)
    }
    for (let i = 0; i < sockets.length; i += 1) {
      if (pulses[i] <= 0) continue
      pulses[i] = Math.max(0, pulses[i] - dt)
      sockets[i].scale.setScalar(1 + Math.sin((1.4 - pulses[i]) * 12) * 0.3 * (pulses[i] / 1.4))
    }
    haloRing.rotation.z += dt * 0.5
    haloRing.scale.setScalar(carried > 0 || delivered > 0 ? 1.06 + Math.sin(time * 3) * 0.05 : 1)
  }

  return api('crystals', HINT.crystals, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// 4) portals — dos discos enlazados y la palanca del cerrojo en la repisa
// ------------------------------------------------------------------------------------------------

/** Cooldown del enlace: sin él, el jugador rebotaría entre los dos discos. */
const PORTAL_COOLDOWN = 0.6
/** Distancia en plano para cruzar un disco. */
const PORTAL_STEP = 0.85

type Pad = {
  root: THREE.Group
  arcs: THREE.Group
  disc: THREE.Mesh
  halo: THREE.Sprite
  /** Centro del disco (su altura real) para medir distancias y lanzar chispas. */
  at: THREE.Vector3
  /** Punto del suelo del disco: destino del teletransporte si el integrador conecta el gancho. */
  stand: THREE.Vector3
  flash: number
}

function buildPortals(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'portals')
  const stone = stoneMat('rock', ctx.theme.wallTint, 0.55)
  const brick = stoneMat('brick', ctx.theme.wallTint, 0.5)
  const metal = MAT.iron()
  const glow = MAT.glow(ctx.theme.rune)
  const offMat = MAT.emit(ctx.theme.rune, 0.55)
  const onMat = MAT.emit(ctx.theme.rune, 2.6)
  const darkGem = MAT.emit(ctx.theme.rune, 0.05)
  const litGem = MAT.emit(ctx.theme.rune, 2.4)
  const ringGeo = geo('torus:0.86:0.09', () => new THREE.TorusGeometry(0.86, 0.09, 8, 26))
  const arcGeo = geo('torus:0.55:0.05:arc', () => new THREE.TorusGeometry(0.55, 0.05, 6, 18, Math.PI * 0.6))
  const discGeo = geo('circle:0.78', () => new THREE.CircleGeometry(0.78, 26))
  const footGeo = geo('torus:0.92:0.05', () => new THREE.TorusGeometry(0.92, 0.05, 6, 22))
  const knobGeo = geo('sphere:0.08', () => new THREE.SphereGeometry(0.08, 10, 8))

  const b = bounds(ctx.spec, 1.5)

  /** Arco con disco de remolino; `floorY` es la altura del suelo donde apoya. */
  const makePad = (id: string, x: number, z: number, floorY: number): Pad => {
    const root = new THREE.Group()
    root.position.set(x, 0, z)
    const foot = new THREE.Mesh(footGeo, brick)
    foot.rotation.x = -Math.PI / 2
    foot.position.y = floorY + 0.03
    foot.receiveShadow = true
    root.add(foot)
    for (const sx of [-1, 1]) {
      const col = box([0.3, 2.3, 0.3], stone, [sx * 0.95, floorY + 1.15, 0])
      shade(col)
      root.add(col)
    }
    const lintel = box([2.3, 0.28, 0.36], stone, [0, floorY + 2.4, 0])
    shade(lintel)
    root.add(lintel)
    const hoop = new THREE.Mesh(ringGeo, metal)
    hoop.position.y = floorY + 1.2
    root.add(hoop)
    const disc = new THREE.Mesh(discGeo, offMat)
    disc.position.set(0, floorY + 1.2, -0.02)
    const arcs = new THREE.Group()
    arcs.position.set(0, floorY + 1.2, 0.02)
    for (let k = 0; k < 3; k += 1) {
      const arc = new THREE.Mesh(arcGeo, offMat)
      arc.rotation.z = (k / 3) * Math.PI * 2
      arcs.add(arc)
    }
    const halo = new THREE.Sprite(glow)
    halo.scale.setScalar(1.5)
    halo.position.set(0, floorY + 1.2, 0.1)
    root.add(disc, arcs, halo)
    const proxy = hitSphere(root, id, [0, floorY + 1.2, 0], 0.9)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root)
    return {
      root,
      arcs,
      disc,
      halo,
      at: new THREE.Vector3(x, floorY + 1.2, z),
      stand: new THREE.Vector3(x, floorY + 0.1, z),
      flash: 0,
    }
  }

  // --- Repisa del fondo: plataforma, muro detrás y escalones practicables ----------------------
  const lw = 2.6
  const ld = 2.2
  const lh = 0.6
  const side = ctx.spots.length > 1 && ctx.spots[1].x < 0 ? -1 : 1
  const ledge = new THREE.Vector3(
    clamp(side * (b.x - 0.3), -b.x, b.x),
    0,
    clamp(-ctx.spec.d / 2 + BACK + 1.5, b.zLo, Math.max(b.zLo, b.zHi)),
  )
  const shelf = box([lw, lh, ld], brick, [ledge.x, lh / 2, ledge.z])
  shade(shelf)
  group.add(shelf)
  ctx.deps.addCollider([ledge.x, lh / 2, ledge.z], [lw, lh, ld])
  const wall = box([lw, 2.6, 0.4], stone, [ledge.x, 1.3, ledge.z - ld / 2 - 0.2])
  shade(wall)
  group.add(wall)
  ctx.deps.addCollider([ledge.x, 1.3, ledge.z - ld / 2 - 0.2], [lw, 2.6, 0.4])
  // Escalones de 20 cm: por debajo del radio de la cápsula (0,34), así que se suben andando.
  for (let i = 0; i < 2; i += 1) {
    const sh = 0.2 + i * 0.2
    const sz = ledge.z + ld / 2 + 0.3 + i * 0.6
    const stair = box([1.3, sh, 0.6], stone, [ledge.x, sh / 2, sz])
    shade(stair)
    group.add(stair)
    ctx.deps.addCollider([ledge.x, sh / 2, sz], [1.3, sh, 0.6])
  }

  const pads: Pad[] = [makePad('portal:0', ctx.spots[0].x, ctx.spots[0].z, 0), makePad('portal:1', ledge.x - 0.6, ledge.z, lh)]

  // --- Palanca del cerrojo, sobre la repisa ----------------------------------------------------
  const boltAt = new THREE.Vector3(ledge.x + 0.75, lh, ledge.z)
  const bolt = new THREE.Group()
  bolt.position.copy(boltAt)
  const pedestal = box([0.5, 0.7, 0.5], stone, [0, 0.35, 0])
  const cap = box([0.62, 0.1, 0.62], brick, [0, 0.74, 0])
  shade(pedestal)
  shade(cap)
  bolt.add(pedestal, cap)
  const arm = new THREE.Group()
  arm.position.set(0, 0.82, 0)
  arm.rotation.x = LEVER_DOWN
  const rod = cyl(0.04, 0.05, 0.38, 8, MAT.wood(), [0, 0.19, 0])
  const knob = new THREE.Mesh(knobGeo, metal)
  knob.position.set(0, 0.38, 0)
  arm.add(rod, knob)
  bolt.add(arm)
  const gem = new THREE.Mesh(gemGeo(), darkGem)
  gem.position.set(0, 0.9, 0.28)
  const gemHalo = new THREE.Sprite(glow)
  gemHalo.scale.setScalar(0.001)
  gemHalo.position.set(0, 0.9, 0.32)
  bolt.add(gem, gemHalo)
  // Cerrojo: barra de hierro que sube de su alojamiento al accionar la palanca.
  const boltBar = box([0.16, 1, 0.16], metal, [0.45, 0.5, 0.34])
  const boltHousing = box([0.34, 0.3, 0.34], brick, [0.45, 1.02, 0.34])
  shade(boltBar)
  shade(boltHousing)
  bolt.add(boltBar, boltHousing)
  const boltProxy = hitSphere(bolt, 'bolt:0', [0, 1.05, 0], 0.62)
  tag(bolt, 'bolt:0')
  group.add(bolt)
  ctx.parts.push(boltProxy, bolt)

  let charged = false
  let cd = 0
  let armed = true
  let armAngle = LEVER_DOWN
  let slideY = 0
  let pulse = 0
  const teleport = (ctx.deps as PuzzleDeps & { teleport?: PortalHook }).teleport

  /** Cruza el enlace: destello, enfriamiento y teletransporte si el integrador lo conecta. */
  const link = (from: number, out: Events, manual: boolean): void => {
    if (cd > 0) return
    const to = 1 - from
    cd = PORTAL_COOLDOWN
    // Al cruzar por pisada hay que separarse de los dos discos para volver a enlazar.
    if (!manual) armed = false
    for (const p of pads) {
      p.flash = 0.7
      ctx.deps.fx.emit({ at: p.at.clone(), count: 24, color: ctx.theme.rune, speed: 2.8, spread: 1, life: 0.8, size: 0.18 })
    }
    out.push({ type: 'sound', name: 'ui' })
    if (!charged) {
      charged = true
      pulse = 1.6
      for (const p of pads) {
        p.disc.material = onMat
        for (const arc of p.arcs.children) (arc as THREE.Mesh).material = onMat
      }
      gem.material = litGem
      gemHalo.scale.setScalar(0.7)
      out.push({ type: 'hint', key: HINT.portals }, { type: 'progress' })
    }
    if (teleport) teleport(pads[from].stand, pads[to].stand)
  }

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const reach = CONFIG.player.interactDistance + 1.4
    const p = partIndex(part, 'portal:')
    if (p >= 0 && p < pads.length) {
      if (planDist(playerPosition, pads[p].at) <= reach) link(p, out, true)
      return
    }
    if (partIndex(part, 'bolt:') !== 0) return
    if (planDist(playerPosition, boltAt) > reach) return
    if (!charged) {
      // Cerrojo frío: el enlace todavía no ha circulado por los discos.
      out.push({ type: 'sound', name: 'hit' }, { type: 'hint', key: HINT.portals })
      ctx.deps.fx.emit({ at: boltAt.clone().setY(1), count: 6, color: ctx.theme.torch, speed: 0.7, spread: 0.5, life: 0.4, size: 0.1 })
      return
    }
    flag.solved = true
    out.push({ type: 'progress' })
    celebrate(ctx, boltAt.clone().setY(1.1), out)
  }

  const step = (dt: number, time: number, playerPosition: THREE.Vector3, out: Events): void => {
    if (cd > 0) cd = Math.max(0, cd - dt)
    if (!armed && planDist(playerPosition, pads[0].stand) > 1.5 && planDist(playerPosition, pads[1].stand) > 1.5) armed = true
    for (let i = 0; i < pads.length; i += 1) {
      const p = pads[i]
      if (armed && cd <= 0 && planDist(playerPosition, p.stand) < PORTAL_STEP) link(i, out, false)
      p.arcs.rotation.z += dt * (charged ? 2.1 : 0.7)
      const k = 1 + (p.flash > 0 ? Math.sin(p.flash * 14) * 0.12 : 0) + Math.sin(time * 1.8 + i) * 0.02
      p.arcs.scale.setScalar(k)
      if (p.flash > 0) p.flash = Math.max(0, p.flash - dt)
      p.halo.scale.setScalar(charged ? 1.9 + Math.sin(time * 3.2 + i * 1.7) * 0.16 : 1.3 + Math.sin(time * 1.4 + i) * 0.08)
    }
    // Palanca y cerrojo.
    armAngle = approach(armAngle, flag.solved ? LEVER_UP : LEVER_DOWN, dt, 7)
    arm.rotation.x = armAngle
    slideY = approach(slideY, flag.solved ? 0.62 : 0, dt, 1.4)
    boltBar.position.y = 0.5 + slideY
    if (pulse > 0) {
      pulse = Math.max(0, pulse - dt)
      gem.scale.setScalar(1 + Math.sin((1.6 - pulse) * 10) * 0.25 * (pulse / 1.6))
    } else if (charged) {
      gem.scale.setScalar(1 + Math.sin(time * 2.6) * 0.06)
    }
  }

  return api('portals', HINT.portals, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// 5) runes — memoria tipo Simon con cinco discos
// ------------------------------------------------------------------------------------------------

const RUNE_COUNT = 5
/** Duración del destello de un disco y pausa hasta el siguiente, en la demostración. */
const RUNE_FLASH = 0.52
const RUNE_GAP = 0.28
const RUNE_BEAT = RUNE_FLASH + RUNE_GAP
/** Segundos sin tocar nada antes de repetir la demostración (el puzle nunca se atasca). */
const RUNE_IDLE_REPLAY = 8

type RuneDisc = {
  head: THREE.Group
  glyph: THREE.Mesh
  core: THREE.Mesh
  halo: THREE.Sprite
  at: THREE.Vector3
  flash: number
  lit: boolean
}

function buildRunes(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'runes')
  const stone = stoneMat('rock', ctx.theme.wallTint, 0.6)
  const dimMat = MAT.emit(ctx.theme.rune, 0.12)
  const litMat = MAT.emit(ctx.theme.rune, 2.8)
  const glow = MAT.glow(ctx.theme.rune)
  const discGeo = geo('disc:0.36', () => new THREE.CylinderGeometry(0.36, 0.36, 0.12, 20))
  const glyphGeo = geo('ring:0.16:0.27', () => new THREE.RingGeometry(0.16, 0.27, 6))
  const coreGeo = geo('circle:0.13', () => new THREE.CircleGeometry(0.13, 14))

  // Secuencia de 3 a 5 toques generada con `r`. Se evita repetir el disco contiguo para que la
  // demostración se lea bien; siempre se muestra, así que repetir es siempre posible.
  const want = int(ctx.r, 3, 5)
  const seq: number[] = []
  let tries = 0
  while (seq.length < want && tries < 60) {
    tries += 1
    const v = int(ctx.r, 0, RUNE_COUNT - 1)
    if (seq.length > 0 && seq[seq.length - 1] === v) continue
    seq.push(v)
  }
  while (seq.length < 3) seq.push(seq.length % RUNE_COUNT)

  // Arco de discos a 2,05-2,55 m de altura: con la cámara en 1,66 queda a menos de 2,6 m.
  const radius = range(ctx.r, 2, 2.5)
  const anchor = safeCenter(ctx.spec, ctx.spots[0], radius)
  const discs: RuneDisc[] = []

  for (let i = 0; i < RUNE_COUNT; i += 1) {
    const id = `rune:${i}`
    const a = (i / (RUNE_COUNT - 1) - 0.5) * 1.1
    const x = anchor.x + Math.sin(a) * radius
    const z = anchor.z - Math.cos(a) * radius
    const y = 2.3 + Math.cos(a * 2) * 0.25
    const root = new THREE.Group()
    root.position.set(x, 0, z)

    const post = cyl(0.1, 0.14, y - 0.2, 8, stone, [0, (y - 0.2) / 2, 0])
    shade(post)
    const foot = cyl(0.26, 0.3, 0.14, 10, stone, [0, 0.07, 0])
    shade(foot)
    root.add(post, foot)

    // El disco mira al centro del arco, donde está el jugador.
    const head = new THREE.Group()
    head.position.set(0, y, 0)
    head.rotation.y = -a
    const plate = new THREE.Mesh(discGeo, stone)
    plate.rotation.x = Math.PI / 2
    const glyph = new THREE.Mesh(glyphGeo, dimMat)
    glyph.position.z = 0.08
    const core = new THREE.Mesh(coreGeo, dimMat)
    core.position.z = 0.085
    const halo = new THREE.Sprite(glow)
    halo.scale.setScalar(0.001)
    halo.position.z = 0.12
    head.add(plate, glyph, core, halo)
    root.add(head)

    const proxy = hitSphere(head, id, [0, 0, 0.1], 0.52)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root, head)
    discs.push({ head, glyph, core, halo, at: new THREE.Vector3(x, y, z), flash: 0, lit: false })
  }

  type Mode = 'demo' | 'input' | 'wrong' | 'done'
  let mode: Mode = 'demo'
  let demoT = 0
  let wrongT = 0
  let idx = 0
  let idle = 0
  let pulse = 0
  // La demostración arranca al entrar en la sala: el primer `step` entrega esta pista.
  const queued: Events = [{ type: 'hint', key: HINT.runesDemo }]

  const setLit = (i: number, on: boolean): void => {
    const d = discs[i]
    if (d.lit === on) return
    d.lit = on
    d.glyph.material = on ? litMat : dimMat
    d.core.material = on ? litMat : dimMat
    d.halo.scale.setScalar(on ? 1.15 : 0.001)
  }

  const startDemo = (out: Events): void => {
    mode = 'demo'
    demoT = 0
    idx = 0
    idle = 0
    for (let i = 0; i < discs.length; i += 1) {
      setLit(i, false)
      discs[i].flash = 0
    }
    out.push({ type: 'hint', key: HINT.runesDemo })
  }

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const i = partIndex(part, 'rune:')
    if (i < 0 || i >= discs.length) return
    if (planDist(playerPosition, discs[i].at) > CONFIG.player.interactDistance + 1.4) return
    if (mode !== 'input') return
    idle = 0
    const d = discs[i]
    d.flash = 0.34
    ctx.deps.fx.emit({ at: d.at.clone(), count: 8, color: ctx.theme.rune, speed: 1.1, spread: 0.9, life: 0.5, size: 0.12 })
    if (i !== seq[idx]) {
      // Fallo: suena el golpe, se reinicia la ronda y vuelve la demostración.
      out.push({ type: 'sound', name: 'hit' }, { type: 'hint', key: HINT.runesReset })
      mode = 'wrong'
      wrongT = 0.9
      idx = 0
      return
    }
    idx += 1
    out.push({ type: 'sound', name: 'ui' }, { type: 'progress' })
    if (idx >= seq.length) {
      mode = 'done'
      flag.solved = true
      pulse = 2.4
      for (let k = 0; k < discs.length; k += 1) setLit(k, true)
      celebrate(ctx, discs[2].at.clone(), out)
    }
  }

  const step = (dt: number, time: number, _playerPosition: THREE.Vector3, out: Events): void => {
    if (queued.length > 0) {
      out.push(...queued)
      queued.length = 0
    }
    if (mode === 'demo') {
      const beat = Math.floor(demoT / RUNE_BEAT)
      const within = demoT - beat * RUNE_BEAT
      for (let i = 0; i < discs.length; i += 1) setLit(i, i === seq[beat] && within < RUNE_FLASH)
      demoT += dt
      if (beat >= seq.length) {
        mode = 'input'
        idx = 0
        idle = 0
        for (let i = 0; i < discs.length; i += 1) setLit(i, false)
      }
    } else if (mode === 'wrong') {
      wrongT -= dt
      for (let i = 0; i < discs.length; i += 1) setLit(i, false)
      if (wrongT <= 0) startDemo(out)
    } else if (mode === 'input') {
      // Destellos propios de las pulsaciones correctas.
      for (let i = 0; i < discs.length; i += 1) {
        const d = discs[i]
        if (d.flash <= 0) continue
        d.flash = Math.max(0, d.flash - dt)
        setLit(i, true)
        if (d.flash === 0) setLit(i, false)
      }
      idle += dt
      if (idle > RUNE_IDLE_REPLAY) startDemo(out)
    }
    if (pulse > 0) {
      // Latido de los discos al resolver.
      pulse = Math.max(0, pulse - dt)
      const k = 1 + Math.sin((2.4 - pulse) * 9) * 0.16 * (pulse / 2.4)
      for (const d of discs) {
        d.head.scale.setScalar(k)
        d.halo.scale.setScalar(1.15 * k)
      }
    } else if (mode === 'input') {
      for (const d of discs) d.head.scale.setScalar(1 + Math.sin(time * 1.2 + d.at.x) * 0.012)
    }
  }

  return api('runes', HINT.runes, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// 6) orbs — tres estatuas que deben apuntar al brasero central
// ------------------------------------------------------------------------------------------------

/** Cada pulsación gira un cuarto de vuelta; la animación dura exactamente 0,25 s. */
const ORB_TURN = 0.25
const ORB_STEP = Math.PI / 2
/** Distancia de las estatuas al brasero. */
const ORB_DIST = 2.1

function buildOrbs(ctx: Ctx): Puzzle {
  const flag: Flag = { solved: false }
  const group = begin(ctx.deps, 'orbs')
  const stone = stoneMat('rock', ctx.theme.wallTint, 0.55)
  const brick = stoneMat('brick', ctx.theme.wallTint, 0.5)
  const metal = MAT.iron()
  const rust = MAT.rust()
  const bone = MAT.bone()
  const darkMat = MAT.emit(ctx.theme.rune, 0.1)
  const litMat = MAT.emit(ctx.theme.rune, 2.2)
  const glow = MAT.glow(ctx.theme.rune)
  const orbGeo = geo('sphere:0.3', () => new THREE.SphereGeometry(0.3, 14, 10))
  const eyeGeo = geo('sphere:0.05', () => new THREE.SphereGeometry(0.05, 8, 6))
  const beakGeo = geo('cone:0.11:0.36', () => new THREE.ConeGeometry(0.11, 0.36, 6))
  const arrowGeo = geo('cone:0.16:0.4', () => new THREE.ConeGeometry(0.16, 0.4, 3))

  const center = safeCenter(ctx.spec, ctx.spots[0], ORB_DIST + 0.6)

  // --- Brasero central: llama animada sin luz puntual (las luces las reparte la sala) ----------
  const brazier = new THREE.Group()
  brazier.position.copy(center)
  const stem = cyl(0.07, 0.11, 1.0, 8, metal, [0, 0.5, 0])
  const bowl = cyl(0.32, 0.16, 0.34, 10, rust, [0, 1.15, 0])
  const hoop = new THREE.Mesh(geo('torus:0.32:0.045', () => new THREE.TorusGeometry(0.32, 0.045, 6, 14)), metal)
  hoop.rotation.x = Math.PI / 2
  hoop.position.y = 1.3
  brazier.add(stem, bowl, hoop)
  shade(stem)
  shade(bowl)
  const flame = makeFlame(ctx.theme.torch, 1.5)
  flame.group.position.y = 1.32
  brazier.add(flame.group)
  group.add(brazier)
  ctx.deps.addCollider([center.x, 0.6, center.z], [0.6, 1.2, 0.6])

  // --- Estatuas --------------------------------------------------------------------------------
  // Ejes cardinales: así la dirección "hacia el brasero" es siempre un múltiplo exacto de 90°,
  // y como cada pulsación suma un cuarto de vuelta el puzle se resuelve en 1 a 3 toques por estatua.
  const dirs = shuffle(ctx.r, [[1, 0], [0, 1], [-1, 0], [0, -1]] as Array<[number, number]>).slice(0, 3)

  type Orb = {
    spin: THREE.Group
    marker: THREE.Mesh
    gem: THREE.Mesh
    halo: THREE.Sprite
    at: THREE.Vector3
    /** Orientación correcta (rad) y giros dados respecto a ella. */
    base: number
    turns: number
    angle: number
    target: number
    flash: number
  }
  const orbs: Orb[] = []

  dirs.forEach((d, i) => {
    const id = `orb:${i}`
    const at = new THREE.Vector3(center.x + d[0] * ORB_DIST, 0, center.z + d[1] * ORB_DIST)
    const root = new THREE.Group()
    root.position.copy(at)

    const plinth = box([0.72, 0.34, 0.72], brick, [0, 0.17, 0])
    shade(plinth)
    root.add(plinth)
    ctx.deps.addCollider([at.x, 0.4, at.z], [0.74, 0.8, 0.74])

    // La estatua gira entera sobre su pedestal.
    const spin = new THREE.Group()
    spin.position.y = 0.34
    const body = cyl(0.24, 0.34, 0.66, 8, stone, [0, 0.33, 0])
    const head = new THREE.Mesh(orbGeo, bone)
    head.position.set(0, 0.9, 0)
    const beak = new THREE.Mesh(beakGeo, rust)
    beak.rotation.x = Math.PI / 2
    beak.position.set(0, 0.88, 0.32)
    const crest = new THREE.Mesh(beakGeo, rust)
    crest.position.set(0, 1.12, -0.05)
    crest.rotation.x = -0.35
    const eyes: THREE.Mesh[] = []
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(eyeGeo, MAT.emit(ctx.theme.rune, 1.4))
      eye.position.set(sx * 0.11, 0.96, 0.24)
      eyes.push(eye)
    }
    const gem = new THREE.Mesh(gemGeo(), darkMat)
    gem.position.set(0, 0.5, 0.3)
    const halo = new THREE.Sprite(glow)
    halo.scale.setScalar(0.001)
    halo.position.set(0, 0.5, 0.34)
    shade(body)
    spin.add(body, head, beak, crest, gem, halo, ...eyes)
    root.add(spin)

    // Marcador fijo en el suelo: la flecha señala el brasero y se enciende cuando el pico coincide.
    // Se orienta con un grupo de yaw para que el orden de Euler no se pele con el giro.
    const req = Math.atan2(-d[0], -d[1])
    const arrow = new THREE.Group()
    arrow.rotation.y = req
    const marker = new THREE.Mesh(arrowGeo, darkMat)
    marker.rotation.x = Math.PI / 2
    marker.position.set(0, 0.045, 0.8)
    arrow.add(marker)
    root.add(arrow)

    // Estado inicial: 1, 2 o 3 giros desalineados (nunca resuelto al nacer).
    const turns = int(ctx.r, 1, 3)
    const proxy = hitSphere(spin, id, [0, 0.9, 0], 0.6)
    tag(root, id)
    group.add(root)
    ctx.parts.push(proxy, root, spin)
    orbs.push({ spin, marker, gem, halo, at, base: req, turns, angle: req + turns * ORB_STEP, target: req + turns * ORB_STEP, flash: 0 })
    spin.rotation.y = req + turns * ORB_STEP
  })

  /** Latido común de las tres estatuas al cerrar el puzle. */
  let pulse = 0

  const aligned = (o: Orb): boolean => ((o.turns % 4) + 4) % 4 === 0

  const refreshMarkers = (): void => {
    for (const o of orbs) {
      const ok = aligned(o)
      o.marker.material = ok ? litMat : darkMat
      o.gem.material = ok ? litMat : darkMat
      o.halo.scale.setScalar(ok ? 0.6 : 0.001)
    }
  }
  refreshMarkers()

  const interact = (part: string, playerPosition: THREE.Vector3, out: Events): void => {
    const i = partIndex(part, 'orb:')
    if (i < 0 || i >= orbs.length) return
    const o = orbs[i]
    if (planDist(playerPosition, o.at) > CONFIG.player.interactDistance + 1.4) return
    o.turns = (((o.turns + 1) % 4) + 4) % 4
    o.target = o.base + o.turns * ORB_STEP
    o.flash = 0.35
    ctx.deps.fx.emit({ at: o.at.clone().setY(0.9), count: 10, color: ctx.theme.rune, speed: 1.2, spread: 0.55, life: 0.6, size: 0.14 })
    out.push({ type: 'sound', name: 'ui' }, { type: 'progress' })
    refreshMarkers()
    if (orbs.every(aligned)) {
      flag.solved = true
      pulse = 2.2
      celebrate(ctx, center.clone().setY(1.4), out)
    }
  }

  const step = (dt: number, time: number, _playerPosition: THREE.Vector3, _out: Events): void => {
    if (pulse > 0) pulse = Math.max(0, pulse - dt)
    for (const o of orbs) {
      // Giro de un cuarto en 0,25 s exactos.
      o.angle = approach(o.angle, o.target, dt, ORB_STEP / ORB_TURN)
      o.spin.rotation.y = o.angle
      if (pulse > 0) {
        o.spin.scale.setScalar(1 + Math.sin((2.2 - pulse) * 8) * 0.07 * (pulse / 2.2))
      } else if (o.flash > 0) {
        o.flash = Math.max(0, o.flash - dt)
        o.spin.scale.setScalar(1 + Math.sin((0.35 - o.flash) * 18) * 0.1 * (o.flash / 0.35))
      } else {
        o.spin.scale.setScalar(1)
      }
    }
    flame.update(time, dt)
  }

  return api('orbs', HINT.orbs, flag, group, ctx.parts, interact, step, () => {})
}

// ------------------------------------------------------------------------------------------------
// Factory
// ------------------------------------------------------------------------------------------------

/**
 * Construye el puzle `kind` de la sala `spec`. `r` debe ser la secuencia determinista que sale de
 * la semilla de la sala (`dungeon.roomSpec`), porque fija el estado inicial de palancas, runas y
 * orbes. Devuelve `null` si el tipo no es un puzle o la sala no tiene dónde colocarlo.
 */
export function createPuzzle(kind: PuzzleKind, spec: RoomSpec, r: Random, deps: PuzzleDeps): Puzzle | null {
  const spots = spotsOf(spec)
  if (spots.length === 0) return null
  const ctx: Ctx = { spec, theme: spec.theme, r, deps, spots, parts: [] }
  switch (kind) {
    case 'levers':
      return buildLevers(ctx)
    case 'plates':
      return buildPlates(ctx)
    case 'crystals':
      return buildCrystals(ctx)
    case 'portals':
      return buildPortals(ctx)
    case 'runes':
      return buildRunes(ctx)
    case 'orbs':
      return buildOrbs(ctx)
    default:
      return null
  }
}
