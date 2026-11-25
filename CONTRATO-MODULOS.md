# Contrato de módulos — CHIRUZ (solo para la construcción, no es material del jugador)

Directorio: `/home/ubuntu/chiruz`. TypeScript estricto + Vite + three@0.186 + Rapier (`@dimforge/rapier3d-compat`).
Todo el texto visible para el jugador va en ESPAÑOL y se pasa por claves i18n (`t('hud.health')`).
Estilo: comentarios en español, módulos pequeños y enfocados, sin `any` salvo cast puntual.

## Archivos que YA existen (leerlos antes de usarlos, no reescribirlos)

- `src/engine/loop.ts` — `GameLoop`: callbacks `beforeFrame?(frameSeconds)`, `step(stepSeconds)` (fijo, 60 Hz),
  `render(alpha, frameSeconds)`. Toda la simulación va SOLO en `step`.
- `src/engine/input.ts` — `Input`: `move {x,y}`, `takeLook()`, `pressed|held|consume(action)`, `update(frameSeconds)`,
  `endFrame()`, `lockPointer()`. `Action = 'jump'|'sprint'|'dash'|'pause'|'confirm'|'back'|'interact'`
  (NO hay acción `attack`: el ataque es el clic izquierdo gestionado en `player.ts` con listeners propios).
- `src/engine/physics.ts` — `Physics(gravity)`, `initPhysics()`, `RAPIER`.
  `addStaticBox(center: Vector3, size: Vector3, rotation?: Quaternion, friction?)`,
  `addStaticCylinder(center, radius, height, friction?)`, `addSensorSphere(center, radius)`,
  `addKinematic(object: Object3D, colliderDesc): RigidBody`, `addDynamic(object, colliderDesc, damping?)`,
  `bind(body, object)`, `snap(body)`, `removeBody(body)`, `step(dt)`, `sync(alpha)`, `world: RAPIER.World`.
- `src/engine/renderer.ts` — `Renderer(canvas, quality)`: `render(scene, camera)`, `applyQuality(q)`,
  `shadowMapSize`, `gl: THREE.WebGLRenderer`, `resize()`.
- `src/engine/assets.ts` — `Assets`: `gltf(url): Promise<GLTF>`, `texture(url, opts)`, `onProgress(fn)`.
- `src/engine/audio.ts` — `Audio`: `play(name: 'pickup'|'jump'|'land'|'hurt'|'ui'|'win'|'lose'|'dash')`,
  `unlock()`, `startMusic()`, `setVolumes(m,s,muted)`.
- `src/engine/save.ts` — `SaveStore`, `SaveData`, `parseSave`, `Quality`.
- `src/engine/i18n.ts` — `I18n.t(key, vars)`. (Se está reemplazando a español único; usa `t()` igualmente.)
- `src/game/config.ts` — `CONFIG` (valores activos) con `run`, `player`, `camera`, `enemies`, `loot`, `dungeon`.
  Campos clave: `player.{radius,halfHeight,eyeOffset,walkSpeed,sprintSpeed,acceleration,airControl,jumpSpeed,gravity,lowJumpGravity,maxFall,cooteTime→coyoteTime,jumpBuffer,dashSpeed,dashTime,dashCooldown,attackReach,attackRadius,attackDamage,attackWindup,attackActive,attackRecovery,attackCooldown,interactDistance}`,
  `camera.{fov,minPitch,maxPitch,eyeHeight,bobAmplitude,bobFrequency,breathAmplitude,breathFrequency,rollAmount,shakeDecay}`,
  `enemies.{skeleton,slime,bat,boss}` con `{health,speed,aggroRange,attackRange,attackDamage,attackCooldown}`
  y `boss.projectileSpeed`; `loot.{fragmentChance,coinPerKill}`; `run.{maxHealth,invulnerable,contactDamage,projectileDamage,bossDamage}`.
- `src/game/rules.ts` — `RunState`, `RoomKind`, `PuzzleKind`, funciones puras (`tick`, `damage`, `onKill`, `pickup`,
  `advanceRoom`, `escape`, `heal`…). NO duplicar reglas aquí: los módulos de escena solo reportan eventos.
- `src/game/textures.ts` — `stoneSet(variant: 'brick'|'floor'|'rock'|'moss', seed?)`,
  `simpleSet('wood'|'iron'|'cloth', color?)`, `stoneMaterial(set, {scale,color,emissive})` (UV triplanar en espacio
  mundial, así que el tamaño del muro no cambia la densidad de texel).
- `src/game/props.ts` — **biblioteca visual ya terminada, LEERLA y reutilizarla**:
  - `MAT.{iron,rust,wood,cloth(color),bone,gold,emit(color,intensity),glow(color)}` (materias compartidas).
  - `stoneMat(variant, color, scale?)`.
  - `glowTexture()`.
  - `makeFlame(color, scale?) => { group, update(time, dt) }`.
  - `makeProp(spec: PropSpec, theme: Theme, height?) => PropBuild` — kinds: `torch|brazier|pillar|rubble|crates|coffin|stump|chain|banner|arch`.
  - `makeGate(kind: 'portcullis'|'exit', theme, width?, height?) => Gate` (autoanima con `update(dt)`).
  - `makePickup(kind: 'coin'|'crystal'|'fragment', theme) => PropBuild`.
- `src/game/fx.ts` — `Particles(scene)`: `emit({at, count, color, speed, spread, life, gravity, size, lift})`,
  `dust(at, radius, color)`, `ember(at, color)`, `update(dt)`, `clear()`, `live`, `dispose(scene)`.
- `src/game/dungeon.ts` — `roomSpec(level, room, runSeed?) => RoomSpec`, `THEMES`, `themeForLevel`, `planLevel`, `roomSeed`.
  convención de sala: **el grupo de la sala está SIEMPRE en el origen del mundo**; la entrada está en `z = +d/2`
  (el jugador mira hacia `-Z`) y la salida en `z = -d/2`. Suelo en `y = 0`, techo en `y = h`.
- `src/game/rng.ts` — `rng(seed)`, `range`, `int`, `pick`, `shuffle`, tipo `Random`.
- `src/game/types.ts` — `Theme`, `EnemyKind`, `EnemySpec`, `PropKind`, `PropSpec`, `NicheSpec`, `RoomSpec`,
  `ColliderSpec`, `BuiltRoom`, `Gate`, `PropBuild`. **No cambiar estos tipos** sin avisar: los usan todos los módulos.
- `src/game/assetUrls.ts` — `MODEL_URLS.{chiruz,chiruzAnim,chiruzRig,chiruzSecret,espada,esqueleto,esqueletoAnim,esqueletoRig,guardian,guardianAnim,guardianRig,slime}`
  y `MODEL_CLIPS` (clips que trae cada GLB animado).
- Modelo de esqueleto y guardián: GLB con rig bipedo tipo Mixamo (78 huesos, `L_Thigh`, `R_Foot`, raíz = último
  índice del skeleton). `chiruz_anim.glb` trae `idle, walk, run, slash, hurt`; `esqueleto_anim.glb` trae
  `idle, walk, slash, hurt`; `guardian_anim.glb` trae `idle, walk, run, slash`. `slime.glb` y `espada.glb` son estáticos.
  El frente habitual de glTF es `+Z`.

- `src/game/easterEgg.ts` — `EasterEgg`: huevo visible e interactuable solo en nivel 1, sala 0; evento
  `easterEgg` de activación única; personaje visual no hostil, con GLB bípeda clonado y recorrido en sitio.
  No modifica reglas, puntuación, vida, enemigos, botín ni salas.

## Reglas de oro

1. **Nunca** tocar `scripts/__manus__/`, `scripts/manus-tuning/`, `vite.config.ts`, `assets.lock.json`, `server/`.
2. No lanzar el dev server ni `pnpm build` ni `pnpm test` (el padre integra y compila). Puedes ejecutar
   comprobaciones de lectura/parseo (node, python) y `npx esbuild --loader=ts --bundle=false` para sintaxis.
3. Geometría: compartir materiales e instanciar donde se repita. Fusión de geometrías con
   `three/examples/jsm/utils/GeometryUtils.js` (`mergeGeometries`) para muros del mismo material.
4. Luces: máximo ~8 luces dinámicas encendidas a la vez en toda la escena; el resto se apaga por distancia
   (eso lo hace `world.ts`, no los props). Las antorchas que construyas devuelven su `PointLight` en `lights`.
5. Nada de `castShadow` en piezas diminutas ni en partículas; los muros sí reciben sombra.
6. Sin `console.log` en el código entregado.

---

## MÓDULO A — `src/game/room.ts` (escalera: `buildRoom`)

```ts
import type { RoomSpec, BuiltRoom } from './types'
export function buildRoom(spec: RoomSpec): BuiltRoom
```

Requisitos de la sala (todo en coordenadas de mundo, sala centrada en el origen):

- Suelo: `PlaneGeometry(w, d)` girada, `stoneMat('floor'|'moss', theme.floorTint)` (elige variante por `theme.moss`),
  `receiveShadow`. Techo: plano en `y = h` con viga transversales cada 2.5 m (`BoxGeometry`) en `stoneMat('rock', theme.ceilTint)`.
- 4 muros de espesor 0.6 y alto `h`, construidos como segmentos de `BoxGeometry` fusionados por material:
  - Muro sur (`z = +d/2`): hueco de entrada centrado, ancho 2.6, alto 3.4; el hueco se cierra con un **rastrillo
    ya cerrado** (decorativo, `makeGate('portcullis', theme, 2.6, 3.4)` con `setOpen(false)` y su `update` en `updaters`).
  - Muro norte (`z = -d/2`): hueco de salida igual, con el **`gate` real** del `BuiltRoom`:
    `spec.isExit ? makeGate('exit', theme, 3, 3.8) : makeGate('portcullis', theme, 2.6, 3.4)`.
    Su `update(dt)` se llama desde `BuiltRoom.gate` (no lo meter en `updaters`).
  - Muros laterales: segmentos que dejan los **nichos** de `spec.niches` (hueco de `width` en `z`, fondo `depth`);
    cada nicho lleva panel de fondo, losa de suelo y techo a `depth` de la pared, y collider.
- Props: recorre `spec.props` con `makeProp(p, theme, spec.h)`; añade `object` al grupo, su `collider` (traducida
  a mundo: la posición del prop ya está en `spec.x/spec.z`, así que el centro del collider es
  `[spec.x + c.center[0], c.center[1], spec.z + c.center[2]]`), sus `lights` a `BuiltRoom.lights` y su `update`
  a `BuiltRoom.updaters` (firma `(time, dt)`).
- Charcas si `theme.water > 0.2`: 2–3 elipses (`CircleGeometry` escalado en X) a `y = 0.02` con
  `MeshStandardMaterial` (`color '#16333a'`, `metalness 0.9`, `roughness 0.08`, `transparent`, `opacity 0.85`) y un
  `update` que ondula `vertices` o `material.roughness`; sin collider.
- Haces de luz ("god rays") en salas con `h > 5`: 2 cilindros `openEnded` con material aditivo y opacidad en gradiente
  (ShaderMaterial propio o `MeshBasicMaterial` + `transparent` + `opacity 0.06`, `blending AdditiveBlending`,
  `depthWrite false`), rotados ligeramente, con un `update` que mece la opacidad.
- Salpicadura de musgo/hielbas: `IcosahedronGeometry` pequeños pegados a la base de los muros cuando `theme.moss > 0.5`
  (instanciar con `InstancedMesh`, un solo draw call).
- `entry = new Vector3(0, 0, spec.d / 2 - 1.4)`, `exit = new Vector3(0, 0, -spec.d / 2 + 0.2)`, `entryYaw = Math.PI`
  (mira hacia `-Z` con la convención de `player.ts`: yaw 0 = `-Z`, así que usa `0`; **usa `entryYaw = 0`**).
- `puzzleSpots`: 4–7 anclajes válidos repartidos por la sala (centro, tercios, dentro de nichos), en `y = 0`,
  lejos de los muros (>1.4) y del hueco de salida (|z + d/2| > 2.2) y de la entrada (|z - d/2| > 2.6).
- `colliders`: suelo (`{center:[0,-0.5,0],size:[w+1.2,1,d+1.2]}`), 4 muros (por segmento, incluidas jambas de puerta
  y nichos), techo `{center:[0,h+0.5,0],size:[w+1.2,1,d+1.2]}` y los props. Formato `ColliderSpec`.
- `group.name = 'room'`, `group.userData.roomIndex = spec.index`.

Devuelve el `BuiltRoom` completo. No añadas luces de relleno propias salvo las de los props; la luz ambiental/direccional
la pone `world.ts`.

## MÓDULO B — `src/game/enemies.ts`

```ts
import type { EnemyKind, EnemySpec } from './types'
export type EnemyEvent =
  | { type: 'hitPlayer'; damage: number; from: THREE.Vector3 }
  | { type: 'died'; kind: EnemyKind; at: THREE.Vector3; fragment: boolean }
  | { type: 'shoot'; from: THREE.Vector3; dir: THREE.Vector3; damage: number }
  | { type: 'sound'; name: 'swing' | 'growl' | 'die' | 'shoot' | 'hurt' }
export type EnemyDeps = { scene: THREE.Scene; physics: Physics; assets: Assets; fx: Particles }
export class Enemies {
  constructor(deps: EnemyDeps)
  preload(): Promise<void>                    // carga chiruz/esqueleto/guardián/slime/espada con assets.gltf
  spawn(specs: EnemySpec[], theme: Theme, room: { w: number; d: number; h: number }): void
  step(dt: number, player: { position: THREE.Vector3; alive: boolean; timeScale?: number }): EnemyEvent[]
  hitCone(origin: THREE.Vector3, dir: THREE.Vector3, reach: number, radius: number, damage: number): EnemyEvent[]
  alive(): number
  bossHealth(): { current: number; max: number } | null
  clear(): void                               // elimina todo (al cambiar de sala)
  dispose(): void
}
```

Detalles obligatorios:

- Esqueleto y guardián: `SkeletonUtils.clone(scene)` desde el GLB animado + **un `AnimationMixer` por instancia**.
  Clips por nombre: `idle|walk|run|slash` (y `hurt` en el esqueleto). Normaliza duraciones: si un clip de ataque dura
  > 0.9 s usa `action.setEffectiveTimeScale(clip.duration / 0.7)`; si `idle`/`walk` duran > 3 s recórtalos con
  `subclip` de `three/examples/jsm/animation/AnimationUtils.js` a un ciclo legible (1–2 s) y `LoopRepeat`.
  Motion de raíz: en cada `update`, deja `hips.position.x/z` en su valor de reposo (guarda el reposo una vez) y
  conserva la Y para no perder el rebote; la posición la manda la IA. Orientación: solo **yaw** hacia la dirección
  de avance (o al jugador al atacar), nunca rotación completa.
- Escala: esqueleto `1.0`, guardián `1.55`, altura de anclaje: el grupo del enemigo queda en el suelo (`y=0`), así que
  el modelo debe apoyar los pies (comprueba el `Box3` de la malla una vez cargada y compensa `y`).
- Slime: clona la malla de `slime.glb` y anima proceduralmente: aplastar/estirar (`scale.y`), salto de avance
  (posición en parábola cuando persegue), brillo emisivo al recibir daño.
- Murciélago: sin GLB — construye cuerpo (2 conos + alas de `PlaneGeometry` con `DoubleSide`) y aleteo por vértices
  o `rotation.z` de las alas; vuela a `y ≈ 2.4–3.2` con senos, se lanza en picado al atacar.
- IA por estados: `idle/patrol → chase → attack → recover → dead`. Aggro por `aggroRange` y línea de visión libre
  (no hace falta raycast: usa distancia y ángulo). Movimiento con cuerpo **kinematic**
  (`physics.addKinematic(object, RAPIER.ColliderDesc.capsule(...))` + `setNextKinematicTranslation`), así los muros
  los bloquean. Separación entre enemigos (evita amontonarse).
- Daño al jugador: si entran en `attackRange` y pasa `attackCooldown` → reproducir `slash` y emitir `hitPlayer` en el
  instante del impacto (ventana activa), con `damage` de `CONFIG.enemies[kind].attackDamage`. El guardián además
  dispara proyectiles lentos: esfera emisiva + `glow`, avance manual, vida 4 s, muere al tocar límites de sala,
  emite `shoot` al salir y `hitPlayer` si alcanza al jugador.
- Muerte: `died` con `fragment` = `Math.random() < CONFIG.loot.fragmentChance` (el boss siempre `fragment: true`),
  disolución (escala/opacity + `fx.emit` de partículas del color del enemigo) durante ~0.7 s y luego limpieza de
  cuerpo con `physics.removeBody`.
- `hitCone`: recorre enemigos vivos, filtro `dist <= reach && ángulo <= radius/rad` (usa `Math.atan2` del dot product
  normalizado), aplica daño, emite `sound:'hurt'` + `fx.emit` de chispas, y `died` si llega a 0.
- `alive()` cuenta los que quedan en pie (incluido el boss). `bossHealth()` solo si hay boss vivo.
- Máximo de animaciones simultáneas razonable: si hay > 8 enemigos, baja la calidad de animación (mezcla solo 1 clip).

## MÓDULO C — `src/game/puzzles.ts`

```ts
import type { PuzzleKind } from './rules'
import type { RoomSpec, Theme } from './types'
export type PuzzleEvent =
  | { type: 'solved' }
  | { type: 'progress' }
  | { type: 'sound'; name: 'ui' | 'hit' | 'win' }
  | { type: 'hint'; key: string }              // clave i18n para el HUD (p. ej. 'puzzle.rune.reset')
export type Puzzle = {
  kind: PuzzleKind
  group: THREE.Group
  /** Clave i18n de la pista visible en el HUD. */
  hintKey: string
  solved: boolean
  /** Mallas que el raycast de interacción puede golpear (todas con `userData.puzzlePart = id`). */
  interactables: THREE.Object3D[]
  /** Pulsar E sobre una pieza. `part` = `userData.puzzlePart`. */
  interact(part: string, playerPosition: THREE.Vector3): PuzzleEvent[]
  /** Paso fijo: animaciones, detección por posición del jugador. */
  step(dt: number, time: number, playerPosition: THREE.Vector3): PuzzleEvent[]
  dispose(): void
}
export function createPuzzle(kind: PuzzleKind, spec: RoomSpec, r: Random, deps: PuzzleDeps): Puzzle | null
export type PuzzleDeps = { scene: THREE.Scene; fx: Particles; addCollider: (center: [number, number, number], size: [number, number, number]) => void }
```

Los seis puzles, todos con feedback visual y sonido por eventos:

1. `levers` — 4 palancas en pedestales en fila (usar `puzzleSpots`). Accionar una **invierte también a sus vecinas**
   (puzle tipo "luces apagadas", siempre resoluble en ≤4 movimientos). Estado inicial generado con `r` aplicando
   3 movimientos desde todo-apagado (así es soluble). Resuelto cuando las 4 están arriba. Hint `puzzle.levers.hint`.
2. `plates` — 4 placas hundidas separadas; pisarlas las enciende 6 s. Resuelto si las 4 están encendidas a la vez.
   Detección por distancia a `playerPosition` (< 0.9). Hint `puzzle.plates.hint`.
3. `crystals` — 3 cristales flotando repartidos (recoger al pasar cerca, <1.0, o con E) y una ranura junto a la puerta:
   E en la ranura entrega los que lleves encima. Resuelto con 3 entregados. Hint `puzzle.crystals.hint`.
4. `portals` — 2 círculos de transporte enlazados (pisar = teletransportar al otro, con 0.6 s de cooldown y efecto de
   partículas). Uno lleva a una repisa (con `addCollider` para el muro/repisa) donde hay una **palanca** que levanta el
   cerrojo. Resuelto al accionar la palanca. Hint `puzzle.portals.hint`.
5. `runes` — memoria: 5 discos de runa en arco; al entrar la sala parpadean una secuencia de 3–5 toques; E sobre un
   disco en el orden correcto avanza, uno incorrecto reinicia la demostración (evento `hint`). Resuelto al repetir entera.
   Hint `puzzle.runes.hint`.
6. `orbs` — 3 estatuas/orbes sobre pedestales que giran 90° con E; hay que orientarlas todas hacia el brasero central
   (usa un marcador de dirección visible: el orbe mira a donde apunta su "pico"). Resuelto cuando las tres apuntan al
   centro (tolerancia de 1 paso de rotación). Hint `puzzle.orbs.hint`.

Requisitos comunes: geometría con `MAT`/`stoneMat` de `props.ts`, runas con `MAT.emit(theme.rune, …)`, piezas con
`castShadow`, `interactables` con un `userData.puzzlePart` único (p. ej. `'lever:2'`, `'rune:0'`), animaciones suaves
en `step` (palanca que gira, placa que se hunde, orbe que rota en 0.25 s, disco que late). Nada de DOM, nada de fetch.
Coloca las piezas en `spec.puzzleSpots` (cíclicamente) y **dentro de los márgenes de la sala** (`|x| < w/2 - 1.2`).

---

## MÓDULO D — UI (`src/ui/ui.ts`, `src/ui/touch.ts`, `src/styles/main.css`, `src/i18n/es.json`)

Identidad: **fantasía oscura de torreón**: piedra, hierro y ámbar de antorcha. Tipografía de display
serif con aire medieval para el logotipo CHIRUZ y sans condensada para HUD. Acento propio:
`--amber #ffb257` (antorcha) + `--rune #7ef9ff` (runas) sobre `--ink #0c0b12`. Paneles biselados
con filo metálico, grano de piedra y sombra interior; nada de glassmorphism plano ni degradados arcoíris.

### `src/ui/ui.ts` — API EXACTA (la consume `src/game/game.ts`)

```ts
export type Screen = 'title' | 'playing' | 'paused' | 'won' | 'lost'
export type HudState = {
  health: number; maxHealth: number
  fragments: number; fragmentsNeeded: number
  crystals: number; coins: number; kills: number; puzzles: number
  level: number; levelName: string
  room: number; rooms: number; enemies: number; time: string
  objective: string; prompt: string | null
  boss: { current: number; max: number } | null
  transition: number   // 0..1 fundido de entrada a sala
}
export type RunSummary = { time: string; score: number; stars: number; coins: number; kills: number; puzzles: number; levels: number }
export type BoardRow = { rank: number; name: string; value: string; you?: boolean }
export type UIActions = {
  onPlay(): void; onContinue(): void; onOpenLeaderboard(): void; onOpenSettings(): void
  onResume(): void; onRestart(): void; onQuit(): void; onRetryRank(): void
  onSignIn(): void; onSignOut(): void; onSaveName(name: string): void
  onQuality(q: 'low' | 'medium' | 'high'): void
  onVolumes(music: number, sfx: number, muted: boolean): void
  onSensitivity(v: number, invertY: boolean): void
  onReducedMotion(b: boolean): void
}
export class UI {
  constructor(root: HTMLElement, i18n: I18n, save: SaveStore, actions: UIActions)
  setScreen(s: Screen): void
  setHud(s: HudState): void
  setHint(text: string | null): void
  setRoomTitle(title: string, subtitle: string): void
  toast(text: string, kind?: 'info' | 'good' | 'bad'): void
  flash(kind: 'damage' | 'pickup' | 'solve'): void
  hitMarker(): void
  showSummary(s: RunSummary): void
  showRank(rank?: number, total?: number): void          // undefined = sin clasificación (rank neutral)
  setBoard(rows: BoardRow[], title?: string): void        // tabla del leaderboard
  setSignedIn(name: string | null): void
  setLoading(progress: number, label: string): void       // barra de carga del index.html
  hideLoading(): void
  setTouchEnabled(on: boolean): void
  dispose(): void
}
```

- `canContinue` no es un método: el botón "Continuar" se oculta con `setContinueVisible(b)`. Añádelo a la API
  y llámalo desde `main.ts`.
- El HUD se construye una sola vez en el constructor y se **actualiza por texto/atributos**, nunca con
  `innerHTML` por frame. Usa `data-*` para lo que comprueban los smoke tests.
- Obligatorio para `scripts/smoke.mjs`: contenedor `[data-screen="title"]` que recibe `.is-active` cuando
  la pantalla está visible; dentro, elementos con clases `.logo-text` (el logotipo CHIRUZ) y `.tagline`;
  botón `[data-action="play"]`; en pausa `[data-action="resume"]`, `[data-action="restart"]`, `[data-action="quit"]`;
  en victoria `[data-screen="won"].is-active` con `[data-action="again"]`; en derrota igual con `data-screen="lost"`.
  Y un `[data-hud]` visible solo en juego con `[data-hud-health]`, `[data-hud-fragments]`, `[data-hud-time]`,
  `[data-hud-objective]`, `[data-hud-prompt]`.
- Paleta y tipografía en CSS custom properties en `src/styles/main.css`. Fuente del logotipo: **la del
  starter, cargada por CSS** (`--font-display`). Mantén el texto del logotipo como "CHIRUZ" en `.logo-text`
  (el smoke busca caracteres de la fuente empaquetada ManusCC0).
- Pantallas: título (logotipo, lema, botones Jugar/Continuar/Clasificación/Ajustes, guía de controles,
  crédito de música/asset), pausa (ajustes rápidos + salir), victoria (resumen con estrellas, tiempo,
  puntuación, rango online con botón reintentar si falló, Jugar de nuevo, Volver al título),
  derrota (motivo, Botín conseguido, Reintentar, Volver al título). Todo en ESPAÑOL vía `i18n.t()`.
- Señales de fantasía oscura: viñeta permanente sutil, barra de vida con grietas que se llenan de ámbar,
  iconos de fragmento de llave (3 huecos, se iluminan al recogerlos), cruz de mira con punto central que
  cambia a llave cuando hay interacción posible, y texto de objetivo con pequeño destello al cambiar.
- Accesibilidad y reduced motion: respeta `save.data.reducedMotion` (sin sacudidas de pantalla, sin
  animaciones de fondo largas), `prefers-reduced-motion` en CSS, foco visible en botones, `aria-live="polite"`
  en toasts, y contraste AA en texto de HUD.

### `src/ui/touch.ts` — controles táctiles de primera persona

```ts
export class TouchControls {
  constructor(input: Input, uiRoot: HTMLElement, opts: { enabled: boolean })
  setEnabled(on: boolean): void
  dispose(): void
}
```
- Joystick virtual a la izquierda (`input.setTouchMove`), arrastre en la mitad derecha para mirar
  (`input.addTouchLook`), y botones a la derecha: **Atacar** (`attack`), **Esquiva** (`dash`),
  **Saltar** (`jump`), **Interactuar** (`interact`). Pulsar y soltar con `setTouchButton(a, true/false)`.
- Solo se muestra en punteros gruesos (`matchMedia('(pointer: coarse)')`) o cuando `setEnabled(true)`.
- Botones grandes (mínimo 56 px), semitransparentes, con el mismo lenguaje visual (gerunds de hierro).

### Claves i18n obligatorias (`src/i18n/es.json`, un solo diccionario, sin selector de idioma)

El texto de la derecha es EL TEXTO FINAL (corrige erratas y espaciado, no reescribas el sentido).
`{n}`/`{total}`/`{level}` son marcadores que rellena `t(key, vars)`.

```
title.name                 CHIRUZ
title.tagline              Escape de la Mazmorra
title.intro                Doce salas, tres fragmentos y un guardián. La puerta solo cede una vez.
action.play                Jugar
action.continue            Continuar
action.leaderboard         Clasificación
action.settings            Ajustes
action.resume              Seguir
action.restart             Empezar de nuevo
action.quit                Volver al título
action.again               Jugar otra vez
action.retry               Reintentar envío
action.signin              Iniciar sesión con Manus
action.signout             Cerrar sesión
back.help                  Esc pausa · Enter confirmar
controls.title             Controles
controls.move              WASD moverse
controls.look              Ratón mirar
controls.sprint            Shift correr
controls.jump              Espacio saltar
controls.attack            Clic izquierdo tajo
controls.dash              Q / clic derecho esquiva
controls.interact          E interactuar
hud.room                   Sala
hud.level                  Nivel
hud.health                 Vida
hud.fragments              Fragmentos
hud.coins                  Monedas
hud.kills                  Derrotados
hud.puzzles                Puzles
hud.time                   Tiempo
hud.enemies                Enemigos
hud.objective              Objetivo
hud.crystals               Cristales
obj.puzzle                 Resuelve el desafío de la sala
obj.enemies                Derrota a los {n} enemigos que quedan
obj.open                   Cruza la puerta
obj.fragments              Recoge {n} fragmento(s) de llave
obj.escape                 Abre la puerta de escape
room.entry                 Entrada
room.puzzle                Sala de puzle
room.combat                Cámara de batalla
room.mixed                 Sala mixta
room.treasure              Tesorería
room.boss                  Guardián
room.exit                  Puerta de escape
run.entered                Has entrado en {level}
run.newLevel               Desciendes a {level}
run.fragment               Fragmento de llave {n}/{total}
run.fragmentsMissing       La puerta no cede: faltan {n} fragmento(s)
puzzle.solved              El cerrojo cede
puzzle.levers.hint         Cuatro palancas: mover una también invierte las vecinas. Súbelas todas.
puzzle.levers.reset        Alguna palanca vecina se ha movido contigo.
puzzle.plates.hint         Pisa las cuatro placas antes de que se apaguen.
puzzle.plates.lit          Placa encendida
puzzle.crystals.hint       Recoge los tres cristales y entrégalos en la ranura de la puerta.
puzzle.crystals.granted    Cristal entregado
puzzle.portals.hint        Un portal te lleva a la repisa: acciona el cerrojo que verás allí.
puzzle.runes.hint          Observa el orden de las runas y repítelo.
puzzle.runes.demo          Memoriza el orden…
puzzle.runes.reset         Las runas se reinician.
puzzle.orbs.hint           Gira las tres estatuas para que miren al brasero.
prompt.lever               Palanca
prompt.plate               Placa
prompt.crystal             Cristal
prompt.slot                Ranura de la puerta
prompt.portal              Portal
prompt.rune                Runa
prompt.orb                 Estatua
prompt.brazier             Brasero
prompt.keyhole             Cerradura
win.title                  ¡Has escapado!
win.subtitle               La mazmorra vuelve a cerrarse detrás de ti.
win.time                   Tiempo de escape
win.score                  Puntuación
win.rank                   Puesto {rank} de {total}
win.rankNone               Puntuación no clasificada (partida continuada o sin sesión)
win.summary                Resumen
lose.title                 La mazmorra te ha retenido
lose.subtitle              Te quedaste sin fuerza junto a una puerta cerrada.
lose.detail                Botín conseguido
settings.title             Ajustes
settings.quality           Calidad gráfica
settings.low               Baja
settings.medium            Media
settings.high              Alta
settings.music             Música
settings.sfx               Efectos
settings.mute              Silenciar
settings.sensitivity       Sensibilidad
settings.invert            Invertir eje Y
settings.motion            Movimiento reducido
settings.name              Nombre en la clasificación
board.title                Mejores escapadas
board.empty                Aún nadie ha salido de la mazmorra.
board.loading              Cargando clasificación…
board.error                No se ha podido leer la clasificación.
board.value                Tiempo
online.signed              Sesión iniciada como {name}
online.out                 Sin sesión: juega igual, pero sin clasificación global.
online.error               No se ha podido iniciar sesión.
load.title                 CHIRUZ
load.loading               Grabando las cadenas…
load.models                Preparando a CHIRUZ…
load.world                 Tallando la mazmorra…
load.ready                 Pulsa Jugar
load.credits               Modelos y animaciones generados para CHIRUZ
toast.paused               En pausa
touch.attack               Atacar
touch.dash                 Esquiva
touch.jump                 Salto
touch.interact             Usar
```

`I18n.t()` devuelve la propia clave si falta (así se ven los huecos). No añadas otros idiomas.

### Notas para el módulo D

- `src/engine/i18n.ts` ya está reescrito al español único: `new I18n()` sin argumentos y `t(key, vars)`.
- `src/engine/save.ts` ya está reescrito: `SaveStore.data` tiene `musicVolume, sfxVolume, muted,
  sensitivity, invertY, quality, reducedMotion, playerName, bestTime, progress?`.
- No toques nada fuera de `src/ui/ui.ts`, `src/ui/touch.ts`, `src/styles/main.css`, `src/i18n/es.json`,
  `index.html`. Otros agentes están editando el resto del proyecto AHORA MISMO.
- El `index.html` debe mantener el `<div id="app">` (o el root que use `main.ts`), el lienzo `<canvas id="game">`,
  y una pantalla de carga propia del juego con `#boot`, `#boot-bar`, `#boot-label` (los usa `main.ts`).
  El starter ya tenía una pantalla de carga heredada: sustitúyela por la de CHIRUZ conservando esos ids.

---

## ESTADO DE LA SESIÓN (actualización del padre — no borrar)

Dir `/home/ubuntu/chiruz`. Blueprint `gbp_843b7232f1c8ba136b62662d` rev 3 aprobado (primera persona + online Manus OAuth + leaderboard). Resource `manus-resource://manus-webdev/project/wdp_b80b07f2a6eaf86493ba6f71`.

Config webdev rev 4: server+database ON; deploy `server/Dockerfile` health `/api/health`; routes `/api/*`→server, `/*`→static spaFallback; build pnpm@10.18.0 → `dist`; runtime.port 3000; auto_publish OFF. **Pendiente declarar `runtime/dev-commands`** cuando la UI esté estable.

Assets GLB en `src/game/assetUrls.ts` (11 archivos, lock `assets.lock.json`): chiruz/esqueleto/guardian con `_rig` y `_anim`, slime y espada estáticos. Clips y trucos de duraciones ya documentados arriba.

Ya escritos por el padre: `rng.ts`, `types.ts`, `assetUrls.ts`, `dungeon.ts`, `props.ts`, `fx.ts` (Particles), `pickups.ts`, `player.ts` (1ª persona, `strike`, `reducedMotion`), `world.ts` (`Dungeon`: build/step/strike/dropLoot/placeKeyFragments/syncCarry/interact/aimParts/applyQuality/setHeroMode), `game.ts` (`Game`, pantalla title/playing/paused/won/lost, puerto `Online`), `tuning.ts`, `src/engine/{save,i18n,audio,input}.ts` reescritos/ampliados, `src/main.ts`.
Eliminados del starter "Sky Cores": `src/game/camera.ts`, `drones.ts`, `collectibles.ts`, el `World` de islas.

Subagentes: A `room.ts` ENTREGADO (`buildRoom(spec): BuiltRoom`). B `enemies.ts`, C `puzzles.ts`, D UI (`src/ui/ui.ts`, `src/ui/touch.ts`, `src/styles/main.css`, `src/i18n/es.json`, `index.html`) en curso — al integrar, comprobar la API real de `UI` (`setScreen/setHud/setHint/setRoomTitle/toast/flash/hitMarker/showSummary/showRank/setBoard/setSignedIn/setLoading/hideLoading/setTouchEnabled/setContinueVisible/refreshBoard?`) contra `game.ts` y `main.ts`, y la de `TouchControls` (`enabled` ¿existe?).

Pendiente después de integrar: borrar `src/i18n/en.json` y `zh-CN.json` (idioma único español) y ajustar `tests/*` + `scripts/smoke.mjs` + `check-size.mjs`; favicon `favicon.svg` (lo referencia `index.html`) y OG; `pnpm build && pnpm test && pnpm smoke`; `runtime/dev-commands`; Preview; checkpoint a `origin/main` (sin publicar: auto_publish OFF).

Reglas que siguen mandando: simulación solo en `step` (60 Hz), visualeo en `render` con `alpha`; preservar `scripts/__manus__/`, `scripts/manus-tuning/`, `vite.config.ts`, hook DEV `registerGameTuning(tuning)` y `tuning.unranked → RunState.unranked`; rutas reservadas `/manus-storage/`, `/__manus__/`, `/favicon.ico`, `/robots.txt`, `/sitemap.xml`; Preview es iframe cross-site (sin `X-Frame-Options DENY/SAMEORIGIN`, URLs relativas); plan FREE (GPT Image solo `medium`).
