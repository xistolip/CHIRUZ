/**
 * El proyecto no instala `@types/node` (solo `@types/three`), así que `node:fs` quedaría sin
 * tipar en `tests/`. Estas son las tres firmas que usa `tests/i18n.test.ts`, ni más ni menos:
 * si algún día se añade `@types/node` como devDependency, este archivo puede borrarse.
 */
declare module 'node:fs' {
  export type PathLike = string | URL

  export function readFileSync(path: PathLike, encoding: 'utf8'): string
  export function readdirSync(path: PathLike, options: { recursive: true, encoding?: 'utf8' }): string[]
}
