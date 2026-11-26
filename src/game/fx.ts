import * as THREE from 'three'
import { glowTexture } from './props'

/**
 * Sistema de partículas para chispas de antorcha, polvo suspendido, disolución de enemigos,
 * impactos de espada y el destello de las runas. Un solo `THREE.Points` con shader propio:
 * todo el coste es un draw call, y el tamaño depende de la distancia de verdad.
 */
export type EmitOptions = {
  at: THREE.Vector3
  count?: number
  /** Color base; se varía un poco por partícula para que no parezca plástico. */
  color?: THREE.ColorRepresentation
  /** Velocidad inicial (m/s). */
  speed?: number
  /** 0 = todas hacia arriba, 1 = esfera completa. */
  spread?: number
  /** Vida en segundos (se varía ±30 %). */
  life?: number
  /** Aceleración vertical (m/s²): negativa para chispas que caen, positiva para brasas. */
  gravity?: number
  size?: number
  /** Deriva vertical inicial (m/s). */
  lift?: number
}

const MAX = 1400

export class Particles {
  readonly points: THREE.Points
  private readonly geom = new THREE.BufferGeometry()
  private readonly pos: Float32Array
  private readonly col: Float32Array
  private readonly size: Float32Array
  private readonly alpha: Float32Array
  private readonly vel: Float32Array
  private readonly life: Float32Array
  private readonly maxLife: Float32Array
  private readonly grav: Float32Array
  private n = 0
  private budget = MAX
  private readonly tmpColor = new THREE.Color()

  constructor(scene: THREE.Scene) {
    this.pos = new Float32Array(MAX * 3)
    this.col = new Float32Array(MAX * 3)
    this.vel = new Float32Array(MAX * 3)
    this.size = new Float32Array(MAX)
    this.alpha = new Float32Array(MAX)
    this.life = new Float32Array(MAX)
    this.maxLife = new Float32Array(MAX)
    this.grav = new Float32Array(MAX)

    this.geom.setAttribute('position', new THREE.BufferAttribute(this.pos, 3))
    this.geom.setAttribute('aCol', new THREE.BufferAttribute(this.col, 3))
    this.geom.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1))
    this.geom.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1))
    for (const name of ['position', 'aCol', 'aSize', 'aAlpha'] as const) {
      ;(this.geom.getAttribute(name) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    }
    this.geom.setDrawRange(0, 0)
    this.geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4)

    const material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: glowTexture() } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aCol;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vCol;
        varying float vA;
        void main() {
          vCol = aCol;
          vA = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (320.0 / max(-mv.z, 0.05));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec3 vCol;
        varying float vA;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          gl_FragColor = vec4(vCol, tex.a * vA);
          if (gl_FragColor.a < 0.01) discard;
        }`,
    })
    this.points = new THREE.Points(this.geom, material)
    this.points.frustumCulled = false
    this.points.renderOrder = 4
    scene.add(this.points)
  }

  emit(o: EmitOptions): void {
    const count = Math.min(o.count ?? 12, this.budget - this.n)
    if (count <= 0) return
    const spread = o.spread ?? 0.75
    const speed = o.speed ?? 1.6
    const life = o.life ?? 0.9
    const size = o.size ?? 0.16
    this.tmpColor.set(o.color ?? '#ffb257')
    for (let k = 0; k < count; k += 1) {
      const i = this.n++
      const i3 = i * 3
      this.pos[i3] = o.at.x + (Math.random() - 0.5) * 0.12
      this.pos[i3 + 1] = o.at.y + (Math.random() - 0.5) * 0.12
      this.pos[i3 + 2] = o.at.z + (Math.random() - 0.5) * 0.12
      // Dirección: esfera con sesgo hacia arriba según `spread`.
      const u = Math.random() * 2 - 1
      const a = Math.random() * Math.PI * 2
      const s = Math.sqrt(Math.max(0, 1 - u * u))
      const up = 1 - spread * 0.85
      const sp = speed * (0.55 + Math.random() * 0.9)
      this.vel[i3] = s * Math.cos(a) * sp
      this.vel[i3 + 1] = (u * up + (1 - up)) * sp + (o.lift ?? 0)
      this.vel[i3 + 2] = s * Math.sin(a) * sp
      const l = life * (0.7 + Math.random() * 0.6)
      this.life[i] = l
      this.maxLife[i] = l
      this.grav[i] = o.gravity ?? -1.5
      const tint = 0.75 + Math.random() * 0.5
      this.col[i3] = Math.min(1, this.tmpColor.r * tint)
      this.col[i3 + 1] = Math.min(1, this.tmpColor.g * tint)
      this.col[i3 + 2] = Math.min(1, this.tmpColor.b * tint)
      this.size[i] = size * (0.6 + Math.random() * 0.8)
      this.alpha[i] = 1
    }
  }

  /** Polvo suspendido: una partícula lenta y tenue cerca del jugador, para dar aire al espacio. */
  dust(at: THREE.Vector3, radius = 4, color: THREE.ColorRepresentation = '#cfc6a8'): void {
    if (this.n >= MAX - 2) return
    this.emit({
      at: new THREE.Vector3(at.x + (Math.random() - 0.5) * radius, at.y + Math.random() * 2.2 - 0.4, at.z + (Math.random() - 0.5) * radius),
      count: 1,
      color,
      speed: 0.12,
      spread: 1,
      life: 3.4,
      gravity: 0.02,
      size: 0.05,
    })
  }

  /** Chispas ascendentes de una llama. */
  ember(at: THREE.Vector3, color: THREE.ColorRepresentation): void {
    if (this.n >= MAX - 2) return
    this.emit({ at, count: 1, color, speed: 0.5, spread: 0.2, life: 1.1, gravity: 1.1, size: 0.09 })
  }

  update(dt: number): void {
    if (this.n === 0) return
    let i = 0
    while (i < this.n) {
      const i3 = i * 3
      this.life[i] -= dt
      if (this.life[i] <= 0) {
        // Compactar: la última partícula ocupa el hueco.
        const last = this.n - 1
        if (i !== last) {
          const l3 = last * 3
          this.pos[i3] = this.pos[l3]
          this.pos[i3 + 1] = this.pos[l3 + 1]
          this.pos[i3 + 2] = this.pos[l3 + 2]
          this.vel[i3] = this.vel[l3]
          this.vel[i3 + 1] = this.vel[l3 + 1]
          this.vel[i3 + 2] = this.vel[l3 + 2]
          this.col[i3] = this.col[l3]
          this.col[i3 + 1] = this.col[l3 + 1]
          this.col[i3 + 2] = this.col[l3 + 2]
          this.size[i] = this.size[last]
          this.alpha[i] = this.alpha[last]
          this.life[i] = this.life[last]
          this.maxLife[i] = this.maxLife[last]
          this.grav[i] = this.grav[last]
        }
        this.n -= 1
        continue
      }
      this.vel[i3 + 1] += this.grav[i] * dt
      this.vel[i3] *= 1 - dt * 0.9
      this.vel[i3 + 2] *= 1 - dt * 0.9
      this.pos[i3] += this.vel[i3] * dt
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt
      const t = this.life[i] / this.maxLife[i]
      this.alpha[i] = t * t
      i += 1
    }
    this.geom.setDrawRange(0, this.n)
    ;(this.geom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true
    ;(this.geom.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true
  }

  get live(): number {
    return this.n
  }

  setQuality(quality: 'low' | 'medium' | 'high'): void {
    this.budget = quality === 'low' ? 140 : quality === 'medium' ? 300 : 560
    if (this.n > this.budget) this.n = this.budget
    this.geom.setDrawRange(0, this.n)
  }

  clear(): void {
    this.n = 0
    this.geom.setDrawRange(0, 0)
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.points)
    this.geom.dispose()
    ;(this.points.material as THREE.Material).dispose()
  }
}
