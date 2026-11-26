# TODO — CHIRUZ: Escape de la Mazmorra

Blueprint aprobado (gbp_843b7232f1c8ba136b62662d, rev. 4): Three.js 3D, **primera persona**, español,
`assetProduction: ai_generated_fast`, `riggingAndAnimation: true`, `onlineFeatures: [manus_oauth, leaderboard]`.

## 1. Identidad y presentación (CHIRUZ)
- Pantalla de título con el nombre CHIRUZ y su arte; sustituir por completo la pantalla de carga heredida del starter.
- Favicon específico del juego y portada OG con el nombre CHIRUZ rotulado en la imagen.
- Todo el texto visible en español (una sola lengua, sin selector ni detección automática).

## 2. Mundo y progreso de mazmorra
-mazmorra en primera persona: 6 niveles; cada nivel se reconfigura (paredes, pasillos, ambientación y peligros cambian al avanzar).
- Cada nivel tiene 5–6 salas con un puzle o combate; la última sala es la del guardián y la puerta de escape.
- Puertas con rastrillo animado que se abre al resolver la sala; Ilaves y fragmentos de llave necesarios para la salida.
- Progreso guardable localmente.

## 3. Puzles
- Interruptores/palancas en el orden correcto; bloques empujables a placas de presión; llaves/cristales para ranuras;
  portales de colores; secuencias de símbolos luminosos; orbes/estatuas que deben alinear runas.
- Pista visible en el HUD para cada puzle y反馈 al resolver (puerta abre con animación).

## 4. Combate y enemigos
- Ataques: esqueletos, slimes, murciélagos y guardián final (jefe con barra de vida).
- Ataque cuerpo a cuerpo con animación de golpe, dash/esquiva, carrera y salto; daño por contacto y proyectiles lentos.
- Vida de CHIRUZ y de enemigos; monedas/fragmentos al morir y animación de disolución.

## 5. Gráficos y animación
- Fantasía oscura: piedra musgosa texturizada, antorchas con fuego animado y luz parpadeante, partículas, niebla,
  haces de luz y sombras; presupuesto de brillo contenido.
- Animaciones de cámara: respiración, balanceo al caminar/correr, impulso de salto, vibración al recibir daño.
- Modelos generados con rig y animación (CHIRUZ, esqueleto, guardián); slime y murciélago con animación procedural fluida.
- Encaje: cada modelo animado anclado a su raíz lógica, girando en yaw hacia su dirección de desplazamiento.

## 6. Online
- Inicio de sesión con cuenta de Manus (`manus_oauth`) guardando el progreso en la nube.
- Tabla de clasificación global de los mejores tiempos de escape, con envío de partida al terminar.
- La partida local sigue funcionando si el backend falla (estado online honesto, nunca un rango inventado).

## 7. Controles e interfaz
- WASD + ratón en primera persona, clic/F atacar, E interactuar, Shift correr, Espacio saltar, Esc pausa.
- Controles táctiles en móvil; menú de pausa, victoria al escapar y derrota con reintento.

## 8. Modo Arena Versus online
- [x] Modo separado de la campaña, con arena 3D dedicada, muros, pilares, colisionadores Rapier y rival remoto interpolado.
- [x] Salas de dos jugadores con códigos, fases de espera/cuenta atrás/combate/ronda/partida, snapshots con revisión y servidor autoritativo.
- [x] Cliente WebSocket con reconexión y token de reanudación; creación, unión, poses limitadas a la arena y aislamiento de salas validado localmente con dos clientes.
- [x] Armas recogibles repartidas por la arena: espada, hacha y martillo; ataques, esquiva, daño, rondas, marcador y sangre estilizada mediante partículas.
- [x] Lobby, estado de host pendiente, HUD de vida/arma/ronda/marcador/conexión, resultado y revancha, todo en español.
- [ ] Host persistente/publicado pendiente: `public/multiplayer/bootstrap.json` permanece deshabilitado y el cliente no simula una partida online si no existe endpoint.
- [ ] Actualización visual Versus: sustituir el rival geométrico por el personaje CHIRUZ riggeado, con idle, desplazamiento, ataque, daño, esquiva y victoria sincronizados a partir de `action`.
- [ ] Actualización de arena: mapa exterior abierto con terreno, sol direccional, cielo, vegetación/rocas decorativas y límites físicos discretos; mantener el mismo rectángulo autoritativo para no romper salas existentes.
- [ ] Actualización de materiales: paleta de terreno y piedra con texturas procedurales compartidas, grietas/emisión contenida y lectura clara de armas y personajes.
- [ ] Actualización de rendimiento: geometrías y materiales compartidos, decorado instanciado/cullable, menos luces dinámicas, cero asignaciones evitables en la sincronización de snapshots y presets razonables para móvil.
- [ ] Actualización funcional: conservar protocolo `chiruz-versus-v1`, reconexión, rondas, combate y servidor Render; añadir pruebas de la nueva representación visual y del mapa sin cambiar la autoridad del servidor.

## 9. Entrega
- `pnpm build` en presupuesto, `pnpm test` y `pnpm smoke` verdes, incluida la transición de salas y el envío al leaderboard.
- Checkpoint guardado en `origin/main` con assets registrados en `assets.lock.json`.
