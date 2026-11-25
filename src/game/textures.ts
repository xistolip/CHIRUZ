import * as THREE from 'three'
import { rng } from './rng'

/**
 * Texturas de piedra generadas por código: sin descargas, coste cero y densidad de texel
 * constante gracias al mapeo triplanar en espacio mundial de `stoneMaterial`.
 *
 * Cada canvas se pinta con una losa de piedra irregular, juntas oscuras, manchas de musgo y
 * ruido de superficie; la normal se deriva de la altura y la rugosidad de la misma señal.
 */
export type StoneSet = { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }

const SIZE = 512
const cache = new Map<string, StoneSet>()

/** Ladrillo de mazmorra: `variant` cambia el color base y el musgo. */
export function stoneSet(variant: 'brick' | 'floor' | 'rock' | 'moss' = 'brick', seed = 7): StoneSet {
  const key = `${variant}:${seed}`
  const hit = cache.get(key)
  if (hit) return hit

  const r = rng(seed)
  const height = new Float32Array(SIZE * SIZE)
  const base = document.createElement('canvas')
  base.width = base.height = SIZE
  const ctx = base.getContext('2d')!
  const nrm = document.createElement('canvas')
  nrm.width = nrm.height = SIZE
  const nctx = nrm.getContext('2d')!
  const rgh = document.createElement('canvas')
  rgh.width = rgh.height = SIZE
  const gctx = rgh.getContext('2d')!

  const palette = PALETTES[variant]
  ctx.fillStyle = palette.grout
  ctx.fillRect(0, 0, SIZE, SIZE)

  // --- Losas -----------------------------------------------------------------------------
  const rows = variant === 'brick' ? 6 : variant === 'floor' ? 4 : 5
  const slabH = SIZE / rows
  for (let row = 0; row < rows; row += 1) {
    const offset = (row % 2) * (variant === 'rock' ? 0 : SIZE / 6)
    let x = -offset
    while (x < SIZE) {
      const w = variant === 'rock' ? SIZE * (0.34 + r() * 0.2) : SIZE * (0.32 + r() * 0.26)
      const h = slabH * (0.86 + r() * 0.1)
      const y = row * slabH + (slabH - h) / 2
      const inset = 3 + r() * 2
      const tone = r()
      ctx.fillStyle = mix(palette.light, palette.dark, tone)
      roundRect(ctx, x + inset, y + inset, w - inset * 2, h - inset * 2, 6)
      ctx.fill()
      // Bisel: luz arriba-izquierda, sombra abajo-derecha.
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(x + inset, y + h - inset)
      ctx.lineTo(x + inset, y + inset)
      ctx.lineTo(x + w - inset, y + inset)
      ctx.stroke()
      ctx.strokeStyle = 'rgba(0,0,0,0.28)'
      ctx.beginPath()
      ctx.moveTo(x + w - inset, y + inset)
      ctx.lineTo(x + w - inset, y + h - inset)
      ctx.lineTo(x + inset, y + h - inset)
      ctx.stroke()
      x += w
    }
  }

  // --- Ruido de superficie + musgo -------------------------------------------------------
  const img = ctx.getImageData(0, 0, SIZE, SIZE)
  const moss = new Uint8Array(SIZE * SIZE)
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const px = i % SIZE
    const py = (i / SIZE) | 0
    const n = noise(r, px, py)
    height[i] = 0.55 + n * 0.45
    const m = Math.max(0, blob(px, py, 4) - 0.55) * (0.4 + r() * 0.6)
    moss[i] = Math.min(1, m) * 255
  }
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    const shade = (height[i] - 0.75) * 46
    img.data[i * 4] = clamp255(img.data[i * 4] + shade)
    img.data[i * 4 + 1] = clamp255(img.data[i * 4 + 1] + shade)
    img.data[i * 4 + 2] = clamp255(img.data[i * 4 + 2] + shade)
    const m = moss[i] / 255
    if (m > 0.02) {
      img.data[i * 4] = clamp255(img.data[i * 4] * (1 - m * 0.55) + 58 * m * 0.55)
      img.data[i * 4 + 1] = clamp255(img.data[i * 4 + 1] * (1 - m * 0.4) + 96 * m * 0.6)
      img.data[i * 4 + 2] = clamp255(img.data[i * 4 + 2] * (1 - m * 0.6) + 42 * m * 0.6)
    }
  }
  ctx.putImageData(img, 0, 0)

  // --- Normal y rugosidad desde la misma altura ------------------------------------------
  const nimg = nctx.createImageData(SIZE, SIZE)
  const gimg = gctx.createImageData(SIZE, SIZE)
  const at = (x: number, y: number) => height[((y + SIZE) % SIZE) * SIZE + ((x + SIZE) % SIZE)]
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.2
      const dy = (at(x, y + 1) - at(x, y - 1)) * 2.2
      const len = Math.hypot(dx, dy, 1)
      const i = (y * SIZE + x) * 4
      nimg.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      nimg.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255
      nimg.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255
      nimg.data[i + 3] = 255
      const rough = clamp01(0.72 + (0.5 - at(x, y)) * 0.5 - mossAt(moss, x, y) * 0.2)
      gimg.data[i] = gimg.data[i + 1] = gimg.data[i + 2] = rough * 255
      gimg.data[i + 3] = 255
    }
  }
  nctx.putImageData(nimg, 0, 0)
  gctx.putImageData(gimg, 0, 0)

  const set: StoneSet = {
    map: canvasTexture(base, THREE.SRGBColorSpace),
    normalMap: canvasTexture(nrm, THREE.NoColorSpace),
    roughnessMap: canvasTexture(rgh, THREE.NoColorSpace),
  }
  cache.set(key, set)
  return set
}

/** Madera, metal y tela para antorchas, rastrillos y banderas. */
export function simpleSet(kind: 'wood' | 'iron' | 'cloth', color = '#6b4a2a'): StoneSet {
  const key = `simple:${kind}:${color}`
  const hit = cache.get(key)
  if (hit) return hit
  const r = rng(kind.length * 13 + 5)
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 220; i += 1) {
    ctx.strokeStyle = `rgba(${kind === 'iron' ? '255,255,255' : '0,0,0'},${0.03 + r() * 0.09})`
    ctx.lineWidth = 1 + r() * 3
    ctx.beginPath()
    const y = r() * 256
    ctx.moveTo(0, kind === 'wood' ? y : r() * 256)
    ctx.lineTo(256, kind === 'wood' ? y + (r() - 0.5) * 18 : r() * 256)
    ctx.stroke()
  }
  const set: StoneSet = { map: canvasTexture(c, THREE.SRGBColorSpace), normalMap: flatNormal(), roughnessMap: flatRough(kind === 'iron' ? 0.45 : 0.85) }
  cache.set(key, set)
  return set
}

/**
 * Material de piedra con UVs triplanares en espacio mundial: la densidad de texel no depende
 * del tamaño del muro, así que una sola geometría fusionada sirve para toda la mazmorra.
 */
export function stoneMaterial(set: StoneSet, opts: { scale?: number; color?: THREE.ColorRepresentation; emissive?: number } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    map: set.map,
    normalMap: set.normalMap,
    roughnessMap: set.roughnessMap,
    color: opts.color ?? '#ffffff',
    roughness: 1,
    metalness: 0,
    normalScale: new THREE.Vector2(1.15, 1.15),
  })
  const scale = (opts.scale ?? 0.42).toFixed(4)
  m.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      /* glsl */ `
      #include <uv_vertex>
      {
        vec3 wPos = ( modelMatrix * vec4( position, 1.0 ) ).xyz;
        vec3 wNrm = normalize( mat3( modelMatrix ) * normal );
        vec3 an = abs( wNrm );
        vec2 planar;
        if ( an.y > an.x && an.y > an.z ) planar = wPos.xz;
        else if ( an.x > an.z ) planar = wPos.zy;
        else planar = wPos.xy;
        vec2 stoneUv = planar * ${scale};
        #ifdef USE_MAP
          vMapUv = stoneUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = stoneUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = stoneUv;
        #endif
      }`,
    )
  }
  m.customProgramCacheKey = () => `chiruz-stone-${scale}`
  return m
}

function canvasTexture(canvas: HTMLCanvasElement, colorSpace: THREE.ColorSpace): THREE.Texture {
  const t = new THREE.CanvasTexture(canvas)
  t.colorSpace = colorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 4
  return t
}

function flatNormal(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 4
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#8080ff'
  ctx.fillRect(0, 0, 4, 4)
  return canvasTexture(c, THREE.NoColorSpace)
}

function flatRough(v: number): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 4
  const ctx = c.getContext('2d')!
  const g = Math.round(v * 255)
  ctx.fillStyle = `rgb(${g},${g},${g})`
  ctx.fillRect(0, 0, 4, 4)
  return canvasTexture(c, THREE.NoColorSpace)
}

const PALETTES: Record<'brick' | 'floor' | 'rock' | 'moss', { grout: string; light: string; dark: string }> = {
  brick: { grout: '#1b1a20', light: '#5a5760', dark: '#3a3740' },
  floor: { grout: '#141318', light: '#4b4954', dark: '#2e2c36' },
  rock: { grout: '#171620', light: '#63606b', dark: '#403d48' },
  moss: { grout: '#12160f', light: '#51594c', dark: '#333a30' },
}

function mix(a: string, b: string, t: number): string {
  const ca = new THREE.Color(a)
  const cb = new THREE.Color(b)
  return `#${ca.lerp(cb, t).getHexString()}`
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.lineTo(x + w - rad, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad)
  ctx.lineTo(x + w, y + h - rad)
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h)
  ctx.lineTo(x + rad, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad)
  ctx.lineTo(x, y + rad)
  ctx.quadraticCurveTo(x, y, x + rad, y)
  ctx.closePath()
}

/* Value-noise puro: sin RNG secuencial, cada celda devuelve siempre el mismo valor. */
function noise(r: () => number, x: number, y: number): number {
  void r
  const cell = 16
  const gx = (x / cell) | 0
  const gy = (y / cell) | 0
  const fx = x / cell - gx
  const fy = y / cell - gy
  const hash = (a: number, b: number) => {
    let n = Math.imul(a % 4096, 374761393) ^ Math.imul(b % 4096, 668265263)
    n ^= n >>> 13
    n = Math.imul(n, 1274126177)
    n ^= n >>> 16
    return (n >>> 0) / 4294967296
  }
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const a = hash(gx, gy)
  const b = hash(gx + 1, gy)
  const c = hash(gx, gy + 1)
  const d = hash(gx + 1, gy + 1)
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy
}

/** Manchas grandes de musgo, estables por posición. */
function blob(x: number, y: number, count: number): number {
  let v = 0
  for (let i = 0; i < count; i += 1) {
    const cx = ((i * 137) % 512) + 40
    const cy = ((i * 271) % 512) + 40
    const rr = 90 + i * 45
    const d = Math.hypot(x - cx, y - cy) / rr
    v = Math.max(v, 1 - d * d)
  }
  return v
}

function mossAt(moss: Uint8Array, x: number, y: number): number {
  return moss[y * SIZE + x] / 255
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, v))
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}
