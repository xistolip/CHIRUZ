import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { makeGate, makeProp, stoneMat } from './props'
import { rng, range, int } from './rng'
import type { BuiltRoom, ColliderSpec, RoomSpec } from './types'

const wallThickness = 0.6
const doorWidth = 2.6
const doorHeight = 3.4

const puddleMaterials = new Map<string, THREE.MeshStandardMaterial>()

function puddleMaterial(): THREE.MeshStandardMaterial {
  const key = 'room:puddle'
  const cached = puddleMaterials.get(key)
  if (cached) return cached
  const material = new THREE.MeshStandardMaterial({
    color: '#16333a',
    metalness: 0.9,
    roughness: 0.08,
    transparent: true,
    opacity: 0.85,
  })
  puddleMaterials.set(key, material)
  return material
}

function addMergedBoxes(
  target: THREE.Group,
  boxes: Array<{ center: [number, number, number]; size: [number, number, number] }>,
  material: THREE.Material,
  name: string,
): THREE.Mesh | undefined {
  if (boxes.length === 0) return undefined
  const geometries = boxes.map(box => {
    const geometry = new THREE.BoxGeometry(box.size[0], box.size[1], box.size[2])
    geometry.translate(box.center[0], box.center[1], box.center[2])
    return geometry
  })
  const merged = mergeGeometries(geometries, false)
  geometries.forEach(geometry => geometry.dispose())
  if (!merged) return undefined
  merged.computeVertexNormals()
  const mesh = new THREE.Mesh(merged, material)
  mesh.name = name
  mesh.castShadow = true
  mesh.receiveShadow = true
  target.add(mesh)
  return mesh
}

function addCollider(colliders: ColliderSpec[], center: [number, number, number], size: [number, number, number]): void {
  colliders.push({ center, size })
}

function wallIntervals(length: number, openings: Array<{ center: number; width: number }>): Array<[number, number]> {
  const sorted = [...openings].sort((a, b) => a.center - b.center)
  const intervals: Array<[number, number]> = []
  let cursor = -length / 2
  for (const opening of sorted) {
    const start = Math.max(-length / 2, opening.center - opening.width / 2)
    const end = Math.min(length / 2, opening.center + opening.width / 2)
    if (start > cursor) intervals.push([cursor, start])
    cursor = Math.max(cursor, end)
  }
  if (cursor < length / 2) intervals.push([cursor, length / 2])
  return intervals
}

function makeWalls(spec: RoomSpec, group: THREE.Group, colliders: ColliderSpec[]): void {
  const wallMaterial = stoneMat('brick', spec.theme.wallTint, 0.5)
  const wallBoxes: Array<{ center: [number, number, number]; size: [number, number, number] }> = []
  const hCenter = spec.h / 2
  const sideOpenings = spec.niches.map(niche => ({ center: niche.z, width: niche.width }))

  for (const [start, end] of wallIntervals(spec.w, [{ center: 0, width: doorWidth }])) {
    const size: [number, number, number] = [end - start, spec.h, wallThickness]
    const center: [number, number, number] = [(start + end) / 2, hCenter, spec.d / 2]
    wallBoxes.push({ center, size })
    addCollider(colliders, center, size)
  }
  for (const [start, end] of wallIntervals(spec.w, [{ center: 0, width: spec.isExit ? 3 : doorWidth }])) {
    const size: [number, number, number] = [end - start, spec.h, wallThickness]
    const center: [number, number, number] = [(start + end) / 2, hCenter, -spec.d / 2]
    wallBoxes.push({ center, size })
    addCollider(colliders, center, size)
  }
  for (const [start, end] of wallIntervals(spec.d, sideOpenings)) {
    const size: [number, number, number] = [wallThickness, spec.h, end - start]
    const left: [number, number, number] = [-spec.w / 2, hCenter, (start + end) / 2]
    const right: [number, number, number] = [spec.w / 2, hCenter, (start + end) / 2]
    wallBoxes.push({ center: left, size }, { center: right, size })
    addCollider(colliders, left, size)
    addCollider(colliders, right, size)
  }
  addMergedBoxes(group, wallBoxes, wallMaterial, 'muros-fusionados')

  const nicheBoxes: Array<{ center: [number, number, number]; size: [number, number, number] }> = []
  for (const niche of spec.niches) {
    const inward = niche.side === 'left' ? 1 : -1
    const wallX = niche.side === 'left' ? -spec.w / 2 : spec.w / 2
    const backX = wallX + inward * niche.depth
    const back: [number, number, number] = [backX, spec.h / 2, niche.z]
    const backSize: [number, number, number] = [wallThickness, spec.h, niche.width]
    nicheBoxes.push({ center: back, size: backSize })
    addCollider(colliders, back, backSize)
    const ledgeSize: [number, number, number] = [niche.depth, 0.16, niche.width]
    const ledgeY = 0.08
    const ledge: [number, number, number] = [wallX + inward * niche.depth / 2, ledgeY, niche.z]
    const lintel: [number, number, number] = [ledge[0], spec.h - 0.08, niche.z]
    nicheBoxes.push({ center: ledge, size: ledgeSize }, { center: lintel, size: ledgeSize })
    addCollider(colliders, ledge, ledgeSize)
    addCollider(colliders, lintel, ledgeSize)
  }
  addMergedBoxes(group, nicheBoxes, wallMaterial, 'nichos-estructurales')
}

function makeCeiling(spec: RoomSpec, group: THREE.Group, colliders: ColliderSpec[]): void {
  const ceilingMaterial = stoneMat('rock', spec.theme.ceilTint, 0.5)
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.d), ceilingMaterial)
  ceiling.name = 'techo-solido'
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.y = spec.h
  ceiling.receiveShadow = true
  group.add(ceiling)
  addCollider(colliders, [0, spec.h + 0.5, 0], [spec.w + 1.2, 1, spec.d + 1.2])

  const beams: Array<{ center: [number, number, number]; size: [number, number, number] }> = []
  for (let x = -spec.w / 2 + 1.25; x < spec.w / 2; x += 2.5) {
    beams.push({ center: [x, spec.h - 0.12, 0], size: [0.22, 0.24, spec.d] })
  }
  addMergedBoxes(group, beams, ceilingMaterial, 'vigas-del-techo')
}

function makeFloor(spec: RoomSpec, group: THREE.Group, colliders: ColliderSpec[]): void {
  const variant = spec.theme.moss > 0.5 ? 'moss' : 'floor'
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(spec.w, spec.d), stoneMat(variant, spec.theme.floorTint, 0.5))
  floor.name = 'suelo'
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  group.add(floor)
  addCollider(colliders, [0, -0.5, 0], [spec.w + 1.2, 1, spec.d + 1.2])
}

function makeGateObjects(spec: RoomSpec, group: THREE.Group, updaters: Array<(time: number, dt: number) => void>): import('./types').Gate {
  const entryGate = makeGate('portcullis', spec.theme, doorWidth, doorHeight)
  entryGate.setOpen(false)
  entryGate.object.position.set(0, 0, spec.d / 2)
  entryGate.object.name = 'rastrillo-entrada-cerrado'
  group.add(entryGate.object)
  updaters.push((_time, dt) => entryGate.update(dt))

  const exitGate = spec.isExit ? makeGate('exit', spec.theme, 3, 3.8) : makeGate('portcullis', spec.theme, doorWidth, doorHeight)
  exitGate.object.position.set(0, 0, -spec.d / 2)
  exitGate.object.name = 'gate-salida'
  group.add(exitGate.object)
  exitGate.position.set(0, exitGate.position.y, -spec.d / 2)
  return exitGate
}

function makePuddles(spec: RoomSpec, group: THREE.Group, updaters: Array<(time: number, dt: number) => void>, random: ReturnType<typeof rng>): void {
  if (spec.theme.water <= 0.2) return
  const count = int(random, 2, 3)
  const material = puddleMaterial()
  for (let i = 0; i < count; i += 1) {
    const geometry = new THREE.CircleGeometry(range(random, 0.45, 1.05), 20)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'charca'
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(range(random, -spec.w / 2 + 1.5, spec.w / 2 - 1.5), 0.021, range(random, -spec.d / 2 + 1.5, spec.d / 2 - 2.5))
    mesh.scale.x = range(random, 1.2, 2.2)
    mesh.receiveShadow = true
    group.add(mesh)
    const phase = random() * Math.PI * 2
    updaters.push((time) => {
      mesh.scale.y = 1 + Math.sin(time * 1.7 + phase) * 0.025
      material.roughness = 0.08 + Math.sin(time * 0.8 + phase) * 0.025
    })
  }
}

function makeGodRays(spec: RoomSpec, group: THREE.Group, updaters: Array<(time: number, dt: number) => void>, random: ReturnType<typeof rng>): void {
  if (spec.h <= 5) return
  const material = new THREE.MeshBasicMaterial({ color: '#b8d8d2', transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false })
  for (let i = 0; i < 2; i += 1) {
    const ray = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.8, spec.h - 0.4, 12, 1, true), material)
    ray.name = 'haz-de-luz'
    ray.position.set((i === 0 ? -1 : 1) * spec.w * 0.22, spec.h / 2, -spec.d * 0.12)
    ray.rotation.z = (i === 0 ? 1 : -1) * 0.08
    group.add(ray)
    const phase = random() * Math.PI * 2
    updaters.push((time) => {
      material.opacity = 0.045 + Math.sin(time * 0.65 + phase) * 0.018
      ray.rotation.y = Math.sin(time * 0.35 + phase) * 0.08
    })
  }
}

function makeMoss(spec: RoomSpec, group: THREE.Group, random: ReturnType<typeof rng>): void {
  if (spec.theme.moss <= 0.5) return
  const material = stoneMat('moss', spec.theme.wallTint, 0.32)
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.12, 0), material, 28)
  const transform = new THREE.Object3D()
  for (let i = 0; i < 28; i += 1) {
    const side = i % 2 === 0 ? -1 : 1
    const z = range(random, -spec.d / 2 + 0.4, spec.d / 2 - 0.4)
    transform.position.set(side * (spec.w / 2 - 0.28), 0.11 + random() * 0.12, z)
    transform.scale.setScalar(0.55 + random() * 0.8)
    transform.rotation.set(random() * 0.5, random() * Math.PI, random() * 0.5)
    transform.updateMatrix()
    mesh.setMatrixAt(i, transform.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  mesh.name = 'musgo-instanciado'
  mesh.castShadow = true
  group.add(mesh)
}

function makePuzzleSpots(spec: RoomSpec, random: ReturnType<typeof rng>): THREE.Vector3[] {
  const candidates: THREE.Vector3[] = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-spec.w / 3, 0, 0),
    new THREE.Vector3(spec.w / 3, 0, 0),
    new THREE.Vector3(-spec.w / 4, 0, -spec.d / 5),
    new THREE.Vector3(spec.w / 4, 0, -spec.d / 5),
    new THREE.Vector3(0, 0, -spec.d / 3),
  ]
  for (const niche of spec.niches) {
    const inward = niche.side === 'left' ? 1 : -1
    candidates.push(new THREE.Vector3(inward * (spec.w / 2 - Math.min(2, niche.depth + 0.8)), 0, niche.z))
  }
  const spots: THREE.Vector3[] = []
  for (const candidate of candidates.sort(() => random() - 0.5)) {
    const farFromWalls = Math.abs(candidate.x) < spec.w / 2 - 1.4 && Math.abs(candidate.z) < spec.d / 2 - 1.4
    const farFromDoors = Math.abs(candidate.z + spec.d / 2) > 2.2 && Math.abs(candidate.z - spec.d / 2) > 2.6
    if (farFromWalls && farFromDoors && spots.every(spot => spot.distanceTo(candidate) > 1.2)) spots.push(candidate)
    if (spots.length >= 7) break
  }
  if (spots.length < 4) {
    const fallback = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-1.8, 0, -1.8),
      new THREE.Vector3(1.8, 0, -1.8),
      new THREE.Vector3(0, 0, 2),
    ]
    for (const point of fallback) {
      if (Math.abs(point.x) < spec.w / 2 - 1.4 && Math.abs(point.z) < spec.d / 2 - 1.4 && !spots.some(spot => spot.distanceTo(point) < 1.2)) spots.push(point)
      if (spots.length >= 4) break
    }
  }
  return spots.slice(0, 7)
}

export function buildRoom(spec: RoomSpec): BuiltRoom {
  const group = new THREE.Group()
  group.name = 'room'
  group.userData.roomIndex = spec.index
  const colliders: ColliderSpec[] = []
  const lights: THREE.PointLight[] = []
  const updaters: Array<(time: number, dt: number) => void> = []
  const random = rng(spec.seed)

  makeFloor(spec, group, colliders)
  makeCeiling(spec, group, colliders)
  makeWalls(spec, group, colliders)
  const gate = makeGateObjects(spec, group, updaters)

  for (const propSpec of spec.props) {
    const build = makeProp(propSpec, spec.theme, spec.h)
    group.add(build.object)
    if (build.collider) {
      const c = build.collider
      addCollider(colliders, [propSpec.x + c.center[0], c.center[1], propSpec.z + c.center[2],], c.size)
    }
    if (build.lights) lights.push(...build.lights)
    if (build.update) updaters.push(build.update)
  }

  makePuddles(spec, group, updaters, random)
  makeGodRays(spec, group, updaters, random)
  makeMoss(spec, group, random)

  return {
    group,
    colliders,
    entry: new THREE.Vector3(0, 0, spec.d / 2 - 1.4),
    exit: new THREE.Vector3(0, 0, -spec.d / 2 + 0.2),
    entryYaw: 0,
    puzzleSpots: makePuzzleSpots(spec, random),
    lights,
    updaters,
    gate,
  }
}
