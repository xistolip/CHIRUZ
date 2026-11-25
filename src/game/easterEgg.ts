import * as THREE from 'three'
import { clone as cloneRig } from 'three/examples/jsm/utils/SkeletonUtils.js'
import type { Assets } from '../engine/assets'
import { MODEL_URLS } from './assetUrls'
import type { Theme } from './types'

/** Identificador que recibe el raycast del jugador al apuntar al huevo. */
export const EASTER_EGG_PART = 'egg:0'

export type EasterEggEvent = {
  type: 'easterEgg'
  at: THREE.Vector3
}

type ClipName = 'idle' | 'walk'

type CharacterTemplate = {
  source: THREE.Object3D
  animations: THREE.AnimationClip[]
}

type PoseBone = { bone: THREE.Bone; baseX: number; baseY: number; baseZ: number; phase: number; weight: number; kind: 'limb' | 'hip' }
type MouthBone = { bone: THREE.Bone; baseX: number; baseY: number; baseZ: number }

/**
 * Secreto de la primera sala: un huevo decorativo activa una aparición breve y no participa en
 * enemigos, vida, puzles, botín ni puntuación. El grupo visual permanece separado de la sala para
 * que el teardown de geometría procedimental no libere el GLB cacheado.
 */
export class EasterEgg {
  readonly layer = new THREE.Group()

  private template?: CharacterTemplate
  private eggRoot?: THREE.Group
  private character?: THREE.Group
  private characterVisual?: THREE.Group
  private mixer?: THREE.AnimationMixer
  private actions: Partial<Record<ClipName, THREE.AnimationAction>> = {}
  private poseBones: PoseBone[] = []
  private mouthBone?: MouthBone
  private mouthVisual?: THREE.Mesh
  private active = false
  private consumed = false
  private elapsed = 0
  private duration = 6.6
  private start = new THREE.Vector3()
  private end = new THREE.Vector3()
  private eggAt = new THREE.Vector3()
  private readonly route = new THREE.Vector3()

  constructor(private readonly scene: THREE.Scene, private readonly assets: Assets) {
    this.layer.name = 'easter-egg-layer'
    scene.add(this.layer)
  }

  /** La carga es opcional: el sustituto estilizado mantiene el secreto visible si el GLB falla. */
  async preload(): Promise<void> {
    try {
      const gltf = await this.assets.gltf(MODEL_URLS.chiruzSecret)
      this.template = { source: gltf.scene, animations: gltf.animations }
    } catch {
      this.template = undefined
    }
  }

  /** Coloca el huevo solo en la entrada de la primera sala. */
  build(at: THREE.Vector3, endX: number, theme: Theme): void {
    this.clear()
    this.eggAt.copy(at)
    this.start.copy(at).add(new THREE.Vector3(0, 0, -0.85))
    this.end.set(endX, 0, this.start.z)
    this.eggRoot = this.makeEgg(theme)
    this.eggRoot.position.copy(at)
    this.layer.add(this.eggRoot)
  }

  get present(): boolean {
    return Boolean(this.eggRoot)
  }

  get triggered(): boolean {
    return this.consumed
  }

  get visible(): boolean {
    return Boolean(this.character?.visible)
  }

  get walking(): boolean {
    return this.active
  }

  get position(): THREE.Vector3 {
    return this.eggAt.clone()
  }

  /** Solo el huevo participa en el raycast. El personaje no puede consumir interacciones. */
  get interactables(): THREE.Object3D[] {
    return this.eggRoot && !this.consumed ? [this.eggRoot.getObjectByName('egg-hit') as THREE.Object3D] : []
  }

  interact(part: string, playerFeet?: THREE.Vector3): EasterEggEvent[] {
    if (part !== EASTER_EGG_PART || !this.eggRoot || this.consumed) return []
    this.consumed = true
    this.eggRoot.visible = false
    if (playerFeet) this.setApproachTarget(playerFeet)
    this.spawnCharacter()
    return [{ type: 'easterEgg', at: this.start.clone().setY(1.05) }]
  }

  /** Avanza animación y recorrido en el paso fijo, nunca desde render. */
  step(dt: number): void {
    if (!this.active || !this.character) return
    this.elapsed += dt
    const t = THREE.MathUtils.clamp(this.elapsed / this.duration, 0, 1)
    this.character.position.lerpVectors(this.start, this.end, t)
    this.route.subVectors(this.end, this.start)
    this.character.rotation.y = Math.atan2(this.route.x, this.route.z) - Math.PI / 2
    this.mixer?.update(dt)
    this.animateMouth()

    // Si el proveedor no incluyó un clip, el movimiento raíz + un rebote suave conserva la lectura
    // de caminata sin inventar una segunda animación ni bloquear la partida.
    if (!this.mixer || !this.actions.walk) {
      const bob = Math.sin(this.elapsed * 11) * 0.035
      if (this.characterVisual) this.characterVisual.position.y = bob
      for (const pose of this.poseBones) {
        const swing = Math.sin(this.elapsed * 8.5 + pose.phase)
        if (pose.kind === 'hip') {
          pose.bone.rotation.y = pose.baseY + Math.sin(this.elapsed * 4.25 + Math.PI / 2) * 0.045
          pose.bone.rotation.z = pose.baseZ + swing * 0.055
        } else {
          pose.bone.rotation.x = pose.baseX + swing * pose.weight
          if (pose.weight < 0.3) pose.bone.rotation.z = pose.baseZ + Math.cos(this.elapsed * 8.5 + pose.phase) * 0.07
        }
      }
    }
    if (t >= 1) {
      this.active = false
      this.character.visible = false
    }
  }

  clear(): void {
    this.mixer?.stopAllAction()
    this.mixer = undefined
    this.actions = {}
    this.poseBones = []
    this.mouthBone = undefined
    this.mouthVisual = undefined
    this.eggRoot?.removeFromParent()
    this.character?.removeFromParent()
    this.eggRoot = undefined
    this.character = undefined
    this.characterVisual = undefined
    this.active = false
    this.consumed = false
    this.elapsed = 0
  }

  dispose(): void {
    this.clear()
    this.scene.remove(this.layer)
  }

  private makeEgg(theme: Theme): THREE.Group {
    const root = new THREE.Group()
    root.name = 'huevo-pascua'
    root.userData.puzzlePart = EASTER_EGG_PART

    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.48, 20, 14),
      new THREE.MeshStandardMaterial({ color: '#f4c9d7', roughness: 0.48, metalness: 0.05 }),
    )
    shell.name = 'egg-shell'
    shell.scale.set(0.82, 1.18, 0.82)
    shell.position.y = 0.57
    shell.castShadow = true
    shell.receiveShadow = true

    const stripe = new THREE.Mesh(
      new THREE.TorusGeometry(0.39, 0.055, 8, 24),
      new THREE.MeshStandardMaterial({ color: theme.rune, emissive: theme.rune, emissiveIntensity: 0.45, roughness: 0.35 }),
    )
    stripe.name = 'egg-stripe'
    stripe.position.y = 0.57
    stripe.rotation.x = Math.PI / 2
    stripe.scale.y = 0.76

    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.29, 0.035, 8, 24),
      new THREE.MeshStandardMaterial({ color: '#ffd36e', emissive: '#ffd36e', emissiveIntensity: 0.28, roughness: 0.4 }),
    )
    band.name = 'egg-band'
    band.position.y = 0.78
    band.rotation.x = Math.PI / 2
    band.scale.y = 0.72

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 12, 8),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
    )
    hit.name = 'egg-hit'
    hit.position.y = 0.58
    hit.userData.puzzlePart = EASTER_EGG_PART
    root.add(shell, stripe, band, hit)
    return root
  }

  private spawnCharacter(): void {
    this.character = new THREE.Group()
    this.character.name = 'easter-egg-character'
    this.character.position.copy(this.start)
    this.characterVisual = new THREE.Group()
    this.character.add(this.characterVisual)
    this.layer.add(this.character)

    if (this.template) this.attachGeneratedCharacter(this.template)
    else this.characterVisual.add(this.makeFallbackCharacter())
    this.active = true
    this.elapsed = 0
  }

  /** Fija un punto justo delante de CHIRUZ para que el secreto venga hacia la cámara. */
  private setApproachTarget(playerFeet: THREE.Vector3): void {
    const direction = new THREE.Vector3().subVectors(playerFeet, this.start)
    direction.y = 0
    const distance = direction.length()
    if (distance > 0.9) this.end.copy(playerFeet).setY(0).addScaledVector(direction.normalize(), -0.9)
    else this.end.copy(playerFeet).setY(0)
  }

  /** Movimiento breve de mandíbula/labios sincronizado con la reproducción de la voz. */
  private animateMouth(): void {
    const pulse = (Math.sin(this.elapsed * 15) + Math.sin(this.elapsed * 23) * 0.45) * 0.5
    if (this.mouthBone) {
      this.mouthBone.bone.rotation.x = this.mouthBone.baseX + Math.max(0, pulse) * 0.16
      this.mouthBone.bone.rotation.y = this.mouthBone.baseY
      this.mouthBone.bone.rotation.z = this.mouthBone.baseZ
    }
    if (this.mouthVisual) this.mouthVisual.scale.y = 0.7 + Math.max(0, pulse) * 0.9
  }

  private attachGeneratedCharacter(template: CharacterTemplate): void {
    const visual = this.characterVisual
    if (!visual) return
    const model = cloneRig(template.source)
    model.traverse((object: THREE.Object3D) => {
      if (object.type === 'Bone') {
        const name = object.name.toLowerCase()
        if (!this.mouthBone && /(jaw|mouth|lip)/.test(name)) {
          const bone = object as THREE.Bone
          this.mouthBone = { bone, baseX: bone.rotation.x, baseY: bone.rotation.y, baseZ: bone.rotation.z }
        }
        const hip = /(pelvis|hip|waist)/.test(name)
        const leg = /(thigh|upleg|calf|leg|shin|foot)/.test(name)
        const arm = /(upperarm|forearm|arm|hand)/.test(name)
        if (hip || leg || arm) {
          const left = /(left|_l|\.l|l_)/.test(name)
          this.poseBones.push({
            bone: object as THREE.Bone,
            baseX: object.rotation.x,
            baseY: object.rotation.y,
            baseZ: object.rotation.z,
            phase: left ? 0 : Math.PI,
            weight: leg ? (name.includes('calf') || name.includes('shin') ? 0.52 : 0.38) : 0.24,
            kind: hip ? 'hip' : 'limb',
          })
        }
      }
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      mesh.castShadow = true
      mesh.receiveShadow = true
      // El personaje se desplaza como grupo; Three.js puede descartar sus mallas cuando
      // quedan fuera de cámara, evitando trabajo mientras el secreto recorre la sala.
      mesh.frustumCulled = true
    })
    const box = new THREE.Box3().setFromObject(model)
    const size = box.getSize(new THREE.Vector3())
    const fit = 1.72 / Math.max(0.05, size.y)
    model.scale.setScalar(fit)
    const grounded = new THREE.Box3().setFromObject(model)
    model.position.y -= grounded.min.y
    visual.add(model)
    if (!this.mouthBone) this.mouthVisual = this.makeSpeakingMouth()

    this.mixer = new THREE.AnimationMixer(model)
    for (const clip of template.animations) {
      const name = clip.name.toLowerCase()
      const kind: ClipName | undefined = name.includes('walk') ? 'walk' : name.includes('idle') ? 'idle' : undefined
      if (!kind) continue
      const action = this.mixer.clipAction(clip)
      action.setLoop(THREE.LoopRepeat, Infinity)
      action.play()
      this.actions[kind] = action
    }
    if (!this.actions.walk && this.actions.idle) this.actions.idle.play()
  }

  /** Sustituto visible para que la interacción siga siendo verificable si el GLB no está disponible. */
  private makeFallbackCharacter(): THREE.Group {
    const root = new THREE.Group()
    const skin = new THREE.MeshStandardMaterial({ color: '#c98e72', roughness: 0.75 })
    const shirt = new THREE.MeshStandardMaterial({ color: '#30343d', roughness: 0.82 })
    const pants = new THREE.MeshStandardMaterial({ color: '#151821', roughness: 0.9 })
    const cap = new THREE.MeshStandardMaterial({ color: '#090b10', roughness: 0.72 })
    const yellow = new THREE.MeshStandardMaterial({ color: '#f2bd45', emissive: '#6e4410', emissiveIntensity: 0.35, roughness: 0.6 })

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.29, 0.55, 6, 12), shirt)
    torso.position.y = 0.9
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 16, 12), skin)
    head.position.y = 1.55
    const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.12, 16), cap)
    capTop.position.set(0, 1.8, 0)
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.18), cap)
    brim.position.set(0, 1.77, -0.16)
    const legs = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.28), pants)
    legs.position.y = 0.3
    const logo = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.16, 0.012), yellow)
    logo.position.set(0, 0.96, -0.3)
    root.add(torso, head, capTop, brim, legs, logo)
    const mouth = this.makeSpeakingMouth()
    mouth.position.set(0, 1.5, -0.235)
    root.add(mouth)
    root.traverse(object => {
      const mesh = object as THREE.Mesh
      if (mesh.isMesh) mesh.castShadow = true
    })
    return root
  }

  private makeSpeakingMouth(): THREE.Mesh {
    const mouth = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 8, 6),
      new THREE.MeshBasicMaterial({ color: '#170d12' }),
    )
    mouth.name = 'boca-hablando'
    mouth.scale.set(1.35, 0.7, 0.35)
    this.mouthVisual = mouth
    return mouth
  }
}
