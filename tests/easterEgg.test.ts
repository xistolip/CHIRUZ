import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { Assets } from '../src/engine/assets'
import { EASTER_EGG_PART, EasterEgg } from '../src/game/easterEgg'
import { roomSpec } from '../src/game/dungeon'

describe('easter egg de la primera sala', () => {
  function makeSecret(): EasterEgg {
    const assets = { gltf: vi.fn().mockRejectedValue(new Error('asset simulado')) } as unknown as Assets
    return new EasterEgg(new THREE.Scene(), assets)
  }

  it('solo expone el huevo, se activa una vez y emite diálogo narrativo', async () => {
    const secret = makeSecret()
    await secret.preload()
    secret.build(new THREE.Vector3(-2, 0, 2), 2, roomSpec(1, 0).theme)

    expect(secret.present).toBe(true)
    expect(secret.interactables).toHaveLength(1)
    expect(secret.interact('pieza:enemigo')).toEqual([])

    const [event] = secret.interact(EASTER_EGG_PART)
    expect(event?.type).toBe('easterEgg')
    expect(secret.triggered).toBe(true)
    expect(secret.visible).toBe(true)
    expect(secret.walking).toBe(true)
    expect(secret.interact(EASTER_EGG_PART)).toEqual([])
  })

  it('recorre unos segundos y desaparece sin alterar otro estado del juego', async () => {
    const secret = makeSecret()
    await secret.preload()
    const start = new THREE.Vector3(-2, 0, 2)
    secret.build(start, 2, roomSpec(1, 0).theme)
    secret.interact(EASTER_EGG_PART)

    secret.step(0.6)
    expect(secret.walking).toBe(true)
    expect(secret.visible).toBe(true)
    // La secuencia dura algo más para que la frase con eco pueda terminar mientras se acerca.
    secret.step(6.2)
    expect(secret.walking).toBe(false)
    expect(secret.visible).toBe(false)
    expect(secret.position.toArray()).toEqual(start.toArray())
  })
})
