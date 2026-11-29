import * as THREE from 'three'
import { RAPIER, type Physics } from '../engine/physics'
import type { Assets } from '../engine/assets'
import type { Input } from '../engine/input'
import { CONFIG } from './config'
import { MODEL_URLS } from './assetUrls'

/**
 * CHIRUZ en primera persona. El cuerpo es una cápsula cinemática gestionada por el
 * KinematicCharacterController de Rapier (desliza por muros, sube bordillos y se pega al suelo);
 * esta clase aporta el "game feel": aceleración, coyote time, buffer de salto, altura variable,
 * esquiva con cooldown, tajo de espada en tres fases, balanceo, respiración y vibración de daño.
 *
 * `step()` corre en el paso fijo y solo simula. `render()` es puramente visual.
 */
export type AimTarget = { object: THREE.Object3D; point: THREE.Vector3; part: string }

export type PlayerEvents = {
  jumped: boolean
  /** Fuerza del aterrizaje (0..1) para el golpe de cámara y el sonido. */
  landed: number
  /** Primer paso de la ventana activa del tajo: `game.ts` aplica el daño una sola vez. */
  strike: boolean
  dashed: boolean
  interacted: boolean
  aim: AimTarget | null
}

export type PlayerDeps = { input: Input; physics: Physics; assets: Assets }

type AttackPhase = 'ready' | 'windup' | 'active' | 'recovery'

export class Player {
  readonly root = new THREE.Group()
  readonly camera: THREE.PerspectiveCamera
  readonly body: RAPIER.RigidBody
  readonly collider: RAPIER.Collider
  readonly velocity = new THREE.Vector3()
  /** Dirección de la vista en el último paso (para el cono de la espada). */
  readonly forward = new THREE.Vector3(0, 0, -1)
  readonly eye = new THREE.Vector3()
  aim: AimTarget | null = null

  yaw = 0
  pitch = 0
  grounded = true
  /** Con `reducedMotion` se amortizan balanceo, respiración y sacudidas (accesibilidad). */
  reducedMotion = false
  /** 0..1 del tajo, para HUD y viewmodel. */
  swing = 0
  phase: AttackPhase = 'ready'

  private readonly controller: RAPIER.KinematicCharacterController
  private readonly raycaster = new THREE.Raycaster()
  private readonly rayHits: THREE.Intersection[] = []
  private readonly viewmodel = new THREE.Group()
  private readonly swordPivot = new THREE.Group()
  private aimParts: THREE.Object3D[] = []
  private coyote = 0
  private jumpBuffer = 0
  private jumping = false
  private dashTime = 0
  private dashCooldown = 0
  private staminaValue = CONFIG.player.staminaMax
  private dashDir = new THREE.Vector3(0, 0, -1)
  private phaseTime = 0
  private attackCooldown = 0
  private strikeSent = false
  private bob = 0
  private shake = 0
  private landDip = 0
  private time = 0
  private swordLoaded = false
  private readonly swordBasePos = new THREE.Vector3()
  private readonly swordBaseRot = new THREE.Euler()
  private readonly swordPosePos = new THREE.Vector3()
  private readonly swordPoseRot = new THREE.Euler()
  private readonly swordPoseTarget = new THREE.Vector3()

  constructor(private readonly deps: PlayerDeps) {
    const P = CONFIG.player
    const world = deps.physics.world
    this.root.position.set(0, P.halfHeight + P.radius, 0)
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, P.halfHeight + P.radius, 0))
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(P.halfHeight, P.radius).setFriction(0), this.body)
    deps.physics.bind(this.body, this.root)

    this.controller = world.createCharacterController(0.02)
    this.controller.setUp({ x: 0, y: 1, z: 0 })
    this.controller.enableAutostep(0.5, 0.2, true)
    this.controller.enableSnapToGround(0.4)
    this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(52))
    this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(45))
    this.controller.setApplyImpulsesToDynamicBodies(false)

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.05, 120)
    this.camera.rotation.order = 'YXZ'
    this.viewmodel.add(this.swordPivot)
    this.viewmodel.position.set(0, 0, 0)
    // La espada mide ~1,1 m: a escala real taparía media pantalla. El viewmodel se reduce y se
    // apoya en la esquina inferior derecha, con la hoja algo inclinada hacia delante.
    this.swordPivot.scale.setScalar(0.42)
    this.camera.add(this.viewmodel)
    this.buildFallbackSword()
  }

  /** Espada generada; si el GLB no carga queda la procedural y el juego sigue funcionando. */
  async load(assets: Assets): Promise<void> {
    try {
      const gltf = await assets.gltf(MODEL_URLS.espada)
      const model = gltf.scene
      const box = new THREE.Box3().setFromObject(model)
      const size = box.getSize(new THREE.Vector3())
      const center = box.getCenter(new THREE.Vector3())
      const scale = 0.9 / Math.max(size.x, size.y, size.z, 0.001)
      model.scale.setScalar(scale)
      model.position.set(-center.x * scale, -center.y * scale, -center.z * scale)
      const holder = new THREE.Group()
      // El GLB sale de fábrica casi blanco y sin brillo metálico: se afina el acero para que
      // se lea como espada y no como un cristal.
      model.traverse((o: THREE.Object3D) => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        const mat = mesh.material as THREE.MeshStandardMaterial
        if (!mat || !('metalness' in mat)) return
        mat.color = new THREE.Color('#aab8c9')
        mat.metalness = 0.82
        mat.roughness = 0.26
        mat.emissive = new THREE.Color('#101418')
        mat.emissiveIntensity = 0.35
      })
      holder.add(model)
      holder.rotation.set(-0.24, 0.95, -0.16)
      this.swordPivot.clear()
      this.swordPivot.add(holder)
      this.swordLoaded = true
    } catch {
      // Si el GLB falla se sigue jugando con la espada procedural; se avisa una sola vez.
      this.swordLoaded = false
    }
  }

  private buildFallbackSword(): void {
    const steel = new THREE.MeshStandardMaterial({ color: '#c9d2dd', metalness: 0.9, roughness: 0.24 })
    const leather = new THREE.MeshStandardMaterial({ color: '#3a2a1c', roughness: 0.9 })
    const brass = new THREE.MeshStandardMaterial({ color: '#b98a3c', metalness: 0.8, roughness: 0.4 })
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.8, 0.018), steel)
    blade.position.y = 0.4
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 4), steel)
    tip.position.y = 0.86
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.06), brass)
    guard.position.y = 0.01
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.2, 8), leather)
    grip.position.y = -0.1
    const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), brass)
    pommel.position.y = -0.21
    const holder = new THREE.Group()
    holder.add(blade, tip, guard, grip, pommel)
    holder.rotation.set(-0.3, 0.5, -0.1)
    this.swordPivot.add(holder)
  }

  /** Mallas de puzle alcanzables por el raycast de interacción. */
  setAimParts(list: THREE.Object3D[]): void {
    this.aimParts = list
    this.aim = null
  }

  get position(): THREE.Vector3 {
    const t = this.body.translation()
    return new THREE.Vector3(t.x, t.y - CONFIG.player.halfHeight - CONFIG.player.radius, t.z)
  }

  get feet(): number {
    return this.body.translation().y - CONFIG.player.halfHeight - CONFIG.player.radius
  }

  get speed2d(): number {
    return Math.hypot(this.velocity.x, this.velocity.z)
  }

  get dashing(): boolean {
    return this.dashTime > 0
  }

  get stamina(): number {
    return this.staminaValue
  }

  get maxStamina(): number {
    return CONFIG.player.staminaMax
  }

  spawn(at: THREE.Vector3, yaw = 0): void {
    const y = at.y + CONFIG.player.halfHeight + CONFIG.player.radius + 0.08
    const to = { x: at.x, y, z: at.z }
    this.body.setTranslation(to, true)
    this.body.setNextKinematicTranslation(to)
    this.root.position.set(at.x, y, at.z)
    this.deps.physics.snap(this.body)
    this.velocity.set(0, 0, 0)
    this.yaw = yaw
    this.pitch = 0
    this.phase = 'ready'
    this.phaseTime = 0
    this.strikeSent = false
    this.dashTime = 0
    this.dashCooldown = 0
    this.staminaValue = CONFIG.player.staminaMax
    this.jumpBuffer = 0
    this.coyote = 0
    this.grounded = true
    this.shake = 0
    this.landDip = 0
    this.aim = null
    this.syncEye()
  }

  /** Corrige una desviación grande enviada por el referee sin perder la cámara ni el estado local. */
  correctNetworkPosition(x: number, y: number, z: number, yaw: number): void {
    const current = this.body.translation()
    const to = { x, y: y + CONFIG.player.halfHeight + CONFIG.player.radius + 0.08, z }
    this.body.setTranslation(to, true)
    this.body.setNextKinematicTranslation(to)
    this.root.position.set(to.x, to.y, to.z)
    this.velocity.set(0, 0, 0)
    this.yaw = yaw
    this.syncEye()
    if (Math.hypot(current.x - x, current.z - z) > 1.5) this.prevT = { x: to.x, y: to.y, z: to.z }
  }

  /** Empuje al recibir daño: separa al jugador del atacante sin robar el control mucho tiempo. */
  knockback(from: THREE.Vector3, strength = 6): void {
    const away = this.position.sub(from).setY(0)
    if (away.lengthSq() < 1e-4) away.copy(this.forward).multiplyScalar(-1)
    away.normalize().multiplyScalar(strength)
    this.velocity.x = away.x
    this.velocity.z = away.z
    this.velocity.y = Math.max(this.velocity.y, 2.4)
    this.shake = Math.min(1.2, this.shake + 0.6)
  }

  shakeCamera(amount: number): void {
    this.shake = Math.min(1.4, this.shake + amount)
  }

  /** Un paso de simulación (60 Hz). */
  step(dt: number): PlayerEvents {
    const P = CONFIG.player
    const C = CONFIG.camera
    const input = this.deps.input
    const out: PlayerEvents = { jumped: false, landed: 0, strike: false, dashed: false, interacted: false, aim: null }

    // --- Mirar: la cámara manda, el cuerpo no gira -----------------------------------------
    const look = input.takeLook()
    if (look.x !== 0 || look.y !== 0) {
      this.yaw -= look.x
      this.pitch = THREE.MathUtils.clamp(this.pitch - look.y, C.minPitch, C.maxPitch)
      if (this.yaw > Math.PI) this.yaw -= Math.PI * 2
      else if (this.yaw < -Math.PI) this.yaw += Math.PI * 2
    }
    const sin = Math.sin(this.yaw)
    const cos = Math.cos(this.yaw)
    this.forward.set(-sin * Math.cos(this.pitch), Math.sin(this.pitch), -cos * Math.cos(this.pitch))

    // --- Querer moverse ---------------------------------------------------------------------
    // Delante = -Z girado por el yaw; a la derecha es el delante rotado 90° en el plano XZ.
    const ahead = new THREE.Vector3(-sin, 0, -cos)
    const right = new THREE.Vector3(-ahead.z, 0, ahead.x)
    const wish = new THREE.Vector3().addScaledVector(ahead, input.move.y).addScaledVector(right, input.move.x)
    const wishLen = Math.min(1, wish.length())
    if (wishLen > 0.01) wish.normalize()

    const slowed = this.phase === 'active' || this.phase === 'windup' ? 0.45 : 1
    const sprinting = input.held('sprint') && wishLen > 0.01 && this.staminaValue > 0
    const targetSpeed = (sprinting ? P.sprintSpeed : P.walkSpeed) * wishLen * slowed
    if (this.dashTime <= 0) {
      this.staminaValue = THREE.MathUtils.clamp(
        this.staminaValue + (sprinting ? -P.staminaSprintDrain : P.staminaRegen) * dt,
        0,
        P.staminaMax,
      )
    }
    const target = wish.multiplyScalar(targetSpeed)
    const control = this.grounded ? 1 : P.airControl
    const blend = 1 - Math.exp(-(P.acceleration / 8) * control * dt)
    this.velocity.x += (target.x - this.velocity.x) * blend
    this.velocity.z += (target.z - this.velocity.z) * blend

    // --- Salto ------------------------------------------------------------------------------
    this.coyote = this.grounded ? P.coyoteTime : Math.max(0, this.coyote - dt)
    if (input.consume('jump')) this.jumpBuffer = P.jumpBuffer
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt)
    if (this.jumpBuffer > 0 && this.coyote > 0) {
      this.velocity.y = P.jumpSpeed
      this.jumping = true
      this.jumpBuffer = 0
      this.coyote = 0
      this.grounded = false
      this.dashTime = 0
      out.jumped = true
    }
    const held = input.held('jump')
    const rising = this.velocity.y > 0
    this.velocity.y = Math.max(P.maxFall, this.velocity.y + (rising && this.jumping && !held ? P.lowJumpGravity : P.gravity) * dt)

    // --- Esquiva ----------------------------------------------------------------------------
    this.dashCooldown = Math.max(0, this.dashCooldown - dt)
    if (input.consume('dash') && this.dashCooldown <= 0 && !out.jumped && this.staminaValue >= P.staminaDashCost) {
      this.dashDir.copy(wishLen > 0.05 ? wish.clone().normalize() : this.forward.clone().setY(0).normalize())
      this.dashTime = P.dashTime
      this.dashCooldown = P.dashCooldown
      this.staminaValue -= P.staminaDashCost
      this.velocity.y = Math.max(this.velocity.y, 0.5)
      out.dashed = true
    }

    // --- Tajo -------------------------------------------------------------------------------
    if (input.consume('attack') && this.phase === 'ready' && this.attackCooldown <= 0) {
      this.phase = 'windup'
      this.phaseTime = 0
      this.strikeSent = false
    }
    this.attackCooldown = Math.max(0, this.attackCooldown - dt)
    if (this.phase !== 'ready') {
      this.phaseTime += dt
      if (this.phase === 'windup' && this.phaseTime >= P.attackWindup) {
        this.phase = 'active'
        this.phaseTime = 0
      } else if (this.phase === 'active') {
        if (!this.strikeSent) {
          this.strikeSent = true
          out.strike = true
        }
        if (this.phaseTime >= P.attackActive) {
          this.phase = 'recovery'
          this.phaseTime = 0
          this.attackCooldown = P.attackCooldown
        }
      } else if (this.phase === 'recovery' && this.phaseTime >= P.attackRecovery) {
        this.phase = 'ready'
        this.phaseTime = 0
      }
    }
    this.swing = this.phase === 'ready' ? 0 : this.computeSwing()

    // --- Interactuar --------------------------------------------------------------------------
    this.updateAim()
    out.aim = this.aim
    if (input.consume('interact') && this.aim) out.interacted = true

    // --- Resolver el movimiento ---------------------------------------------------------------
    const desired = {
      x: this.velocity.x * dt + (this.dashTime > 0 ? this.dashDir.x * P.dashSpeed * dt : 0),
      y: this.velocity.y * dt,
      z: this.velocity.z * dt + (this.dashTime > 0 ? this.dashDir.z * P.dashSpeed * dt : 0),
    }
    if (this.dashTime > 0) this.dashTime = Math.max(0, this.dashTime - dt)

    this.controller.computeColliderMovement(this.collider, desired)
    const moved = this.controller.computedMovement()
    const wasGrounded = this.grounded
    this.grounded = this.controller.computedGrounded()

    if (this.velocity.y > 0 && moved.y < desired.y - 1e-3) this.velocity.y = 0 // techo
    if (this.grounded) {
      if (!wasGrounded && this.velocity.y < -6) {
        out.landed = Math.min(1, -this.velocity.y / 22)
        this.landDip = -0.09 * out.landed
      }
      if (this.velocity.y < 0) this.velocity.y = -1
      this.jumping = false
    }

    const cur = this.body.translation()
    const next = { x: cur.x + moved.x, y: cur.y + moved.y, z: cur.z + moved.z }
    this.body.setNextKinematicTranslation(next)
    this.syncEye()

    this.bob += dt * (this.grounded ? this.speed2d : 0.5)
    this.shake = Math.max(0, this.shake - dt * C.shakeDecay)
    return out
  }

  private syncEye(): void {
    const t = this.body.translation()
    this.eye.set(t.x, t.y - CONFIG.player.halfHeight - CONFIG.player.radius + CONFIG.camera.eyeHeight, t.z)
  }

  private computeSwing(): number {
    const P = CONFIG.player
    if (this.phase === 'windup') return (this.phaseTime / P.attackWindup) * 0.28
    if (this.phase === 'active') return 0.28 + (this.phaseTime / P.attackActive) * 0.4
    return 0.68 + (this.phaseTime / P.attackRecovery) * 0.32
  }

  private updateAim(): void {
    if (this.aimParts.length === 0) {
      this.aim = null
      return
    }
    this.raycaster.set(this.eye, this.forward)
    this.raycaster.near = 0.1
    this.raycaster.far = CONFIG.player.interactDistance
    // Los halos de los puzles son `THREE.Sprite`: sin cámara en el raycaster, three lanza.
    this.raycaster.camera = this.camera
    this.rayHits.length = 0
    const hits = this.raycaster.intersectObjects(this.aimParts, true, this.rayHits)
    for (const hit of hits) {
      const part = findPart(hit.object)
      if (part) {
        this.aim = { object: hit.object, point: hit.point.clone(), part }
        return
      }
    }
    this.aim = null
  }

  /** Visual: cámara con balanceo, respiración, roll, dip de aterrizaje y vibración. */
  render(alpha: number, frameSeconds: number): void {
    const C = CONFIG.camera
    this.time += frameSeconds
    const t = this.body.translation()
    const prev = this.prevT
    const ix = THREE.MathUtils.lerp(prev.x, t.x, alpha)
    const iy = THREE.MathUtils.lerp(prev.y, t.y, alpha)
    const iz = THREE.MathUtils.lerp(prev.z, t.z, alpha)
    this.prevT.x = t.x
    this.prevT.y = t.y
    this.prevT.z = t.z

    const speed = Math.hypot(this.velocity.x, this.velocity.z)
    const move = THREE.MathUtils.clamp(speed / CONFIG.player.walkSpeed, 0, 1.5)
    const calm = this.reducedMotion ? 0.25 : 1
    const bobY = Math.sin(this.bob * C.bobFrequency * 0.9) * C.bobAmplitude * move * calm
    const bobX = Math.cos(this.bob * C.bobFrequency * 0.45) * C.bobAmplitude * 0.6 * move * calm
    const breath = Math.sin(this.time * C.breathFrequency * Math.PI * 2) * C.breathAmplitude * (1.2 - move * 0.55) * calm
    this.landDip *= Math.exp(-9 * frameSeconds)

    const s = this.shake
    const shakeK = this.reducedMotion ? 0.3 : 1
    const sx = s > 0.001 ? Math.sin(this.time * 62) * 0.055 * s : 0
    const sy = s > 0.001 ? Math.cos(this.time * 47) * 0.055 * s : 0
    const sr = s > 0.001 ? s * shakeK : 0

    this.camera.position.set(
      ix + bobX + sx,
      iy - CONFIG.player.halfHeight - CONFIG.player.radius + C.eyeHeight + bobY + breath + this.landDip + sy,
      iz,
    )
    this.camera.rotation.set(
      this.pitch + (sr > 0 ? Math.sin(this.time * 71) * 0.025 * sr : 0),
      this.yaw,
      -Math.sin(this.bob * 2.2) * C.rollAmount * move * calm + (sr > 0 ? Math.cos(this.time * 55) * 0.03 * sr : 0),
    )

    const wantFov = C.fov + (speed > CONFIG.player.walkSpeed + 0.2 ? 5 : 0) + (this.dashing ? 10 : 0)
    if (Math.abs(this.camera.fov - wantFov) > 0.04) {
      this.camera.fov += (wantFov - this.camera.fov) * Math.min(1, frameSeconds * 8)
      this.camera.updateProjectionMatrix()
    }

    this.animateSword(frameSeconds, move)
  }

  private prevT = { x: 0, y: 0, z: 0 }

  /** El arma: reposo con balanceo + tres fases del tajo (subir, tajar, recuperar). */
  private animateSword(frameSeconds: number, move: number): void {
    const sway = Math.sin(this.time * 1.05) * 0.01 + Math.cos(this.time * 0.62) * 0.006
    const step = Math.sin(this.bob * 3.1) * 0.022 * move
    const basePos = this.swordBasePos.set(0.3 + sway * 0.4, -0.4 + step, -0.5)
    const baseRot = this.swordBaseRot.set(-0.45 + step * 0.5, 0.4 + sway, -0.55 + step * 0.6)
    const k = Math.min(1, frameSeconds * (this.phase === 'ready' ? 9 : 24))

    if (this.phase === 'ready') {
      this.swordPivot.position.lerp(basePos, k)
      lerpEuler(this.swordPivot.rotation, baseRot, k)
      return
    }
    const t = this.swing
    const pos = this.swordPosePos
    const rot = this.swordPoseRot
    if (t < 0.28) {
      const q = t / 0.28
      pos.copy(basePos).lerp(this.swordPoseTarget.set(0.2, 0.02, -0.4), q)
      rot.set(-0.16 - 1.05 * q, 0.34 + 0.45 * q, 0.2 + 0.8 * q)
    } else if (t < 0.68) {
      const q = smooth((t - 0.28) / 0.4)
      pos.set(0.2 - 0.62 * q, 0.02 - 0.12 * q, -0.4 - 0.14 * q)
      rot.set(-1.21 + 0.3 * q, 0.79 - 1.55 * q, 1.0 - 1.4 * q)
    } else {
      const q = smooth((t - 0.68) / 0.32)
      pos.set(-0.42 + 0.72 * q, -0.1 + -0.18 * q, -0.54 + 0.04 * q)
      rot.set(-0.91 + 0.75 * q, -0.76 + 1.1 * q, -0.4 + 0.6 * q)
    }
    this.swordPivot.position.lerp(pos, k)
    lerpEuler(this.swordPivot.rotation, rot, k)
  }

  get hasRealSword(): boolean {
    return this.swordLoaded
  }

  dispose(): void {
    this.deps.physics.removeBody(this.body)
    this.camera.removeFromParent()
  }
}

/** Sube el `userData.puzzlePart` hasta encontrarlo (el raycast golpea la malla, no el grupo). */
function findPart(object: THREE.Object3D): string | undefined {
  let node: THREE.Object3D | null = object
  while (node) {
    const part = node.userData?.puzzlePart
    if (typeof part === 'string') return part
    node = node.parent
  }
  return undefined
}

function lerpEuler(current: THREE.Euler, target: THREE.Euler, k: number): void {
  current.x += (target.x - current.x) * k
  current.y += (target.y - current.y) * k
  current.z += (target.z - current.z) * k
}

function smooth(v: number): number {
  const x = THREE.MathUtils.clamp(v, 0, 1)
  return x * x * (3 - 2 * x)
}
