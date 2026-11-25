/**
 * Web Audio mixer with music and SFX buses. Browsers only allow audio after a user gesture, so
 * call `unlock()` from the first click/key press (the title screen does this).
 *
 * The starter ships no audio files: SFX are synthesized and the music is a generative ambient
 * pad. To use recorded assets, `load(url)` an AudioBuffer and `playBuffer()` it on either bus.
 */
export type Sfx =
  | 'pickup'
  | 'jump'
  | 'land'
  | 'hurt'
  | 'ui'
  | 'win'
  | 'lose'
  | 'dash'
  /** Nuevas capas de la mazmorra. */
  | 'swing'
  | 'hit'
  | 'die'
  | 'growl'
  | 'shoot'
  | 'door'
  | 'solve'
  | 'fragment'
  | 'crystal'
  | 'step'

export type MusicMood = 'dungeon' | 'boss'

export class Audio {
  readonly ctx: AudioContext
  private master: GainNode
  private music: GainNode
  private sfx: GainNode
  private musicTimer = 0
  private musicOn = false
  private mood: MusicMood = 'dungeon'
  private buffers = new Map<string, AudioBuffer>()

  constructor() {
    this.ctx = new AudioContext()
    this.master = this.ctx.createGain()
    this.music = this.ctx.createGain()
    this.sfx = this.ctx.createGain()
    this.music.connect(this.master)
    this.sfx.connect(this.master)
    this.master.connect(this.ctx.destination)
  }

  unlock(): void {
    if (this.ctx.state === 'suspended') void this.ctx.resume()
  }

  /** Volumes in 0..1. */
  setVolumes(music: number, sfx: number, muted = false): void {
    const t = this.ctx.currentTime
    this.music.gain.setTargetAtTime(muted ? 0 : music * 0.55, t, 0.05)
    this.sfx.gain.setTargetAtTime(muted ? 0 : sfx * 0.8, t, 0.05)
  }

  /** Atajo para `main.ts`: aplica los volúmenes guardados sin conocer sus campos uno a uno. */
  fromSave(data: { musicVolume: number; sfxVolume: number; muted: boolean }): void {
    this.setVolumes(data.musicVolume, data.sfxVolume, data.muted)
  }

  async load(url: string): Promise<AudioBuffer> {
    const cached = this.buffers.get(url)
    if (cached) return cached
    const data = await (await fetch(url)).arrayBuffer()
    const buffer = await this.ctx.decodeAudioData(data)
    this.buffers.set(url, buffer)
    return buffer
  }

  playBuffer(buffer: AudioBuffer, bus: 'music' | 'sfx' = 'sfx', loop = false): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource()
    src.buffer = buffer
    src.loop = loop
    src.connect(bus === 'music' ? this.music : this.sfx)
    src.start()
    return src
  }

  /** Reproduce una grabación con una réplica corta y tenue, adecuada para una sala de piedra. */
  playBufferWithEcho(buffer: AudioBuffer, bus: 'music' | 'sfx' = 'sfx'): AudioBufferSourceNode {
    const target = bus === 'music' ? this.music : this.sfx
    const source = this.ctx.createBufferSource()
    const dry = this.ctx.createGain()
    const delay = this.ctx.createDelay(1)
    const feedback = this.ctx.createGain()
    const wet = this.ctx.createGain()
    source.buffer = buffer
    delay.delayTime.value = 0.22
    feedback.gain.value = 0.2
    dry.gain.value = 0.92
    wet.gain.value = 0.16
    source.connect(dry).connect(target)
    source.connect(delay)
    delay.connect(wet).connect(target)
    delay.connect(feedback).connect(delay)
    source.start()
    window.setTimeout(() => {
      source.disconnect()
      dry.disconnect()
      delay.disconnect()
      feedback.disconnect()
      wet.disconnect()
    }, (buffer.duration + 1.1) * 1000)
    return source
  }

  play(name: Sfx): void {
    if (this.ctx.state !== 'running') return
    const t = this.ctx.currentTime
    const tone = (freq: number, end: number, dur: number, type: OscillatorType, vol: number, delay = 0) => {
      const o = this.ctx.createOscillator()
      const g = this.ctx.createGain()
      o.type = type
      o.frequency.setValueAtTime(freq, t + delay)
      o.frequency.exponentialRampToValueAtTime(Math.max(end, 20), t + delay + dur)
      g.gain.setValueAtTime(0.0001, t + delay)
      g.gain.exponentialRampToValueAtTime(vol, t + delay + 0.012)
      g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur)
      o.connect(g).connect(this.sfx)
      o.start(t + delay)
      o.stop(t + delay + dur + 0.05)
    }
    switch (name) {
      case 'pickup': tone(880, 1320, 0.12, 'triangle', 0.35); tone(1320, 1760, 0.16, 'sine', 0.25, 0.06); break
      case 'jump': tone(300, 620, 0.14, 'square', 0.12); break
      case 'land': tone(160, 70, 0.1, 'sine', 0.25); break
      case 'hurt': tone(220, 90, 0.28, 'sawtooth', 0.22); break
      case 'ui': tone(660, 700, 0.06, 'triangle', 0.18); break
      case 'dash': tone(500, 180, 0.18, 'sawtooth', 0.1); break
      case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(f, f * 1.01, 0.3, 'triangle', 0.25, i * 0.11)); break
      case 'lose': [392, 330, 262].forEach((f, i) => tone(f, f * 0.98, 0.38, 'sine', 0.25, i * 0.16)); break
      case 'swing': tone(1400, 320, 0.16, 'sawtooth', 0.09); tone(900, 200, 0.12, 'triangle', 0.05, 0.03); break
      case 'hit': tone(180, 60, 0.14, 'square', 0.3); tone(1200, 300, 0.08, 'sawtooth', 0.12); break
      case 'die': tone(300, 40, 0.5, 'sawtooth', 0.2); [220, 165, 110].forEach((f, i) => tone(f, f * 0.7, 0.32, 'sine', 0.14, 0.08 + i * 0.09)); break
      case 'growl': tone(96, 58, 0.6, 'sawtooth', 0.16); tone(64, 42, 0.8, 'square', 0.1, 0.05); break
      case 'shoot': tone(520, 140, 0.26, 'triangle', 0.16); tone(2600, 900, 0.1, 'sine', 0.07); break
      case 'door': tone(70, 40, 0.7, 'square', 0.2); tone(150, 90, 0.5, 'sawtooth', 0.1, 0.08); break
      case 'solve': [392, 523, 659, 880].forEach((f, i) => tone(f, f * 1.02, 0.26, 'sine', 0.2, i * 0.07)); break
      case 'fragment': [659, 988, 1319].forEach((f, i) => tone(f, f * 1.03, 0.3, 'triangle', 0.22, i * 0.08)); break
      case 'crystal': tone(1560, 2340, 0.18, 'sine', 0.2); tone(2340, 3120, 0.2, 'triangle', 0.12, 0.05); break
      case 'step': tone(110, 60, 0.07, 'sine', 0.09); break
    }
  }

  /**
   * Música generativa: en la mazmorra es un bordón grave menor con batidas lentas y, en el
   * tramo del guardián, un pulso de timbal. No hay ficheros de audio: todo se sintetiza.
   */
  startMusic(mood: MusicMood = 'dungeon'): void {
    if (this.musicOn) return
    this.musicOn = true
    this.mood = mood
    const chords =
      mood === 'boss'
        ? [[110, 130.8, 164.8], [98, 123.5, 146.8], [87.3, 110, 130.8], [98, 116.5, 146.8]]
        : [[98, 123.5, 146.8], [87.3, 110, 130.8], [73.4, 110, 138.6], [82.4, 110, 123.5]]
    let bar = 0
    const schedule = () => {
      if (!this.musicOn) return
      const t = this.ctx.currentTime + 0.05
      const chord = chords[bar % chords.length]
      for (const f of chord) {
        for (const detune of [-7, 5]) {
          const o = this.ctx.createOscillator()
          const g = this.ctx.createGain()
          o.type = mood === 'boss' ? 'triangle' : 'sine'
          o.frequency.value = f / 2
          o.detune.value = detune
          g.gain.setValueAtTime(0.0001, t)
          g.gain.linearRampToValueAtTime(mood === 'boss' ? 0.055 : 0.042, t + 1.4)
          g.gain.linearRampToValueAtTime(0.0001, t + 4.6)
          o.connect(g).connect(this.music)
          o.start(t)
          o.stop(t + 4.8)
        }
      }
      // Timbal del guardián: un golpe grave cada compás para apretar el ritmo.
      if (mood === 'boss') {
        const o = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        o.type = 'sine'
        o.frequency.setValueAtTime(72, t)
        o.frequency.exponentialRampToValueAtTime(38, t + 0.4)
        g.gain.setValueAtTime(0.0001, t)
        g.gain.exponentialRampToValueAtTime(0.16, t + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7)
        o.connect(g).connect(this.music)
        o.start(t)
        o.stop(t + 0.8)
      }
      bar += 1
      this.musicTimer = window.setTimeout(schedule, mood === 'boss' ? 2400 : 4200)
    }
    schedule()
  }

  /** Cambia el clima sin cortar la cola del bordón en curso. */
  setMusicMood(mood: MusicMood): void {
    if (this.mood === mood || !this.musicOn) return
    this.stopMusic()
    this.startMusic(mood)
  }

  stopMusic(): void {
    this.musicOn = false
    clearTimeout(this.musicTimer)
  }
}
