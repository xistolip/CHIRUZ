import { CONFIG, DEFAULT_CONFIG } from './config'

/**
 * Parámetros Tweak expuestos al panel de Manus. Solo se registran valores que un sistema de
 * juego lee de verdad: el panel nunca ofrece perillas decorativas.
 *
 * `applyMode`: LIVE cambia al instante, NEXT_ACTION se aplica al próximo salto/esquiva/golpe,
 * NEXT_RUN al empezar una partida nueva. `unranked`: tocar un valor de jugabilidad descalifica
 * la run del leaderboard, porque el tiempo de escape deja de ser comparable.
 */
type Mode = 'LIVE' | 'NEXT_ACTION' | 'NEXT_RUN'
type Boundary = 'jump' | 'dash' | 'strike' | 'run'
type Section = keyof typeof CONFIG

type Control = {
  id: string
  type: 'number'
  category: string
  label: string
  description: string
  unit: string
  default: number
  min: number
  max: number
  step: number
  applyMode: Mode
  integrity: 'COSMETIC' | 'GAMEPLAY'
}

type Binding = { control: Control; boundary?: Boundary; read(): number; write(value: number): void }

const bindings: Binding[] = []

function number<S extends Section>(section: S, key: keyof (typeof CONFIG)[S] & string, label: string, min: number, max: number, step: number, unit: string, boundary?: Boundary): void {
  const values = CONFIG[section] as unknown as Record<string, number>
  const defaults = DEFAULT_CONFIG[section] as unknown as Record<string, number>
  const cosmetic = section === 'camera'
  bindings.push({
    control: Object.freeze({
      id: `${section}.${key}`,
      type: 'number',
      category: section === 'player' ? 'Movimiento' : section === 'camera' ? 'Cámara' : section === 'enemies' ? 'Enemigos' : section === 'loot' ? 'Botín' : 'Partida',
      label,
      description:
        boundary === 'jump'
          ? 'Se aplica al próximo salto.'
          : boundary === 'dash'
            ? 'Se aplica a la próxima esquiva.'
            : boundary === 'strike'
              ? 'Se aplica al próximo tajo.'
              : boundary === 'run'
                ? 'Se aplica al empezar una partida nueva.'
                : 'Actualiza la vista al instante.',
      unit,
      default: defaults[key],
      min,
      max,
      step,
      applyMode: boundary === 'run' ? 'NEXT_RUN' : boundary ? 'NEXT_ACTION' : 'LIVE',
      integrity: cosmetic ? 'COSMETIC' : 'GAMEPLAY',
    }),
    boundary,
    read: () => values[key],
    write: value => {
      values[key] = value
    },
  })
}

number('player', 'walkSpeed', 'Velocidad andando', 1.5, 8, 0.1, 'm/s')
number('player', 'sprintSpeed', 'Velocidad corriendo', 2, 12, 0.1, 'm/s')
number('player', 'acceleration', 'Aceleración', 10, 90, 1, '')
number('player', 'airControl', 'Control en el aire', 0, 1, 0.05, '')
number('player', 'jumpSpeed', 'Impulso de salto', 4, 12, 0.1, 'm/s', 'jump')
number('player', 'gravity', 'Gravedad', -40, -10, 0.5, 'm/s²')
number('player', 'dashSpeed', 'Velocidad de esquiva', 5, 18, 0.5, 'm/s', 'dash')
number('player', 'dashTime', 'Duración de esquiva', 0.1, 0.5, 0.01, 's', 'dash')
number('player', 'attackDamage', 'Daño del tajo', 10, 120, 1, 'pts', 'strike')
number('player', 'attackReach', 'Alcance del tajo', 1.2, 4, 0.05, 'm', 'strike')
number('player', 'interactDistance', 'Distancia de interacción', 1.5, 5, 0.1, 'm')
number('camera', 'fov', 'Campo de visión', 55, 100, 1, '°')
number('camera', 'eyeHeight', 'Altura de ojos', 1.3, 1.95, 0.01, 'm')
number('camera', 'bobAmplitude', 'Balanceo al andar', 0, 0.12, 0.005, 'm')
number('camera', 'breathAmplitude', 'Respiración', 0, 0.05, 0.002, 'm')
number('run', 'maxHealth', 'Vida máxima', 40, 220, 5, 'pts', 'run')
number('run', 'invulnerable', 'Invulnerabilidad post-golpe', 0, 2.5, 0.05, 's')
number('run', 'contactDamage', 'Daño de contacto', 4, 40, 1, 'pts')
number('run', 'maxLevel', 'Niveles de la mazmorra', 2, 6, 1, '', 'run')
number('loot', 'fragmentChance', 'Probabilidad de fragmento', 0, 1, 0.05, '')
number('loot', 'coinPerKill', 'Monedas por enemigo', 0, 12, 1, '')
number('dungeon', 'roomsPerLevelBase', 'Salas base por nivel', 3, 9, 1, '', 'run')

const byId = new Map(bindings.map(binding => [binding.control.id, binding]))
let requested: Record<string, number> = Object.fromEntries(bindings.map(({ control }) => [control.id, control.default]))

/** Invariantes: andar no puede ser más rápido que correr, y hay que poder interactuar. */
function valid(values: Record<string, number>): boolean {
  return values['player.walkSpeed'] <= values['player.sprintSpeed'] && values['player.attackReach'] >= 1
}

let unranked = false
const gameplayModified = () => bindings.some(b => b.control.integrity === 'GAMEPLAY' && b.read() !== b.control.default)

export const tuning = {
  get unranked(): boolean {
    return unranked
  },
  controls: Object.freeze(bindings.map(b => b.control)),
  read(): { requested: Record<string, number>; active: Record<string, number> } {
    return { requested: { ...requested }, active: Object.fromEntries(bindings.map(b => [b.control.id, b.read()])) }
  },
  apply(patch: unknown): void {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid patch')
    const entries = Object.entries(patch)
    if (entries.length > bindings.length) throw new Error('Invalid patch')
    for (const [id, value] of entries) {
      const control = byId.get(id)?.control
      if (!control || typeof value !== 'number' || !Number.isFinite(value) || value < control.min || value > control.max) throw new Error('Invalid value')
      const steps = (value - control.min) / control.step
      if (value !== control.default && Math.abs(steps - Math.round(steps)) > 1e-7) throw new Error('Invalid increment')
    }
    const candidate = { ...requested, ...patch } as Record<string, number>
    const nextActive = this.read().active
    for (const [id, value] of entries) {
      const binding = byId.get(id)
      if (binding?.control.applyMode === 'LIVE') nextActive[id] = value
    }
    if (!valid(candidate) || !valid(nextActive)) throw new Error('Walk speed must not exceed sprint speed')
    requested = candidate
    for (const [id, value] of entries) {
      const binding = byId.get(id)!
      if (binding.control.applyMode === 'LIVE') binding.write(value)
    }
    unranked ||= gameplayModified()
  },
  /** Fronteras: cuándo se materializan los valores pendientes de NEXT_ACTION / NEXT_RUN. */
  activate(boundary: Boundary): void {
    for (const binding of bindings) {
      if (binding.boundary === boundary) binding.write(requested[binding.control.id])
    }
    if (boundary === 'run') unranked = gameplayModified()
  },
}
