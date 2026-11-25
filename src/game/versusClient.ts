import {
  VERSUS_BUILD,
  type VersusClientMessage,
  type VersusRoom,
  type VersusServerMessage,
  type VersusState,
  type VersusWelcome,
} from './versusProtocol'

export type VersusConnectionStatus = 'idle' | 'preparing' | 'unavailable' | 'connecting' | 'connected' | 'reconnecting' | 'error'

type Bootstrap = { enabled?: boolean; build: string; signalingUrl?: string }

type VersusClientEvents = {
  onStatus?: (status: VersusConnectionStatus, detail?: string) => void
  onWelcome?: (message: VersusWelcome) => void
  onRoom?: (message: VersusRoom) => void
  onState?: (state: VersusState) => void
  onError?: (message: string) => void
}

const RESUME_KEY = 'chiruz-versus-resume-v1'

export class VersusClient {
  status: VersusConnectionStatus = 'idle'
  room: string | null = null
  seat: 0 | 1 | null = null
  private socket?: WebSocket
  private endpoint = ''
  private prepared = false
  private closedByUser = false
  private reconnectTimer = 0
  private reconnects = 0
  private actionSeq = 0
  private poseSeq = 0
  private resumeToken: string | null = null

  constructor(private readonly events: VersusClientEvents = {}) {}

  async prepare(): Promise<boolean> {
    if (this.prepared) return this.endpoint !== ''
    this.status = 'preparing'
    this.events.onStatus?.(this.status)
    try {
      const response = await fetch('/multiplayer/bootstrap.json', { cache: 'no-store' })
      if (!response.ok) throw new Error(`bootstrap ${response.status}`)
      const config = (await response.json()) as Bootstrap
      if (config.build !== VERSUS_BUILD) throw new Error('build incompatible')
      const devEndpoint = (globalThis as { __CHIRUZ_VERSUS_ENDPOINT__?: unknown }).__CHIRUZ_VERSUS_ENDPOINT__
      this.endpoint = typeof devEndpoint === 'string' ? devEndpoint : config.enabled === false ? '' : (config.signalingUrl ?? '')
      this.prepared = true
    } catch {
      this.endpoint = ''
      this.prepared = true
    }
    if (!this.endpoint) {
      this.status = 'unavailable'
      this.events.onStatus?.(this.status, 'host-pending')
      return false
    }
    return true
  }

  async connect(): Promise<boolean> {
    if (!(await this.prepare())) return false
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) return true
    this.closedByUser = false
    this.status = this.reconnects > 0 ? 'reconnecting' : 'connecting'
    this.events.onStatus?.(this.status)
    return await new Promise<boolean>(resolve => {
      const socket = new WebSocket(this.endpoint)
      this.socket = socket
      let settled = false
      const finish = (value: boolean): void => { if (!settled) { settled = true; resolve(value) } }
      socket.addEventListener('open', () => {
        this.status = 'connected'
        this.reconnects = 0
        this.events.onStatus?.(this.status)
        this.send({ type: 'hello', build: VERSUS_BUILD })
        const resume = this.readResume()
        if (resume && this.room) this.send({ type: 'room.resume', room: this.room, resumeToken: resume })
        finish(true)
      }, { once: true })
      socket.addEventListener('message', event => this.receive(event.data))
      socket.addEventListener('error', () => {
        this.status = 'error'
        this.events.onStatus?.(this.status, 'socket-error')
        finish(false)
      })
      socket.addEventListener('close', () => {
        if (this.socket === socket) this.socket = undefined
        if (!this.closedByUser && this.room && this.reconnects < 6) this.scheduleReconnect()
        else if (!this.closedByUser) {
          this.status = 'unavailable'
          this.events.onStatus?.(this.status, 'connection-closed')
        }
        finish(false)
      })
    })
  }

  async createRoom(): Promise<void> {
    if (await this.connect()) this.send({ type: 'room.create' })
  }

  async joinRoom(room: string): Promise<void> {
    const code = room.trim().toUpperCase()
    if (!/^[A-Z0-9]{5,8}$/.test(code)) {
      this.events.onError?.('El código de sala debe tener entre 5 y 8 letras o números.')
      return
    }
    if (await this.connect()) this.send({ type: 'room.join', room: code })
  }

  sendPose(pose: { x: number; y: number; z: number; yaw: number; sentAt: number }): void {
    this.send({ type: 'pose', seq: ++this.poseSeq, ...pose })
  }

  sendAction(action: Omit<Extract<VersusClientMessage, { type: 'action' }>, 'type' | 'seq'>): void {
    this.send({ type: 'action', seq: ++this.actionSeq, ...action })
  }

  leave(): void {
    this.closedByUser = true
    window.clearTimeout(this.reconnectTimer)
    this.room = null
    this.seat = null
    this.reconnects = 0
    this.socket?.close(1000, 'leave')
    this.socket = undefined
    this.events.onStatus?.('idle')
  }

  private send(message: VersusClientMessage): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return
    this.socket.send(JSON.stringify(message))
  }

  private receive(raw: unknown): void {
    if (typeof raw !== 'string' || raw.length > 32_000) return
    let message: VersusServerMessage
    try { message = JSON.parse(raw) as VersusServerMessage } catch { return }
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return
    if (message.type === 'welcome') {
      if (message.build !== VERSUS_BUILD) {
        this.events.onError?.('La versión del modo Versus no coincide con el servidor.')
        return
      }
      this.seat = message.seat
      if (message.resumeToken) {
        this.resumeToken = message.resumeToken
        this.writeResume(message.resumeToken)
      }
      this.events.onWelcome?.(message)
    } else if (message.type === 'room') {
      this.room = message.room
      this.seat = message.seat
      this.events.onRoom?.(message)
    } else if (message.type === 'state') {
      if (message.build !== VERSUS_BUILD || message.revision < 0) return
      this.room = message.room
      this.events.onState?.(message)
    } else if (message.type === 'error') {
      this.events.onError?.(message.message)
    }
  }

  private scheduleReconnect(): void {
    this.reconnects += 1
    this.status = 'reconnecting'
    this.events.onStatus?.(this.status)
    window.clearTimeout(this.reconnectTimer)
    this.reconnectTimer = window.setTimeout(() => { void this.connect() }, Math.min(8000, 700 * this.reconnects))
  }

  private readResume(): string | null {
    try { return this.resumeToken ?? sessionStorage.getItem(RESUME_KEY) } catch { return this.resumeToken }
  }

  private writeResume(token: string): void {
    try { sessionStorage.setItem(RESUME_KEY, token) } catch { /* el navegador puede bloquear el storage */ }
  }
}
