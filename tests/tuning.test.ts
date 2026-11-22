import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CONFIG, DEFAULT_CONFIG } from '../src/game/config'
import { tuning } from '../src/game/tuning'

/**
 * Catálogo Tweak de Manus sobre `CONFIG`. El mecanismo real, leído en `src/game/tuning.ts`:
 *  - `apply(patch)` valida y apunta el valor pedido (`requested`); SOLO los controles `LIVE`
 *    escriben en `CONFIG` en ese momento. Los `NEXT_ACTION` / `NEXT_RUN` quedan pendientes.
 *  - `activate(boundary)` materializa los pendientes de esa frontera escribiendo en `CONFIG`.
 *  - Un valor fuera de rango NO se limita a la frontera: `apply` lanza `Invalid value` y deja
 *    el estado intacto (lo rechaza el propio catálogo; aquí se comprueba tal cual).
 *  - `unranked` se enciende con `||=` en `apply` y se recalcula del todo en `activate('run')`.
 */
type Control = (typeof tuning.controls)[number]
type Boundary = 'jump' | 'dash' | 'strike' | 'run'

const BOUNDARIES: Boundary[] = ['jump', 'dash', 'strike', 'run']
const controls = [...tuning.controls]
const ids = controls.map(control => control.id)
const defaults = (): Record<string, number> =>
  Object.fromEntries(controls.map(control => [control.id, control.default] as const))

/** Devuelve el catálogo entero a los valores por defecto y materializa todas las fronteras. */
function reset(): void {
  tuning.apply(defaults())
  for (const boundary of BOUNDARIES) tuning.activate(boundary)
}

beforeEach(reset)
afterEach(reset)

/** Un valor que el catálogo acepte para este control: se prueba el mínimo y luego el máximo. */
function acceptedValue(control: Control): number {
  for (const value of [control.min, control.max].filter(candidate => candidate !== control.default)) {
    try {
      tuning.apply({ [control.id]: value })
      return value
    } catch {
      // Choca con las invariantes (andar ≤ correr, alcance ≥ 1): se prueba con el otro extremo.
    }
  }
  throw new Error(`Ningún extremo es aplicable en ${control.id}`)
}

describe('tuning: catálogo', () => {
  it('está congelado y describe los valores por defecto de CONFIG', () => {
    expect(controls.length).toBeGreaterThan(10)
    expect(Object.isFrozen(tuning.controls)).toBe(true)
    for (const control of controls) {
      expect(Object.isFrozen(control)).toBe(true)
      expect(control.type).toBe('number')
      expect(control.min).toBeLessThan(control.max)
      expect(control.step).toBeGreaterThan(0)
      expect(control.min).toBeLessThanOrEqual(control.default)
      expect(control.default).toBeLessThanOrEqual(control.max)
      expect(['LIVE', 'NEXT_ACTION', 'NEXT_RUN']).toContain(control.applyMode)
      expect(['COSMETIC', 'GAMEPLAY']).toContain(control.integrity)
      expect(control.label.trim().length).toBeGreaterThan(0)
      expect(control.description.trim().length).toBeGreaterThan(0)
      expect(ids).toContain(control.id)
    }
    expect(new Set(ids).size).toBe(controls.length)
    expect(ids).toContain('player.walkSpeed')
    expect(ids).toContain('camera.fov')
    expect(ids).toContain('run.maxHealth')
  })

  it('read() entrega requested y active con las mismas claves del catálogo', () => {
    const { requested, active } = tuning.read()
    expect(Object.keys(requested).sort()).toEqual([...ids].sort())
    expect(Object.keys(active).sort()).toEqual([...ids].sort())
    for (const control of controls) {
      expect(requested[control.id]).toBe(control.default)
      expect(active[control.id]).toBe(control.default)
    }
  })

  it('el catálogo arranca con CONFIG igual a los valores por defecto de origen', () => {
    expect(CONFIG).toEqual(DEFAULT_CONFIG)
    expect(tuning.unranked).toBe(false)
  })
})

describe('tuning: read → apply → read', () => {
  it.each(controls.map(control => ({ id: control.id, control })))('$id conserva el valor aplicado', ({ control }) => {
    const before = tuning.read()
    const value = acceptedValue(control)

    const after = tuning.read()
    expect(after.requested[control.id]).toBe(value)

    if (control.applyMode === 'LIVE') {
      // Los LIVE escriben en `CONFIG` al instante: no hay frontera que activar.
      expect(after.active[control.id]).toBe(value)
    } else {
      // Los diferidos cambian solo la petición; el juego sigue leyendo el valor anterior.
      expect(after.active[control.id]).toBe(before.active[control.id])
      for (const boundary of BOUNDARIES) tuning.activate(boundary)
      expect(tuning.read().active[control.id]).toBe(value)
    }
  })

  it('aplicar el mismo valor dos veces es idempotente', () => {
    tuning.apply({ 'camera.fov': 90 })
    tuning.apply({ 'camera.fov': 90 })
    expect(tuning.read().active['camera.fov']).toBe(90)
    expect(CONFIG.camera.fov).toBe(90)
  })

  it('un parche vacío no cambia nada', () => {
    const snapshot = tuning.read()
    tuning.apply({})
    expect(tuning.read()).toEqual(snapshot)
  })
})

describe('tuning: validación del parche', () => {
  it('fuera de rango no se limita a la frontera: se rechaza y el estado queda intacto', () => {
    const snapshot = tuning.read()
    for (const control of controls) {
      expect(() => tuning.apply({ [control.id]: control.min - control.step }), `${control.id} por debajo`).toThrow(/Invalid value/)
      expect(() => tuning.apply({ [control.id]: control.max + control.step }), `${control.id} por encima`).toThrow(/Invalid value/)
    }
    expect(tuning.read()).toEqual(snapshot)
  })

  it('respeta la rejilla del paso', () => {
    // 3.45 no cae en la rejilla de `player.walkSpeed` (mínimo 1.5, paso 0.1).
    expect(() => tuning.apply({ 'player.walkSpeed': 3.45 })).toThrow(/Invalid increment/)
    expect(() => tuning.apply({ 'player.walkSpeed': 3.5 })).not.toThrow()
    // El valor por defecto pasa siempre, esté o no en la rejilla teórica del paso.
    expect(() => tuning.apply({ 'player.walkSpeed': 3.4 })).not.toThrow()
  })

  it('rechaza valores que no son números y claves que no existen', () => {
    const snapshot = tuning.read()
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '55', null, undefined, {}, [55]]) {
      expect(() => tuning.apply({ 'camera.fov': bad })).toThrow(/Invalid value/)
    }
    expect(() => tuning.apply({ 'enemies.queNoExiste': 5 })).toThrow(/Invalid value/)
    expect(tuning.read()).toEqual(snapshot)
  })

  it('rechaza parches que no son objetos de valores', () => {
    for (const patch of [null, undefined, 'x', 42, Number.NaN, []]) {
      expect(() => tuning.apply(patch)).toThrow(/Invalid patch/)
    }
    // Más entradas que controles registrados: tampoco se cuela.
    const tooMany = defaults()
    tooMany['player.walkSpeed'] = 2
    tooMany.cola = 1
    expect(() => tuning.apply(tooMany)).toThrow(/Invalid patch/)
  })

  it('mantiene las invariantes: andar no supera a correr y hay que poder interactuar', () => {
    expect(() => tuning.apply({ 'player.walkSpeed': 8 })).toThrow(/Walk speed/)
    expect(() => tuning.apply({ 'player.sprintSpeed': 2 })).toThrow(/Walk speed/)
    // En un mismo parche sí es legal subir los dos a la vez.
    tuning.apply({ 'player.walkSpeed': 8, 'player.sprintSpeed': 12 })
    expect(CONFIG.player.walkSpeed).toBe(8)
    expect(CONFIG.player.sprintSpeed).toBe(12)
    // El alcance tiene mínimo 1.2, así que la segunda invariante nunca se rompe sola.
    expect(() => tuning.apply({ 'player.attackReach': 1.2 })).not.toThrow()
  })
})

describe('tuning: fronteras de activación', () => {
  it('jump: el impulso de salto entra en CONFIG al saltar', () => {
    tuning.apply({ 'player.jumpSpeed': 11 })
    expect(CONFIG.player.jumpSpeed).toBe(DEFAULT_CONFIG.player.jumpSpeed)
    tuning.activate('jump')
    expect(CONFIG.player.jumpSpeed).toBe(11)
  })

  it('dash: velocidad y duración se materializan con la esquiva', () => {
    tuning.apply({ 'player.dashSpeed': 17.5, 'player.dashTime': 0.44 })
    expect(CONFIG.player.dashSpeed).toBe(DEFAULT_CONFIG.player.dashSpeed)
    expect(CONFIG.player.dashTime).toBe(DEFAULT_CONFIG.player.dashTime)
    tuning.activate('dash')
    expect(CONFIG.player.dashSpeed).toBe(17.5)
    expect(CONFIG.player.dashTime).toBe(0.44)
    // La frontera de la espada no toca lo pendiente de la esquiva.
    tuning.apply({ 'player.attackDamage': 60 })
    tuning.activate('strike')
    expect(CONFIG.player.attackDamage).toBe(60)
    expect(CONFIG.player.dashSpeed).toBe(17.5)
  })

  it('strike: daño y alcance se aplican al próximo tajo', () => {
    // Los dos controles del tajo llevan frontera `strike`: ninguno se cuela en `CONFIG` antes.
    tuning.apply({ 'player.attackDamage': 120, 'player.attackReach': 3.2 })
    expect(CONFIG.player.attackDamage).toBe(DEFAULT_CONFIG.player.attackDamage)
    expect(CONFIG.player.attackReach).toBe(DEFAULT_CONFIG.player.attackReach)
    tuning.activate('strike')
    expect(CONFIG.player.attackDamage).toBe(120)
    expect(CONFIG.player.attackReach).toBe(3.2)
    // La gravedad, en cambio, es LIVE: se escribe sin esperar a ninguna frontera.
    tuning.apply({ 'player.gravity': -30 })
    expect(CONFIG.player.gravity).toBe(-30)
  })

  it('run: vida, niveles y salas base entran al empezar una partida nueva', () => {
    tuning.apply({ 'run.maxHealth': 220, 'run.maxLevel': 2, 'dungeon.roomsPerLevelBase': 9 })
    expect(CONFIG.run.maxHealth).toBe(DEFAULT_CONFIG.run.maxHealth)
    expect(CONFIG.run.maxLevel).toBe(DEFAULT_CONFIG.run.maxLevel)
    expect(CONFIG.dungeon.roomsPerLevelBase).toBe(DEFAULT_CONFIG.dungeon.roomsPerLevelBase)
    tuning.activate('run')
    expect(CONFIG.run.maxHealth).toBe(220)
    expect(CONFIG.run.maxLevel).toBe(2)
    expect(CONFIG.dungeon.roomsPerLevelBase).toBe(9)
  })

  it('los controles sin frontera ya están escritos: activate no hace falta', () => {
    tuning.apply({ 'camera.eyeHeight': 1.9, 'run.contactDamage': 40, 'loot.coinPerKill': 12, 'player.interactDistance': 5 })
    expect(CONFIG.camera.eyeHeight).toBe(1.9)
    expect(CONFIG.run.contactDamage).toBe(40)
    expect(CONFIG.loot.coinPerKill).toBe(12)
    expect(CONFIG.player.interactDistance).toBe(5)
    for (const boundary of BOUNDARIES) tuning.activate(boundary)
    expect(CONFIG.camera.eyeHeight).toBe(1.9)
  })

  it('activate sin nada pendiente deja CONFIG intacta', () => {
    for (const boundary of BOUNDARIES) tuning.activate(boundary)
    expect(CONFIG).toEqual(DEFAULT_CONFIG)
  })

  it('una frontera equivocada no materializa el pendiente de otra', () => {
    tuning.apply({ 'player.jumpSpeed': 11 })
    tuning.activate('dash')
    expect(CONFIG.player.jumpSpeed).toBe(DEFAULT_CONFIG.player.jumpSpeed)
    tuning.activate('jump')
    expect(CONFIG.player.jumpSpeed).toBe(11)
  })
})

describe('tuning: descalificación de la run', () => {
  it('un ajuste LIVE de jugabilidad descalifica al instante', () => {
    expect(tuning.unranked).toBe(false)
    tuning.apply({ 'player.gravity': -30 })
    expect(tuning.unranked).toBe(true)
  })

  it('la cámara es cosmética: no descalifica aunque escriba en CONFIG', () => {
    tuning.apply({ 'camera.fov': 90, 'camera.bobAmplitude': 0.1 })
    expect(CONFIG.camera.fov).toBe(90)
    expect(tuning.unranked).toBe(false)
  })

  it('un pendiente de frontera descalifica al materializarse en run', () => {
    tuning.apply({ 'run.maxHealth': 220 })
    // Mientras no se active, el juego sigue con los valores por defecto: la run vale.
    expect(tuning.unranked).toBe(false)
    tuning.activate('run')
    expect(tuning.unranked).toBe(true)
  })

  it('activate de jump/dash/strike no recalcula unranked: solo run lo recomprueba', () => {
    tuning.apply({ 'player.jumpSpeed': 11 })
    tuning.activate('jump')
    expect(CONFIG.player.jumpSpeed).toBe(11)
    expect(tuning.unranked).toBe(false)
    tuning.activate('run')
    expect(tuning.unranked).toBe(true)
  })

  it('restaurar los valores por defecto deja CONFIG original y la run vuelve a valer', () => {
    tuning.apply({ 'player.gravity': -30, 'run.maxHealth': 220, 'camera.fov': 60 })
    tuning.activate('run')
    expect(tuning.unranked).toBe(true)

    reset()

    expect(CONFIG).toEqual(DEFAULT_CONFIG)
    expect(tuning.read().requested).toEqual(defaults())
    expect(tuning.read().active).toEqual(defaults())
    expect(tuning.unranked).toBe(false)
  })
})
