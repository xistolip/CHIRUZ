/**
 * Guardado local versionado de CHIRUZ. Un solo registro JSON con ajustes y progreso de partida:
 * si el dato está corrupto o es de otra versión, se vuelve a valores por defecto sin romper el juego.
 */
export type Quality = 'low' | 'medium' | 'high'

export type Progress = {
  level: number
  room: number
  health: number
  fragments: number
  crystalsIn: number
  coins: number
  kills: number
  puzzlesSolved: number
  elapsed: number
  /** Una partida reanudada no cuenta para la clasificación global. */
  unranked: boolean
}

export type SaveData = {
  version: 1
  musicVolume: number
  sfxVolume: number
  muted: boolean
  sensitivity: number
  invertY: boolean
  quality: Quality
  reducedMotion: boolean
  playerName: string
  /** Última marca de escape (ms). Solo orientación local; la clasificación manda en el servidor. */
  bestTime: number
  progress?: Progress
}

export const SAVE_KEY = 'chiruz.save'

export function defaultSave(): SaveData {
  return {
    version: 1,
    musicVolume: 0.7,
    sfxVolume: 0.85,
    muted: false,
    sensitivity: 1,
    invertY: false,
    quality: 'high',
    reducedMotion: false,
    playerName: 'CHIRUZ',
    bestTime: 0,
    progress: undefined,
  }
}

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const clamp01 = (v: unknown, fallback: number): number => Math.min(1, Math.max(0, num(v, fallback)))

function parseProgress(v: unknown): Progress | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const p = v as Record<string, unknown>
  const level = Math.round(clampRange(num(p.level, 1), 1, 6))
  const room = Math.max(0, Math.round(num(p.room, 0)))
  return {
    level,
    room,
    health: Math.round(clampRange(num(p.health, 100), 1, 100)),
    fragments: Math.round(clampRange(num(p.fragments, 0), 0, 3)),
    crystalsIn: Math.round(clampRange(num(p.crystalsIn, 0), 0, 3)),
    coins: Math.max(0, Math.round(num(p.coins, 0))),
    kills: Math.max(0, Math.round(num(p.kills, 0))),
    puzzlesSolved: Math.max(0, Math.round(num(p.puzzlesSolved, 0))),
    elapsed: Math.max(0, num(p.elapsed, 0)),
    unranked: p.unranked === true,
  }
}

function clampRange(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v))
}

/** Parsea JSON no confiable en un `SaveData` válido (puro, con tests). */
export function parseSave(raw: string | null): SaveData {
  const base = defaultSave()
  if (!raw) return base
  let data: Record<string, unknown>
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base
    data = parsed as Record<string, unknown>
  } catch {
    return base
  }
  if (data.version !== 1) return base
  return {
    version: 1,
    musicVolume: clamp01(data.musicVolume, base.musicVolume),
    sfxVolume: clamp01(data.sfxVolume, base.sfxVolume),
    muted: data.muted === true,
    sensitivity: clampRange(num(data.sensitivity, base.sensitivity), 0.25, 3),
    invertY: data.invertY === true,
    quality: data.quality === 'low' || data.quality === 'medium' || data.quality === 'high' ? data.quality : base.quality,
    reducedMotion: data.reducedMotion === true,
    playerName: typeof data.playerName === 'string' && data.playerName.trim() ? data.playerName.trim().slice(0, 16) : base.playerName,
    bestTime: Math.max(0, Math.round(num(data.bestTime, 0))),
    progress: parseProgress(data.progress),
  }
}

export class SaveStore {
  data: SaveData

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined = globalThis.localStorage) {
    let raw: string | null = null
    try {
      raw = this.storage?.getItem(SAVE_KEY) ?? null
    } catch {
      raw = null
    }
    this.data = parseSave(raw)
  }

  update(patch: Partial<SaveData>): void {
    this.data = { ...this.data, ...patch }
    this.flush()
  }

  private flush(): void {
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data))
    } catch {
      // Modo privado o cuota llena: el juego sigue funcionando con los ajustes en memoria.
    }
  }

  clear(): void {
    this.data = defaultSave()
    try {
      if (this.storage) this.storage.removeItem(SAVE_KEY)
      else this.flush()
    } catch {
      this.flush()
    }
  }
}
