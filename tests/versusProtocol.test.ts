import { describe, expect, it } from 'vitest'
import { VERSUS_BUILD, clampArenaPosition, isFiniteNumber, isVersusWeapon } from '../src/game/versusProtocol'

describe('protocolo Versus', () => {
  it('mantiene un identificador de build único', () => expect(VERSUS_BUILD).toBe('chiruz-versus-v1'))
  it('valida armas y números finitos', () => {
    expect(isVersusWeapon('hacha')).toBe(true)
    expect(isVersusWeapon('lanza')).toBe(false)
    expect(isFiniteNumber(2.5)).toBe(true)
    expect(isFiniteNumber(Number.NaN)).toBe(false)
  })
  it('limita las poses al rectángulo de la arena', () => {
    expect(clampArenaPosition(-99, 99)).toEqual({ x: -9.4, z: 6.4 })
    expect(clampArenaPosition(2, -3)).toEqual({ x: 2, z: -3 })
  })
})
