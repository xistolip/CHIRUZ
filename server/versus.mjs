import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'

export const VERSUS_BUILD = 'chiruz-versus-v1'
const ROOM_LIMIT = 100
const MAX_CONNECTIONS = 400
const RECONNECT_GRACE_MS = 60_000
const ROUND_WINS = 3
const ARENA = { width: 20, depth: 14 }
const WEAPON_RULES = {
  espada: { damage: 34, reach: 2.45 },
  hacha: { damage: 50, reach: 2.75 },
  martillo: { damage: 65, reach: 2.25 },
}
const STYLE_TECHNIQUES = {
  limitless: ['azul', 'rojo', 'purpura'],
  shrine: ['desmantelar', 'hendidir', 'santuario'],
}
const TECHNIQUE_RULES = {
  azul: { cooldown: 5200, range: 8, damage: 8 },
  rojo: { cooldown: 6000, range: 4.8, damage: 12 },
  purpura: { cooldown: 10500, range: 9, damage: 32 },
  desmantelar: { cooldown: 4300, range: 7, damage: 18 },
  hendidir: { cooldown: 5700, range: 2.9, damage: 28 },
  santuario: { cooldown: 11200, range: 4.8, damage: 22 },
}
const TECHNIQUES = new Set(Object.keys(TECHNIQUE_RULES))
const ORIGINS = new Set((process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000').split(',').map(value => value.trim()).filter(Boolean))

export function installVersusServer(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 })
  const rooms = new Map()
  const connections = new Set()

  httpServer.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', 'http://localhost')
    if (url.pathname !== '/ws') { socket.destroy(); return }
    const origin = request.headers.origin
    if (origin && ORIGINS.size > 0 && !ORIGINS.has(origin)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return }
    if (connections.size >= MAX_CONNECTIONS) { socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n'); socket.destroy(); return }
    wss.handleUpgrade(request, socket, head, client => {
      connections.add(client)
      wss.emit('connection', client, request)
    })
  })

  wss.on('connection', socket => {
    const connection = { socket, room: null, seat: null, hello: false, lastPoseAt: 0, actionAt: 0, alive: true }
    socket.on('message', raw => receive(connection, raw))
    socket.on('close', () => disconnect(connection))
    socket.on('error', () => disconnect(connection))
  })

  const interval = setInterval(() => {
    const now = Date.now()
    for (const room of rooms.values()) tickRoom(room, now)
    for (const [code, room] of rooms) {
      const emptyFor = now - room.lastActiveAt
      if (room.seats.every(seat => !seat.connection) && emptyFor > RECONNECT_GRACE_MS) rooms.delete(code)
    }
  }, 50)
  interval.unref?.()

  return {
    rooms,
    close() { clearInterval(interval); wss.close() },
  }

  function receive(connection, raw) {
    if (typeof raw.toString !== 'function' || raw.length > 16 * 1024) return fail(connection, 'mensaje_grande', 'Mensaje demasiado grande.')
    let message
    try { message = JSON.parse(raw.toString()) } catch { return fail(connection, 'mensaje_invalido', 'Mensaje no válido.') }
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return fail(connection, 'mensaje_invalido', 'Mensaje no válido.')
    if (message.type === 'hello') return hello(connection, message)
    if (!connection.hello) return fail(connection, 'sin_saludo', 'Primero debe comenzar el protocolo.')
    if (message.type === 'room.create') return createRoom(connection)
    if (message.type === 'room.join') return joinRoom(connection, message)
    if (message.type === 'room.resume') return resumeRoom(connection, message)
    if (message.type === 'pose') return pose(connection, message)
    if (message.type === 'action') return action(connection, message)
    if (message.type === 'ping') return send(connection, { type: 'pong', sentAt: Number.isFinite(message.sentAt) ? message.sentAt : 0, serverNow: Date.now() })
    if (message.type === 'leave') return leave(connection)
    fail(connection, 'tipo_desconocido', 'Tipo de mensaje desconocido.')
  }

  function hello(connection, message) {
    if (connection.hello) return
    if (message.build !== VERSUS_BUILD) return close(connection, 4002, 'build incompatible')
    connection.hello = true
    send(connection, { type: 'welcome', build: VERSUS_BUILD, room: null, seat: null, resumeToken: null, rules: { arena: ARENA, roundWins: ROUND_WINS, reconnectGraceMs: RECONNECT_GRACE_MS, weaponDamage: Object.fromEntries(Object.entries(WEAPON_RULES).map(([key, value]) => [key, value.damage])) } })
  }

  function createRoom(connection) {
    if (connection.room) return fail(connection, 'ya_en_sala', 'Ya estás en una sala.')
    if (rooms.size >= ROOM_LIMIT) return fail(connection, 'salas_llenas', 'No hay espacio para otra sala.')
    let code
    do { code = randomCode() } while (rooms.has(code))
    const room = makeRoom(code)
    rooms.set(code, room)
    assign(room, connection, 0)
  }

  function joinRoom(connection, message) {
    if (connection.room) return fail(connection, 'ya_en_sala', 'Ya estás en una sala.')
    const code = typeof message.room === 'string' ? message.room.trim().toUpperCase() : ''
    const room = rooms.get(code)
    if (!room) return fail(connection, 'sala_no_existe', 'La sala no existe o ya expiró.')
    if (room.seats.some(seat => seat.connection === connection)) return
    const seat = room.seats.findIndex(value => !value.connection)
    if (seat < 0) return fail(connection, 'sala_llena', 'La sala ya tiene dos luchadores.')
    assign(room, connection, seat)
  }

  function resumeRoom(connection, message) {
    const code = typeof message.room === 'string' ? message.room.toUpperCase() : ''
    const token = typeof message.resumeToken === 'string' ? message.resumeToken : ''
    const now = Date.now()
    const room = rooms.get(code)
    const seat = room?.seats.findIndex(value => value.resumeToken === token && !value.connection && value.disconnectedAt > 0 && now - value.disconnectedAt <= RECONNECT_GRACE_MS)
    if (!room || seat === undefined || seat < 0) return fail(connection, 'reconexion_expirada', 'La reconexión expiró; vuelve a unirte a una sala.')
    assign(room, connection, seat)
  }

  function assign(room, connection, seatIndex) {
    const seat = room.seats[seatIndex]
    if (seat.connection && seat.connection !== connection) return fail(connection, 'puesto_ocupado', 'Ese puesto está ocupado.')
    seat.connection = connection
    seat.disconnectedAt = 0
    seat.lastPoseAt = Date.now()
    connection.room = room
    connection.seat = seatIndex
    connection.lastPoseAt = seat.lastPoseAt
    room.lastActiveAt = Date.now()
    send(connection, { type: 'room', room: room.code, seat: seatIndex })
    send(connection, { type: 'welcome', build: VERSUS_BUILD, room: room.code, seat: seatIndex, resumeToken: seat.resumeToken, rules: { arena: ARENA, roundWins: ROUND_WINS, reconnectGraceMs: RECONNECT_GRACE_MS, weaponDamage: Object.fromEntries(Object.entries(WEAPON_RULES).map(([key, value]) => [key, value.damage])) } })
    broadcast(room, true)
    maybeStart(room)
  }

  function pose(connection, message) {
    const seat = member(connection)
    if (!seat || !validRate(connection, 30)) return
    if (![message.seq, message.x, message.y, message.z, message.yaw, message.sentAt].every(Number.isFinite)) return fail(connection, 'pose_invalida', 'Posición no válida.')
    if (message.seq <= seat.lastSeq) return
    seat.lastSeq = Math.min(2 ** 31 - 1, Math.floor(message.seq))
    seat.x = clamp(message.x, -9.4, 9.4)
    seat.y = clamp(message.y, 0, 3)
    seat.z = clamp(message.z, -6.4, 6.4)
    seat.yaw = clamp(message.yaw, -Math.PI * 4, Math.PI * 4)
    seat.lastPoseAt = Date.now()
    connection.lastPoseAt = seat.lastPoseAt
    roomOf(connection).lastActiveAt = seat.lastPoseAt
    roomOf(connection).revision += 1
  }

  function action(connection, message) {
    const seat = member(connection)
    const room = roomOf(connection)
    if (!seat || !room || !validRate(connection, 8)) return
    if (!Number.isSafeInteger(message.seq) || message.seq <= seat.lastActionSeq || typeof message.kind !== 'string') return
    seat.lastActionSeq = message.seq
    if (room.phase !== 'live' && message.kind !== 'rematch') return
    if (message.kind === 'attack') return attack(room, connection, seat, message)
    if (message.kind === 'pickup') return pickup(room, seat, message)
    if (message.kind === 'technique') return technique(room, connection, seat, message)
    if (message.kind === 'dodge') { seat.action = 'dodge'; room.event = event(room, { kind: 'swing', source: connection.seat }); room.revision += 1; return }
    if (message.kind === 'rematch' && room.phase === 'match-over') return rematch(room)
  }

  function technique(room, connection, seat, message) {
    const id = typeof message.technique === 'string' ? message.technique : ''
    if (!TECHNIQUES.has(id) || !seat.techniques.includes(id)) return
    const rule = TECHNIQUE_RULES[id]
    const now = Date.now()
    if ((seat.cooldowns[id] || 0) > now) return
    seat.cooldowns[id] = now + rule.cooldown
    seat.action = 'attack'
    const other = room.seats[connection.seat === 0 ? 1 : 0]
    const dx = Number.isFinite(message.dx) ? message.dx : 0
    const dz = Number.isFinite(message.dz) ? message.dz : -1
    const len = Math.hypot(dx, dz) || 1
    const toX = other.x - seat.x
    const toZ = other.z - seat.z
    const distance = Math.hypot(toX, toZ)
    const facing = (toX * (dx / len) + toZ * (dz / len)) / Math.max(distance, 0.001)
    const hits = other.connection && other.alive && distance <= rule.range && (id === 'santuario' || facing >= 0.18)
    if (hits) {
      other.health = Math.max(0, other.health - rule.damage)
      other.action = 'hurt'
      if (id === 'azul') movePlayer(other, seat, 1.35)
      if (id === 'rojo') movePlayer(other, seat, -1.55)
      if (other.health <= 0) finishRound(room, connection.seat)
    }
    room.event = event(room, { kind: 'technique', source: connection.seat, target: hits ? other.seat : undefined, damage: hits ? rule.damage : undefined, technique: id })
    room.revision += 1
  }

  function movePlayer(target, source, amount) {
    const dx = target.x - source.x
    const dz = target.z - source.z
    const distance = Math.hypot(dx, dz) || 1
    target.x = clamp(target.x + (dx / distance) * amount, -9.4, 9.4)
    target.z = clamp(target.z + (dz / distance) * amount, -6.4, 6.4)
  }

  function attack(room, connection, seat, message) {
    const other = room.seats[connection.seat === 0 ? 1 : 0]
    seat.action = 'attack'
    room.event = event(room, { kind: 'swing', source: connection.seat, weapon: seat.weapon || 'espada' })
    const rule = WEAPON_RULES[seat.weapon || 'espada']
    const dx = Number.isFinite(message.dx) ? message.dx : 0
    const dz = Number.isFinite(message.dz) ? message.dz : -1
    const len = Math.hypot(dx, dz) || 1
    const toX = other.x - seat.x
    const toZ = other.z - seat.z
    const distance = Math.hypot(toX, toZ)
    const facing = (toX * (dx / len) + toZ * (dz / len)) / Math.max(distance, 0.001)
    if (!other.connection || !other.alive || distance > rule.reach || facing < 0.2) { room.revision += 1; return }
    other.health = Math.max(0, other.health - rule.damage)
    other.action = other.health > 0 ? 'hurt' : 'hurt'
    room.event = event(room, { kind: 'hit', source: connection.seat, target: other.seat, damage: rule.damage, weapon: seat.weapon || 'espada' })
    room.revision += 1
    if (other.health <= 0) finishRound(room, connection.seat)
  }

  function pickup(room, seat, message) {
    const weapon = room.weapons.find(value => value.id === message.weaponId && value.active)
    if (!weapon || Math.hypot(weapon.x - seat.x, weapon.z - seat.z) > 1.7) return
    weapon.active = false
    seat.weapon = weapon.kind
    seat.action = 'idle'
    room.event = event(room, { kind: 'pickup', source: seat.seat, weapon: weapon.kind })
    room.revision += 1
  }

  function finishRound(room, winner) {
    if (room.phase !== 'live') return
    room.phase = 'round-over'
    room.phaseEndsAt = Date.now() + 2200
    room.wins[winner] += 1
    room.seats[winner].action = 'victory'
    room.seats[winner === 0 ? 1 : 0].action = 'hurt'
    room.event = event(room, { kind: 'round', winner })
    room.revision += 1
  }

  function maybeStart(room) {
    if (room.phase !== 'waiting' || !room.seats.every(seat => !!seat.connection)) return
    rollLoadouts(room)
    resetRound(room)
    room.phase = 'countdown'
    room.phaseEndsAt = Date.now() + 3200
    room.roulette = { status: 'spinning', endsAt: Date.now() + 1500 }
    room.event = event(room, { kind: 'round', winner: null })
    room.revision += 1
  }

  function resetRound(room) {
    room.seats.forEach((seat, index) => {
      seat.x = index === 0 ? -6.4 : 6.4; seat.y = 0; seat.z = 0; seat.yaw = index === 0 ? -Math.PI / 2 : Math.PI / 2
      seat.health = 100; seat.weapon = null; seat.alive = true; seat.action = 'idle'; seat.lastActionSeq = 0; seat.cooldowns = {}
    })
    room.weapons = makeWeapons()
  }

  function rollLoadouts(room) {
    room.seats.forEach(seat => {
      const style = Math.random() < 0.5 ? 'limitless' : 'shrine'
      seat.style = style
      seat.techniques = [...STYLE_TECHNIQUES[style]]
    })
  }

  function rematch(room) {
    room.wins = [0, 0]
    room.round = 1
    rollLoadouts(room)
    room.phase = 'countdown'
    room.phaseEndsAt = Date.now() + 3200
    room.roulette = { status: 'spinning', endsAt: Date.now() + 1500 }
    resetRound(room)
    room.event = event(room, { kind: 'round', winner: null })
    room.revision += 1
  }

  function tickRoom(room, now) {
    if (room.phase === 'countdown' && room.roulette.status === 'spinning' && room.roulette.endsAt && now >= room.roulette.endsAt) { room.roulette.status = 'settled'; room.roulette.endsAt = null; room.revision += 1 }
    if (room.phase === 'countdown' && room.phaseEndsAt && now >= room.phaseEndsAt) {
      room.phase = 'live'
      room.phaseEndsAt = null
      for (const seat of room.seats) if (seat.connection) seat.lastPoseAt = now
      room.revision += 1
    }
    else if (room.phase === 'round-over' && room.phaseEndsAt && now >= room.phaseEndsAt) {
      if (room.wins[0] >= ROUND_WINS || room.wins[1] >= ROUND_WINS) { room.phase = 'match-over'; room.phaseEndsAt = null; room.event = event(room, { kind: 'match', winner: room.wins[0] > room.wins[1] ? 0 : 1 }); room.revision += 1 }
      else { room.round += 1; resetRound(room); room.phase = 'countdown'; room.phaseEndsAt = now + 2800; room.event = event(room, { kind: 'round', winner: null }); room.revision += 1 }
    }
    for (const seat of room.seats) if (seat.connection && now - seat.lastPoseAt > 3000 && room.phase === 'live') { seat.alive = false; finishRound(room, seat.seat === 0 ? 1 : 0) }
    broadcast(room, false)
  }

  function broadcast(room, force) {
    if (!force && room.lastBroadcast === room.revision && room.phase === 'live') return
    room.lastBroadcast = room.revision
    const state = snapshot(room)
    for (const seat of room.seats) if (seat.connection) send(seat.connection, state)
    room.event = undefined
  }

  function snapshot(room) {
    return { type: 'state', build: VERSUS_BUILD, room: room.code, revision: room.revision, phase: room.phase, phaseEndsAt: room.phaseEndsAt, round: room.round, wins: room.wins, players: room.seats.map(publicSeat), weapons: room.weapons, roulette: room.roulette, event: room.event, serverNow: Date.now() }
  }

  function publicSeat(seat) { const now = Date.now(); return { id: seat.id, seat: seat.seat, x: seat.x, y: seat.y, z: seat.z, yaw: seat.yaw, health: seat.health, maxHealth: 100, weapon: seat.weapon, alive: seat.alive, score: seat.score, action: seat.action, lastSeq: seat.lastSeq, style: seat.style, techniques: seat.techniques, cooldowns: Object.fromEntries(Object.entries(seat.cooldowns).map(([id, until]) => [id, Math.max(0, until - now)])) } }
  function member(connection) { const room = roomOf(connection); return room && connection.seat !== null ? room.seats[connection.seat] : null }
  function roomOf(connection) { return connection.room }
  function leave(connection) { if (!connection.room) return; detach(connection); connection.socket.close(1000, 'leave') }
  function disconnect(connection) { if (!connections.has(connection.socket)) return; connections.delete(connection.socket); detach(connection) }
  function detach(connection) {
    const room = connection.room
    if (!room || connection.seat === null) return
    const seat = room.seats[connection.seat]
    if (seat.connection === connection) { seat.connection = null; seat.disconnectedAt = Date.now(); seat.action = 'idle' }
    connection.room = null; connection.seat = null
    room.lastActiveAt = Date.now()
    if (room.phase === 'live' || room.phase === 'countdown') room.phase = 'waiting'
    room.phaseEndsAt = null
    room.revision += 1
    broadcast(room, true)
  }
  function validRate(connection, maxPerSecond) { const now = Date.now(); const min = 1000 / maxPerSecond; if (connection._lastMessage && now - connection._lastMessage < min) return false; connection._lastMessage = now; return true }
  function send(connection, message) { if (connection?.socket?.readyState === 1) connection.socket.send(JSON.stringify(message)) }
  function fail(connection, code, message) { send(connection, { type: 'error', code, message }) }
  function close(connection, code, reason) { try { connection.socket.close(code, reason) } catch {} }
  function event(room, value) { return { id: ++room.eventId, ...value } }
  function makeRoom(code) { return { code, seats: [makeSeat(0), makeSeat(1)], phase: 'waiting', phaseEndsAt: null, round: 1, wins: [0, 0], weapons: makeWeapons(), roulette: { status: 'settled', endsAt: null }, revision: 0, lastBroadcast: -1, eventId: 0, lastActiveAt: Date.now(), event: undefined } }
  function makeSeat(seat) { return { id: randomBytes(6).toString('hex'), seat, connection: null, resumeToken: randomBytes(24).toString('base64url'), disconnectedAt: 0, lastPoseAt: 0, x: seat === 0 ? -6.4 : 6.4, y: 0, z: 0, yaw: seat === 0 ? -Math.PI / 2 : Math.PI / 2, health: 100, weapon: null, alive: true, action: 'idle', lastSeq: 0, lastActionSeq: 0, score: 0, style: null, techniques: [], cooldowns: {} } }
  function makeWeapons() { return [{ id: 'arma-hacha', kind: 'hacha', x: 0, y: 0.58, z: -3.1, active: true }, { id: 'arma-martillo', kind: 'martillo', x: 0, y: 0.58, z: 3.1, active: true }, { id: 'arma-espada', kind: 'espada', x: 0, y: 0.58, z: 0, active: true }] }
  function randomCode() { return randomBytes(4).toString('hex').slice(0, 6).toUpperCase() }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)) }
}
