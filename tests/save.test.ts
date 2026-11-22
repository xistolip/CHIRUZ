import { describe, expect, it } from 'vitest'
import { SAVE_KEY, SaveStore, defaultSave, parseSave } from '../src/engine/save'

/**
 * Almacén de prueba: solo las tres operaciones que `SaveStore` acepta inyectadas.
 * `dump` permite mirar qué quedó realmente escrito en la clave del juego.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
function createStore(seed: Record<string, string> = {}): Store & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(seed))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
    dump: () => Object.fromEntries(map),
  }
}

/** Un almacén que explota como el modo privado del navegador. */
function createBrokenStore(): Store {
  const boom = (): never => { throw new Error('SecurityError') }
  return { getItem: boom, setItem: boom, removeItem: boom }
}

/**
 * JSON con forma de guardado v1, cambiando lo que probe cada test. A propósito acepta valores
 * de tipos imposibles: eso es justo lo que `parseSave` tiene que sobrevivir.
 */
const raw = (patch: Record<string, unknown> = {}): string =>
  JSON.stringify({ ...defaultSave(), ...patch })

describe('save: arranque', () => {
  it('usa la clave chiruz.save', () => {
    expect(SAVE_KEY).toBe('chiruz.save')
  })

  it('con un almacén vacío arranca los valores por defecto', () => {
    const store = createStore()
    const save = new SaveStore(store)
    expect(save.data).toEqual(defaultSave())
    expect(save.data).toMatchObject({ version: 1, musicVolume: 0.7, sfxVolume: 0.85, muted: false, sensitivity: 1, invertY: false, quality: 'high', reducedMotion: false, playerName: 'CHIRUZ', bestTime: 0 })
    expect(save.data.progress).toBeUndefined()
    expect(store.dump()).toEqual({})
  })

  it('defaultSave devuelve un objeto nuevo en cada llamada', () => {
    const a = defaultSave()
    a.playerName = 'OTRO'
    expect(defaultSave().playerName).toBe('CHIRUZ')
  })
})

describe('save: persistencia', () => {
  it('update escribe y una instancia nueva recupera el valor', () => {
    const store = createStore()
    const first = new SaveStore(store)
    first.update({ musicVolume: 0.2, sfxVolume: 0.4, muted: true, playerName: 'Latén', quality: 'low', bestTime: 93_000 })
    expect(Object.keys(store.dump())).toEqual([SAVE_KEY])

    const second = new SaveStore(store)
    expect(second.data.musicVolume).toBe(0.2)
    expect(second.data.sfxVolume).toBe(0.4)
    expect(second.data.muted).toBe(true)
    expect(second.data.playerName).toBe('Latén')
    expect(second.data.quality).toBe('low')
    expect(second.data.bestTime).toBe(93_000)
  })

  it('update hace merge: lo que no se toca conserva su valor', () => {
    const store = createStore({ [SAVE_KEY]: raw({ sensitivity: 2.5 }) })
    const save = new SaveStore(store)
    save.update({ invertY: true })
    expect(save.data.invertY).toBe(true)
    expect(save.data.sensitivity).toBe(2.5)
    expect(save.data.musicVolume).toBe(defaultSave().musicVolume)
  })

  it('guarda y recupera el progreso de una partida reanudable', () => {
    const progress = { level: 3, room: 4, health: 72, fragments: 2, crystalsIn: 1, coins: 15, kills: 9, puzzlesSolved: 3, elapsed: 123_456, unranked: true }
    const store = createStore()
    new SaveStore(store).update({ progress })
    const restored = new SaveStore(store)
    expect(restored.data.progress).toEqual(progress)
  })

  it('acepta borrar el progreso con undefined', () => {
    const store = createStore({ [SAVE_KEY]: raw({ progress: { level: 1, room: 0, health: 100, fragments: 0, crystalsIn: 0, coins: 0, kills: 0, puzzlesSolved: 0, elapsed: 0, unranked: false } }) })
    const save = new SaveStore(store)
    expect(save.data.progress).toBeDefined()
    save.update({ progress: undefined })
    expect(save.data.progress).toBeUndefined()
    expect(new SaveStore(store).data.progress).toBeUndefined()
  })
})

describe('save: parseSave descarta basura', () => {
  it('null, vacío y JSON corrupto devuelven los por defecto sin reventar', () => {
    for (const input of [null, '', '{', 'no es json', '[]', 'null', '"hola"', '42']) {
      expect(parseSave(input)).toEqual(defaultSave())
    }
  })

  it('un guardado de otra versión se ignora entero', () => {
    expect(parseSave('{"version":2,"playerName":"Futura"}')).toEqual(defaultSave())
    expect(parseSave('{"playerName":"Sin versión"}')).toEqual(defaultSave())
  })

  it('los tipos equivocados caen al valor por defecto', () => {
    const parsed = parseSave(raw({
      musicVolume: '0.5',
      sfxVolume: null,
      muted: 'true',
      invertY: 1,
      reducedMotion: 'si',
      sensitivity: [1],
      playerName: 42,
      bestTime: '9000',
    }))
    expect(parsed.musicVolume).toBe(defaultSave().musicVolume)
    expect(parsed.sfxVolume).toBe(defaultSave().sfxVolume)
    expect(parsed.muted).toBe(false)
    expect(parsed.invertY).toBe(false)
    expect(parsed.reducedMotion).toBe(false)
    expect(parsed.sensitivity).toBe(defaultSave().sensitivity)
    expect(parsed.playerName).toBe(defaultSave().playerName)
    expect(parsed.bestTime).toBe(0)
  })

  it('los booleanos solo son verdad cuando valen true literal', () => {
    expect(parseSave(raw({ muted: true, invertY: true, reducedMotion: true })).muted).toBe(true)
    expect(parseSave(raw({ muted: true, invertY: true, reducedMotion: true })).invertY).toBe(true)
    expect(parseSave(raw({ muted: 1 })).muted).toBe(false)
  })

  it('un quality inválido vuelve al por defecto y uno válido se conserva', () => {
    expect(parseSave(raw({ quality: 'ultra' })).quality).toBe('high')
    expect(parseSave(raw({ quality: '' })).quality).toBe('high')
    for (const quality of ['low', 'medium', 'high'] as const) {
      expect(parseSave(raw({ quality })).quality).toBe(quality)
    }
  })

  it('los volumenes se limitan a 0..1', () => {
    const parsed = parseSave(raw({ musicVolume: 12, sfxVolume: -3 }))
    expect(parsed.musicVolume).toBe(1)
    expect(parsed.sfxVolume).toBe(0)
  })

  it('sensitivity fuera de 0.25..3 se limita a la frontera', () => {
    expect(parseSave(raw({ sensitivity: 10 })).sensitivity).toBe(3)
    expect(parseSave(raw({ sensitivity: 0.01 })).sensitivity).toBe(0.25)
    expect(parseSave(raw({ sensitivity: 1.75 })).sensitivity).toBe(1.75)
    // NaN e Infinity no son números finitos: se toman como ausencia de dato.
    expect(parseSave('{"version":1,"sensitivity":null}').sensitivity).toBe(1)
  })

  it('playerName vacío se normaliza y el largo se recorta a 16', () => {
    expect(parseSave(raw({ playerName: '   ' })).playerName).toBe('CHIRUZ')
    expect(parseSave(raw({ playerName: '' })).playerName).toBe('CHIRUZ')
    expect(parseSave(raw({ playerName: '  Latén  ' })).playerName).toBe('Latén')
    const larguísimo = 'CHIRUZCHIRUZCHIRUZCHIRUZCHIRUZCHIRUZ'
    const parsed = parseSave(raw({ playerName: larguísimo }))
    expect(parsed.playerName).toHaveLength(16)
    expect(parsed.playerName).toBe(larguísimo.slice(0, 16))
  })

  it('bestTime negativo o loco queda a 0', () => {
    expect(parseSave(raw({ bestTime: -5_000 })).bestTime).toBe(0)
    expect(parseSave(raw({ bestTime: 90_456.7 })).bestTime).toBe(90_457)
    expect(parseSave(raw({ bestTime: 120_000 })).bestTime).toBe(120_000)
  })

  it('progress se limita a rangos jugables', () => {
    const parsed = parseSave(raw({ progress: { level: 99, room: -4, health: 500, fragments: 7, crystalsIn: 9, coins: -10, kills: 'many', puzzlesSolved: -1, elapsed: -1, unranked: 'yes' } }))
    expect(parsed.progress).toEqual({ level: 6, room: 0, health: 100, fragments: 3, crystalsIn: 3, coins: 0, kills: 0, puzzlesSolved: 0, elapsed: 0, unranked: false })
  })

  it('progress con basura que no es un objeto se descarta', () => {
    for (const bad of ['hola', 5, [1, 2], null]) {
      expect(parseSave(raw({ progress: bad })).progress).toBeUndefined()
    }
  })
})

describe('save: clear', () => {
  it('borra la clave y deja los por defecto', () => {
    const store = createStore({ [SAVE_KEY]: raw({ playerName: 'Latén', bestTime: 60_000 }) })
    const save = new SaveStore(store)
    expect(save.data.playerName).toBe('Latén')
    save.clear()
    expect(save.data).toEqual(defaultSave())
    expect(store.dump()).toEqual({})
    expect(store.getItem(SAVE_KEY)).toBeNull()
  })

  it('tras clear se puede volver a escribir', () => {
    const store = createStore()
    const save = new SaveStore(store)
    save.update({ quality: 'low' })
    save.clear()
    save.update({ quality: 'medium' })
    expect(new SaveStore(store).data.quality).toBe('medium')
  })
})

describe('save: almacenamiento hostil', () => {
  it('un storage que explota al leer no impide arrancar con por defecto', () => {
    const save = new SaveStore(createBrokenStore())
    expect(save.data).toEqual(defaultSave())
  })

  it('un storage que explota al escribir no rompe update ni clear', () => {
    const save = new SaveStore(createBrokenStore())
    expect(() => save.update({ playerName: 'Latén' })).not.toThrow()
    expect(save.data.playerName).toBe('Latén')
    expect(() => save.clear()).not.toThrow()
    expect(save.data).toEqual(defaultSave())
  })

  it('sin storage (undefined) funciona en memoria', () => {
    const save = new SaveStore(undefined)
    save.update({ muted: true })
    expect(save.data.muted).toBe(true)
    save.clear()
    expect(save.data.muted).toBe(false)
  })

  it('un valor ilegible en la clave se trata como ausencia de guardado', () => {
    const store = createStore({ [SAVE_KEY]: '<!doctype html>' })
    expect(new SaveStore(store).data).toEqual(defaultSave())
  })
})
