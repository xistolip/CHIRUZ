/** Mulberry32: RNG determinista y pequeña, para que un mismo nivel se vea igual en cada carga. */
export function rng(seed: number): () => number {
  let a = (seed ^ 0x9e3779b9) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Random = ReturnType<typeof rng>

export const range = (r: Random, min: number, max: number): number => min + r() * (max - min)
export const int = (r: Random, min: number, max: number): number => Math.floor(range(r, min, max + 1))
export const pick = <T>(r: Random, list: readonly T[]): T => list[Math.floor(r() * list.length) % list.length]

/** Mezcla de Fisher-Yates in-place sobre una copia. */
export function shuffle<T>(r: Random, list: readonly T[]): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}
