export type VersusStyle = 'limitless' | 'shrine'
export type TechniqueId =
  | 'azul'
  | 'rojo'
  | 'purpura'
  | 'desmantelar'
  | 'hendidir'
  | 'santuario'

export type TechniqueDefinition = {
  id: TechniqueId
  style: VersusStyle
  name: string
  short: string
  description: string
  cooldownMs: number
  color: string
}

export const TECHNIQUE_ORDER: readonly TechniqueId[] = ['azul', 'rojo', 'purpura', 'desmantelar', 'hendidir', 'santuario']

export const TECHNIQUES: Record<TechniqueId, TechniqueDefinition> = {
  azul: {
    id: 'azul', style: 'limitless', name: 'Azul', short: 'Atracción',
    description: 'Dobla el espacio y arrastra al rival hacia el centro.', cooldownMs: 5200, color: '#56b9ff',
  },
  rojo: {
    id: 'rojo', style: 'limitless', name: 'Rojo', short: 'Repulsión',
    description: 'Una descarga escarlata empuja al rival y abre distancia.', cooldownMs: 6000, color: '#ff5b63',
  },
  purpura: {
    id: 'purpura', style: 'limitless', name: 'Púrpura', short: 'Colisión',
    description: 'Une atracción y repulsión en un proyectil lineal de alto impacto.', cooldownMs: 10500, color: '#c788ff',
  },
  desmantelar: {
    id: 'desmantelar', style: 'shrine', name: 'Desmantelar', short: 'Corte lejano',
    description: 'Una cuchillada invisible viaja en línea recta.', cooldownMs: 4300, color: '#ffb36b',
  },
  hendidir: {
    id: 'hendidir', style: 'shrine', name: 'Hendir', short: 'Corte adaptativo',
    description: 'Un corte cercano concentra su fuerza contra la resistencia del rival.', cooldownMs: 5700, color: '#ff785b',
  },
  santuario: {
    id: 'santuario', style: 'shrine', name: 'Santuario', short: 'Zona de cortes',
    description: 'Marca una zona breve donde los cortes alcanzan a todo el que permanezca dentro.', cooldownMs: 11200, color: '#ff3f53',
  },
}

export const TECHNIQUES_BY_STYLE: Record<VersusStyle, readonly TechniqueId[]> = {
  limitless: ['azul', 'rojo', 'purpura'],
  shrine: ['desmantelar', 'hendidir', 'santuario'],
}

export function techniqueDefinition(id: TechniqueId): TechniqueDefinition {
  return TECHNIQUES[id]
}

export function styleName(style: VersusStyle): string {
  return style === 'limitless' ? 'El Más Fuerte' : 'Rey de Maldiciones'
}
