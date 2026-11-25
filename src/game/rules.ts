import { CONFIG } from './config'

/**
 * Reglas puras de la partida: vida, tiempo, fragmentos, salas, niveles y final.
 * Sin three.js, sin Rapier y sin DOM: las escenas reportan eventos, leen el estado resultante
 * y los tests cubren todas las reglas aquí.
 */
export type RunPhase = 'playing' | 'won' | 'lost'
export type LoseReason = 'health'

/** Tipos de sala que puede contener un nivel. */
export type RoomKind = 'entry' | 'puzzle' | 'combat' | 'mixed' | 'treasure' | 'boss' | 'exit'

/** Los seis desafíos distintos que abren la puerta siguiente. */
export type PuzzleKind = 'levers' | 'plates' | 'crystals' | 'portals' | 'runes' | 'orbs'

export type RunState = {
  unranked: boolean
  phase: RunPhase
  loseReason?: LoseReason
  /** Nivel de la mazmorra (1 = lo más profundo, 6 = la salida). */
  level: number
  /** Índice de sala dentro del nivel; 0 es la sala de entrada. */
  room: number
  /** Salas totales del nivel actual. */
  rooms: number
  roomKind: RoomKind
  health: number
  maxHealth: number
  invulnerable: number
  /** Fragmentos de llave recogidos y necesarios para la puerta de escape. */
  fragments: number
  fragmentsNeeded: number
  /** Cristales mágicos entregados a la ranura de la sala actual. */
  crystalsIn: number
  /** Monedas sueltas: suben la puntuación final. */
  coins: number
  kills: number
  puzzlesSolved: number
  /** Tiempo transcurrido desde que CHIRUZ despertó (s). */
  elapsed: number
  /** Marcas de inicio de cada nivel para el resumen. */
  levelTimes: number[]
  /** Mejor tiempo de escape registrado por el jugador (ms). 0 = sin marca. */
  bestTime: number
}

const ROOM_PLAN: RoomKind[] = ['entry', 'puzzle', 'combat', 'mixed', 'puzzle', 'treasure', 'mixed', 'boss', 'exit']

/** Cristales que admite la ranura de una sala: el puzle y el estado comparten esta cifra. */
export const CRYSTALS_PER_PUZZLE = 3

/** Salas de un nivel: la entrada, desafíos variados y, al final, el guardián y la salida. */
export function roomsForLevel(level: number): RoomKind[] {
  const extra = CONFIG.dungeon.roomsPerLevelBase + Math.min(CONFIG.dungeon.roomsPerLevelExtra, Math.floor(level / 2))
  const out: RoomKind[] = [ROOM_PLAN[0]]
  const pool: RoomKind[] = ['puzzle', 'combat', 'mixed', 'puzzle', 'treasure', 'mixed']
  for (let i = 1; i < extra - 2; i += 1) out.push(pool[(i + level) % pool.length])
  out.push('boss', 'exit')
  return out
}

export function createRun(rules = CONFIG): RunState {
  const rooms = roomsForLevel(rules.run.startLevel)
  return {
    unranked: false,
    phase: 'playing',
    level: rules.run.startLevel,
    room: 0,
    rooms: rooms.length,
    roomKind: rooms[0],
    health: rules.run.maxHealth,
    maxHealth: rules.run.maxHealth,
    invulnerable: 0,
    fragments: 0,
    fragmentsNeeded: 3,
    crystalsIn: 0,
    coins: 0,
    kills: 0,
    puzzlesSolved: 0,
    elapsed: 0,
    levelTimes: [],
    bestTime: 0,
  }
}

/** Reanudar una partida guardada: conserva progreso y recalcula el plan de salas. */
export function runFromSave(s: Partial<RunState>, rules = CONFIG): RunState {
  const base = createRun(rules)
  const level = clamp(s.level ?? base.level, 1, rules.run.maxLevel)
  const rooms = roomsForLevel(level)
  const room = clamp(s.room ?? 0, 0, rooms.length - 1)
  return {
    ...base,
    ...s,
    level,
    rooms: rooms.length,
    room,
    roomKind: rooms[room],
    phase: 'playing',
    loseReason: undefined,
    unranked: s.unranked === true,
    health: clamp(s.health ?? base.health, 1, rules.run.maxHealth),
    maxHealth: rules.run.maxHealth,
    invulnerable: 0,
  }
}

export function tick(s: RunState, dt: number): RunState {
  if (s.phase !== 'playing') return s
  return {
    ...s,
    elapsed: s.elapsed + dt,
    invulnerable: Math.max(0, s.invulnerable - dt),
  }
}

/** Un enemigo fue derrotado: suelta monedas y, a veces, un fragmento de llave. */
export function onKill(s: RunState, droppedFragment: boolean, rules = CONFIG): { state: RunState; coins: number } {
  if (s.phase !== 'playing') return { state: s, coins: 0 }
  const coins = rules.loot.coinPerKill
  // El fragmento extra no cuenta: la llave nunca se ve «4/3» en el HUD.
  const fragments = Math.min(s.fragmentsNeeded, s.fragments + (droppedFragment ? 1 : 0))
  return {
    state: {
      ...s,
      kills: s.kills + 1,
      coins: s.coins + coins,
      fragments,
    },
    coins,
  }
}

/** Recoger monedas o un cristal suelto. */
export function pickup(s: RunState, kind: 'coin' | 'crystal' | 'fragment', amount = 1): RunState {
  if (s.phase !== 'playing') return s
  if (kind === 'coin') return { ...s, coins: s.coins + amount }
  if (kind === 'fragment') return { ...s, fragments: Math.min(s.fragmentsNeeded, s.fragments + amount) }
  return { ...s, crystalsIn: Math.min(CRYSTALS_PER_PUZZLE, s.crystalsIn + amount) }
}

/** Daño recibido. Se ignora durante la invulnerabilidad post-golpe. */
export function damage(s: RunState, amount: number, rules = CONFIG): { state: RunState; hurt: boolean } {
  if (s.phase !== 'playing') return { state: s, hurt: false }
  if (s.invulnerable > 0) return { state: s, hurt: false }
  const health = Math.max(0, s.health - amount)
  const next: RunState = { ...s, health, invulnerable: rules.run.invulnerable }
  if (health <= 0) return { state: { ...next, phase: 'lost', loseReason: 'health' }, hurt: true }
  return { state: next, hurt: true }
}

/** Curarse con una antorcha encendida o una poción de luz. */
export function heal(s: RunState, amount: number, rules = CONFIG): RunState {
  if (s.phase !== 'playing') return s
  return { ...s, health: Math.min(rules.run.maxHealth, s.health + amount) }
}

/** La sala actual quedó despejada: avanza a la siguiente puerta. */
export function advanceRoom(s: RunState, rooms: RoomKind[]): { state: RunState; entered: boolean } {
  if (s.phase !== 'playing') return { state: s, entered: false }
  const room = s.room + 1
  if (room >= rooms.length) return { state: s, entered: false }
  return { state: { ...s, room, roomKind: rooms[room], crystalsIn: 0 }, entered: true }
}

/**
 * La puerta de escape solo cede con los tres fragmentos de llave. Devuelve `false` sin
 * consumir fragmentos cuando aún le faltan a CHIRUZ.
 */
export function escape(s: RunState): RunState {
  if (s.phase !== 'playing') return s
  if (s.fragments < s.fragmentsNeeded) return s
  const levelTimes = [...s.levelTimes, Math.round(s.elapsed)]
  return { ...s, phase: 'won', levelTimes }
}

/** Puntuación final: tiempo de escape, monedas, puzles y enemigos derrotados. */
export function finalScore(s: RunState): number {
  return Math.round(s.coins * 25 + s.puzzlesSolved * 400 + s.kills * 60)
}

/** El resultado online es el tiempo de escape en milisegundos (menor = mejor). */
export function escapeTimeMs(s: RunState): number {
  return Math.round(s.elapsed * 1000)
}

/**
 * Estrellas del resumen: 1 por escapar, +1 por resolver casi todos los puzles del recorrido
 * y +1 por salir con la vida casi intacta.
 */
export function stars(s: RunState): number {
  if (s.phase !== 'won') return 0
  let n = 1
  if (s.puzzlesSolved >= 4) n += 1
  if (s.health >= s.maxHealth * 0.7) n += 1
  return n
}

export function formatClock(seconds: number): string {
  // `mm:ss` con minutos acolchados: el mismo formato que la UI usa para el récord local y para
  // las filas de la clasificación, así que todas las marcas se leen igual.
  if (!Number.isFinite(seconds)) return '00:00'
  const whole = Math.max(0, Math.floor(seconds))
  const m = Math.floor(whole / 60)
  const s = whole % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/** Nombre legible del nivel para el HUD y las transiciones. */
export function levelName(level: number): string {
  const names = ['Celdas Inundadas', 'Cripta de los Huesos', 'Galería de las Runas', 'Fosa de los Slimes', 'Pórtigo Roto', 'Sala del Guardián']
  return names[Math.min(names.length, Math.max(1, level)) - 1] ?? names[names.length - 1]
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v)))
}
