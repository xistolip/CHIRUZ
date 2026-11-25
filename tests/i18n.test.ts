import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DICTIONARY_KEYS, I18n, LOCALES, detectLocale, type Dictionary } from '../src/engine/i18n'
import es from '../src/i18n/es.json'

/**
 * El diccionario real del juego, tal y como lo importa `I18n`. El JSON tipado es un literal de
 * objeto; `Dictionary` es su forma general (clave → texto).
 */
const dictionary = es as unknown as Dictionary
const i18n = new I18n()

/**
 * Red de seguridad contra claves huérfanas: `game.ts` pedía `boss.down` sin entrada en
 * `src/i18n/es.json` (se habría pintado el literal en pantalla). El bug está corregido —la clave
 * existe desde esta versión—, así que la lista queda vacía. Si alguien añade un `t('…')` nuevo
 * sin traducirlo, el test del baseline falla y obliga a registrar aquí la excepción o, mejor,
 * a completar el diccionario.
 */
const FALTA_CONOCIDA: string[] = []

const SRC_URL = new URL('../src/', import.meta.url)

/** Todos los `.ts` de `src/` (en ruta relativa a `src/`), que es donde hay texto traducible. */
function sourceFiles(): string[] {
  return readdirSync(SRC_URL, { recursive: true })
    .filter(path => path.endsWith('.ts'))
    .sort()
}

function readSource(path: string): string {
  return readFileSync(new URL(path, SRC_URL), 'utf8')
}

/**
 * Claves pedidas con literal: `t('clave')`, `i18n.t('clave', …)`, `this.t('clave')`. El lookbehind
 * deja fuera los falsos positivos que también terminan en `t(` pegados a una letra, como
 * `getContext('2d')` o `alert('x')`.
 */
const KEY_CALL = /(?<![\w$])(?:[\w$]+\.)*t\(\s*'([^']+)'/g
/** La misma llamada con objeto de variables, para comprobar que los marcadores quedan cubiertos. */
const CALL_WITH_VARS = /(?<![\w$])(?:[\w$]+\.)*t\(\s*'([^']+)',\s*\{([^}]*)\}/g
/** Claves de las maquetas de `ui.ts`: `data-i18n="…"`, `data-i18n-aria="…"`. */
const ATTR_KEY = /data-i18n(?:-aria)?="([a-z0-9_.]+)"/g

/** Barre los fuentes y devuelve, ordenadas y sin duplicar, las claves que captura `pattern`. */
function usedKeys(pattern: RegExp): string[] {
  const found = new Set<string>()
  for (const file of sourceFiles()) {
    // `i18n.ts` es el propio motor: sus literales no son claves del juego.
    if (file === 'engine/i18n.ts') continue
    for (const match of readSource(file).matchAll(pattern)) found.add(match[1] as string)
  }
  return [...found].sort()
}

/** Nombres de las variables de un objeto literal de call site: `{ rank, total: total ?? 0 }`. */
function varNames(body: string): string[] {
  return body
    .split(',')
    .map(part => part.trim())
    .map(part => (part.includes(':') ? part.slice(0, part.indexOf(':')).trim() : part))
    .filter(part => /^[A-Za-z_$][\w$]*$/.test(part))
}

describe('i18n: sustitución', () => {
  it('sustituye los marcadores {var}', () => {
    expect(i18n.t('obj.enemies', { n: 5 })).toBe('Derrota a los 5 enemigos que quedan')
    expect(i18n.t('win.rank', { rank: 3, total: 128 })).toBe('Puesto 3 de 128')
    expect(i18n.t('online.signed', { name: 'Latén' })).toBe('Sesión iniciada como Latén')
    expect(i18n.t('run.fragment', { n: 2, total: 3 })).toBe('Fragmento de llave 2/3')
    expect(i18n.t('run.entered', { level: 'Cripta' })).toBe('Has entrado en Cripta')
  })

  it('deja los marcadores sin variable, tal y como documenta el código', () => {
    expect(i18n.t('obj.enemies')).toBe('Derrota a los {n} enemigos que quedan')
    expect(i18n.t('win.rank', { rank: 4 })).toBe('Puesto 4 de {total}')
    expect(i18n.t('run.fragment', { n: 1 })).toBe('Fragmento de llave 1/{total}')
  })

  it('una clave ausente devuelve la propia clave', () => {
    const inventada = 'clave.que.no.existe.en.el.diccionario'
    expect(i18n.has(inventada)).toBe(false)
    expect(i18n.t(inventada)).toBe(inventada)
    expect(i18n.t(inventada, { n: 1 })).toBe(inventada)
  })

  it('el texto se reconstruye entero cuando el call site pasa todas sus variables', () => {
    const restos: string[] = []
    for (const [key, value] of Object.entries(dictionary)) {
      const names = [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1] as string)
      const filled = i18n.t(key, Object.fromEntries(names.map(name => [name, 'X'] as const)))
      if (filled.includes('{') || filled.includes('}')) restos.push(`${key}: ${filled}`)
      if (names.length === 0 && filled !== value) restos.push(`${key}: ${filled} ≠ ${value}`)
    }
    expect(restos).toEqual([])
  })
})

describe('i18n: idioma único en español', () => {
  it('solo existe español', () => {
    expect(LOCALES).toEqual(['es'])
    expect(detectLocale()).toBe('es')
    expect(i18n.locale).toBe('es')
  })

  it('set("es") no hace nada y onChange sigue cancelable', () => {
    const seen: string[] = []
    const off = i18n.onChange(locale => seen.push(locale))
    i18n.set('es')
    expect(seen).toEqual([])
    expect(off()).toBe(true)
    expect(i18n.locale).toBe('es')
  })

  it('las claves declaradas por el motor coinciden con el JSON', () => {
    expect(DICTIONARY_KEYS.es).toEqual(Object.keys(dictionary))
    expect(DICTIONARY_KEYS.es.length).toBeGreaterThan(80)
  })

  it('has() responde sobre lo que hay y sobre lo que no', () => {
    for (const key of DICTIONARY_KEYS.es) expect(i18n.has(key)).toBe(true)
    // `boss.down` estuvo un tiempo sin traducir (el aviso del guardián se pintaba como literal);
    // ahora es clave real y se comprueba aparte, antes de la batería de basura.
    expect(i18n.has('boss.down')).toBe(true)
    expect(dictionary['boss.down']).toMatch(/\S/)
    for (const junk of ['', 'title', 'title.', '.', 'TITLE.NAME', 'constructor', 'run.', 'win.ranks']) {
      expect(i18n.has(junk)).toBe(false)
    }
  })
})

describe('i18n: cobertura de claves del juego', () => {
  it('el barrido lee los fuentes de verdad', () => {
    const files = sourceFiles()
    expect(files).toContain('game/game.ts')
    expect(files).toContain('ui/ui.ts')
    expect(files).toContain('main.ts')
    expect(files).toContain('engine/save.ts')
  })

  it('TODAS las claves pedidas con t(…) existen en es.json', () => {
    const used = usedKeys(KEY_CALL)
    // Red de seguridad: si el regex se rompiese, el barrido no puede dar «cero claves usadas».
    expect(used.length).toBeGreaterThan(25)
    const faltan = used.filter(key => !i18n.has(key) && !FALTA_CONOCIDA.includes(key))
    expect(faltan, `Claves usadas en el juego y ausentes de es.json: ${faltan.join(', ')}`).toEqual([])
  })

  it('TODAS las claves de data-i18n / data-i18n-aria existen en es.json', () => {
    const used = usedKeys(ATTR_KEY)
    expect(used.length).toBeGreaterThan(30)
    const faltan = used.filter(key => !i18n.has(key))
    expect(faltan, `Atributos data-i18n sin entrada en es.json: ${faltan.join(', ')}`).toEqual([])
  })

  it('el baseline de faltantes refleja bugs conocidos de src/ (ni más ni menos)', () => {
    const used = usedKeys(KEY_CALL)
    const faltan = used.filter(key => !i18n.has(key))
    expect(faltan, `Añade o quita entradas de FALTA_CONOCIDA: ${faltan.join(', ')}`).toEqual(FALTA_CONOCIDA)
    for (const key of FALTA_CONOCIDA) {
      expect(used, `${key} ya no se pide con t(…): quítala del baseline`).toContain(key)
      expect(i18n.has(key), `${key} ya está en es.json: quítala del baseline`).toBe(false)
    }
  })

  it('cada call site con variables cubre los marcadores de su texto', () => {
    const problemas: string[] = []
    for (const file of sourceFiles()) {
      if (file === 'engine/i18n.ts') continue
      for (const match of readSource(file).matchAll(CALL_WITH_VARS)) {
        const key = match[1] as string
        const body = match[2] as string
        if (!i18n.has(key)) continue
        const marcadores = [...(dictionary[key] as string).matchAll(/\{(\w+)\}/g)].map(m => m[1] as string)
        const pasadas = varNames(body)
        const sinPasar = marcadores.filter(name => !pasadas.includes(name))
        if (sinPasar.length > 0) problemas.push(`${file}: t('${key}') deja ${sinPasar.join(', ')} sin variable`)
      }
    }
    expect(problemas, `Marcadores sin variable en el call site:\n${problemas.join('\n')}`).toEqual([])
  })
})

describe('i18n: calidad del diccionario', () => {
  it('ningún valor está vacío', () => {
    const vacios = Object.entries(dictionary)
      .filter(([, value]) => typeof value !== 'string' || value.trim() === '')
      .map(([key]) => key)
    expect(vacios).toEqual([])
  })

  it('los marcadores están bien formados y balanceados', () => {
    const rotos: string[] = []
    for (const [key, value] of Object.entries(dictionary)) {
      const abren = (value.match(/\{/g) ?? []).length
      const cierran = (value.match(/\}/g) ?? []).length
      if (abren !== cierran) rotos.push(`${key}: llaves desiguales (${abren}/${cierran}) en ${value}`)
      for (const marker of value.match(/\{[^{}]*\}/g) ?? []) {
        if (!/^\{\w+\}$/.test(marker)) rotos.push(`${key}: marcador mal formado ${marker}`)
      }
      if (/\{\{|\}\}/.test(value)) rotos.push(`${key}: llaves dobles en ${value}`)
      if (!value.includes('{') && /%s|%[0-9]|\$\{/.test(value)) rotos.push(`${key}: estilo de sustitución ajeno en ${value}`)
    }
    expect(rotos).toEqual([])
  })

  it('los textos no traen espacios sobrantes ni repiten la clave', () => {
    const sospechosos: string[] = []
    for (const [key, value] of Object.entries(dictionary)) {
      if (value !== value.trim()) sospechosos.push(`${key}: espacios al principio o al final`)
      if (value.includes('  ')) sospechosos.push(`${key}: doble espacio`)
      if (value === key) sospechosos.push(`${key}: el valor es la propia clave (sin traducir)`)
      if (/\bundefined\b|\bNaN\b|\[object/.test(value)) sospechosos.push(`${key}: residuo de plantilla en ${value}`)
    }
    expect(sospechosos).toEqual([])
  })

  it('las claves tienen forma sección.minúscula y no están duplicadas', () => {
    const keys = Object.keys(dictionary)
    expect(new Set(keys).size).toBe(keys.length)
    const raras = keys.filter(key => !/^[a-z][a-z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/.test(key))
    expect(raras).toEqual([])
  })
})
