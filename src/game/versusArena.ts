import * as THREE from 'three'
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Assets } from '../engine/assets'
import type { Physics } from '../engine/physics'
import type { Particles } from './fx'
import type { Player, PlayerEvents } from './player'
import type { VersusClient } from './versusClient'
import type { VersusPhase, VersusState, VersusWeapon, VersusWeaponSnapshot } from './versusProtocol'
import { techniqueDefinition, type TechniqueId, type VersusStyle } from './versusTechniques'
import { MODEL_URLS } from './assetUrls'

export type VersusHudState = {
  phase: VersusPhase
  round: number
  room: string
  connection: string
  myHealth: number
  myMaxHealth: number
  stamina: number
  maxStamina: number
  enemyHealth: number
  enemyMaxHealth: number
  myWeapon: VersusWeapon | null
  enemyWeapon: VersusWeapon | null
  myWins: number
  enemyWins: number
  objective: string
  style: VersusStyle | null
  techniques: Array<{ id: TechniqueId; cooldownMs: number }>
}

const SPAWNS = [new THREE.Vector3(-6.4, 0, 0), new THREE.Vector3(6.4, 0, 0)]
const ARENA_WIDTH = 22
const ARENA_DEPTH = 16
const REMOTE_HEIGHT = 1.78

type RemoteClip = 'idle' | 'walk' | 'run' | 'slash' | 'hurt'
type TechniqueFx = { group: THREE.Group; life: number; duration: number }

/**
 * Arena exterior del Versus. El servidor conserva el rectángulo de 20x14; la escena añade
 * un margen visual, terreno solar y decorado compartido sin aumentar el coste de red.
 * El rival remoto reutiliza el GLB riggeado de CHIRUZ que ya está en la caché de Assets.
 */
export class VersusArena {
  readonly group = new THREE.Group()
  private readonly colliders: ReturnType<Physics['addStaticBox']>[] = []
  private readonly remote = new THREE.Group()
  private readonly remoteTarget = new THREE.Vector3()
  private readonly remotePosition = new THREE.Vector3()
  private readonly previousRemoteTarget = new THREE.Vector3()
  private readonly remoteDelta = new THREE.Vector3()
  private readonly localCorrection = new THREE.Vector3()
  private readonly weaponNodes = new Map<string, THREE.Group>()
  private readonly lights: THREE.DirectionalLight[] = []
  private readonly ownedGeometries = new Set<THREE.BufferGeometry>()
  private readonly ownedMaterials = new Set<THREE.Material>()
  private remoteMixer?: THREE.AnimationMixer
  private readonly remoteActions: Partial<Record<RemoteClip, THREE.AnimationAction>> = {}
  private remoteClip: RemoteClip | null = null
  private remoteModelReady = false
  private remoteLoading?: Promise<void>
  private built = false
  private active = false
  private seat: 0 | 1 = 0
  private state?: VersusState
  private remoteAction: VersusState['players'][number]['action'] = 'idle'
  private remoteSpeed = 0
  private poseTimer = 0
  private pulse = 0
  private sun?: THREE.DirectionalLight
  private readonly techniqueFx: TechniqueFx[] = []

  constructor(private readonly deps: { scene: THREE.Scene; physics: Physics; player: Player; fx: Particles; client: VersusClient; assets: Assets }) {
    deps.scene.add(this.group)
    this.group.visible = false
    this.buildRemoteFallback()
  }

  enter(seat: 0 | 1): void {
    this.seat = seat
    this.active = true
    if (!this.built) this.build()
    this.group.visible = true
    this.remote.visible = true
    this.deps.player.spawn(SPAWNS[seat].clone(), seat === 0 ? -Math.PI / 2 : Math.PI / 2)
    this.deps.player.setAimParts([])
    this.remoteAction = 'idle'
    this.poseTimer = 0
    this.state = undefined
    this.remotePosition.copy(SPAWNS[seat === 0 ? 1 : 0])
    this.remoteTarget.copy(this.remotePosition)
    this.previousRemoteTarget.copy(this.remotePosition)
    this.remoteSpeed = 0
    void this.ensureRemoteModel()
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
      this.deps.client.sendAction({ kind: 'attack', x: this.deps.player.position.x, z: this.deps.player.position.z, dx: this.deps.player.forward.x, dz: this.deps.player.forward.z })
    }
    if (events.dashed) {
      this.deps.client.sendAction({ kind: 'dodge' })
    }
    return events
  }

  syncState(state: VersusState): void {
    if (!this.active) return
    this.state = state
    const other = state.players.find(p => p.seat !== this.seat)
    if (other) {
      this.previousRemoteTarget.copy(this.remoteTarget)
      this.remoteTarget.set(other.x, other.y, other.z)
      this.remoteDelta.subVectors(this.remoteTarget, this.previousRemoteTarget)
      this.remoteSpeed = Math.min(12, this.remoteDelta.length() * 20)
      this.remoteAction = other.action
      if (this.remotePosition.distanceTo(this.remoteTarget) > 2.3) this.remotePosition.copy(this.remoteTarget)
    } else {
      this.remoteAction = 'idle'
      this.remoteSpeed = 0
    }
    const mine = state.players.find(p => p.seat === this.seat)
    if (mine) {
      const local = this.deps.player.position
      this.localCorrection.set(mine.x, mine.y, mine.z)
      if (local.distanceTo(this.localCorrection) > 1.5) this.deps.player.correctNetworkPosition(mine.x, mine.y, mine.z, mine.yaw)
    }
    this.syncWeapons(state.weapons)
  }

  render(frameSeconds: number): void {
    if (!this.active) return
    const k = 1 - Math.exp(-frameSeconds / 0.06)
    this.remotePosition.lerp(this.remoteTarget, k)
    this.remote.position.copy(this.remotePosition)
    this.remote.rotation.y = this.remoteYaw() + Math.PI / 2
    const moving = this.remoteSpeed > 0.35
    const wanted: RemoteClip = this.remoteAction === 'attack' || this.remoteAction === 'victory'
      ? 'slash'
      : this.remoteAction === 'hurt'
        ? 'hurt'
        : moving && this.remoteSpeed > 4.6
          ? 'run'
          : moving
            ? 'walk'
            : 'idle'
    this.setRemoteClip(wanted)
    this.remoteMixer?.update(frameSeconds)
    const hurtPulse = this.remoteAction === 'hurt' ? 0.92 : 1
    const dodgePulse = this.remoteAction === 'dodge' ? 1.08 + Math.sin(this.pulse * 24) * 0.03 : 1
    this.remote.scale.set(1, hurtPulse, dodgePulse)
    this.pulse += frameSeconds
    for (const node of this.weaponNodes.values()) {
      node.rotation.y += frameSeconds * 0.8
      node.position.y += Math.sin(this.pulse * 2.6 + node.position.x) * frameSeconds * 0.04
    }
    this.updateTechniqueFx(frameSeconds)
    if (this.sun) this.sun.position.x = Math.sin(this.pulse * 0.025) * 16 + 7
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
      stamina: this.deps.player.stamina,
      maxStamina: this.deps.player.maxStamina,
      enemyHealth: other?.health ?? 100,
      enemyMaxHealth: other?.maxHealth ?? 100,
      myWeapon: mine?.weapon ?? null,
      enemyWeapon: other?.weapon ?? null,
      myWins: state?.wins[this.seat] ?? 0,
      enemyWins: state?.wins[this.seat === 0 ? 1 : 0] ?? 0,
      objective: phase === 'waiting' ? 'Comparte el código de sala y espera a otro luchador' : phase === 'countdown' ? 'Prepárate para el combate' : phase === 'live' ? 'Derrota al rival' : phase === 'match-over' ? 'El duelo ha terminado' : 'Nueva ronda en breve',
      style: mine?.style ?? null,
      techniques: (mine?.techniques ?? []).map(id => ({ id, cooldownMs: mine?.cooldowns[id] ?? 0 })),
    }
  }

  pickupNearest(): void {
    if (!this.state) return
    const p = this.deps.player.position
    const weapon = this.state.weapons.find(w => w.active && Math.hypot(w.x - p.x, w.z - p.z) < 1.5)
    if (weapon) this.deps.client.sendAction({ kind: 'pickup', weaponId: weapon.id })
  }

  castTechnique(index: number): void {
    const mine = this.state?.players.find(player => player.seat === this.seat)
    const id = mine?.techniques[index]
    if (!id || (mine.cooldowns[id] ?? 0) > 0) return
    this.deps.client.sendAction({ kind: 'technique', technique: id, dx: this.deps.player.forward.x, dz: this.deps.player.forward.z })
  }

  effect(kind: 'hit' | 'hurt' | 'pickup', at: THREE.Vector3): void {
    const color = kind === 'pickup' ? '#ffd27a' : '#d44755'
    this.deps.fx.emit({ at, count: kind === 'hit' ? 18 : 12, color, speed: kind === 'hit' ? 2.8 : 1.8, spread: 0.85, life: 0.65, gravity: -2.4, size: 0.14 })
  }

  techniqueEffect(id: TechniqueId, at: THREE.Vector3, hit = false): void {
    const definition = techniqueDefinition(id)
    this.deps.fx.emit({ at, count: id === 'purpura' || id === 'santuario' ? 34 : 22, color: definition.color, speed: id === 'azul' ? 2.2 : 3.2, spread: id === 'santuario' ? 1 : 0.7, life: 0.8, gravity: -1.2, size: id === 'purpura' ? 0.22 : 0.14 })
    const group = new THREE.Group()
    const material = new THREE.MeshBasicMaterial({ color: definition.color, transparent: true, opacity: 0.78, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    if (id === 'santuario') {
      const ring = new THREE.Mesh(new THREE.RingGeometry(1.8, 1.95, 32), material)
      ring.rotation.x = -Math.PI / 2
      group.add(ring)
    } else if (id === 'desmantelar' || id === 'hendidir') {
      const slash = new THREE.Mesh(new THREE.PlaneGeometry(id === 'desmantelar' ? 2.8 : 1.4, 0.16), material)
      slash.rotation.set(0.18, id === 'desmantelar' ? -0.35 : 0.35, -0.24)
      group.add(slash)
    } else if (id === 'purpura') {
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.34, 12, 8), material)
      const halo = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.045, 8, 24), material.clone())
      halo.rotation.x = Math.PI / 2
      group.add(core, halo)
    } else {
      const core = new THREE.Mesh(new THREE.SphereGeometry(id === 'rojo' ? 0.28 : 0.18, 12, 8), material)
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.38, 20), material.clone())
      halo.rotation.y = Math.PI / 2
      group.add(core, halo)
    }
    group.position.copy(at).setY(id === 'santuario' ? 0.04 : at.y)
    this.group.add(group)
    this.techniqueFx.push({ group, life: 0, duration: hit ? 0.72 : 0.5 })
  }

  clear(): void {
    this.active = false
    this.group.visible = false
    for (const collider of this.colliders) this.deps.physics.world.removeCollider(collider, true)
    this.colliders.length = 0
    this.weaponNodes.clear()
    for (const fx of this.techniqueFx) this.disposeTechniqueFx(fx)
    this.techniqueFx.length = 0
    this.disposeArenaVisuals()
    this.built = false
    this.state = undefined
    this.remoteAction = 'idle'
    this.remoteSpeed = 0
  }

  private build(): void {
    const groundTexture = patternTexture('#718151', '#9baa68', 5)
    const groundMat = this.trackMaterial(new THREE.MeshStandardMaterial({ map: groundTexture, color: '#bac78b', roughness: 0.98, metalness: 0 }))
    const stoneTexture = patternTexture('#606b70', '#879094', 4)
    const stoneMat = this.trackMaterial(new THREE.MeshStandardMaterial({ map: stoneTexture, color: '#9da5a0', roughness: 0.92, metalness: 0.04 }))
    const woodMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#5d3d2b', roughness: 0.9, metalness: 0 }))
    const accentMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#c7593e', roughness: 0.55, metalness: 0.25, emissive: '#35100b', emissiveIntensity: 0.22 }))

    const floor = this.mesh(new THREE.BoxGeometry(ARENA_WIDTH, 0.35, ARENA_DEPTH), groundMat)
    floor.position.y = -0.18
    floor.receiveShadow = true
    this.group.add(floor)
    this.colliders.push(this.deps.physics.addStaticBox(new THREE.Vector3(0, -0.18, 0), new THREE.Vector3(ARENA_WIDTH, 0.35, ARENA_DEPTH)))

    // Límites físicos bajos: se leen como rocas y no como muros de mazmorra.
    const bounds: Array<[THREE.Vector3, THREE.Vector3]> = [
      [new THREE.Vector3(0, 0.5, -7.65), new THREE.Vector3(22, 1, 0.45)],
      [new THREE.Vector3(0, 0.5, 7.65), new THREE.Vector3(22, 1, 0.45)],
      [new THREE.Vector3(-10.65, 0.5, 0), new THREE.Vector3(0.45, 1, 15.4)],
      [new THREE.Vector3(10.65, 0.5, 0), new THREE.Vector3(0.45, 1, 15.4)],
    ]
    for (const [position, size] of bounds) {
      const rocks = this.mesh(new THREE.BoxGeometry(size.x, size.y, size.z), stoneMat)
      rocks.position.copy(position)
      rocks.rotation.y = position.x === 0 ? 0.05 : 0.1
      rocks.castShadow = true
      rocks.receiveShadow = true
      this.group.add(rocks)
      this.colliders.push(this.deps.physics.addStaticBox(position, size))
    }

    // Cobertura central: dos pilares bajos, no bloquean la lectura del rival.
    for (const x of [-3.1, 3.1]) {
      const pillar = this.mesh(new THREE.CylinderGeometry(0.58, 0.72, 1.8, 8), stoneMat)
      pillar.position.set(x, 0.9, 0)
      pillar.castShadow = true
      pillar.receiveShadow = true
      this.group.add(pillar)
      this.colliders.push(this.deps.physics.addStaticBox(new THREE.Vector3(x, 0.9, 0), new THREE.Vector3(1.15, 1.8, 1.15)))
      const cap = this.mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.12, 8), accentMat)
      cap.position.set(x, 1.84, 0)
      cap.castShadow = true
      this.group.add(cap)
    }

    this.addOutdoorDecor(woodMat, accentMat)
    this.buildSunAndSky()
    this.built = true
  }

  private addOutdoorDecor(woodMat: THREE.Material, accentMat: THREE.Material): void {
    const trunkGeo = this.geo(new THREE.CylinderGeometry(0.16, 0.22, 1.7, 6))
    const leafGeo = this.geo(new THREE.IcosahedronGeometry(0.72, 1))
    const rockGeo = this.geo(new THREE.DodecahedronGeometry(0.42, 0))
    const leafMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#315746', roughness: 1, metalness: 0 }))
    const darkLeafMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#25443b', roughness: 1, metalness: 0 }))

    for (const [x, z, scale, dark] of [[-9.2, -6.2, 1.3, false], [9.2, 6.2, 1.25, true], [-9.2, 6.2, 1, true], [9.2, -6.2, 1.05, false]] as Array<[number, number, number, boolean]>) {
      const tree = new THREE.Group()
      const trunk = this.mesh(trunkGeo, woodMat)
      trunk.position.y = 0.85
      const crown = this.mesh(leafGeo, dark ? darkLeafMat : leafMat)
      crown.position.y = 1.85
      crown.scale.set(1.15, 1.35, 1.15)
      tree.add(trunk, crown)
      tree.position.set(x, 0, z)
      tree.scale.setScalar(scale)
      tree.rotation.y = (x + z) * 0.13
      this.group.add(tree)
    }

    const rockMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#68716f', roughness: 1, metalness: 0 }))
    for (const [x, z, s] of [[-8.3, -4.9, 0.7], [8.4, 4.8, 0.65], [-8.4, 4.8, 0.5], [8.4, -4.8, 0.58], [0, -6.6, 0.38], [0, 6.6, 0.4]] as Array<[number, number, number]>) {
      const rock = this.mesh(rockGeo, rockMat)
      rock.position.set(x, 0.3 * s, z)
      rock.scale.set(s * 1.2, s * 0.8, s)
      rock.rotation.set(0.2 + s, s * 2, -s)
      rock.castShadow = true
      rock.receiveShadow = true
      this.group.add(rock)
    }

    const markerMat = this.trackMaterial(new THREE.MeshStandardMaterial({ color: '#c43d38', emissive: '#4e0c0b', emissiveIntensity: 0.55, roughness: 0.62, metalness: 0.25 }))
    const markerGeo = this.geo(new THREE.CylinderGeometry(0.04, 0.04, 1.3, 6))
    for (const x of [-7.4, 7.4]) {
      const marker = this.mesh(markerGeo, markerMat)
      marker.position.set(x, 0.65, 0)
      marker.castShadow = true
      this.group.add(marker)
    }
    void accentMat
  }

  private buildSunAndSky(): void {
    const scene = this.deps.scene
    scene.background = new THREE.Color('#9fc4d5')
    scene.fog = new THREE.Fog('#9fc4d5', 22, 42)
    const hemi = new THREE.HemisphereLight('#d9f1ff', '#4d5b47', 1.05)
    this.group.add(hemi)
    const sun = new THREE.DirectionalLight('#fff1bd', 2.4)
    sun.position.set(16, 20, 10)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.camera.left = -18
    sun.shadow.camera.right = 18
    sun.shadow.camera.top = 18
    sun.shadow.camera.bottom = -18
    sun.shadow.camera.near = 1
    sun.shadow.camera.far = 52
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.025
    const target = new THREE.Object3D()
    target.position.set(0, 0, 0)
    sun.target = target
    this.group.add(target, sun)
    this.sun = sun
    this.lights.push(sun)
  }

  private buildRemoteFallback(): void {
    const bodyMat = new THREE.MeshStandardMaterial({ color: '#4e7485', roughness: 0.7, metalness: 0.12 })
    const clothMat = new THREE.MeshStandardMaterial({ color: '#243b58', roughness: 0.9, metalness: 0.02 })
    const skinMat = new THREE.MeshStandardMaterial({ color: '#bd8f76', roughness: 0.88 })
    const steelMat = new THREE.MeshStandardMaterial({ color: '#c5d2d8', roughness: 0.24, metalness: 0.82 })
    const visual = new THREE.Group()
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.56, 4, 8), bodyMat)
    torso.position.y = 0.92
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), skinMat)
    head.position.y = 1.62
    const cape = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.8, 4, 1, true), clothMat)
    cape.position.set(0, 0.85, 0.14)
    cape.rotation.x = Math.PI
    const armL = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.4, 3, 6), clothMat)
    armL.position.set(-0.34, 1.04, 0)
    armL.rotation.z = -0.25
    const armR = armL.clone()
    armR.position.x = 0.34
    armR.rotation.z = 0.25
    const sword = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.72, 0.035), steelMat)
    sword.position.set(0.42, 0.82, -0.18)
    sword.rotation.z = -0.35
    visual.add(torso, head, cape, armL, armR, sword)
    visual.traverse(obj => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true }
    })
    this.remote.add(visual)
  }

  private async ensureRemoteModel(): Promise<void> {
    if (this.remoteModelReady) return
    if (this.remoteLoading) return this.remoteLoading
    this.remoteLoading = this.deps.assets.gltf(MODEL_URLS.chiruzAnim).then(gltf => {
      this.installRemoteRig(gltf)
    }).catch(() => undefined).finally(() => {
      this.remoteLoading = undefined
    })
    return this.remoteLoading
  }

  private installRemoteRig(gltf: GLTF): void {
    const model = cloneRig(gltf.scene)
    model.updateMatrixWorld(true)
    const box = new THREE.Box3().setFromObject(model)
    const size = box.getSize(new THREE.Vector3())
    const fit = REMOTE_HEIGHT / Math.max(0.05, size.y)
    model.scale.setScalar(fit)
    const scaled = new THREE.Box3().setFromObject(model)
    model.position.y -= scaled.min.y
    model.traverse(obj => {
      const mesh = obj as THREE.Mesh & { isSkinnedMesh?: boolean }
      if (mesh.isMesh) {
        mesh.castShadow = true
        mesh.receiveShadow = true
        // La pose T no cubre la extensión de los huesos durante slash/run.
        // Evita que el rival remoto desaparezca al salir de la bounding sphere inicial.
        mesh.frustumCulled = mesh.isSkinnedMesh ? false : true
      }
    })
    this.remote.clear()
    this.remote.add(model)
    this.remoteMixer = new THREE.AnimationMixer(model)
    for (const clip of gltf.animations) {
      const name = (clip.name || '').toLowerCase() as RemoteClip
      if (!['idle', 'walk', 'run', 'slash', 'hurt'].includes(name)) continue
      const action = this.remoteMixer.clipAction(clip)
      action.setLoop(name === 'slash' || name === 'hurt' ? THREE.LoopOnce : THREE.LoopRepeat, name === 'slash' || name === 'hurt' ? 1 : Infinity)
      action.clampWhenFinished = name === 'slash' || name === 'hurt'
      this.remoteActions[name] = action
    }
    this.remoteModelReady = true
    this.remoteClip = null
    this.setRemoteClip('idle')
  }

  private setRemoteClip(name: RemoteClip): void {
    if (name === this.remoteClip) return
    const next = this.remoteActions[name] ?? this.remoteActions.idle
    if (!next) return
    for (const action of Object.values(this.remoteActions)) {
      if (action && action !== next) action.fadeOut(0.12)
    }
    next.reset().fadeIn(0.12).play()
    this.remoteClip = name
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

  private updateTechniqueFx(dt: number): void {
    for (let i = this.techniqueFx.length - 1; i >= 0; i -= 1) {
      const fx = this.techniqueFx[i]
      fx.life += dt
      const t = Math.min(1, fx.life / fx.duration)
      fx.group.scale.setScalar(0.55 + t * 2.4)
      const material = (fx.group.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial
      material.opacity = (1 - t) * 0.78
      if (fx.life >= fx.duration) {
        this.disposeTechniqueFx(fx)
        this.techniqueFx.splice(i, 1)
      }
    }
  }

  private disposeTechniqueFx(fx: TechniqueFx): void {
    this.group.remove(fx.group)
    fx.group.traverse(obj => {
      const mesh = obj as THREE.Mesh
      if (mesh.isMesh) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose() }
    })
  }

  private mesh<T extends THREE.Mesh>(geometry: T['geometry'], material: THREE.Material): T {
    const mesh = new THREE.Mesh(geometry, material) as T
    mesh.frustumCulled = true
    return mesh
  }

  private geo<T extends THREE.BufferGeometry>(geometry: T): T {
    this.ownedGeometries.add(geometry)
    return geometry
  }

  private trackMaterial<T extends THREE.Material>(material: T): T {
    this.ownedMaterials.add(material)
    return material
  }

  private disposeArenaVisuals(): void {
    for (const node of this.weaponNodes.values()) {
      node.traverse(obj => {
        const mesh = obj as THREE.Mesh
        if (mesh.isMesh) {
          mesh.geometry.dispose()
          const material = mesh.material
          for (const entry of Array.isArray(material) ? material : [material]) entry.dispose()
        }
      })
    }
    this.weaponNodes.clear()
    for (const child of [...this.group.children]) {
      if (child === this.remote) continue
      this.group.remove(child)
    }
    for (const geometry of this.ownedGeometries) geometry.dispose()
    for (const material of this.ownedMaterials) {
      const maybe = material as THREE.Material & { map?: THREE.Texture }
      maybe.map?.dispose()
      material.dispose()
    }
    this.ownedGeometries.clear()
    this.ownedMaterials.clear()
    this.sun = undefined
    this.lights.length = 0
  }
}

function patternTexture(base: string, accent: string, repeat: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  if (!ctx) return new THREE.CanvasTexture(canvas)
  ctx.fillStyle = base
  ctx.fillRect(0, 0, 128, 128)
  let seed = 17
  const rand = (): number => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
  }
  for (let i = 0; i < 180; i += 1) {
    const x = rand() * 128
    const y = rand() * 128
    const size = 1 + rand() * 4
    ctx.globalAlpha = 0.08 + rand() * 0.15
    ctx.fillStyle = accent
    ctx.fillRect(x, y, size, size * (0.5 + rand()))
  }
  ctx.globalAlpha = 1
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(repeat, repeat)
  texture.needsUpdate = true
  return texture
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
  group.traverse(obj => {
    const mesh = obj as THREE.Mesh
    if (mesh.isMesh) mesh.castShadow = true
  })
  return group
}
