/**
 * Always-on local VAD: getUserMedia -> ScriptProcessor -> energy VAD with
 * pre-roll and silence hangover -> 16k mono PCM WAV -> main process STT.
 * No audio ever leaves this machine until STT has produced text, and even then
 * only the transcript is sent to the LLM.
 */

export class VoiceListener {
  private stream: MediaStream | null = null
  private ctx: AudioContext | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private processor: ScriptProcessorNode | null = null
  private sink: GainNode | null = null
  private running = false
  private suppressed = false
  private sampleRate = 48000
  private noiseFloor = 0.006
  private startHits = 0
  private inSpeech = false
  private silenceFrames = 0
  private chunks: Float32Array[] = []
  private preRoll: Float32Array[] = []
  private totalSamples = 0
  private speechFrames = 0

  public onUtterance: ((wav: Uint8Array) => void) | null = null

  public async start(): Promise<void> {
    if (this.running) return
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境没有麦克风接口')
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    this.stream = stream
    const ctx = new AudioContext({ latencyHint: 'interactive' })
    this.ctx = ctx
    if (ctx.state === 'suspended') { try { await ctx.resume() } catch {} }
    this.sampleRate = ctx.sampleRate
    const src = ctx.createMediaStreamSource(stream)
    this.source = src
    const proc = ctx.createScriptProcessor(4096, 1, 1)
    this.processor = proc
    const sink = ctx.createGain()
    sink.gain.value = 0
    this.sink = sink
    src.connect(proc)
    proc.connect(sink)
    sink.connect(ctx.destination)
    proc.onaudioprocess = (ev: AudioProcessingEvent) => {
      if (!this.running) return
      const input = ev.inputBuffer.getChannelData(0)
      this.processChunk(input)
    }
    this.running = true
  }

  public async stop(): Promise<void> {
    this.running = false
    this.resetSpeech()
    try { if (this.processor) { this.processor.onaudioprocess = null; this.processor.disconnect() } } catch {}
    try { this.source?.disconnect() } catch {}
    try { this.sink?.disconnect() } catch {}
    try { for (const t of this.stream?.getTracks() || []) t.stop() } catch {}
    try { await this.ctx?.close() } catch {}
    this.processor = null; this.source = null; this.sink = null; this.ctx = null; this.stream = null
  }

  public isRunning(): boolean { return this.running }

  /** Silence while TTS is speaking and for the echo tail. */
  public suppress(v: boolean): void {
    if (this.suppressed === v) return
    this.suppressed = v
    this.resetSpeech()
  }

  private resetSpeech(): void {
    this.inSpeech = false
    this.startHits = 0
    this.silenceFrames = 0
    this.speechFrames = 0
    this.chunks = []
    this.preRoll = []
    this.totalSamples = 0
  }

  private processChunk(input: Float32Array): void {
    if (this.suppressed) return
    let sum = 0
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i]
    const rms = Math.sqrt(sum / Math.max(1, input.length))
    const threshold = Math.max(0.014, Math.min(0.08, this.noiseFloor * 3.0 + 0.008))
    const copy = new Float32Array(input.length)
    copy.set(input)
    if (!this.inSpeech) {
      if (rms < threshold * 0.85) {
        this.noiseFloor = this.noiseFloor * 0.965 + Math.min(rms, 0.02) * 0.035
      }
      this.preRoll.push(copy)
      if (this.preRoll.length > 6) this.preRoll.shift()
      if (rms > threshold) {
        this.startHits++
        if (this.startHits >= 2) {
          this.inSpeech = true
          this.startHits = 0
          this.silenceFrames = 0
          this.speechFrames = 0
          this.totalSamples = 0
          this.chunks = this.preRoll.slice()
          for (const c of this.chunks) this.totalSamples += c.length
          this.preRoll = []
        }
      } else {
        this.startHits = 0
      }
      return
    }
    this.chunks.push(copy)
    this.totalSamples += copy.length
    this.speechFrames++
    if (rms < threshold * 0.6) this.silenceFrames++
    else this.silenceFrames = 0
    const maxSamples = this.sampleRate * 18
    if (this.silenceFrames >= 8 || this.totalSamples >= maxSamples) {
      const enough = this.speechFrames >= 2 && this.totalSamples > this.sampleRate * 0.28
      const chunks = this.chunks
      this.resetSpeech()
      if (enough) {
        const wav = encodeWav16k(chunks, this.sampleRate)
        if (wav.length > 2000) this.onUtterance?.(wav)
      }
    }
  }
}

/** Combine float chunks, resample linearly to 16k mono, encode 16-bit PCM WAV. */
export function encodeWav16k(chunks: Float32Array[], inRate: number): Uint8Array {
  let total = 0
  for (const c of chunks) total += c.length
  const data = new Float32Array(total)
  let offset = 0
  for (const c of chunks) { data.set(c, offset); offset += c.length }
  const targetRate = 16000
  const ratio = inRate / targetRate
  const outLen = Math.max(1, Math.floor(data.length / ratio))
  const pcm = new Int16Array(outLen)
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio
    const i0 = Math.floor(pos)
    const i1 = Math.min(data.length - 1, i0 + 1)
    const frac = pos - i0
    const v = data[i0] * (1 - frac) + data[i1] * frac
    const s = Math.max(-1, Math.min(1, v))
    pcm[i] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767)
  }
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const dv = new DataView(buf)
  const writeStr = (off: number, s: string) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)) }
  writeStr(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); writeStr(8, 'WAVE')
  writeStr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true)
  dv.setUint32(24, targetRate, true); dv.setUint32(28, targetRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true)
  writeStr(36, 'data'); dv.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) dv.setInt16(44 + i * 2, pcm[i], true)
  return new Uint8Array(buf)
}
