/**
 * CHIRUZ: Escape de la Mazmorra — toda la afinación de jugabilidad vive aquí.
 * Los tests leen estos mismos valores, así que un cambio de reglas queda cubierto.
 */
export const DEFAULT_CONFIG = {
  run: {
    /** Nivel inicial al despertar en la mazmorra. */
    startLevel: 1,
    /** Máximo de niveles antes de la sala del guardián y la puerta de escape. */
    maxLevel: 6,
    /** Vida máxima de CHIRUZ. */
    maxHealth: 100,
    /** Invulnerabilidad tras recibir un golpe (s). */
    invulnerable: 0.9,
    /** Daño de contacto de un enemigo. */
    contactDamage: 12,
    /** Daño de un proyectil lento. */
    projectileDamage: 16,
    /** Daño del golpe del guardián. */
    bossDamage: 22,
  },
  player: {
    radius: 0.34,
    /** Mitad de la cápsula; la altura de ojos es halfHeight + radius + eyeOffset. */
    halfHeight: 0.62,
    eyeOffset: 0.12,
    walkSpeed: 3.4,
    sprintSpeed: 5.6,
    acceleration: 42,
    airControl: 0.5,
    jumpSpeed: 6.6,
    gravity: -22,
    lowJumpGravity: -34,
    maxFall: -28,
    coyoteTime: 0.12,
    jumpBuffer: 0.14,
    /** Impulso de la esquiva (dash). */
    dashSpeed: 9.5,
    dashTime: 0.24,
    dashCooldown: 0.75,
    /** Recurso compartido por sprint y esquiva; evita encadenar dashes sin límite. */
    staminaMax: 100,
    staminaDashCost: 34,
    staminaSprintDrain: 20,
    staminaRegen: 28,
    /** Alcance y radio del golpe de espada. */
    attackReach: 2.25,
    attackRadius: 0.95,
    attackDamage: 34,
    attackWindup: 0.12,
    attackActive: 0.16,
    attackRecovery: 0.26,
    attackCooldown: 0.1,
    /** Distancia a la que se puede interactuar con palancas, orbes o ranuras. */
    interactDistance: 2.6,
  },
  camera: {
    fov: 74,
    minPitch: -1.35,
    maxPitch: 1.35,
    /** Altura de ojos sobre el suelo. */
    eyeHeight: 1.66,
    /** Amplitud del balanceo al caminar (m). */
    bobAmplitude: 0.045,
    bobFrequency: 8.4,
    /** Amplitud de la respiración en reposo (m). */
    breathAmplitude: 0.012,
    breathFrequency: 0.55,
    /** Inclinación lateral al moverse (rad). */
    rollAmount: 0.022,
    shakeDecay: 3.2,
  },
  enemies: {
    skeleton: { health: 70, speed: 2.6, aggroRange: 11, attackRange: 1.7, attackDamage: 12, attackCooldown: 1.5 },
    slime: { health: 45, speed: 1.9, aggroRange: 9, attackRange: 1.3, attackDamage: 10, attackCooldown: 1.8 },
    bat: { health: 24, speed: 4.2, aggroRange: 10, attackRange: 1.2, attackDamage: 7, attackCooldown: 1.2 },
    boss: { health: 420, speed: 2.4, aggroRange: 20, attackRange: 3.2, attackDamage: 22, attackCooldown: 2.2, projectileSpeed: 7 },
  },
  loot: {
    /** Probabilidad de que un enemigo suelte un fragmento de llave. */
    fragmentChance: 0.55,
    coinPerKill: 3,
  },
  dungeon: {
    /** Salas mínimas por nivel (el nivel crece con la profundidad). */
    roomsPerLevelBase: 5,
    roomsPerLevelExtra: 2,
  },
} as const

// La jugabilidad siempre lee los valores activos de aquí. Los valores por defecto de origen
// permanecen inmutables para Tweak Reset y Save with Manus; Apply nunca escribe en origen.
type MutableConfig<T> = { -readonly [K in keyof T]: T[K] extends number ? number : T[K] extends object ? MutableConfig<T[K]> : T[K] }
export const CONFIG: MutableConfig<typeof DEFAULT_CONFIG> = structuredClone(DEFAULT_CONFIG)
