import * as THREE from 'three'
import { simpleSet, stoneMaterial, stoneSet } from './textures'
import type { PropSpec, Theme, Gate, PropBuild } from './types'

/**
 * Biblioteca de enseres de la mazmorra: todo se construye con geometría primitiva y las
 * texturas procedurales de `textures.ts`, así que la sala se ve rica sin descargas.
 * Cada factory devuelve además su collider y los actualizadores de animación.
 */

let glow: THREE.Texture | undefined
/** Sprite radial suave: llamas, halos de runa y partículas. */
export function glowTexture(): THREE.Texture {
  if (glow) return glow
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.35, 'rgba(255,255,255,0.55)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  glow = new THREE.CanvasTexture(c)
  glow.colorSpace = THREE.SRGBColorSpace
  return glow
}

/** Materiales compartidos: una sola instancia para toda la mazmorra (menos programas WebGL). */
const cache = new Map<string, THREE.Material>()
function cached<T extends THREE.Material>(key: string, make: () => T): T {
  const hit = cache.get(key)
  if (hit) return hit as T
  const mat = make()
  cache.set(key, mat)
  return mat
}

export function stoneMat(variant: 'brick' | 'floor' | 'rock' | 'moss', color: THREE.ColorRepresentation, scale = 0.42): THREE.MeshStandardMaterial {
  return cached(`stone:${variant}:${color}:${scale}`, () => stoneMaterial(stoneSet(variant, variant === 'moss' ? 11 : 7), { color, scale }))
}

export const MAT = {
  iron: () => cached('iron', () => new THREE.MeshStandardMaterial({ map: simpleSet('iron', '#3a3d45').map, color: '#8b9099', metalness: 0.85, roughness: 0.42 })),
  rust: () => cached('rust', () => new THREE.MeshStandardMaterial({ map: simpleSet('iron', '#4a3a30').map, color: '#8a5a3c', metalness: 0.6, roughness: 0.7 })),
  wood: () => cached('wood', () => new THREE.MeshStandardMaterial({ map: simpleSet('wood', '#4a3221').map, color: '#8a6a48', roughness: 0.85 })),
  cloth: (color: string) => cached(`cloth:${color}`, () => new THREE.MeshStandardMaterial({ map: simpleSet('cloth', color).map, color, roughness: 0.95, side: THREE.DoubleSide })),
  bone: () => cached('bone', () => new THREE.MeshStandardMaterial({ color: '#cfc7ae', roughness: 0.62 })),
  gold: () => cached('gold', () => new THREE.MeshStandardMaterial({ color: '#d9a441', metalness: 0.9, roughness: 0.3, emissive: '#3a2405', emissiveIntensity: 0.4 })),
  /** Material emisivo para cristales, runas y llamas. */
  emit: (color: string, intensity = 1) =>
    cached(`emit:${color}:${intensity}`, () => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.25, metalness: 0, transparent: true, opacity: 0.92 })),
  glow: (color: string) =>
    cached(`glow:${color}`, () => new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false })),
}

/** Llama: cono emisivo + halo additive, ambos escalados por la animación. */
export function makeFlame(color: string, scale = 1): { group: THREE.Group; update: (time: number, dt: number) => void } {
  const group = new THREE.Group()
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075 * scale, 0.34 * scale, 7, 1, true), MAT.emit(color, 2.4))
  cone.position.y = 0.17 * scale
  const inner = new THREE.Mesh(new THREE.ConeGeometry(0.042 * scale, 0.2 * scale, 6, 1, true), MAT.emit('#fff3c4', 3))
  inner.position.y = 0.1 * scale
  const halo = new THREE.Sprite(MAT.glow(color))
  halo.scale.setScalar(0.85 * scale)
  halo.position.y = 0.2 * scale
  group.add(cone, inner, halo)
  const phase = Math.random() * 10
  const base = { y: cone.scale.y }
  return {
    group,
    update(time) {
      const t = time * 7 + phase
      const f = 0.82 + Math.sin(t) * 0.12 + Math.sin(t * 2.7) * 0.07
      cone.scale.set(1 / f, f * base.y * 1.25, 1 / f)
      inner.scale.set(1, 0.85 + Math.sin(t * 1.6) * 0.2, 1)
      halo.scale.setScalar(0.85 * scale * (0.9 + Math.sin(t * 1.3) * 0.14))
      cone.rotation.y = t * 0.6
    },
  }
}

/** Antorcha de pared o brasero de pie: hierro + llama + luz parpadeante. */
function torch(theme: Theme, standing: boolean, intensity = 12.5): PropBuild {
  const object = new THREE.Group()
  const updaters: Array<(t: number, dt: number) => void> = []
  const metal = MAT.iron()
  if (standing) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 1.05, 8), metal)
    stem.position.y = 0.52
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.16, 0.32, 10), MAT.rust())
    bowl.position.y = 1.15
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.045, 6, 14), metal)
    ring.rotation.x = Math.PI / 2
    ring.position.y = 1.28
    object.add(stem, bowl, ring)
  } else {
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.34), metal)
    bracket.position.set(0, 0, 0.12)
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.55, 7), MAT.wood())
    stem.position.set(0, 0.18, 0.3)
    stem.rotation.x = -0.45
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.07, 0.16, 9), MAT.rust())
    cup.position.set(0, 0.44, 0.38)
    object.add(bracket, stem, cup)
  }
  const flame = makeFlame(theme.torch, standing ? 1.5 : 1)
  flame.group.position.set(0, standing ? 1.3 : 0.5, standing ? 0 : 0.38)
  object.add(flame.group)
  updaters.push(flame.update)

  const light = new THREE.PointLight(theme.torch, intensity, standing ? 12 : 9.5, 1.8)
  light.position.copy(flame.group.position).add(new THREE.Vector3(0, 0.3, 0))
  object.add(light)
  updaters.push((t) => {
    light.intensity = intensity * (0.78 + Math.sin(t * 8.3 + light.position.x) * 0.11 + Math.sin(t * 3.1) * 0.11)
  })
  object.traverse(o => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true
      o.receiveShadow = true
    }
  })
  return { object, lights: [light], update: (t, dt) => updaters.forEach(u => u(t, dt)), collider: standing ? { center: [0, 0.6, 0], size: [0.5, 1.2, 0.5] } : undefined }
}

/** Pilar estriado con capitel: parte estructural y cubre la geometría de las paredes. */
function pillar(theme: Theme, height = 4.5): PropBuild {
  const object = new THREE.Group()
  const mat = stoneMat('rock', theme.wallTint, 0.55)
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, height - 0.9, 12, 1), mat)
  shaft.position.y = (height - 0.9) / 2 + 0.3
  const flutes = new THREE.Mesh(new THREE.CylinderGeometry(0.47, 0.5, height - 1.6, 12, 1, true), mat)
  flutes.position.y = (height - 1.6) / 2 + 0.6
  const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.32, 1.15), mat)
  base.position.y = 0.16
  const cap = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.3, 1.05), mat)
  cap.position.y = height - 0.28
  object.add(shaft, flutes, base, cap)
  object.traverse(o => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
  })
  return { object, collider: { center: [0, height / 2, 0], size: [0.95, height, 0.95] } }
}

/** Montón de escombros: rocas con ruido de vértices, cada una con su collider. */
function rubble(theme: Theme, seed = 3): PropBuild {
  const object = new THREE.Group()
  const mat = stoneMat('rock', theme.wallTint, 0.8)
  const geo = new THREE.IcosahedronGeometry(0.4, 1)
  const pos = geo.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i += 1) {
    const s = 0.78 + Math.abs(Math.sin(i * 12.9898 + seed) * 43758.5453 % 1) * 0.5
    pos.setXYZ(i, pos.getX(i) * s, pos.getY(i) * s * 0.7, pos.getZ(i) * s)
  }
  geo.computeVertexNormals()
  const count = 3 + (seed % 4)
  for (let i = 0; i < count; i += 1) {
    const m = new THREE.Mesh(geo, mat)
    const a = (i / count) * Math.PI * 2 + seed
    m.position.set(Math.cos(a) * (0.2 + (i % 3) * 0.22), 0.16 + (i % 2) * 0.12, Math.sin(a) * (0.2 + (i % 2) * 0.25))
    m.rotation.set(i * 0.7, a, i * 0.4)
    m.scale.setScalar(0.6 + ((i * 7 + seed) % 5) / 8)
    m.castShadow = m.receiveShadow = true
    object.add(m)
  }
  return { object, collider: { center: [0, 0.3, 0], size: [1.1, 0.6, 1.1] } }
}

/** Cajas y barriles de madera: tapón visual de nichos y rincones. */
function crates(_theme: Theme, seed = 1): PropBuild {
  const object = new THREE.Group()
  const wood = MAT.wood()
  const iron = MAT.iron()
  const layout = [
    { p: [0, 0.4, 0], s: [0.8, 0.8, 0.8] },
    { p: [0.75, 0.3, 0.15], s: [0.6, 0.6, 0.6] },
    { p: [0.2, 1.05, -0.1], s: [0.7, 0.5, 0.7] },
  ]
  for (let i = 0; i < (seed % 2 === 0 ? 3 : 2); i += 1) {
    const l = layout[i]
    const box = new THREE.Mesh(new THREE.BoxGeometry(l.s[0], l.s[1], l.s[2]), wood)
    box.position.set(l.p[0], l.p[1], l.p[2])
    box.rotation.y = i * 0.4
    box.castShadow = box.receiveShadow = true
    const band = new THREE.Mesh(new THREE.BoxGeometry(l.s[0] * 1.02, 0.06, l.s[2] * 1.02), iron)
    band.position.copy(box.position)
    band.rotation.y = box.rotation.y
    object.add(box, band)
  }
  return { object, collider: { center: [0.3, 0.5, 0], size: [1.6, 1.1, 1.1] } }
}

/** Sarcófago de la cripta: losa de piedra tallada con huesos asomando. */
function coffin(theme: Theme): PropBuild {
  const object = new THREE.Group()
  const stone = stoneMat('brick', theme.wallTint, 0.5)
  const lid = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 2.5), stone)
  lid.position.y = 0.62
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.7, 2.7), stone)
  body.position.y = 0.35
  const cross = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.8), MAT.bone())
  cross.position.set(0, 0.77, -0.2)
  const cross2 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.12), MAT.bone())
  cross2.position.set(0, 0.77, -0.2)
  object.add(lid, body, cross, cross2)
  object.traverse(o => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
  })
  return { object, collider: { center: [0, 0.5, 0], size: [1.35, 1, 2.75] } }
}

/** Tocado de árbol muerto o viga pudrida. */
function stump(theme: Theme): PropBuild {
  const object = new THREE.Group()
  const wood = MAT.wood()
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.36, 0.9, 9), wood)
  trunk.position.y = 0.45
  const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 0.8, 6), wood)
  branch.position.set(0.2, 0.95, 0)
  branch.rotation.z = -0.7
  const roots = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.62, 0.16, 9), stoneMat('rock', theme.floorTint, 0.9))
  roots.position.y = 0.08
  object.add(trunk, branch, roots)
  object.traverse(o => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
  })
  return { object, collider: { center: [0, 0.45, 0], size: [0.75, 0.9, 0.75] } }
}

/** Cadena colgante con eslabones animados: ambiente de calabozo. */
function chain(theme: Theme, length = 2.4): PropBuild {
  const object = new THREE.Group()
  const metal = MAT.iron()
  const links: THREE.Mesh[] = []
  const n = Math.round(length / 0.24)
  for (let i = 0; i < n; i += 1) {
    const link = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.028, 5, 9), metal)
    link.position.y = -i * 0.21
    link.rotation.x = i % 2 === 0 ? 0 : Math.PI / 2
    object.add(link)
    links.push(link)
  }
  const anchor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.3), stoneMat('rock', theme.wallTint, 0.6))
  anchor.position.y = 0.06
  object.add(anchor)
  const phase = Math.random() * 6
  return {
    object,
    update(t) {
      const sway = Math.sin(t * 0.9 + phase) * 0.05
      for (let i = 0; i < links.length; i += 1) {
        links[i].position.x = sway * i * 0.35
        links[i].rotation.z = sway * (0.4 + i * 0.1)
      }
    },
  }
}

/** Bandera de tela que ondea con un shader-free wave en los vértices. */
function banner(theme: Theme): PropBuild {
  const w = 1.1
  const h = 2.6
  const geo = new THREE.PlaneGeometry(w, h, 6, 12)
  const cloth = MAT.cloth(theme.id === 'guardian' ? '#5b2135' : theme.id === 'runas' ? '#1f3b57' : '#421f2a')
  const mesh = new THREE.Mesh(geo, cloth)
  mesh.position.y = -h / 2 - 0.1
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, w + 0.3, 7), MAT.iron())
  rod.rotation.z = Math.PI / 2
  const glyph = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.3, 12), MAT.emit(theme.rune, 1.4))
  glyph.position.set(0, -h / 2 - 0.1, 0.03)
  const group = new THREE.Group()
  group.add(rod, mesh, glyph)
  const base = (geo.attributes.position as THREE.BufferAttribute).clone()
  const phase = Math.random() * 5
  return {
    object: group,
    update(t) {
      const pos = geo.attributes.position as THREE.BufferAttribute
      for (let i = 0; i < pos.count; i += 1) {
        const x = base.getX(i)
        const y = base.getY(i)
        const k = (0.5 - y / h) * (x + w / 2)
        pos.setZ(i, Math.sin(t * 2.4 + k * 3.1 + phase) * 0.09 * (0.5 - y / h))
      }
      pos.needsUpdate = true
      geo.computeVertexNormals()
    },
  }
}

/** Arco decorativo sobre una puerta: faja de piedra doblada. */
function arch(theme: Theme, width = 2.4): PropBuild {
  const geo = new THREE.TorusGeometry(width / 2, 0.18, 6, 16, Math.PI)
  const m = new THREE.Mesh(geo, stoneMat('brick', theme.wallTint, 0.5))
  m.position.y = 0.05
  m.castShadow = true
  const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.4, 0.5), stoneMat('rock', theme.wallTint, 0.5))
  keystone.position.y = width / 2 + 0.1
  const group = new THREE.Group()
  group.add(m, keystone)
  return { object: group }
}

/** Facheta del prop: coloca, escala y rota según la especificación de sala. */
export function makeProp(spec: PropSpec, theme: Theme, height = 4.6): PropBuild {
  let build: PropBuild
  switch (spec.kind) {
    case 'torch': build = torch(theme, false, spec.lit ? 8.5 : 0); break
    case 'brazier': build = torch(theme, true, spec.lit ? 13 : 0); break
    case 'pillar': build = pillar(theme, height); break
    case 'rubble': build = rubble(theme, Math.abs(Math.round(spec.x * 7 + spec.z * 13)) % 7 + 1); break
    case 'crates': build = crates(theme, Math.abs(Math.round(spec.x * 5 + spec.z * 3)) % 3); break
    case 'coffin': build = coffin(theme); break
    case 'stump': build = stump(theme); break
    case 'chain': build = chain(theme, 1.8 + (spec.scale ?? 1)); break
    case 'banner': build = banner(theme); break
    case 'arch': build = arch(theme); break
    default: build = { object: new THREE.Group() }
  }
  build.object.position.set(spec.x, spec.kind === 'chain' ? height - 0.2 : 0, spec.z)
  if (spec.rot !== undefined) build.object.rotation.y = spec.rot
  if (spec.kind !== 'torch' && spec.kind !== 'chain' && spec.scale) build.object.scale.setScalar(spec.scale)
  // Las antorchas de pared van orientadas hacia el interior de la sala.
  if (spec.kind === 'torch' || spec.kind === 'banner') build.object.rotation.y = spec.rot ?? 0
  return build
}

/**
 * Puerta de salida. `portcullis`: rastrillo de hierro que sube hacia el techo.
 * `exit`: dos hojas con sello de runa que giran sobre sus goznes (la puerta de escape).
 * La animación vive dentro del propio Gate: `setOpen` fija el objetivo y `update` avanza.
 */
export function makeGate(kind: 'portcullis' | 'exit', theme: Theme, width = 2.6, height = 3.4): Gate {
  const object = new THREE.Group()
  const stone = stoneMat('brick', theme.wallTint, 0.5)

  // --- Marco de piedra ---------------------------------------------------------------------
  const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.44, height + 0.5, 0.7), stone)
  jambL.position.set(-width / 2 - 0.22, (height + 0.5) / 2, 0)
  const jambR = jambL.clone()
  jambR.position.x = width / 2 + 0.22
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(width + 0.9, 0.55, 0.7), stone)
  lintel.position.set(0, height + 0.5, 0)
  const housing = new THREE.Mesh(new THREE.BoxGeometry(width + 0.6, 0.4, 0.9), stone)
  housing.position.set(0, height + 1.05, 0)
  const frame = new THREE.Group()
  frame.add(jambL, jambR, lintel, housing)
  frame.traverse(o => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true
  })
  object.add(frame)

  let isOpen = false
  let progress = 0

  if (kind === 'portcullis') {
    // --- Rastrillo: reja de barras y travesaños, con picots abajo ---------------------------
    const metal = MAT.iron()
    const cols = Math.max(6, Math.round(width / 0.26))
    const bar = new THREE.Group()
    for (let c = 0; c < cols; c += 1) {
      const x = -width / 2 + (width / (cols - 1)) * c
      const v = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, height, 6), metal)
      v.position.set(x, height / 2, 0)
      bar.add(v)
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.2, 5), metal)
      spike.position.set(x, 0.02, 0)
      spike.rotation.x = Math.PI
      bar.add(spike)
    }
    for (let r = 0; r <= 4; r += 1) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(width + 0.06, 0.08, 0.1), metal)
      h.position.set(0, (height / 4) * r, 0)
      bar.add(h)
    }
    bar.traverse(o => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true
    })
    object.add(bar)
    return {
      object,
      position: new THREE.Vector3(0, height / 2, 0),
      setOpen(v: boolean) {
        isOpen = v
      },
      get open() {
        return isOpen
      },
      get ready() {
        return progress > 0.85
      },
      update(dt: number) {
        progress += (isOpen ? 1 : -1) * dt * (isOpen ? 0.85 : 1.6)
        progress = Math.max(0, Math.min(1, progress))
        const eased = progress * progress * (3 - 2 * progress)
        bar.position.y = eased * height
        // Cuesta arriba: tiembla un poco mientras sube.
        bar.rotation.z = isOpen && progress > 0.05 && progress < 0.95 ? Math.sin(progress * 60) * 0.004 : 0
      },
    }
  }

  // --- Puerta de escape: hojas que giran sobre goznes + sello de runa ----------------------
  const leaves: THREE.Group[] = []
  for (const side of [-1, 1] as const) {
    const pivot = new THREE.Group()
    pivot.position.set((side * width) / 2, 0, 0)
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(width / 2, height, 0.16), MAT.wood())
    leaf.position.set((-side * width) / 4, height / 2, 0)
    leaf.castShadow = leaf.receiveShadow = true
    pivot.add(leaf)
    for (let i = 0; i < 3; i += 1) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(width / 2 + 0.03, 0.1, 0.2), MAT.iron())
      band.position.set((-side * width) / 4, 0.45 + i * (height / 3), 0)
      pivot.add(band)
    }
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.025, 6, 10), MAT.iron())
    ring.position.set((-side * width) / 4 + side * 0.1, height * 0.45, 0.12)
    pivot.add(ring)
    object.add(pivot)
    leaves.push(pivot)
  }
  const seals: THREE.Mesh[] = []
  for (const r of [0.34, 0.5]) {
    const seal = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.09, 6), MAT.emit(theme.rune, 0.4))
    seal.position.set(0, height * 0.6, 0.16)
    seal.rotation.y = 0
    object.add(seal)
    seals.push(seal)
  }
  return {
    object,
    position: new THREE.Vector3(0, height / 2, 0),
    setOpen(v: boolean) {
      isOpen = v
    },
    get open() {
      return isOpen
    },
    get ready() {
      return progress > 0.9
    },
    update(dt: number) {
      progress += (isOpen ? 1 : -1) * dt * (isOpen ? 0.7 : 1.4)
      progress = Math.max(0, Math.min(1, progress))
      const eased = progress * progress * (3 - 2 * progress)
      leaves[0].rotation.y = -eased * 1.62
      leaves[1].rotation.y = eased * 1.62
      for (const s of seals) {
        const m = s.material as THREE.MeshStandardMaterial
        m.emissiveIntensity = 0.4 + eased * 3.2
        s.rotation.z = eased * Math.PI * 0.5
      }
    },
  }
}

/** Recogible brillante: moneda, cristal o fragmento de llave, con giro y flotación. */
export function makePickup(kind: 'coin' | 'crystal' | 'fragment', theme: Theme): PropBuild {
  const object = new THREE.Group()
  const owned: THREE.BufferGeometry[] = []
  const own = <T extends THREE.BufferGeometry>(geometry: T): T => {
    owned.push(geometry)
    return geometry
  }
  if (kind === 'coin') {
    const coin = new THREE.Mesh(own(new THREE.CylinderGeometry(0.16, 0.16, 0.035, 14)), MAT.gold())
    coin.rotation.x = Math.PI / 2
    object.add(coin)
  } else if (kind === 'crystal') {
    const shard = new THREE.Mesh(own(new THREE.OctahedronGeometry(0.24, 0)), MAT.emit(theme.rune, 1.8))
    shard.scale.y = 1.7
    object.add(shard)
    const halo = new THREE.Sprite(MAT.glow(theme.rune))
    halo.scale.setScalar(1.1)
    object.add(halo)
  } else {
    // Fragmento de llave: pieza metálica con dentado, más grande y dorada.
    const shaft = new THREE.Mesh(own(new THREE.BoxGeometry(0.1, 0.1, 0.5)), MAT.gold())
    const bit = new THREE.Mesh(own(new THREE.BoxGeometry(0.26, 0.08, 0.1)), MAT.gold())
    bit.position.set(0.08, 0, -0.2)
    const bow = new THREE.Mesh(own(new THREE.TorusGeometry(0.13, 0.04, 6, 12)), MAT.gold())
    bow.position.z = 0.3
    object.add(shaft, bit, bow)
    const halo = new THREE.Sprite(MAT.glow('#ffd27a'))
    halo.scale.setScalar(1.3)
    object.add(halo)
  }
  const phase = Math.random() * 6
  return {
    object,
    update(t) {
      object.rotation.y = t * 1.5 + phase
      object.position.y = Math.sin(t * 2.1 + phase) * 0.07
    },
    dispose() {
      for (const geometry of owned) geometry.dispose()
    },
  }
}
