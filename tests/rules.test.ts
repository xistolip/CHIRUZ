import { describe, expect, it } from 'vitest'
import { CONFIG, DEFAULT_CONFIG } from '../src/game/config'
import { levelSize } from '../src/game/dungeon'
import {
  CRYSTALS_PER_PUZZLE,
  advanceRoom,
  createRun,
  damage,
  escape,
  escapeTimeMs,
  finalScore,
  formatClock,
  heal,
  levelName,
  onKill,
  pickup,
  roomsForLevel,
  runFromSave,
  stars,
  tick,
  type RoomKind,
  type RunState,
} from '../src/game/rules'

/**
 * Reglas puras de CHIRUZ: sin three.js, sin físicas y sin DOM. Todo lo que se comprueba aquí
 * es la contratos que el mundo 3D firma con el jugador (vida, tiempo, fragmentos y final).
 */

/** Copia profunda de un estado para poder comparar contra el original tras cada llamada pura. */
function snapshot(s: RunState): RunState {
  return structuredClone(s)
}

/** Reglas de tuning alternativas: `MutableConfig` no está exportado, así que se deriva de CONFIG. */
function rulesWith(patch: (rules: typeof CONFIG) => void): typeof CONFIG {
  const rules = structuredClone(DEFAULT_CONFIG) as unknown as typeof CONFIG
  patch(rules)
  return rules
}

const KINDS: RoomKind[] = ['entry', 'puzzle', 'combat', 'mixed', 'treasure', 'boss', 'exit']

describe('state of a fresh run', () => {
  it('despierta en el nivel 1, sala de entrada, con tres fragmentos por buscar', () => {
    const s = createRun()
    expect(s.phase).toBe('playing')
    expect(s.level).toBe(1)
    expect(CONFIG.run.startLevel).toBe(1)
    expect(s.room).toBe(0)
    expect(s.roomKind).toBe('entry')
    expect(s.fragmentsNeeded).toBe(3)
    expect(s.fragments).toBe(0)
  })

  it('arranca con la vida completa, sin botín y sin reloj', () => {
    const s = createRun()
    expect(s.health).toBe(CONFIG.run.maxHealth)
    expect(s.maxHealth).toBe(CONFIG.run.maxHealth)
    expect(s.health).toBe(100)
    expect(s.invulnerable).toBe(0)
    expect(s.coins).toBe(0)
    expect(s.crystalsIn).toBe(0)
    expect(s.kills).toBe(0)
    expect(s.puzzlesSolved).toBe(0)
    expect(s.elapsed).toBe(0)
    expect(s.levelTimes).toEqual([])
    expect(s.rooms).toBe(roomsForLevel(1).length)
  })

  it('no llega a ninguna marca de mejor tiempo hasta que se escapa (bestTime = 0)', () => {
    expect(createRun().bestTime).toBe(0)
    // `bestTime` es solo lectura para las reglas: quien lo escribe es la capa de juego/guardado.
    expect(escape({ ...createRun(), fragments: 3, elapsed: 10 }).bestTime).toBe(0)
  })

  it('lee las reglas de tuning que se le pasan en lugar de los valores por defecto', () => {
    const rules = rulesWith((r) => {
      r.run.startLevel = 3
      r.run.maxHealth = 60
    })
    const s = createRun(rules)
    expect(s.level).toBe(3)
    expect(s.health).toBe(60)
    expect(s.maxHealth).toBe(60)
    expect(s.rooms).toBe(roomsForLevel(3).length)
    // El nivel inicial cambia el plan de salas, no solo el número de nivel.
    expect(s.roomKind).toBe('entry')
  })

  it('no toca la CONFIG global cuando se le pasan unas reglas propias', () => {
    const rules = rulesWith((r) => {
      r.run.maxHealth = 11
      r.loot.coinPerKill = 99
    })
    createRun(rules)
    expect(CONFIG.run.maxHealth).toBe(DEFAULT_CONFIG.run.maxHealth)
    expect(CONFIG.loot.coinPerKill).toBe(DEFAULT_CONFIG.loot.coinPerKill)
  })
})

describe('resume from save', () => {
  it('reanuda el progreso y recalcula el plan de salas del nivel guardado', () => {
    const resumed = runFromSave({ level: 2, room: 3, coins: 12, kills: 4, bestTime: 98765 })
    const plan = roomsForLevel(2)
    expect(resumed.level).toBe(2)
    expect(resumed.rooms).toBe(plan.length)
    expect(resumed.room).toBe(3)
    expect(resumed.roomKind).toBe(plan[3])
    expect(resumed.coins).toBe(12)
    expect(resumed.kills).toBe(4)
    expect(resumed.bestTime).toBe(98765)
  })

  it('vuelve a poner la partida en juego y limpia invulnerabilidad y derrota', () => {
    const resumed = runFromSave({ phase: 'lost', loseReason: 'health', invulnerable: 3 })
    expect(resumed.phase).toBe('playing')
    expect(resumed.loseReason).toBeUndefined()
    expect(resumed.invulnerable).toBe(0)
  })

  it('recorta un guardado corrupto dentro de los rangos legales', () => {
    const over = runFromSave({ level: 99, room: 99, health: 5000 })
    expect(over.level).toBe(CONFIG.run.maxLevel)
    expect(over.rooms).toBe(levelSize(CONFIG.run.maxLevel, 0))
    expect(over.room).toBe(over.rooms - 1)
    expect(over.health).toBe(CONFIG.run.maxHealth)

    const under = runFromSave({ level: 0, room: -4, health: 0 })
    expect(under.level).toBe(1)
    expect(under.room).toBe(0)
    // La vida mínima de un guardado es 1: nadie despierta muerto.
    expect(under.health).toBe(1)
  })

  it('solo marca la partida como no competitiva si el guardado lo dice', () => {
    expect(runFromSave({}).unranked).toBe(false)
    expect(runFromSave({ unranked: true }).unranked).toBe(true)
    expect(runFromSave({ unranked: 'sí' as unknown as boolean }).unranked).toBe(false)
  })
})

describe('room plan per level', () => {
  it('todo nivel empieza en la entrada y termina con el guardián y la salida', () => {
    for (let level = 1; level <= 12; level += 1) {
      const plan = roomsForLevel(level)
      expect(plan[0]).toBe('entry')
      expect(plan[plan.length - 2]).toBe('boss')
      expect(plan[plan.length - 1]).toBe('exit')
    }
  })

  it('su longitud coincide con levelSize para los seis niveles', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      expect(roomsForLevel(level).length).toBe(levelSize(level, 20261122))
      expect(createRun().rooms).toBe(roomsForLevel(CONFIG.run.startLevel).length)
    }
  })

  it('crece con la profundidad sin pasar del máximo del tuning', () => {
    const sizes = [1, 2, 3, 4, 5, 6].map((level) => roomsForLevel(level).length)
    const base = CONFIG.dungeon.roomsPerLevelBase
    const max = base + CONFIG.dungeon.roomsPerLevelExtra
    for (const n of sizes) {
      // La base cuenta la entrada, el guardián y la salida.
      expect(n).toBeGreaterThanOrEqual(base)
      expect(n).toBeLessThanOrEqual(max)
    }
    for (let i = 1; i < sizes.length; i += 1) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]!)
    // Sótano y puerta: dos salas fijas, así que el nivel 1 ya tiene por dónde jugar.
    expect(sizes[0]).toBe(5)
    expect(sizes[5]).toBe(max)
  })

  it('solo usa tipos de sala conocidos y un único guardián por nivel', () => {
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const plan = roomsForLevel(level)
      for (const kind of plan) expect(KINDS).toContain(kind)
      expect(plan.filter((k) => k === 'boss')).toHaveLength(1)
      expect(plan.filter((k) => k === 'exit')).toHaveLength(1)
      expect(plan.filter((k) => k === 'entry')).toHaveLength(1)
    }
  })
})

describe('tick', () => {
  it('acumula el tiempo transcurrido sin mutar el estado entrante', () => {
    const before = createRun()
    const frozen = snapshot(before)
    const after = tick(before, 0.5)
    const again = tick(after, 0.25)
    expect(after.elapsed).toBeCloseTo(0.5)
    expect(again.elapsed).toBeCloseTo(0.75)
    expect(before).toEqual(frozen)
    expect(after).not.toBe(before)
    expect(again).not.toBe(after)
  })

  it('dos ramas partiendo del mismo estado no se pisan entre sí', () => {
    const base = { ...createRun(), elapsed: 10, coins: 4 }
    const a = tick(base, 1)
    const b = tick(base, 2)
    expect(a.elapsed).toBe(11)
    expect(b.elapsed).toBe(12)
    expect(a.coins).toBe(b.coins)
    expect(base.elapsed).toBe(10)
  })

  it('reduce la invulnerabilidad pero nunca la deja en negativo', () => {
    const hit = damage({ ...createRun(), health: 80 }, 10).state
    expect(hit.invulnerable).toBeCloseTo(CONFIG.run.invulnerable)
    expect(tick(hit, 0.1).invulnerable).toBeCloseTo(CONFIG.run.invulnerable - 0.1)
    expect(tick(hit, 10).invulnerable).toBe(0)
  })

  it('congela el reloj cuando la partida ya terminó', () => {
    for (const phase of ['won', 'lost'] as const) {
      const done: RunState = { ...createRun(), phase, elapsed: 42 }
      expect(tick(done, 1)).toBe(done)
      expect(tick(done, 1).elapsed).toBe(42)
    }
  })
})

describe('damage and heal', () => {
  it('un golpe baja la vida y activa la invulnerabilidad post-golpe', () => {
    const s = createRun()
    const res = damage(s, CONFIG.run.contactDamage)
    expect(res.hurt).toBe(true)
    expect(res.state.health).toBe(CONFIG.run.maxHealth - CONFIG.run.contactDamage)
    expect(res.state.invulnerable).toBe(CONFIG.run.invulnerable)
    expect(s.health).toBe(CONFIG.run.maxHealth)
  })

  it('mientras dura la invulnerabilidad no vuelve a hacer daño', () => {
    const first = damage(createRun(), CONFIG.run.contactDamage)
    const frozen = snapshot(first.state)
    const second = damage(first.state, CONFIG.run.projectileDamage)
    expect(second.hurt).toBe(false)
    expect(second.state).toBe(first.state)
    expect(second.state).toEqual(frozen)
    // Un tercer golpe, y tampoco.
    expect(damage(second.state, 50).hurt).toBe(false)
    expect(damage(second.state, 50).state.health).toBe(frozen.health)
  })

  it('vuelve a hacer daño en cuanto el tick apaga la invulnerabilidad', () => {
    const afterHit = tick(damage(createRun(), 10).state, CONFIG.run.invulnerable + 0.01)
    expect(afterHit.invulnerable).toBe(0)
    const res = damage(afterHit, 10)
    expect(res.hurt).toBe(true)
    expect(res.state.health).toBe(afterHit.health - 10)
  })

  it('la vida no baja de cero y la muerte se declara por salud', () => {
    const dying = { ...createRun(), health: 5 }
    const res = damage(dying, CONFIG.run.bossDamage)
    expect(res.hurt).toBe(true)
    expect(res.state.health).toBe(0)
    expect(res.state.phase).toBe('lost')
    expect(res.state.loseReason).toBe('health')
    // Muerto ya está: ningún golpe posterior cambia nada.
    expect(damage(res.state, 1).hurt).toBe(false)
    expect(damage(res.state, 1).state).toBe(res.state)
  })

  it('respeta la invulnerabilidad configurada en el sándwich de tuning', () => {
    const rules = rulesWith((r) => {
      r.run.invulnerable = 2.5
      r.run.maxHealth = 50
    })
    const s = createRun(rules)
    expect(damage(s, 5, rules).state.invulnerable).toBe(2.5)
  })

  it('curar sube vida pero nunca pasa del máximo', () => {
    const hurtState = damage(createRun(), 40).state
    expect(hurtState.health).toBe(60)
    expect(heal(hurtState, 25).health).toBe(85)
    expect(heal(hurtState, 999).health).toBe(CONFIG.run.maxHealth)
    // Curar tampoco muta el estado entrante.
    expect(hurtState.health).toBe(60)
  })

  it('una partida perdida no se cura con una antorcha', () => {
    const dead: RunState = { ...createRun(), phase: 'lost', loseReason: 'health', health: 0 }
    expect(heal(dead, 50)).toBe(dead)
    expect(heal(dead, 50).health).toBe(0)
  })

  it('curar con un máximo menor en las reglas tampoco se pasa', () => {
    const rules = rulesWith((r) => {
      r.run.maxHealth = 40
    })
    expect(heal(createRun(rules), 100, rules).health).toBe(40)
  })
})

describe('pickups', () => {
  it('las monedas se acumulan sin límite', () => {
    let s = createRun()
    for (let i = 0; i < 3; i += 1) s = pickup(s, 'coin')
    expect(s.coins).toBe(3)
    expect(pickup(s, 'coin', 25).coins).toBe(28)
  })

  it('los fragmentos de llave suman y no rebasan los que pide la puerta', () => {
    let s = pickup(createRun(), 'fragment')
    expect(s.fragments).toBe(1)
    s = pickup(s, 'fragment', 2)
    expect(s.fragments).toBe(3)
    expect(pickup(s, 'fragment', 9).fragments).toBe(s.fragmentsNeeded)
  })

  it('los tres tipos de botín pasan por pickup', () => {
    const s = createRun()
    expect(pickup(s, 'coin', 2).coins).toBe(2)
    expect(pickup(s, 'fragment', 2).fragments).toBe(2)
    // El cristal se suma aquí (antes lo hacía game.ts a mano) y topea en los 3 de la ranura.
    expect(pickup(s, 'crystal', 2).crystalsIn).toBe(2)
    expect(pickup(s, 'crystal', 5).crystalsIn).toBe(CRYSTALS_PER_PUZZLE)
    expect(pickup(pickup(s, 'crystal'), 'crystal', 9).crystalsIn).toBe(CRYSTALS_PER_PUZZLE)
  })

  it('nada se recoge cuando la partida ya no está en juego', () => {
    for (const phase of ['won', 'lost'] as const) {
      const done: RunState = { ...createRun(), phase, coins: 7, fragments: 1 }
      expect(pickup(done, 'coin')).toBe(done)
      expect(pickup(done, 'fragment')).toBe(done)
    }
  })
})

describe('kills', () => {
  it('contar una baja suma el botín de monedas de las reglas', () => {
    const s = { ...createRun(), kills: 2, coins: 5 }
    const res = onKill(s, false)
    expect(res.state.kills).toBe(3)
    expect(res.state.coins).toBe(5 + CONFIG.loot.coinPerKill)
    expect(res.coins).toBe(CONFIG.loot.coinPerKill)
    expect(s.kills).toBe(2)
    expect(s.coins).toBe(5)
  })

  it('el fragmento solo aparece cuando el botín lo suelta', () => {
    expect(onKill(createRun(), true).state.fragments).toBe(1)
    expect(onKill(createRun(), false).state.fragments).toBe(0)
    let drop = false
    let s = createRun()
    for (let i = 0; i < 20; i += 1) s = onKill(s, drop).state
    expect(s.kills).toBe(20)
    expect(s.fragments).toBe(0)
    // Y con la moneda puesta, la probabilidad de botín del tuning sí puede dar la llave.
    expect(CONFIG.loot.fragmentChance).toBeGreaterThan(0)
    expect(CONFIG.loot.fragmentChance).toBeLessThanOrEqual(1)
    expect(onKill(s, true).state.fragments).toBe(1)
  })

  it('un goteo de fragmentos por bajas no pasa nunca de los tres que pide la puerta', () => {
    let s = createRun()
    for (let i = 0; i < 8; i += 1) s = onKill(s, true).state
    expect(s.kills).toBe(8)
    // `onKill` recorta igual que `pickup`: el cinto del HUD jamás lee «4/3».
    expect(s.fragments).toBe(s.fragmentsNeeded)
    expect(s.fragments).toBe(3)
    // Con la cuenta llena se puede escapar...
    expect(escape(s).phase).toBe('won')
    // ...y seguir recogiendo fragmentos no mueve nada.
    expect(pickup(s, 'fragment').fragments).toBe(s.fragmentsNeeded)
  })

  it('nadie muere dos veces: sin partida en curso no hay bajas ni monedas', () => {
    const done: RunState = { ...createRun(), phase: 'lost', kills: 3 }
    const res = onKill(done, true)
    expect(res.state).toBe(done)
    expect(res.coins).toBe(0)
  })

  it('el botín por baja se puede reajustar con las reglas', () => {
    const rules = rulesWith((r) => {
      r.loot.coinPerKill = 11
    })
    expect(onKill(createRun(rules), false, rules).coins).toBe(11)
  })
})

describe('rooms and levels', () => {
  it('avanza sala a sala siguiendo el plan y limpia los cristales de la sala', () => {
    const plan = roomsForLevel(2)
    let s: RunState = { ...createRun(), level: 2, rooms: plan.length, crystalsIn: 2 }
    for (let i = 1; i < plan.length; i += 1) {
      const next = advanceRoom(s, plan)
      expect(next.entered).toBe(true)
      s = next.state
      expect(s.room).toBe(i)
      expect(s.roomKind).toBe(plan[i])
      expect(s.crystalsIn).toBe(0)
      expect(s.level).toBe(2)
    }
    expect(s.roomKind).toBe('exit')
  })

  it('fuera del plan no hay sala que entrar: la subida de nivel decide otro sistema', () => {
    const plan = roomsForLevel(1)
    const atLast: RunState = { ...createRun(), room: plan.length - 1, roomKind: 'exit', level: 1 }
    const frozen = snapshot(atLast)
    const res = advanceRoom(atLast, plan)
    expect(res.entered).toBe(false)
    expect(res.state).toBe(atLast)
    expect(res.state).toEqual(frozen)
    // Ni sube de nivel ni se sale del índice: `game.ts` es quien cruza al siguiente sótano.
    expect(res.state.level).toBe(1)
    expect(res.state.room).toBe(plan.length - 1)
  })

  it('una partida terminada no avanza de sala', () => {
    const done: RunState = { ...createRun(), phase: 'won', room: 0 }
    const res = advanceRoom(done, roomsForLevel(1))
    expect(res.entered).toBe(false)
    expect(res.state).toBe(done)
  })

  it('la puerta de escape no cede sin los tres fragmentos', () => {
    for (const fragments of [0, 1, 2]) {
      const s: RunState = { ...createRun(), fragments, elapsed: 30 }
      const res = escape(s)
      expect(res).toBe(s)
      expect(res.phase).toBe('playing')
      // No se consumen fragmentos al intentar la puerta.
      expect(res.fragments).toBe(fragments)
      expect(res.levelTimes).toEqual([])
    }
  })

  it('con los tres fragmentos CHIRUZ escapa y queda la marca del nivel', () => {
    const s: RunState = { ...createRun(), fragments: 3, elapsed: 91.4 }
    const won = escape(s)
    expect(won.phase).toBe('won')
    expect(won.fragments).toBe(3)
    expect(won.levelTimes).toEqual([91])
    expect(s.levelTimes).toEqual([])
    expect(escape(s)).not.toBe(s)
  })

  it('escapar no revive a un CHIRUZ derrotado', () => {
    const dead: RunState = { ...createRun(), phase: 'lost', loseReason: 'health', fragments: 3 }
    expect(escape(dead)).toBe(dead)
    expect(escape(dead).phase).toBe('lost')
  })
})

describe('score and summary', () => {
  it('el tiempo de escape son milisegundos y manda el más bajo', () => {
    expect(escapeTimeMs({ ...createRun(), elapsed: 0 })).toBe(0)
    expect(escapeTimeMs({ ...createRun(), elapsed: 12.345 })).toBe(12345)
    expect(escapeTimeMs({ ...createRun(), elapsed: 61.5 })).toBe(61500)
    const fast = escapeTimeMs({ ...createRun(), elapsed: 100 })
    const slow = escapeTimeMs({ ...createRun(), elapsed: 260 })
    expect(fast).toBeLessThan(slow)
  })

  it('la puntuación premia monedas, puzles y bajas', () => {
    expect(finalScore(createRun())).toBe(0)
    // 12 monedas x 25 + 3 puzles x 400 + 5 bajas x 60
    expect(finalScore({ ...createRun(), coins: 12, puzzlesSolved: 3, kills: 5 })).toBe(12 * 25 + 3 * 400 + 5 * 60)
    expect(finalScore({ ...createRun(), coins: 12, puzzlesSolved: 3, kills: 5 })).toBe(1800)
  })

  it('la puntuación no depende del reloj: el ranking online es el tiempo', () => {
    const stats = { coins: 20, puzzlesSolved: 4, kills: 6 }
    expect(finalScore({ ...createRun(), ...stats, elapsed: 90 })).toBe(finalScore({ ...createRun(), ...stats, elapsed: 900 }))
    // Pero el crono sí separa a los dos jugadores en la tabla.
    expect(escapeTimeMs({ ...createRun(), ...stats, elapsed: 90 })).toBeLessThan(escapeTimeMs({ ...createRun(), ...stats, elapsed: 900 }))
    // Cada pieza del botín tira de la puntuación hacia arriba, con el peso del puzle por delante.
    const base = finalScore({ ...createRun(), ...stats })
    expect(finalScore({ ...createRun(), ...stats, coins: stats.coins + 1 })).toBe(base + 25)
    expect(finalScore({ ...createRun(), ...stats, kills: stats.kills + 1 })).toBe(base + 60)
    expect(finalScore({ ...createRun(), ...stats, puzzlesSolved: stats.puzzlesSolved + 1 })).toBe(base + 400)
  })

  it('las estrellas: una por escapar, más puzles y vida casi intacta', () => {
    expect(stars(createRun())).toBe(0)
    const won: RunState = { ...createRun(), phase: 'won', health: CONFIG.run.maxHealth }
    expect(stars(won)).toBe(2)
    expect(stars({ ...won, puzzlesSolved: 4 })).toBe(3)
    expect(stars({ ...won, puzzlesSolved: 3 })).toBe(2)
    expect(stars({ ...won, health: 60 })).toBe(1)
    expect(stars({ ...won, health: 60, puzzlesSolved: 4 })).toBe(2)
  })

  it('las estrellas bajan conforme se deteriora el resultado (y no por correr más)', () => {
    const perfect: RunState = { ...createRun(), phase: 'won', health: CONFIG.run.maxHealth, puzzlesSolved: 6 }
    const bruised: RunState = { ...perfect, health: 30 }
    const sloppy: RunState = { ...perfect, puzzlesSolved: 1 }
    expect(stars(bruised)).toBeLessThan(stars(perfect))
    expect(stars(sloppy)).toBeLessThan(stars(perfect))
    // Ojo: el tiempo NO entra en las estrellas; el crono se premia en la tabla de tiempos.
    expect(stars({ ...perfect, elapsed: 50 })).toBe(stars({ ...perfect, elapsed: 5000 }))
  })

  it('un resumen coherente: escapar con todo da tres estrellas y el mejor tiempo', () => {
    let s = createRun()
    for (let i = 0; i < 5; i += 1) s = onKill(s, i < 3).state
    s = pickup(s, 'coin', 4)
    s = { ...s, puzzlesSolved: 4, elapsed: 120 }
    const won = escape(s)
    expect(won.phase).toBe('won')
    expect(stars(won)).toBe(3)
    expect(escapeTimeMs(won)).toBe(120000)
    expect(finalScore(won)).toBe(s.coins * 25 + 4 * 400 + s.kills * 60)
  })
})

describe('hud helpers', () => {
  it('formatea el reloj en mm:ss, igual que la UI y la clasificación', () => {
    expect(formatClock(0)).toBe('00:00')
    expect(formatClock(9.9)).toBe('00:09')
    expect(formatClock(59)).toBe('00:59')
    expect(formatClock(60)).toBe('01:00')
    expect(formatClock(65)).toBe('01:05')
    expect(formatClock(600)).toBe('10:00')
    expect(formatClock(3599.9)).toBe('59:59')
    expect(formatClock(3600)).toBe('60:00')
  })

  it('el reloj trunca los segundos, no saca negativos y agueta NaN', () => {
    expect(formatClock(125.7)).toBe('02:05')
    expect(formatClock(-3)).toBe('00:00')
    expect(formatClock(-0.5)).toBe('00:00')
    // `elapsed` NaN no debería llegar nunca, pero el HUD no puede pintarse 'NaN:NaN'.
    expect(formatClock(Number.NaN)).toBe('00:00')
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('00:00')
    for (const value of [0, 1, 61, 122, 300]) expect(formatClock(value)).toMatch(/^\d{2}:\d{2}$/)
  })

  it('los seis niveles de la mazmorra tienen nombre', () => {
    const names = new Set<string>()
    for (let level = 1; level <= CONFIG.run.maxLevel; level += 1) {
      const name = levelName(level)
      expect(typeof name).toBe('string')
      expect(name.length).toBeGreaterThan(0)
      names.add(name)
    }
    expect(names.size).toBe(CONFIG.run.maxLevel)
    expect(levelName(1)).toBe('Celdas Inundadas')
    expect(levelName(CONFIG.run.maxLevel)).toBe('Sala del Guardián')
  })

  it('no revienta con niveles fuera del recorrido', () => {
    const valid = new Set([levelName(1), levelName(6)])
    for (const level of [0, -12, 7, 99, 1e6, Number.NaN]) {
      const name = levelName(level)
      expect(typeof name).toBe('string')
      expect(name.length).toBeGreaterThan(0)
      // Fuera de rango se queda en un nombre real de la mazmorra, nunca en `undefined`.
      expect([...valid]).toContain(name)
    }
  })
})
