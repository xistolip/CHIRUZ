import * as THREE from 'three'
import type { Particles } from './fx'
import { makePickup } from './props'
import type { Theme } from './types'

/**
 * Objetos recogibles: monedas que sueltan los enemigos, cristales de puzle y fragmentos de llave.
 * Sin física: el imán del jugador decide, así que nunca se quedan atascados tras una piedra.
 */
export type PickupKind = 'coin' | 'crystal' | 'fragment'
export type PickedEvent = { kind: PickupKind; at: THREE.Vector3 }

type Item = {
  kind: PickupKind
  object: THREE.Object3D
  update: (t: number) => void
  vel: THREE.Vector3
  life: number
  y: number
}

const MAGNET = 2.6
export class Pickups {
  private items: Item[] = []
  private time = 0
  constructor(
    private readonly scene: THREE.Scene,
    private readonly fx: Particles, // reservado para el destello de recogida
  ) {}

  /** `pop` da una pequeña parábola initial (los enemigos escupen sus monedas al morir). */
  spawn(kind: PickupKind, at: THREE.Vector3, theme: Theme, pop?: THREE.Vector3): void {
    const build = makePickup(kind, theme)
    build.object.position.copy(at)
    build.object.position.y = at.y + 0.35
    this.scene.add(build.object)
    this.items.push({
      kind,
      object: build.object,
      update: t => build.update?.(t, 1 / 60),
      vel: pop ? pop.clone() : new THREE.Vector3(0, 1.2, 0),
      life: kind === 'coin' ? 26 : 0,
      y: at.y + 0.35,
    })
  }

  update(dt: number, playerFeet: THREE.Vector3): PickedEvent[] {
    this.time += dt
    const out: PickedEvent[] = []
    const head = new THREE.Vector3(playerFeet.x, playerFeet.y + 0.9, playerFeet.z)
    const keep: Item[] = []
    for (const item of this.items) {
      const p = item.object.position
      const flat = Math.hypot(p.x - head.x, p.z - head.z)
      const dist = p.distanceTo(head)

      // Caída con rebote suave hasta el suelo de la sala.
      if (p.y > item.y + 0.02 || item.vel.y !== 0) {
        item.vel.y -= 14 * dt
        p.addScaledVector(item.vel, dt)
        if (p.y < item.y) {
          p.y = item.y
          item.vel.set(item.vel.x * 0.4, Math.max(0, -item.vel.y * 0.35), item.vel.z * 0.4)
          if (item.vel.y < 0.4) item.vel.y = 0
        }
      }

      if (dist < MAGNET) {
        const pull = (1 - dist / MAGNET) * 9 * dt
        p.x += (head.x - p.x) * pull
        p.z += (head.z - p.z) * pull
        p.y += (head.y - p.y) * Math.min(1, pull * 0.9)
      }
      if (flat < 0.15 && Math.abs(p.y - head.y) < 1.1) {
        out.push({ kind: item.kind, at: p.clone() })
        // Destello breve al recoger: refuerza la sensación de botín sin gastar un sistema nuevo.
        this.fx.dust(p, 0.5, item.kind === 'fragment' ? '#ffd27a' : '#bfe7ff')
        this.retire(item)
        continue
      }

      if (item.kind === 'coin' && item.life > 0) {
        item.life -= dt
        if (item.life < 3) p.y = item.y + Math.sin(this.time * 22) * 0.05
        if (item.life <= 0) {
          this.retire(item)
          continue
        }
      }
      item.update(this.time)
      item.object.scale.setScalar(item.kind === 'coin' && item.life < 3 ? 0.7 + Math.sin(this.time * 18) * 0.2 : 1)
      keep.push(item)
    }
    this.items = keep
    return out
  }

  private retire(item: Item): void {
    this.scene.remove(item.object)
    item.object.traverse(o => {
      const mesh = o as THREE.Mesh
      if (mesh.isMesh && mesh.geometry.type === 'CylinderGeometry') mesh.geometry.dispose()
    })
  }

  /** Suelta una moneda en cada posición del anillo (efecto de victoria de sala). */
  burst(at: THREE.Vector3, kind: PickupKind, count: number, theme: Theme): void {
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2
      const pop = new THREE.Vector3(Math.cos(a) * 1.8, 2.4 + Math.random(), Math.sin(a) * 1.8)
      this.spawn(kind, at.clone().add(new THREE.Vector3(Math.cos(a) * 0.3, 0.2, Math.sin(a) * 0.3)), theme, pop)
    }
  }

  get count(): number {
    return this.items.length
  }

  clear(): void {
    for (const item of this.items) this.retire(item)
    this.items = []
  }
}
