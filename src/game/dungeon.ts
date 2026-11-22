import type { PuzzleKind, RoomKind } from './rules'
import { roomsForLevel } from './rules'
import { int, pick, range, rng, shuffle, type Random } from './rng'
import type { EnemyKind, EnemySpec, NicheSpec, PropSpec, RoomSpec, Theme } from './types'

/**
 * Generador puro de salas: a partir de (nivel, índice de sala, semilla) produce una
 * descripción determinista de la sala. `world.ts` la convierte en geometría y colisiones.
 * Cambiar de nivel cambia el plan de salas, la temática, el tamaño y los desafíos.
 */
export const THEMES: Theme[] = [
  { id: 'celdas', fog: '#0a1418', fogDensity: 0.055, wallTint: '#4d5a5e', floorTint: '#39444a', ceilTint: '#232c31', torch: '#ffb257', rune: '#4fe3c8', water: 0.85, moss: 0.9 },
  { id: 'cripta', fog: '#100d18', fogDensity: 0.05, wallTint: '#5b5566', floorTint: '#443f4f', ceilTint: '#282433', torch: '#ffc06a', rune: '#b78cff', water: 0.1, moss: 0.25 },
  { id: 'runas', fog: '#0a1020', fogDensity: 0.045, wallTint: '#556079', floorTint: '#3c4459', ceilTint: '#242a3b', torch: '#ffd08a', rune: '#63d9ff', water: 0.05, moss: 0.2 },
  { id: 'fosa', fog: '#0d1a10', fogDensity: 0.06, wallTint: '#4d6146', floorTint: '#37482f', ceilTint: '#1f2a1c', torch: '#a8e06a', rune: '#8ef0a0', water: 0.45, moss: 1 },
  { id: 'portigo', fog: '#170f12', fogDensity: 0.048, wallTint: '#6a5a52', floorTint: '#4b3f3a', ceilTint: '#2c2422', torch: '#ff9c4a', rune: '#ffb066', water: 0.0, moss: 0.35 },
  { id: 'guardian', fog: '#12091c', fogDensity: 0.04, wallTint: '#6b5f86', floorTint: '#4a4160', ceilTint: '#2a2340', torch: '#ff7a45', rune: '#7ef9ff', water: 0.0, moss: 0.15 },
]

const PUZZLES: PuzzleKind[] = ['levers', 'plates', 'crystals', 'portals', 'runes', 'orbs']

/** Semilla estable: el mismo nivel y sala producen siempre la misma sala. */
export function roomSeed(level: number, room: number, runSeed: number): number {
  return (((level * 7919) ^ (room * 104729)) + runSeed) >>> 0
}

export function themeForLevel(level: number): Theme {
  return THEMES[Math.min(THEMES.length, Math.max(1, level)) - 1]
}

export function planLevel(level: number, _runSeed: number): RoomKind[] {
  return roomsForLevel(level)
}

/** Enemigos de una sala: más cantidad y más duros cuanto más se progresa. */
function enemiesFor(r: Random, kind: RoomKind, level: number, w: number, d: number): EnemySpec[] {
  const budget = Math.min(6, 1 + Math.round(level / 2) + (kind === 'combat' ? 2 : kind === 'mixed' ? 1 : 0) + (kind === 'boss' ? 2 : 0))
  const pool: EnemyKind[] = level <= 1 ? ['skeleton', 'slime'] : level === 2 ? ['skeleton', 'slime', 'bat'] : ['skeleton', 'slime', 'bat']
  const out: EnemySpec[] = []
  if (kind === 'boss') out.push({ kind: 'boss', x: 0, z: -d / 2 + 3.4 })
  if (kind === 'entry' || kind === 'exit') return out
  const count = kind === 'puzzle' ? Math.max(0, budget - 3) : budget
  for (let i = 0; i < count; i += 1) {
    out.push({
      kind: pick(r, pool),
      x: range(r, -w / 2 + 1.6, w / 2 - 1.6),
      z: range(r, -d / 2 + 2.2, d / 2 - 3.4),
    })
  }
  return spread(out, w)
}

/** Separa enemigos que salen demasiado juntos (mismo ancho de sala). */
function spread(list: EnemySpec[], w: number): EnemySpec[] {
  const min = Math.min(2.4, w / 3)
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const dx = list[j].x - list[i].x
      const dz = list[j].z - list[i].z
      if (Math.hypot(dx, dz) < min) list[j].x += min * (dx >= 0 ? 1 : -1)
    }
  }
  return list
}

/** Decoración: antorchas en las paredes, pilares, escombros, brazeres, sarcófagos. */
function propsFor(r: Random, theme: Theme, kind: RoomKind, w: number, d: number, h: number): PropSpec[] {
  const props: PropSpec[] = []
  const torchStep = 5.2
  const count = Math.max(2, Math.floor(d / torchStep))
  for (let i = 0; i < count; i += 1) {
    const z = -d / 2 + (d / (count + 1)) * (i + 1)
    props.push({ kind: 'torch', x: -w / 2 + 0.34, z, rot: Math.PI / 2, lit: true })
    props.push({ kind: 'torch', x: w / 2 - 0.34, z, rot: -Math.PI / 2, lit: true })
  }
  props.push({ kind: 'torch', x: 0, z: d / 2 - 0.5, rot: Math.PI, lit: true })

  // Pilares dobles en salas grandes: rompen la línea de visión del laberinto.
  if (d > 12) {
    const rows = Math.floor(d / 7)
    for (let i = 1; i <= rows; i += 1) {
      const z = -d / 2 + (d / (rows + 1)) * i
      props.push({ kind: 'pillar', x: -w / 2 + 2.1, z })
      props.push({ kind: 'pillar', x: w / 2 - 2.1, z })
    }
  }
  if (kind === 'boss') props.push({ kind: 'brazier', x: -w / 2 + 2.4, z: -d / 2 + 2.4, lit: true }, { kind: 'brazier', x: w / 2 - 2.4, z: -d / 2 + 2.4, lit: true })

  // Trampas de escombros y cajas: tapones visuales que además colisionan.
  const clutter = int(r, 1, kind === 'entry' ? 2 : 4)
  const kinds: PropSpec['kind'][] = theme.id === 'cripta' ? ['rubble', 'coffin', 'stump', 'chain'] : ['rubble', 'crates', 'stump', 'chain']
  for (let i = 0; i < clutter; i += 1) {
    props.push({ kind: pick(r, kinds), x: range(r, -w / 2 + 2, w / 2 - 2), z: range(r, -d / 2 + 2.4, d / 2 - 4), rot: range(r, 0, Math.PI * 2), scale: range(r, 0.85, 1.25) })
  }
  if (h > 5.2) props.push({ kind: 'banner', x: -w / 2 + 0.4, z: -d / 2 + 3.2, rot: Math.PI / 2 }, { kind: 'banner', x: w / 2 - 0.4, z: -d / 2 + 3.2, rot: -Math.PI / 2 })
  return props
}

function nichesFor(r: Random, _w: number, d: number): NicheSpec[] {
  const out: NicheSpec[] = []
  const count = int(r, 1, 3)
  for (let i = 0; i < count; i += 1) {
    out.push({ side: r() > 0.5 ? 'left' : 'right', z: range(r, -d / 2 + 3, d / 2 - 5), width: range(r, 1.8, 2.8), depth: range(r, 1.1, 1.9) })
  }
  return out
}

/**
 * Describe la sala `room` del nivel `level`. La sala final del nivel es la del guardián y la
 * siguiente ya no existe: la última sala del último nivel es la puerta de escape.
 */
export function roomSpec(level: number, room: number, runSeed = 20261122): RoomSpec {
  const plan = planLevel(level, runSeed)
  const kind = plan[Math.min(plan.length - 1, Math.max(0, room))]
  const seed = roomSeed(level, room, runSeed)
  const r = rng(seed)
  const theme = themeForLevel(level)

  let w = range(r, 9, 12)
  let d = kind === 'entry' ? range(r, 9, 11) : range(r, 12, 17)
  let h = kind === 'boss' || kind === 'exit' ? range(r, 6.4, 7.4) : range(r, 4.4, 5.6)
  if (kind === 'exit') { w = range(r, 10, 12); d = range(r, 11, 13) }

  // Un puzle por sala de tipo puzzle/mixed; el orden de salas lo fija la semilla de la sala.
  const needsPuzzle = kind === 'puzzle' || kind === 'mixed' || kind === 'treasure'
  const puzzle = needsPuzzle ? shuffle(r, PUZZLES)[0] : undefined

  return {
    index: room,
    kind,
    w: round1(w),
    d: round1(d),
    h: round1(h),
    theme,
    props: propsFor(r, theme, kind, w, d, h),
    niches: nichesFor(r, w, d),
    enemies: enemiesFor(r, kind, level, w, d),
    puzzle,
    seed,
    isExit: kind === 'exit',
  }
}

/** Salas totales del nivel. */
export const levelSize = (level: number, runSeed: number): number => planLevel(level, runSeed).length

function round1(v: number): number {
  return Math.round(v * 2) / 2
}
