# Notas de construcción — CHIRUZ: Escape de la Mazmorra

Estado vivo (reanudar tras compactar). Contrato de módulos y claves i18n: `CONTRATO-MODULOS.md`.

## Plataforma
- `/home/ubuntu/chiruz`. Three 0.186.1 + Rapier 0.21 compat + Vite 8 (rolldown) + TS estricto + vitest 5 + jsdom 31 (devDep añadida para UI) + playwright 1.63 (Chromium instalado).
- Resource `manus-resource://manus-webdev/project/wdp_b80b07f2a6eaf86493ba6f71`; Blueprint `gbp_843b7232f1c8ba136b62662d` rev 3 aprobada (1ª persona, online manus_oauth+leaderboard, `ai_generated_fast`, rigging on), fase `initialized`, nextAction `implement`.
- GAME_RUNTIME `/home/ubuntu/.manus-addons/manus-webdev-sha-100e362e9e9ae29e/runtime/game-dev` (refs: `<runtime>/skill/references/game-sharing.md`).
- webdev.config: server+database ON; routes `/api/*`→server, `/*`→static spaFallback; build pnpm@10.18.0→dist; port 3000; auto_publish OFF.
- **Dev server DECLARADO y CORRIENDO** (`runtime/dev-commands`: `{"dev_commands":[{"name":"web","command":"pnpm dev","port":3000}]}`), log `/home/ubuntu/.manus-webdev/dev-commands/821dfa88ca70e9caf3cad958/web.log`. Preview origin `https://8328-i3x4vei34iik92bjsyflq-9d54dcda.us3.manus.computer` (NUNCA pegar links de Preview en el chat).

## Verificado en esta sesión
- `npx tsc --noEmit` = **0 errores** (src + tests). `pnpm build` OK: css 38 kB, game.js 528 kB, index.js 4.67 MB; `check-size` → js 1.79 MB + fonts 1.00 MB = **transfer 2.80 MB**.
- **`npx vitest run` = 248 tests verdes en 9 ficheros**: rules 50, dungeon 29, save 24, i18n 17, tuning 44, ui 50 (jsdom), input 16, loop 9, preview.test.mjs 9.

## Correcciones de esta sesión (verificadas en capturas)
1. **Fundido invertido** en `src/ui/ui.ts` (`opacity = 1 - transition`): al terminar el fundido la pantalla se quedaba **negra**. Convención única: `transition` 1 = tapado, 0 = despejado.
2. **Fundido por tiempo**: `Game.step(dt)` hace `fade ± dt*2.6` (antes 0.05 por `pushHud` a 10 Hz → segundos con FPS bajo). Sacado de `pushHud`.
3. **Cámara fuera de la escena** → no se dibujaba el viewmodel de la espada: `scene.add(player.camera)` + `toneMappingExposure = 1.18` en el constructor de `Game`.
4. **Iluminación**: ambient `#2b3240` 0.95 (low 1.25), hemi 0.65 (low 0.85), shaft 0.95, farol `#ffcb96` **7.5 @ 11.5 m decay 1.7**, antorchas `props.torch` 12.5. Las salas se leen.
5. **Viewmodel**: `swordPivot.scale 0.42`, reposo pos `(0.30,-0.40,-0.50)` rot `(-0.45,0.40,-0.55)` (la espada de 1,1 m tapaba media pantalla).
6. **Slime blanco**: las mallas de su GLB se tiñen en `enemies.ts` (color+emissive `#5fd68c`, 0.42, roughness 0.3, opacity 0.88) → masa verde translúcida.
7. **Clave `boss.down`** añadida a `src/i18n/es.json` (ahora 113 claves); `tests/i18n.test.ts` con `FALTA_CONOCIDA: string[] = []` y assert positivo.
8. **Volúmenes**: `UI.emitVolumes` mandaba 0..100 y `parseSave` lo recortaba a 1. Nuevo `UI.volume()` → `clamp(range/100,0,1)`; tests de UI actualizados (0.2/0.85, 0.25/0.2).
9. **Tarjeta de derrota en 0**: `UI.set()` usaba el primer nodo y victoria/derrota comparten `data-sum-*`; ahora escribe en **todos** los nodos (`qa`). Test actualizado ('9' y '4').
10. **Avisos tapando modales**: `UI.setScreen` llama `clearToasts()` cuando la pantalla no es `playing`.
11. **`formatClock`** → `mm:ss` con minutos acolchados y `NaN/Infinity → '00:00'`.
12. **Cristales**: `CRYSTALS_PER_PUZZLE = 3` en `rules.ts`, compartido por `puzzles.ts` (`NEED`) y `pickup(s,'crystal')`; `game.collect` ya no suma a mano con el tope de fragmentos.
13. **`Game.entryPoint`** público (se rellena en `enterRoom`): el smoke reencuadra las capturas con el `spawn` real de la sala.
14. **HALLAZGO CLAVE**: `scripts/smoke.mjs` lanzaba `vite preview` **sin** `--config scripts/manus-game-assets/vite.config.mjs`, así que `/manus-storage/` devolvía el HTML del SPA (200 text/html) y **los 11 GLB caían en silencio a las mallas procedurales**. Corregido: el smoke usa el config de assets (igual que `pnpm preview`), espera a que `#boot` se oculte (la carga real son ~12 MB), límite 300 s y **exige** `player.hasRealSword` + `skinned>0`. En dev (puerto 3000) siempre fue correcto (`espada:true`, GLB `model/gltf-binary` 200).
15. `tests/input.test.ts` y `tests/loop.test.ts` (del starter) petaban (`target.addEventListener is not a function`) porque `Input` engancha `contextmenu` en el lienzo: los stubs de canvas ahora registran en el mismo mapa de listeners.
16. Seguen en verde las correcciones previas: `physics.step(dt)` en `Game.step`, `raycaster.camera` en `updateAim`, recorte de fragmentos en `rules.onKill`, imports de `SkeletonUtils`/`BufferGeometryUtils`, `main.ts`/`index.html` reescritos.

## Notas de herramienta
- `manus-tools/generate_image`: `{brief, model, images:[{path absoluto, prompt en inglés, aspect_ratio, transparent_background}]}`; PNG/JPG; plan FREE → `quality:"medium"`, `model:"default"` para ilustración.
- Plan FREE: sin upscale/variation de vídeo; vídeo = MiniMax H3 720p 5 s (no hace falta aquí).

## Pendiente (siguiente paso inmediato)
1. Relanzar `node scripts/smoke.mjs` con los GLB reales y revisar `shots/01..08` + `05b-enemigos.png`: héroe/esqueleto/guardián anclados al suelo y animados; ajustar `MODEL_FACING`/`footOffset`/altura si flotán o se hunden.
2. **Favicon propio** (hoy `public/favicon.svg` es la moneda dorada genérica del starter) + **OG 1200×630** con «CHIRUZ» legible → `game-sharing.json` (`schemaVersion:2`, title/description/defaultCaptions/assets) → `webdev.config POST game/sharing/prepare` → rebuild y verificar `dist/`.
3. **Borrar** antes del commit: `tmp-dbg-{move,aim,render,puzzle}.mjs` y `tmp-probe-{view,enemies,white,white2,ray,sword,espada,boot,preview}.mjs`. (`shots/`, `dist/`, `/assets/models/*.glb` ya están en `.gitignore`.)
4. Checkpoint: `git add -A` (incluye borrados del starter: `src/game/{camera,collectibles,drones}.ts`, `src/i18n/{en,zh-CN}.json`, `tests/{game-tutorial,level}.test.ts`; cambios en `.gitignore`, `assets.lock.json`, `package.json`, `pnpm-lock.yaml`) → commit con atribución Manus → `git fetch origin main` → integrar → `git push origin main` (auto_publish OFF: NO publicar salvo pedido). Confirmar SHA en la tarjeta de versión.
5. Respuesta al usuario en español: primera persona ✓, salas que cambian ✓, 6 puzles ✓, 4 enemigos ✓, animaciones ✓, online (login Manus + clasificación por tiempo) ✓; explicar Preview (puerto 3000) y que las partidas «Continuar»/sin sesión salen como *no clasificadas*.

## Reglas duras
Simulación solo en `step` (60 Hz); visualeo en `render` con `alpha`; no tocar `scripts/__manus__/`, `scripts/manus-tuning/`, `vite.config.ts`, `assets.lock.json`, `scripts/manus-game-assets/*`, `server/` (salvo migraciones); rutas reservadas `/manus-storage/`, `/__manus__/`, `/favicon.ico`, `/robots.txt`, `/sitemap.xml`; Cloud Preview es iframe cross-site (nunca `X-Frame-Options DENY/SAMEORIGIN`, URLs relativas); texto del juego 100 % español; anclar modelos animados a la raíz lógica (conservar Y de hips, fijar X/Z al reposo, solo girar yaw).

## Cierre de esta sesión (añadido al final)
- **Smoke en VERDE con GLB reales**: `modelos GLB — espada sí · mallas esqueléticas 1`, `anduvo 3,4 m · pico del salto 0,95 m · tajo [ready,windup,active,recovery] · esquiva 1,9 m`, salas `1.0→1.1→1.2→1.3→1.4→2.2`, escapada `00:28` con 2 estrellas, clasificación y móvil OK, cero errores de consola.
- El paso 2 del smoke estaba mal escrito, no el juego: medía con **W suelta de más** (CHIRUZ seguía andando y cruzaba el rastrillo, lo que reiniciaba la posición) y muestreaba desde Node (la latencia de ida y vuelta se comía el pico del salto, que dura ~0,4 s). Solución: soltar W antes de medir y **registrar dentro del bucle** (`player.step` parcheado apunta pico de `feet`, fases del tajo y desplazamiento de la esquiva). Ojo: `KeyF` = tajo, `KeyQ` = esquiva.
- Luces y modelos: farol `8.6 @ 14,5 m decay 1,6` (antes 7.5/11.5) para salas de hasta 17 m; halo de disolución rebajado de 2,2 a ~1,4 unidades (era una bola blanca tapando la sala); espada GLB teñida a acero (`#aab8c9`, metalness 0.82, roughness 0.26, emisivo tenue) y girada `(-0.24, 0.95, -0.16)` para que se lea como espada.
- **Sala de entrada**: `world.solved` es `enemies.alive() === 0` cuando no hay puzle, así que el rastrillo de `1.0` se abre enseguida. Es intencionado (sala de aprendizaje); la escapada sigue exigiendo los 3 fragmentos.
- **Compartición lista**: `game-sharing.json` (schemaVersion 2, título/descripción/captions en español) + `assets/share/og.png` (1200×630, con «CHIRUZ» rotulado) y `assets/share/favicon.png` (128×128, probado a 32×32). `webdev.config POST game/sharing/prepare` instaló `scripts/manus-game-sharing/build.mjs` en el build; origen publicado `https://chiruz-knbccrzu.manus.game`. `dist/index.html` ya lleva `rel=icon` al PNG con hash, `og:image`/`twitter:image` con tamaño, tipo y alt.
- Favicon vectorial propio en `public/favicon.svg` (rastrillo + fragmento de llave dorado), sustituyendo la moneda genérica del starter.
- Sondas temporales borradas (`tmp-dbg-*.mjs`, `tmp-probe-*.mjs`). Estado: `tsc` 0 errores, 248 tests verdes, `pnpm build` OK con sharing.

## Easter egg de la primera sala
- Se añadió `src/game/easterEgg.ts`, aislado de enemigos, vida, puzles, botín, cronómetro y clasificación.
- En nivel 1, sala 0 aparece un huevo raycasteable (`egg:0`) con collider estático. Al pulsar E se oculta, aparece el personaje y emite un único evento narrativo.
- El diálogo español exacto es `No se queden calvo como yo`, mostrado mediante toast HUD; `scripts/smoke.mjs` comprueba huevo, personaje visible, caminata y texto.
- El modelo original se conserva en `assets/models/chiruz-secret.glb`; el modelo bípeda riggeado y sincronizado es `assets/models/chiruz-secret-rigged.glb` (asset lock `a6d7e2b63db1654b0eccf45836ca9a27f84749a1fc292614b49c8e73078b2a10`).
- La evaluación de rigging confirmó `riggable=true`, `biped`. La generación externa de clips `idle`/`walk` no se ejecutó por saldo insuficiente (52 créditos requeridos, 21 disponibles, sin cobro); mientras tanto el personaje usa el rig, avance en sitio y una pose procedural de brazos/piernas cuando el GLB no trae clips.
- El diálogo textual fue retirado. `public/audio/chiruz-secret-dialogue.ogg` contiene la grabación original proporcionada por el usuario, reproducida por el bus de efectos al activar el huevo; el smoke comprueba que el buffer está cargado y que no aparece texto de diálogo.
