import { describe, expect, it } from 'vitest'
import { CONFIG } from '../src/game/config'
import { THEMES, levelSize, planLevel, roomSeed, roomSpec, themeForLevel } from '../src/game/dungeon'
import { int, pick, range, rng, shuffle, type Random } from '../src/game/rng'
import { roomsForLevel, type PuzzleKind, type RoomKind } from '../src/game/rules'
import type { PropKind, RoomSpec } from '../src/game/types'

/**
 * El generador de mazmorras tiene que ser puro: la misma semilla pinta la misma sala en cada
 * carga, así que el tiempo de escape de dos jugadores es comparable. Aquí se audita el
 * determinismo (rng -> roomSeed -> roomSpec -> planLevel) y las invariantes de cada sala.
 */

const SEED = 20261122
const PUZZLE_KINDS: PuzzleKind[] = ['levers', 'plates', 'crystals', 'portals', 'runes', 'orbs']
const KINDS: RoomKind[] = ['entry', 'puzzle', 'combat', 'mixed', 'treasure', 'boss', 'exit']
const PROP_KINDS: PropKind[] = ['pillar', 'rubble', 'torch', 'banner', 'chain', 'coffin', 'crates', 'stump', 'brazier', 'arch']

function sequence(r: Random, n: number): number[] {
  return Array.from({ length: n }, () => r())
}

/** Huella de la sala SIN la semilla: dos salas son «distintas» si cambia su contenido. */
function signature(spec: RoomSpec): string {
  return [
    spec.index,
    spec.kind,
    spec.w,
    spec.d,
    spec.h,
    spec.theme.id,
    spec.props.map((p) => `${p.kind}:${p.x}:${p.z}`).join('|'),
    spec.niches.map((n) => `${n.side}:${n.z}:${n.width}:${n.depth}`).join('|'),
    spec.enemies.map((e) => `${e.kind}:${e.x}:${e.z}`).join('|'),
    spec.puzzle ?? '-',
  ].join(' / ')
}

/** Recorre todo el recorrido (niveles 1..max) sala a sala para una semilla dada. */
function allRooms(seed: number): RoomSpec[] {
  const out: RoomSpec[] = []
  for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
    const size = levelSize(level, seed)
    for (let room = 0; room < size; room += 1) out.push(roomSpec(level, room, seed))
  }
  return out
}

describe('rng determinista', () => {
  it('repite la misma secuencia con la misma semilla', () => {
    expect(sequence(rng(1234), 12)).toEqual(sequence(rng(1234), 12))
    expect(sequence(rng(1234), 12)).not.toEqual(sequence(rng(1235), 12))
    expect(rng(SEED)()).toBe(rng(SEED)())
  })

  it('emite flotantes dentro de [0, 1)', () => {
    for (const seed of [0, 1, -7, 42, 2 ** 31]) {
      for (const v of sequence(rng(seed), 500)) {
        expect(Number.isFinite(v)).toBe(true)
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThan(1)
      }
    }
  })

  it('`range` respeta sus cotas, también con números negativos', () => {
    const r = rng(99)
    for (let i = 0; i < 400; i += 1) {
      const v = range(r, 1.5, 4.5)
      expect(v).toBeGreaterThanOrEqual(1.5)
      expect(v).toBeLessThan(4.5)
      const n = range(r, -3, -1)
      expect(n).toBeGreaterThanOrEqual(-3)
      expect(n).toBeLessThan(-1)
    }
    // No devuelve siempre el mismo valor: cubre el intervalo.
    const wide = Array.from({ length: 40 }, (_, i) => range(rng(i), 10, 11))
    expect(new Set(wide).size).toBe(wide.length)
    expect(Math.min(...wide)).toBeLessThan(10.5)
    expect(Math.max(...wide)).toBeGreaterThan(10.5)
  })

  it('`int` devuelve enteros e incluye ambos extremos', () => {
    const r = rng(2024)
    const seen = new Set<number>()
    for (let i = 0; i < 600; i += 1) {
      const v = int(r, 3, 7)
      expect(Number.isInteger(v)).toBe(true)
      expect(v).toBeGreaterThanOrEqual(3)
      expect(v).toBeLessThanOrEqual(7)
      seen.add(v)
    }
    expect(Math.min(...seen)).toBe(3)
    expect(Math.max(...seen)).toBe(7)
    // Un intervalo degenerado no puede desviarse.
    expect(int(rng(1), 4, 4)).toBe(4)
  })

  it('`pick` nunca se sale de la lista', () => {
    const pool = ['esqueleto', 'slime', 'murciélago'] as const
    const seen = new Set<string>()
    for (let i = 0; i < 300; i += 1) {
      const v = pick(rng(i), pool)
      expect(pool).toContain(v)
      seen.add(v)
    }
    expect(seen.size).toBe(pool.length)
    // Con una lista de un elemento no hay donde elegir.
    expect(pick(rng(3), ['unico'])).toBe('unico')
  })

  it('`shuffle` reparte la misma colección sin tocar la original', () => {
    const original = [1, 2, 3, 4, 5, 6, 7, 8]
    const mixed = shuffle(rng(3), original)
    expect(mixed).toHaveLength(original.length)
    expect([...mixed].sort((a, b) => a - b)).toEqual(original)
    expect(new Set(mixed).size).toBe(original.length)
    expect(original).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('`shuffle` es determinista y depende de la semilla', () => {
    const deck = ['a', 'b', 'c', 'd', 'e', 'f']
    expect(shuffle(rng(8), deck)).toEqual(shuffle(rng(8), deck))
    expect(shuffle(rng(8), deck)).not.toEqual(shuffle(rng(9), deck))
    // Barajar una lista vacía o de un elemento no debe romper nada.
    expect(shuffle(rng(1), [])).toEqual([])
    expect(shuffle(rng(1), ['x'])).toEqual(['x'])
  })
})

describe('semilla de sala y temática', () => {
  it('`roomSeed` es estable para el mismo (nivel, sala, semilla de partida)', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      for (let room = 0; room < levelSize(level, SEED); room += 1) {
        const seed = roomSeed(level, room, SEED)
        expect(seed).toBe(roomSeed(level, room, SEED))
        expect(Number.isInteger(seed)).toBe(true)
        // `>>> 0`: siempre un uint32 válido para Mulberry32.
        expect(seed).toBeGreaterThanOrEqual(0)
        expect(seed).toBeLessThan(2 ** 32)
      }
    }
  })

  it('cambiar nivel, sala o semilla cambia la semilla de la sala', () => {
    const seen = new Set<number>()
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      for (let room = 0; room < 10; room += 1) {
        const seed = roomSeed(level, room, SEED)
        expect(seen.has(seed)).toBe(false)
        seen.add(seed)
        expect(roomSeed(level, room, SEED + 1)).not.toBe(seed)
        expect(roomSeed(level, room + 1, SEED)).not.toBe(seed)
      }
    }
    expect(seen.size).toBe(CONFIG.run.maxLevel * 10)
  })

  it('`themeForLevel` cubre los seis temas del recorrido', () => {
    expect(THEMES).toHaveLength(CONFIG.run.maxLevel)
    expect(new Set(THEMES.map((t) => t.id)).size).toBe(CONFIG.run.maxLevel)
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const theme = themeForLevel(level)
      expect(theme).toBe(THEMES[level - 1])
      expect(theme.id.length).toBeGreaterThan(0)
      for (const hex of [theme.fog, theme.wallTint, theme.floorTint, theme.ceilTint, theme.torch, theme.rune]) {
        expect(hex).toMatch(/^#[0-9a-f]{6}$/)
      }
      expect(theme.fogDensity).toBeGreaterThan(0)
      expect(theme.water).toBeGreaterThanOrEqual(0)
      expect(theme.water).toBeLessThanOrEqual(1)
      expect(theme.moss).toBeGreaterThanOrEqual(0)
      expect(theme.moss).toBeLessThanOrEqual(1)
      // Cada nivel pinta distinto: no hay dos temas iguales repetidos en el recorrido.
      const other = themeForLevel(level === CONFIG.run.maxLevel ? level - 1 : level + 1)
      expect(other.id).not.toBe(theme.id)
    }
  })

  it('no se sale del array de temas con niveles imposibles', () => {
    for (const level of [-10, 0, 7, 99, 1e6]) expect(THEMES).toContain(themeForLevel(level))
    expect(themeForLevel(99)).toBe(THEMES[THEMES.length - 1])
    expect(themeForLevel(0)).toBe(THEMES[0])
  })
})

describe('determinismo del generador', () => {
  it('`planLevel` repite el mismo plan con la misma semilla', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      expect(planLevel(level, SEED)).toEqual(planLevel(level, SEED))
      expect(planLevel(level, SEED)).toEqual(roomsForLevel(level))
      // Cada llamada devuelve un array nuevo: nadie puede mutar el plan compartido.
      expect(planLevel(level, SEED)).not.toBe(planLevel(level, SEED))
    }
  })

  it('el plan de salas solo depende del nivel: la semilla de partida hoy se ignora', () => {
    // `planLevel(level, _runSeed)` descarta la semilla (par con guion bajo). Test de carácter:
    // si algún día el reparto de salas tiene que cambiar por partida, este `it` falla primero.
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      expect(planLevel(level, 1)).toEqual(planLevel(level, 987654321))
      expect(levelSize(level, 1)).toBe(levelSize(level, 2))
    }
  })

  it('las salas se regeneran al cambiar de nivel', () => {
    let previous: RoomKind[] = []
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const plan = planLevel(level, SEED)
      if (previous.length > 0) expect(plan).not.toEqual(previous)
      expect(plan[0]).toBe('entry')
      expect(plan[plan.length - 2]).toBe('boss')
      expect(plan[plan.length - 1]).toBe('exit')
      previous = plan
    }
  })

  it('`roomSpec` repite la sala idéntica cada vez que se pide', () => {
    const first = allRooms(SEED)
    const second = allRooms(SEED)
    expect(second).toHaveLength(first.length)
    for (let i = 0; i < first.length; i += 1) {
      const a = first[i]!
      const b = second[i]!
      // Objeto nuevo en cada llamada, contenido idéntico.
      expect(b).toEqual(a)
      expect(b).not.toBe(a)
      expect(b.props).toHaveLength(a.props.length)
      expect(b.niches).toHaveLength(a.niches.length)
      expect(b.enemies).toHaveLength(a.enemies.length)
      expect(signature(b)).toBe(signature(a))
      expect(b.seed).toBe(a.seed)
    }
  })

  it('otra semilla de partida construye otra sala del mismo tipo', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const size = levelSize(level, SEED)
      for (let room = 0; room < size; room += 1) {
        const mine = roomSpec(level, room, SEED)
        const other = roomSpec(level, room, SEED + 41)
        // El tipo de sala lo fija el plan; la disposición y el puzle, la semilla.
        expect(other.kind).toBe(mine.kind)
        expect(other.theme).toBe(mine.theme)
        expect(other.seed).not.toBe(mine.seed)
        expect(signature(other)).not.toBe(signature(mine))
        expect(other).not.toEqual(mine)
      }
    }
  })

  it('sin semilla explícita se usa la semilla por defecto del generador', () => {
    // `world.ts` arranca llamando a `roomSpec(1, 0)` sin semilla: tiene que ser reproducible.
    expect(roomSpec(1, 0)).toEqual(roomSpec(1, 0, SEED))
    expect(roomSpec(3, 2)).toEqual(roomSpec(3, 2, 20261122))
  })

  it('las dimensiones redondean a medios metro para encajar con las colisiones', () => {
    for (const spec of allRooms(7)) {
      for (const v of [spec.w, spec.d, spec.h]) expect(Math.round(v * 2)).toBe(v * 2)
    }
  })
})

describe('invariantes de cada sala', () => {
  it('las dimensiones se mantienen dentro de los rangos del generador', () => {
    for (const spec of allRooms(SEED)) {
      expect(KINDS).toContain(spec.kind)
      expect(spec.w).toBeGreaterThanOrEqual(9)
      expect(spec.w).toBeLessThanOrEqual(12)
      expect(spec.d).toBeGreaterThanOrEqual(9)
      expect(spec.d).toBeLessThanOrEqual(17)
      expect(spec.h).toBeGreaterThanOrEqual(4.4)
      expect(spec.h).toBeLessThanOrEqual(7.5)
    }
  })

  it('la entrada es corta y el guardián y la salida son salas altas', () => {
    for (const spec of allRooms(SEED)) {
      if (spec.kind === 'entry') expect(spec.d).toBeLessThanOrEqual(11)
      if (spec.kind === 'exit') {
        expect(spec.d).toBeGreaterThanOrEqual(11)
        expect(spec.d).toBeLessThanOrEqual(13)
        expect(spec.w).toBeGreaterThanOrEqual(10)
      }
      // Techo alto solo donde toca: la sala del jefe y la puerta de escape.
      if (spec.kind === 'boss' || spec.kind === 'exit') expect(spec.h).toBeGreaterThanOrEqual(6.4)
      else expect(spec.h).toBeLessThanOrEqual(5.6)
    }
  })

  it('`isExit` solo brilla en la última sala del nivel', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const plan = planLevel(level, SEED)
      let marked = 0
      for (let room = 0; room < plan.length; room += 1) {
        const spec = roomSpec(level, room, SEED)
        expect(spec.index).toBe(room)
        expect(spec.kind).toBe(plan[room])
        expect(spec.isExit === true).toBe(spec.kind === 'exit')
        if (spec.isExit) {
          marked += 1
          expect(room).toBe(plan.length - 1)
        }
      }
      expect(marked).toBe(1)
    }
  })

  it('la sala de entrada y la de salida no tienen enemigos', () => {
    for (const spec of allRooms(SEED)) {
      if (spec.kind === 'entry' || spec.kind === 'exit') expect(spec.enemies).toHaveLength(0)
      // El resto de la mazmorra siempre ofrece acción o un puzle que resolver.
      else expect(spec.enemies.length + (spec.puzzle ? 1 : 0)).toBeGreaterThan(0)
    }
  })

  it('la sala del guardián tiene exactamente un jefe', () => {
    const bosses = allRooms(SEED).filter((s) => s.kind === 'boss')
    expect(bosses).toHaveLength(CONFIG.run.maxLevel)
    for (const spec of bosses) {
      const guardians = spec.enemies.filter((e) => e.kind === 'boss')
      expect(guardians).toHaveLength(1)
      // El guardián se planta al fondo de la sala, de cara a la puerta por la que entra CHIRUZ.
      expect(guardians[0]!.x).toBe(0)
      expect(guardians[0]!.z).toBeLessThan(0)
      expect(spec.enemies.length).toBeGreaterThan(1)
    }
  })

  it('los enemigos y las antorchas caen dentro de la sala', () => {
    const margin = 0.5
    for (const spec of allRooms(SEED)) {
      for (const e of spec.enemies) {
        expect(Number.isFinite(e.x)).toBe(true)
        expect(Number.isFinite(e.z)).toBe(true)
        expect(Math.abs(e.z)).toBeLessThanOrEqual(spec.d / 2 + margin)
        expect(['skeleton', 'slime', 'bat', 'boss']).toContain(e.kind)
      }
      for (const p of spec.props) {
        expect(PROP_KINDS).toContain(p.kind)
        expect(Number.isFinite(p.x)).toBe(true)
        expect(Number.isFinite(p.z)).toBe(true)
        expect(Math.abs(p.z)).toBeLessThanOrEqual(spec.d / 2 + margin)
        if (p.kind === 'torch') expect(Math.abs(p.x)).toBeLessThanOrEqual(spec.w / 2 + margin)
      }
      expect(spec.props.length).toBeGreaterThan(0)
    }
  })

  it('ninguna sala se queda a oscuras y el guardián estrena braseros', () => {
    for (const spec of allRooms(SEED)) {
      const torches = spec.props.filter((p) => p.kind === 'torch')
      expect(torches.length).toBeGreaterThanOrEqual(5)
      expect(torches.every((t) => t.lit === true)).toBe(true)
      const braziers = spec.props.filter((p) => p.kind === 'brazier')
      expect(braziers).toHaveLength(spec.kind === 'boss' ? 2 : 0)
    }
  })

  it('los nichos tallados caben en la pared de fondo', () => {
    for (const spec of allRooms(SEED)) {
      expect(spec.niches.length).toBeGreaterThanOrEqual(1)
      expect(spec.niches.length).toBeLessThanOrEqual(3)
      for (const n of spec.niches) {
        expect(['left', 'right']).toContain(n.side)
        expect(n.width).toBeGreaterThanOrEqual(1.8)
        expect(n.width).toBeLessThanOrEqual(2.8)
        expect(n.depth).toBeGreaterThanOrEqual(1.1)
        expect(n.depth).toBeLessThanOrEqual(1.9)
        expect(Number.isFinite(n.z)).toBe(true)
        expect(Math.abs(n.z)).toBeLessThanOrEqual(spec.d / 2)
      }
    }
  })

  it('las salas de desafío llevan uno de los seis puzles y el resto ninguno', () => {
    const puzzleRooms: RoomKind[] = ['puzzle', 'mixed', 'treasure']
    const used = new Set<PuzzleKind>()
    for (const seed of [1, 7, SEED, 987654321]) {
      for (const spec of allRooms(seed)) {
        if (puzzleRooms.includes(spec.kind)) {
          expect(spec.puzzle).toBeDefined()
          expect(PUZZLE_KINDS).toContain(spec.puzzle)
          used.add(spec.puzzle as PuzzleKind)
        } else {
          expect(spec.puzzle).toBeUndefined()
        }
      }
    }
    // Recorriendo toda la mazmorra y cambiando la semilla salen los seis desafíos.
    expect([...used].sort()).toEqual([...PUZZLE_KINDS].sort())
  })

  it('el nivel manda la temática y el número de salas del recorrido', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const specs = Array.from({ length: levelSize(level, SEED) }, (_, room) => roomSpec(level, room, SEED))
      expect(specs).toHaveLength(roomsForLevel(level).length)
      expect(specs.map((s) => s.kind)).toEqual(roomsForLevel(level))
      expect(new Set(specs.map((s) => s.theme.id))).toEqual(new Set([themeForLevel(level).id]))
      // Ninguna sala del nivel comparte semilla con otra: todas son reproducibles a la vez que únicas.
      expect(new Set(specs.map((s) => s.seed)).size).toBe(specs.length)
    }
  })

  it('una sala fuera de rango se queda en la entrada o en la puerta de escape', () => {
    const before = roomSpec(2, -5, SEED)
    const after = roomSpec(2, 99, SEED)
    expect(before.kind).toBe('entry')
    expect(before.isExit).toBe(false)
    expect(after.kind).toBe('exit')
    expect(after.isExit).toBe(true)
    // El índice se devuelve tal cual, aunque el tipo de sala esté recortado al plan.
    expect(after.index).toBe(99)
    expect(before.index).toBe(-5)
  })
})
