// Prueba de humo end-to-end de CHIRUZ: Escape de la Mazmorra.
// Requiere el bundle ya construido (`pnpm build` -> dist/). Sirve dist/, abre el juego en Chromium
// sin cabeza, juega unos segundos, recorre los menús, cruza puertas de sala y llega a la victoria.
// Falla ante cualquier error de consola y deja capturas en ./shots/.
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium } from 'playwright'

const port = 4300 + Math.floor(Math.random() * 500)
const url = `http://127.0.0.1:${port}/`
const out = process.env.SHOTS_DIR ?? 'shots'
mkdirSync(out, { recursive: true })

// Se usa el config de assets (igual que `pnpm preview`): sin él la ruta /manus-storage/ no existe
// y el juego cargaría los modelos de reserva en vez de los GLB generados.
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--config', 'scripts/manus-game-assets/vite.config.mjs', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore', detached: false })
let browser
// Ahora la prueba también descarga los 12 MB de GLB, así que el límite sube a 5 minutos.
const guard = setTimeout(() => fail('timed out'), 300_000)

function cleanup() {
  clearTimeout(guard)
  try { server.kill('SIGTERM') } catch {}
}
async function fail(msg) {
  console.error(`smoke: FAIL — ${msg}`)
  await browser?.close().catch(() => {})
  cleanup()
  process.exit(1)
}
async function waitForServer() {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error('el servidor de preview no arrancó')
}

/** Lee el estado a través del gancho `window.__game` (solo lectura; nada de trampas visuales). */
const readState = page => page.evaluate(() => {
  const g = window.__game?.game
  if (!g) throw new Error('falta el gancho window.__game')
  const p = g.player.position
  return {
    screen: g.screen,
    run: { level: g.run.level, room: g.run.room, rooms: g.run.rooms, fragments: g.run.fragments, needed: g.run.fragmentsNeeded, health: Math.round(g.run.health), elapsed: g.run.elapsed, phase: g.run.phase },
    pos: { x: p.x, y: p.y, z: p.z },
    alive: g.world.alive,
    easterEgg: { present: g.world.easterEggPresent, triggered: g.world.easterEggTriggered, visible: g.world.easterEggVisible, walking: g.world.easterEggWalking, voiceLoaded: Boolean(g['easterEggVoice']) },
    hud: {
      time: document.querySelector('[data-hud-time]')?.textContent?.trim() ?? '',
      objective: document.querySelector('[data-hud-objective]')?.textContent?.trim() ?? '',
      level: document.querySelector('[data-hud-level]')?.textContent?.trim() ?? '',
      fragments: [...document.querySelectorAll('[data-hud-fragment]')].filter(f => f.classList.contains('is-open')).length,
    },
  }
})

/**
 * Cruza la puerta de salida de la sala actual usando las reglas reales: se cumple el objetivo,
 * sube el rastrillo y el jugador aparece al otro lado, donde el paso fijo detecta el cruce.
 */
const crossDoor = page => page.evaluate(() => {
  const g = window.__game.game
  const step = dt => g['step'](dt)
  g.run = { ...g.run, fragments: g.run.fragmentsNeeded }
  g.world.openExit(true)
  for (let i = 0; i < 180 && !g.world['gate']?.ready; i += 1) step(1 / 60)
  const d = g.world.current.d
  g.player.spawn(g.player.position.clone().set(0, 0, -d / 2 - 0.6), Math.PI)
  for (let i = 0; i < 20; i += 1) step(1 / 60)
})

async function openGame(context, errors) {
  const page = await context.newPage()
  page.on('console', m => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => r.status() >= 400 && errors.push(`HTTP ${r.status()} ${r.url()}`))
  await page.goto(url)
  await page.waitForSelector('[data-screen="title"].is-active', { timeout: 40_000 })
  // La pantalla de título existe desde que se monta la UI; lo que de verdad termina es la carga
  // de modelos (12 MB de GLB por sesión), así que se espera a que #boot se oculte.
  await page.waitForFunction(() => {
    const b = document.getElementById('boot')
    return !b || b.hidden === true
  }, { timeout: 90_000 })
  await page.evaluate(async () => {
    await document.fonts.ready
    if (![...document.fonts].some(f => f.family.replaceAll(/["']/g, '') === 'ManusCC0' && f.status === 'loaded')) {
      throw new Error('la tipografía del juego no cargó')
    }
    for (const selector of ['.logo-text', '.tagline']) {
      const el = document.querySelector(selector)
      if (!el) throw new Error(`falta ${selector} en la pantalla de título`)
      const family = getComputedStyle(el).fontFamily.replaceAll('"', '')
      if (!family.startsWith('ManusCC0')) throw new Error(`tipografía inesperada en ${selector}: ${family}`)
    }
    if (document.documentElement.lang !== 'es') throw new Error(`idioma esperado «es», obtenido ${document.documentElement.lang}`)
    const boot = document.getElementById('boot')
    if (boot && !boot.hidden) throw new Error('la pantalla de carga no se ocultó al terminar')
  })
  await page.waitForTimeout(700)
  return page
}

try {
  await waitForServer()
  const args = ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
  browser = await chromium.launch({ args }).catch(() => chromium.launch({ args, channel: 'chrome' }))
  const errors = []

  // ── 1. Pantalla de título ────────────────────────────────────────────────────
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'es-ES' })
  const page = await openGame(ctx, errors)
  const title = await page.evaluate(() => ({
    name: document.querySelector('.logo-text')?.textContent?.trim(),
    tagline: document.querySelector('.tagline')?.textContent?.trim(),
    play: Boolean(document.querySelector('[data-action="play"]')),
    board: document.querySelector('[data-action="leaderboard"]')?.textContent?.trim(),
    sign: Boolean(document.querySelector('[data-action="signin"]')),
  }))
  if (title.name !== 'CHIRUZ') throw new Error(`título incorrecto: «${title.name}»`)
  if (!title.tagline || title.tagline.length < 8) throw new Error('falta la bajada del título')
  if (!title.play || !title.board || !title.sign) throw new Error('faltan botones del menú principal')
  await page.screenshot({ path: `${out}/01-titulo.png` })

  // ── 2. Jugar, andar, saltar y atacar ─────────────────────────────────────────
  await page.click('[data-action="play"]')
  await page.waitForSelector('[data-screen="playing"].is-active', { timeout: 10_000 })
  const before = await readState(page)
  if (before.screen !== 'playing') throw new Error(`se esperaba «playing», obtained ${before.screen}`)
  if (before.run.level !== 1 || before.run.rooms < 3 || before.run.needed !== 3) throw new Error(`plan inicial incorrecto: ${JSON.stringify(before.run)}`)
  if (!before.hud.time || !before.hud.objective || !before.hud.level) throw new Error(`HUD sin reloj/objetivo/nivel: ${JSON.stringify(before.hud)}`)
  // Los modelos generados tienen que venir de /manus-storage/: si el servidor no monta esa ruta
  // (falta el config de assets) el juego carga las mallas de reserva y pasa sin avisar.
  const models = await page.evaluate(() => {
    const g = window.__game.game
    let skinned = 0
    let mesh = 0
    g.scene.traverse(o => { if (o.isMesh) mesh += 1; if (o.isSkinnedMesh) skinned += 1 })
    return { espada: g.player.hasRealSword, skinned, mesh }
  })
  if (!models.espada) throw new Error('la espada GLB no se cargó: /manus-storage/ no está sirviendo los modelos')
  if (models.skinned < 1) throw new Error(`ningún modelo esquelético en escena (mallas: ${models.mesh})`)
  console.log(`smoke: modelos GLB — espada ${models.espada ? 'sí' : 'no'} · mallas esqueléticas ${models.skinned} · mallas totales ${models.mesh}`)

  // Huevo de la primera sala: se apunta con la cámara y se pulsa E mediante el flujo real de
  // Player.updateAim/handlePlayerEvents, no llamando directamente a world.interact.
  await page.evaluate(() => {
    const g = window.__game.game
    const egg = g.world.easterEggPosition
    if (!egg) throw new Error('no hay huevo en la primera sala')
    const at = egg.clone()
    at.z += 1.35
    const dx = egg.x - at.x
    const dz = egg.z - at.z
    g.player.spawn(at, Math.atan2(-dx, -dz))
    g.player.pitch = -0.3
    g.player.setAimParts(g.world.aimParts())
    for (let i = 0; i < 4; i += 1) g['step'](1 / 60)
  })
  await page.keyboard.press('KeyE')
  await page.waitForTimeout(280)
  const secret = await readState(page)
  const dialogue = await page.locator('[data-toasts] .toast').allTextContents()
  if (!secret.easterEgg.triggered || !secret.easterEgg.visible || !secret.easterEgg.walking || !secret.easterEgg.voiceLoaded) {
    throw new Error(`el huevo no activó la caminata: ${JSON.stringify(secret.easterEgg)}`)
  }
  if (dialogue.some(text => text.includes('calvo') || text.includes('champú'))) {
    throw new Error(`el diálogo sigue apareciendo como texto: ${JSON.stringify(dialogue)}`)
  }
  console.log(`smoke: easter egg visible y caminando · voz original cargada · sin diálogo textual`)
  await page.screenshot({ path: `${out}/02b-easter-egg.png` })

  // IMPORTANTE: se mide desde dentro del bucle del juego. Muestrear con idas y venidas al navegador
  // perdía el pico del salto (volar dura ~0,4 s y la latencia de CDP come más que eso), y si W se
  // queda pulsada durante la ventana CHIRUZ sigue andando, cruza el rastrillo y cambia de sala.
  await page.evaluate(() => {
    const g = window.__game.game
    const rec = { peak: 0, phases: [], dashed: false, dashPeak: 0, from: null }
    window.__rec = rec
    const proto = Object.getPrototypeOf(g.player)
    const orig = proto.step
    proto.step = function patched(dt) {
      const r = orig.call(this, dt)
      rec.peak = Math.max(rec.peak, this.feet)
      if (!rec.phases.includes(this.phase)) rec.phases.push(this.phase)
      if (r && r.dashed) { rec.dashed = true; rec.from = { x: this.position.x, z: this.position.z } }
      if (rec.from) {
        rec.dashPeak = Math.max(rec.dashPeak, Math.hypot(this.position.x - rec.from.x, this.position.z - rec.from.z))
        if (!this.dashing) rec.from = null
      }
      return r
    }
  })
  await page.keyboard.down('KeyW')
  await page.waitForTimeout(900)
  const walking = await readState(page)
  const moved = Math.hypot(walking.pos.x - before.pos.x, walking.pos.z - before.pos.z)
  if (moved < 1.0) throw new Error(`CHIRUZ apenas se movió (${moved.toFixed(2)} m)`)
  await page.keyboard.up('KeyW')
  await page.waitForTimeout(450)
  if ((await readState(page)).screen !== 'playing') throw new Error('andar sin más terminó la partida')

  // Salto (Espacio mantenida = arco completo), tajo (KeyF) y esquiva (KeyQ).
  await page.keyboard.down('Space')
  await page.waitForTimeout(700)
  await page.keyboard.up('Space')
  await page.waitForTimeout(400)
  await page.keyboard.press('KeyF')
  await page.waitForTimeout(700)
  await page.keyboard.press('KeyQ')
  await page.waitForTimeout(700)
  const rec = await page.evaluate(() => window.__rec)
  if (rec.peak < 0.5) throw new Error(`el salto apenas despegó a CHIRUZ (${rec.peak.toFixed(2)} m)`)
  if (rec.phases.length < 2 || rec.phases.every(p => p === 'ready')) {
    throw new Error(`el tajo no arrancó la animación de ataque (fases vistas: ${rec.phases.join(',') || 'ninguna'})`)
  }
  if (!rec.dashed || rec.dashPeak < 1.0) {
    throw new Error(`la esquiva (${rec.dashed ? 'activada' : 'NO activada'}) apenas desplazó a CHIRUZ (${rec.dashPeak.toFixed(2)} m)`)
  }
  const after = await readState(page)
  if (!(after.run.elapsed > before.run.elapsed)) throw new Error('el cronómetro no avanza')
  console.log(`smoke: anduvo ${moved.toFixed(1)} m · pico del salto ${rec.peak.toFixed(2)} m · tajo [${rec.phases.join(',')}] · esquiva ${rec.dashPeak.toFixed(1)} m`)
  console.log(`smoke: ${after.run.elapsed.toFixed(1)} s de partida · vida ${after.run.health} · enemigos vivos ${after.alive}`)

  // Encuadre reproducible de la captura: se vuelve al punto de aparición de la sala (el mismo
  // `spawn` que usa el juego) y se mira de frente, de modo que la foto enseñe la cámara entera
  // en vez de un primer plano del muro. No se toca ninguna regla de jugabilidad.
  await page.evaluate(() => {
    const g = window.__game.game
    g.player.spawn(g.entryPoint, 0)
    g.player.pitch = -0.04
  })
  await page.waitForTimeout(450)
  await page.screenshot({ path: `${out}/02-juego.png` })

  // ── 3. Pausa, ajustes, reanudar ──────────────────────────────────────────────
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-screen="paused"].is-active', { timeout: 5_000 })
  await page.screenshot({ path: `${out}/03-pausa.png` })
  await page.click('[data-screen="paused"] [data-action="settings"]')
  await page.waitForSelector('[data-panel="settings"].is-active', { timeout: 5_000 })
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${out}/04-ajustes.png` })
  await page.click('[data-panel="settings"] [data-action="close-settings"]')
  await page.click('[data-screen="paused"] [data-action="resume"]')
  await page.waitForSelector('[data-screen="playing"].is-active', { timeout: 5_000 })
  if ((await readState(page)).screen !== 'playing') throw new Error('«reanudar» no devolvió a la partida')

  // ── 4. Las salas cambian al avanzar ──────────────────────────────────────────
  const visited = []
  let combatShot = false
  for (let i = 0; i < 5; i += 1) {
    const snap = await readState(page)
    visited.push(`${snap.run.level}.${snap.run.room}`)
    await crossDoor(page)
    await page.waitForTimeout(160)
  }
  await page.screenshot({ path: `${out}/05-sala-nueva.png` })
  // Foto con enemigos en pantalla: se siguen cruzando salas (máx. 12) hasta poblar una arena.
  for (let i = 0; i < 12 && !combatShot; i += 1) {
    await crossDoor(page)
    await page.waitForTimeout(160)
    if ((await readState(page)).alive > 0) {
      await page.waitForTimeout(900)
      await page.evaluate(() => {
        const g = window.__game.game
        g.player.spawn(g.entryPoint, 0)
        g.player.pitch = -0.02
      })
      await page.screenshot({ path: `${out}/05b-enemigos.png` })
      combatShot = true
    }
  }
  console.log(`smoke: sala de combate capturada: ${combatShot}`)
  const advanced = await readState(page)
  const trail = [...visited, `${advanced.run.level}.${advanced.run.room}`]
  if (new Set(trail).size < 4) throw new Error(`cruzar puertas no cambió de sala: ${trail.join(' → ')}`)
  if (advanced.screen !== 'playing') throw new Error(`tras avanzar salas la pantalla es ${advanced.screen}`)
  console.log(`smoke: recorrido de salas ${trail.join(' → ')}`)

  // ── 5. Escapada completa hasta la victoria ────────────────────────────────────
  await page.evaluate(async () => {
    const g = window.__game.game
    g.run = { ...g.run, fragments: g.run.fragmentsNeeded }
    for (let i = 0; i < 200 && g.screen === 'playing'; i += 1) g['crossDoor']()
  })
  await page.waitForSelector('[data-screen="won"].is-active', { timeout: 25_000 })
  await page.waitForTimeout(1200)
  const won = await readState(page)
  if (won.run.phase !== 'won') throw new Error(`se esperaba partida ganada, fase ${won.run.phase}`)
  const summary = await page.evaluate(() => ({
    time: document.querySelector('[data-sum-time]')?.textContent?.trim(),
    stars: document.querySelectorAll('[data-sum-star].is-on').length,
    rank: document.querySelector('[data-rank-line]')?.textContent?.trim(),
    again: Boolean(document.querySelector('[data-action="again"]')),
  }))
  if (!/^\d{1,2}:\d{2}$/.test(summary.time ?? '')) throw new Error(`tiempo de escapada mal formado: ${summary.time}`)
  if (!summary.rank) throw new Error('falta la línea del puesto en la pantalla de victoria')
  if (!summary.again) throw new Error('falta el botón de volver a intentarlo')
  await page.screenshot({ path: `${out}/06-victoria.png` })
  console.log(`smoke: escapada en ${summary.time} · estrellas ${summary.stars} · «${summary.rank}»`)

  // ── 6. Clasificación global ───────────────────────────────────────────────────
  await page.evaluate(() => window.__game.game.quitToTitle())
  await page.waitForSelector('[data-screen="title"].is-active', { timeout: 5_000 })
  await page.click('[data-action="leaderboard"]')
  await page.waitForSelector('[data-panel="board"].is-active', { timeout: 5_000 })
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${out}/07-clasificacion.png` })
  await page.click('[data-panel="board"] [data-action="close-board"]')
  await ctx.close()

  // ── 7. Móvil: mandos táctiles ─────────────────────────────────────────────────
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'es-ES' })
  const phonePage = await openGame(phone, errors)
  await phonePage.tap('[data-action="play"]')
  await phonePage.waitForSelector('[data-screen="playing"].is-active', { timeout: 10_000 })
  await phonePage.waitForTimeout(1400)
  const touch = await phonePage.evaluate(() => {
    const layer = document.querySelector('[data-touch-layer]')
    return {
      live: layer?.classList.contains('is-live') ?? false,
      buttons: [...(layer?.querySelectorAll('[data-touch]') ?? [])].map(b => b.dataset.touch),
      htmlTouch: document.documentElement.classList.contains('is-touch'),
    }
  })
  if (!touch.htmlTouch || !touch.buttons.includes('attack') || !touch.buttons.includes('jump')) {
    throw new Error(`mandos táctiles incompletos: ${JSON.stringify(touch)}`)
  }
  await phonePage.screenshot({ path: `${out}/08-movil.png` })
  await phone.close()

  if (errors.length) throw new Error(`errores de consola:\n  ${errors.join('\n  ')}`)
  await browser.close()
  cleanup()
  console.log(`smoke: OK — capturas en ${out}/`)
} catch (err) {
  await fail(err?.message ?? String(err))
}
