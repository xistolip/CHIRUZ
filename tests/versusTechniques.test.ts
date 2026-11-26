import { describe, expect, it } from 'vitest'
import { TECHNIQUES, TECHNIQUES_BY_STYLE, techniqueDefinition, styleName } from '../src/game/versusTechniques'

describe('técnicas del Versus', () => {
  it('ofrece exactamente tres técnicas por estilo', () => {
    expect(TECHNIQUES_BY_STYLE.limitless).toHaveLength(3)
    expect(TECHNIQUES_BY_STYLE.shrine).toHaveLength(3)
    expect(new Set([...TECHNIQUES_BY_STYLE.limitless, ...TECHNIQUES_BY_STYLE.shrine]).size).toBe(6)
  })

  it('mantiene nombres y colores para los VFX', () => {
    expect(techniqueDefinition('azul').name).toBe('Azul')
    expect(techniqueDefinition('santuario').color).toMatch(/^#/)
    expect(Object.values(TECHNIQUES).every(technique => technique.cooldownMs > 0)).toBe(true)
  })

  it('expone los estilos en español', () => {
    expect(styleName('limitless')).toBe('El Más Fuerte')
    expect(styleName('shrine')).toBe('Rey de Maldiciones')
  })
})
