import type * as THREE from 'three'
import type { PuzzleKind, RoomKind } from './rules'

/** Temática visual de un nivel: color de niebla, tintes de piedra y decoración. */
export type Theme = {
  id: string
  fog: string
  fogDensity: number
  wallTint: string
  floorTint: string
  ceilTint: string
  torch: string
  rune: string
  /** 0 = seca, 1 = inundada: el suelo refleja y hay charcas. */
  water: number
  moss: number
}

export type EnemyKind = 'skeleton' | 'slime' | 'bat' | 'boss'

export type EnemySpec = {
  kind: EnemyKind
  /** Posición en planos de sala: x hacia la derecha, z hacia el fondo (la salida). */
  x: number
  z: number
  /** Altura del suelo local (0 = suelo, >0 = sobre un pedestil). */
  y?: number
}

export type PropKind = 'pillar' | 'rubble' | 'torch' | 'banner' | 'chain' | 'coffin' | 'crates' | 'stump' | 'brazier' | 'arch'

export type PropSpec = {
  kind: PropKind
  x: number
  z: number
  rot?: number
  scale?: number
  /** Antorchas y braseros llevan llama y luz. */
  lit?: boolean
}

/** Un nicho tallado en una pared: hueco que rompe la geometría recta de la sala. */
export type NicheSpec = { side: 'left' | 'right'; z: number; width: number; depth: number }

export type RoomSpec = {
  index: number
  kind: RoomKind
  /** Dimensiones interiores: ancho (x), fondo (z) y alto (y). */
  w: number
  d: number
  h: number
  theme: Theme
  props: PropSpec[]
  niches: NicheSpec[]
  enemies: EnemySpec[]
  puzzle?: PuzzleKind
  /** Semilla de la sala: fija la disposición y el puzle de forma determinista. */
  seed: number
  /** True en la sala final: la salida es la puerta de escape de la mazmorra. */
  isExit?: boolean
}

/** Caja de colisión estática expresada en el espacio de la sala. */
export type ColliderSpec = { center: [number, number, number]; size: [number, number, number] }

export type BuiltRoom = {
  group: THREE.Group
  colliders: ColliderSpec[]
  /** Punto donde aparece CHIRUZ al entrar (junto a la puerta de entrada). */
  entry: THREE.Vector3
  /** Centro de la puerta de salida. */
  exit: THREE.Vector3
  /** Orientación inicial de la cámara al entrar (rad, yaw). */
  entryYaw: number
  /** Anclajes de puzle: posiciones válidas para colocar mecánicas dentro de la sala. */
  puzzleSpots: THREE.Vector3[]
  /** Luces de la sala: el mundo enciende solo las más cercanas para no pasar de 8 lights. */
  lights: THREE.PointLight[]
  /** Antorchas, braseros, banderas y cadenas: cada uno anima su geometría o su luz. */
  updaters: Array<(time: number, dt: number) => void>
  /** Puerta de salida (rastrillo o puerta de escape): se abre al cumplirse el objetivo. */
  gate: Gate
}

/** Rastrillo/puerta de salida con animación de apertura. */
export type Gate = {
  object: THREE.Object3D
  /** Centro del hueco, para comprobar si CHIRUZ ha cruzado. */
  position: THREE.Vector3
  setOpen(open: boolean): void
  readonly open: boolean
  /** True cuando la animación terminó: la salida ya es transitable. */
  readonly ready: boolean
  /** Avanza la animación de apertura/cierre (se llama en cada paso fijo). */
  update(dt: number): void
}

/** Prop construido: objeto visible, collider opcional y actualizadores de animación. */
export type PropBuild = {
  object: THREE.Object3D
  collider?: ColliderSpec
  lights?: THREE.PointLight[]
  update?: (time: number, dt: number) => void
  dispose?: () => void
}
