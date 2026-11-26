export const VERSUS_BUILD = 'chiruz-versus-v1'
import type { TechniqueId, VersusStyle } from './versusTechniques'

export type VersusPhase = 'waiting' | 'countdown' | 'live' | 'round-over' | 'match-over'
export type VersusWeapon = 'espada' | 'hacha' | 'martillo'
export type VersusActionKind = 'attack' | 'pickup' | 'dodge' | 'technique' | 'rematch'

export type VersusPlayerSnapshot = {
  id: string
  seat: 0 | 1
  x: number
  y: number
  z: number
  yaw: number
  health: number
  maxHealth: number
  weapon: VersusWeapon | null
  alive: boolean
  score: number
  action: 'idle' | 'attack' | 'hurt' | 'dodge' | 'victory'
  lastSeq: number
  style: VersusStyle | null
  techniques: TechniqueId[]
  cooldowns: Partial<Record<TechniqueId, number>>
}

export type VersusWeaponSnapshot = {
  id: string
  kind: VersusWeapon
  x: number
  y: number
  z: number
  active: boolean
}

export type VersusEvent = {
  id: number
  kind: 'swing' | 'hit' | 'hurt' | 'pickup' | 'technique' | 'round' | 'match'
  source?: 0 | 1
  target?: 0 | 1
  weapon?: VersusWeapon
  damage?: number
  winner?: 0 | 1 | null
  technique?: TechniqueId
}

export type VersusState = {
  type: 'state'
  build: string
  room: string
  revision: number
  phase: VersusPhase
  phaseEndsAt: number | null
  round: number
  wins: [number, number]
  players: VersusPlayerSnapshot[]
  weapons: VersusWeaponSnapshot[]
  roulette: { status: 'spinning' | 'settled'; endsAt: number | null }
  event?: VersusEvent
  serverNow: number
}

export type VersusWelcome = {
  type: 'welcome'
  build: string
  room: string | null
  seat: 0 | 1 | null
  resumeToken: string | null
  rules: {
    arena: { width: number; depth: number }
    roundWins: number
    reconnectGraceMs: number
    weaponDamage: Record<VersusWeapon, number>
  }
}

export type VersusRoom = {
  type: 'room'
  room: string
  seat: 0 | 1
}

export type VersusServerMessage = VersusWelcome | VersusRoom | VersusState | { type: 'error'; code: string; message: string }

export type VersusClientMessage =
  | { type: 'hello'; build: string }
  | { type: 'room.create' }
  | { type: 'room.join'; room: string }
  | { type: 'room.resume'; room: string; resumeToken: string }
  | { type: 'pose'; seq: number; x: number; y: number; z: number; yaw: number; sentAt: number }
  | { type: 'action'; seq: number; kind: VersusActionKind; technique?: TechniqueId; weaponId?: string; x?: number; z?: number; dx?: number; dz?: number }
  | { type: 'ping'; sentAt: number }
  | { type: 'leave' }

export function isVersusWeapon(value: unknown): value is VersusWeapon {
  return value === 'espada' || value === 'hacha' || value === 'martillo'
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function clampArenaPosition(x: number, z: number): { x: number; z: number } {
  return { x: Math.max(-9.4, Math.min(9.4, x)), z: Math.max(-6.4, Math.min(6.4, z)) }
}
