/**
 * URLs de los modelos generados y registrados en `assets.lock.json`.
 * El prefijo `/manus-storage/` lo sirve la plataforma: no es una ruta roteable por el build.
 */
const LOCK = {
  chiruz: '/manus-storage/game/sha256/4c254a3e8fe5e3a3ec0089dba647e63394ccc13ad029dc8c267851936b05d8d4.glb',
  chiruzAnim: '/manus-storage/game/sha256/a29362fd439c4bfdac87a83c9a63dc35f44a326ad7852774cc5403cea615a170.glb',
  chiruzRig: '/manus-storage/game/sha256/0f8e78953f67dec2093ed148d828628eb0c65a9b517ad0c5a728e9ab27c7a4ab.glb',
  chiruzSecret: '/manus-storage/game/sha256/a6d7e2b63db1654b0eccf45836ca9a27f84749a1fc292614b49c8e73078b2a10.glb',
  espada: '/manus-storage/game/sha256/746b0088f49b9713621a8565bcad52160ec9915bdbe3ce9380618cf5f0e4e0b1.glb',
  esqueleto: '/manus-storage/game/sha256/b3b9795ab57b5883329c90f62bd6bf7e177eb60aecec8484802ae0f77588bf8f.glb',
  esqueletoAnim: '/manus-storage/game/sha256/630ad43d3b23f5ee4a9bac1ed4fb10906a9da51a2f4b53f2cf231b7572626d8e.glb',
  esqueletoRig: '/manus-storage/game/sha256/72a4d0ef66b9bb2d553da08f07ee5fa242f85f624c346129a0c8cbe74ef16a30.glb',
  guardian: '/manus-storage/game/sha256/859577d16280164e9c863ea5dd99459ee14b11f1920801d3c63e37f2dff1a177.glb',
  guardianAnim: '/manus-storage/game/sha256/2e7a6baef432594651577697c95f0aa2b9d969bc1cccce81d88e5264f828fc40.glb',
  guardianRig: '/manus-storage/game/sha256/2df1778a365d5231f74358f2b1d93c9b7dcc944b2ae2b663d236f721ecd5b4fe.glb',
  slime: '/manus-storage/game/sha256/6beae92635c1748efd5571ed7368991463a6124999c8718532bc3518903c4462.glb',
} as const

export const MODEL_URLS = LOCK

/** Clips que llegaron en cada GLB animado (Fast mode, presets retargeteados). */
export const MODEL_CLIPS = {
  chiruz: ['idle', 'walk', 'run', 'slash', 'hurt'],
  esqueleto: ['idle', 'walk', 'slash', 'hurt'],
  guardian: ['idle', 'walk', 'run', 'slash'],
} as const
