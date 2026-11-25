import * as THREE from 'three'
import type { Physics } from '../engine/physics'
import type { Particles } from './fx'
import type { Player, PlayerEvents } from './player'
import type { VersusClient } from './versusClient'
import type { VersusPhase, VersusState, VersusWeapon, VersusWeaponSnapshot } from './versusProtocol'

export type VersusHudState = {
  phase: VersusPhase
  round: number
  room: string
  connection: string
  myHealth: number
  myMaxHealth: number
  enemyHealth: number
  enemyMaxHealth: number
  myWeapon: VersusWeapon | null
  enemyWeapon: VersusWeapon | null
  myWins: number
  enemyWins: number
  objective: string
}

const SPAWNS = [new THREE.Vector3(-6.4, 0, 0), new THREE.Vector3(6.4, 0, 0)]

export class VersusArena {
  readonly group = new THREE.Group()
  private readonly colliders: ReturnType<Physics['addStaticBox']>[] = []
  private readonly remote = new THREE.Group()
  private readonly remoteTarget = new THREE.Vector3()
  private readonly remotePosition = new THREE.Vector3()
  private readonly weaponNodes = new Map<string, THREE.Group>()
  private readonly lights: THREE.PointLight[] = []
  private built = false
  private active = false
  private seat: 0 | 1 = 0
  private state?: VersusState
  private localAction: 'idle' | 'attack' | 'hurt' | 'dodge' | 'victory' = 'idle'
  private poseTimer = 0
  private pulse = 0

  constructor(private readonly deps: { scene: THREE.Scene; physics: Physics; player: Player; fx: Particles; client: VersusClient }) {
    deps.scene.add(this.group)
    this.group.visible = false
    this.buildRemote()
  }

  enter(seat: 0 | 1): void {
    this.seat = seat
    this.active = true
    if (!this.built) this.build()
    this.group.visible = true
    this.remote.visible = true
    this.deps.player.spawn(SPAWNS[seat].clone(), seat === 0 ? -Math.PI / 2 : Math.PI / 2)
    this.deps.player.setAimParts([])
    this.localAction = 'idle'
    this.poseTimer = 0
    this.state = undefined
    this.remotePosition.copy(SPAWNS[seat === 0 ? 1 : 0])
    this.remoteTarget.copy(this.remotePosition)
  }

  step(dt: number): PlayerEvents {
    if (!this.active) return { jumped: false, landed: 0, strike: false, dashed: false, interacted: false, aim: null }
    const events = this.deps.player.step(dt)
    this.poseTimer -= dt
    if (this.poseTimer <= 0) {
      this.poseTimer = 1 / 30
      const p = this.deps.player.position
      this.deps.client.sendPose({ x: p.x, y: p.y, z: p.z, yaw: this.deps.player.yaw, sentAt: performance.now() })
    }
    if (events.strike) {
      this.localAction = 'attack'
      this.deps.client.sendAction({ kind: 'attack', x: this.deps.player.position.x, z: this.deps.player.position.z, dx: this.deps.player.forward.x, dz: this.deps.player.forward.z })
    }
    if (events.dashed) {
      this.localAction = 'dodge'
      this.deps.client.sendAction({ kind: 'dodge' })
    }
    return events
  }

  syncState(state: VersusState): void {
    if (!this.active) return
    this.state = state
    const other = state.players.find(p => p.seat !== this.seat)
    if (other) {
      this.remoteTarget.set(other.x, other.y, other.z)
      if (this.remotePosition.distanceTo(this.remoteTarget) > 2.3) this.remotePosition.copy(this.remoteTarget)
    }
    const mine = state.players.find(p => p.seat === this.seat)
    if (mine) {
      this.localAction = mine.action
      const local = this.deps.player.position
      if (local.distanceTo(new THREE.Vector3(mine.x, mine.y, mine.z)) > 1.5) this.deps.player.correctNetworkPosition(mine.x, mine.y, mine.z, mine.yaw)
    }
    this.syncWeapons(state.weapons)
  }

  render(frameSeconds: number): void {
    if (!this.active) return
    const k = 1 - Math.exp(-frameSeconds / 0.06)
    this.remotePosition.lerp(this.remoteTarget, k)
    this.remote.position.copy(this.remotePosition)
    this.remote.rotation.y = this.remoteYaw()
    this.remote.scale.y = this.localAction === 'hurt' ? 0.92 : 1
    this.pulse += frameSeconds
    for (const node of this.weaponNodes.values()) {
      node.rotation.y += frameSeconds * 0.8
      node.position.y += Math.sin(this.pulse * 2.6 + node.position.x) * frameSeconds * 0.04
    }
  }

  hud(connection: string): VersusHudState {
    const state = this.state
    const mine = state?.players.find(p => p.seat === this.seat)
    const other = state?.players.find(p => p.seat !== this.seat)
    const phase = state?.phase ?? 'waiting'
    return {
      phase,
      round: state?.round ?? 1,
      room: state?.room ?? '',
      connection,
      myHealth: mine?.health ?? 100,
      myMaxHealth: mine?.maxHealth ?? 100,
      enemyHealth: other?.health ?? 100,
      enemyMaxHealth: other?.maxHealth ?? 100,
      myWeapon: mine?.weapon ?? null,
      enemyWeapon: other?.weapon ?? null,
      myWins: state?.wins[this.seat] ?? 0,
      enemyWins: state?.wins[this.seat === 0 ? 1 : 0] ?? 0,
      objective: phase === 'waiting' ? 'Comparte el código de sala y espera a otro luchador' : phase === 'countdown' ? 'Prepárate para el combate' : phase === 'live' ? 'Derrota al rival' : phase === 'match-over' ? 'El duelo ha terminado' : 'Nueva ronda en breve',
    }
  }

  pickupNearest(): void {
    if (!this.state) return
    const p = this.deps.player.position
    const weapon = this.state.weapons.find(w => w.active && Math.hypot(w.x - p.x, w.z - p.z) < 1.5)
    if (weapon) this.deps.client.sendAction({ kind: 'pickup', weaponId: weapon.id })
  }

  effect(kind: 'hit' | 'hurt' | 'pickup', at: THREE.Vector3): void {
    const color = kind === 'pickup' ? '#ffd27a' : '#d44755'
    this.deps.fx.emit({ at, count: kind === 'hit' ? 18 : 12, color, speed: kind === 'hit' ? 2.8 : 1.8, spread: 0.85, life: 0.65, gravity: -2.4, size: 0.14 })
  }

  clear(): void {
    this.active = false
    this.group.visible = false
    for (const collider of this.colliders) this.deps.physics.world.removeCollider(collider, true)
    this.colliders.length = 0
    this.weaponNodes.clear()
    this.group.clear()
    this.group.add(this.remote)
    this.built = false
    this.state = undefined
  }

  private build(): void {
    const floorMat = new THREE.MeshStandardMaterial({ color: '#222936', roughness: 0.88, metalness: 0.12 })
    const wallMat = new THREE.MeshStandardMaterial({ color: '#3d3540', roughness: 0.94, metalness: 0.08 })
    const trimMat = new THREE.MeshStandardMaterial({ color: '#a14b35', roughness: 0.55, metalness: 0.4, emissive: '#30100d', emissiveIntensity: 0.28 })
    const floor = new THREE.Mesh(new THREE.BoxGeometry(22, 0.5, 16), floorMat)
    floor.position.y = -0.25
    floor.receiveShadow = true
    this.group.add(floor)
    this.colliders.push(this.deps.physics.addStaticBox(new THREE.Vector3(0, -0.25, 0), new THREE.Vector3(22, 0.5, 16)))
    const walls: Array<[THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(0, 1.7, -7.8), new THREE.Vector3(22, 3.5, 0.5)],
      [new THREE.Vector3(0, 1.7, 7.8), new THREE.Vector3(22, 3.5, 0.5)],
      [new THREE.Vector3(-10.8, 1.7, 0), new THREE.Vector3(0.5, 3.5, 16)],
      [new THREE.Vector3(10.8, 1.7, 0), new THREE.Vector3(0.5, 3.5, 16)],
    ]
    for (const [position, size] of walls) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), wallMat)
      mesh.position.copy(position)
      mesh.castShadow = true
      mesh.receiveShadow = true
      this.group.add(mesh)
      this.colliders.push(this.deps.physics.addStaticBox(position, size))
    }
    for (const x of [-3.1, 3.1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 2.8, 8), trimMat)
      pillar.position.set(x, 1.4, 0)
      pillar.castShadow = true
      this.group.add(pillar)
      this.colliders.push(this.deps.physics.addStaticBox(new THREE.Vector3(x, 1.4, 0), new THREE.Vector3(1.2, 2.8, 1.2)))
    }
    for (const [x, z] of [[-8, -5.8], [8, -5.8], [-8, 5.8], [8, 5.8]]) {
      const light = new THREE.PointLight('#ff7043', 8, 8, 2)
      light.position.set(x, 2.4, z)
      this.group.add(light)
      this.lights.push(light)
    }
    this.built = true
  }

  private buildRemote(): void {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.9, 5, 10), new THREE.MeshStandardMaterial({ color: '#7ef9ff', roughness: 0.52, metalness: 0.18, emissive: '#123c45', emissiveIntensity: 0.5 }))
    body.position.y = 0.92
    body.castShadow = true
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), new THREE.MeshStandardMaterial({ color: '#d6c3aa', roughness: 0.82 }))
    head.position.y = 1.72
    head.castShadow = true
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.85, 0.06), new THREE.MeshStandardMaterial({ color: '#d7e5f1', metalness: 0.85, roughness: 0.2, emissive: '#23445a', emissiveIntensity: 0.25 }))
    blade.position.set(0.42, 0.95, -0.1)
    blade.rotation.z = -0.35
    blade.castShadow = true
    this.remote.add(body, head, blade)
    this.group.add(this.remote)
  }

  private syncWeapons(weapons: VersusWeaponSnapshot[]): void {
    const activeIds = new Set(weapons.filter(w => w.active).map(w => w.id))
    for (const [id, node] of this.weaponNodes) {
      if (!activeIds.has(id)) { node.visible = false; continue }
      const data = weapons.find(w => w.id === id)
      if (data) { node.visible = true; node.position.set(data.x, data.y, data.z) }
    }
    for (const weapon of weapons) {
      if (!weapon.active || this.weaponNodes.has(weapon.id)) continue
      const node = weaponMesh(weapon.kind)
      node.position.set(weapon.x, weapon.y, weapon.z)
      this.weaponNodes.set(weapon.id, node)
      this.group.add(node)
    }
  }

  private remoteYaw(): number {
    const other = this.state?.players.find(p => p.seat !== this.seat)
    return other?.yaw ?? 0
  }
}

function weaponMesh(kind: VersusWeapon): THREE.Group {
  const group = new THREE.Group()
  const metal = new THREE.MeshStandardMaterial({ color: kind === 'hacha' ? '#db654b' : kind === 'martillo' ? '#b0a7bc' : '#9fd3e8', roughness: 0.32, metalness: 0.8, emissive: kind === 'hacha' ? '#3b1108' : '#122a38', emissiveIntensity: 0.45 })
  if (kind === 'hacha') {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.8, 8), metal)
    handle.rotation.z = Math.PI / 2
    const edge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.16), metal)
    edge.position.x = 0.36
    group.add(handle, edge)
  } else if (kind === 'martillo') {
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.72, 8), metal)
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.22, 0.22), metal)
    head.position.y = 0.38
    group.add(handle, head)
  } else {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.8, 0.04), metal)
    blade.position.y = 0.4
    group.add(blade)
  }
  group.scale.setScalar(0.72)
  return group
}
