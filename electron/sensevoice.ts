import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

/**
 * Local SenseVoice STT via sherpa-onnx. This machine already has the model +
 * runtime used by the game's voice bridge; we reuse them through explicit
 * paths (override with LUCY_STT_MODEL_ROOT / LUCY_SHERPA_ADDON). If not found
 * the caller falls back to the Windows speech recognizer.
 */

let addon: any = null
let recognizer: any = null
let tried = false
let initError = ''

function modelPaths(): { model: string; tokens: string } | null {
  const home = process.env.USERPROFILE || os.homedir()
  const roots = [
    process.env.LUCY_STT_MODEL_ROOT,
    path.join(home, '.dsh', 'speech-to-text', 'sensevoice', 'models'),
    path.join(process.cwd(), 'models'),
  ].filter(Boolean) as string[]
  for (const root of roots) {
    const dir = path.join(root, 'sensevoice-onnx')
    const model = path.join(dir, 'model.int8.onnx')
    const tokens = path.join(dir, 'tokens.txt')
    if (fs.existsSync(model) && fs.existsSync(tokens)) return { model, tokens }
  }
  return null
}

function addonPaths(): string[] {
  const home = process.env.USERPROFILE || os.homedir()
  return [
    process.env.LUCY_SHERPA_ADDON || '',
    path.join(home, '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-ura-asr', 'node_modules', '@sherpa', 'sherpa-onnx-win-x64', 'sherpa-onnx.node'),
    'E:/development/ura-asr/node_modules/@sherpa/sherpa-onnx-win-x64/sherpa-onnx.node',
    path.join(process.cwd(), 'node_modules', '@sherpa', 'sherpa-onnx-win-x64', 'sherpa-onnx.node'),
  ].filter(Boolean)
}

function init(): boolean {
  if (tried) return !!recognizer
  tried = true
  try {
    const mp = modelPaths()
    if (!mp) { initError = 'SenseVoice 模型不存在'; return false }
    for (const p of addonPaths()) {
      if (!fs.existsSync(p)) continue
      try { addon = require(p); break } catch (e: any) { initError = String(e?.message || e) }
    }
    if (!addon) { initError = initError || '找不到 sherpa-onnx 运行时'; return false }
    const config = {
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        senseVoice: { model: mp.model, language: 'zh', useInverseTextNormalization: 1 },
        tokens: mp.tokens, numThreads: 4, provider: 'cpu', debug: 0,
      },
    }
    recognizer = { handle: addon.createOfflineRecognizer(config), config }
    return true
  } catch (e: any) {
    initError = String(e?.message || e)
    recognizer = null
    return false
  }
}

export function isSenseVoiceAvailable(): boolean {
  return init()
}

interface ParsedWav { samples: Float32Array; sampleRate: number }

function parseWav(buf: Buffer): ParsedWav {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('不是 WAV 文件')
  let pos = 12
  let fmt: any = null
  let dataOffset = -1
  let dataLen = 0
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4)
    const size = buf.readUInt32LE(pos + 4)
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(pos + 8), channels: buf.readUInt16LE(pos + 10), sampleRate: buf.readUInt32LE(pos + 12), bits: buf.readUInt16LE(pos + 22) }
    } else if (id === 'data') {
      dataOffset = pos + 8
      dataLen = Math.min(size, buf.length - dataOffset)
      break
    }
    pos += 8 + size + (size % 2)
  }
  if (!fmt || dataOffset < 0) throw new Error('WAV 缺少 fmt/data 块')
  if (fmt.format !== 1 || fmt.bits !== 16) throw new Error('只支持 16-bit PCM WAV')
  const channels = Math.max(1, fmt.channels)
  const frames = Math.floor(dataLen / (2 * channels))
  const mono = new Float32Array(frames)
  let peak = 0
  for (let i = 0; i < frames; i++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += buf.readInt16LE(dataOffset + (i * channels + c) * 2)
    const v = sum / channels / 32768
    mono[i] = v
    const av = Math.abs(v)
    if (av > peak) peak = av
  }
  let samples = mono
  const inRate = fmt.sampleRate
  if (inRate !== 16000 && inRate > 0 && frames > 0) {
    const outLen = Math.max(1, Math.floor(frames * 16000 / inRate))
    const out = new Float32Array(outLen)
    const ratio = inRate / 16000
    for (let i = 0; i < outLen; i++) {
      const p = i * ratio
      const i0 = Math.floor(p)
      const i1 = Math.min(frames - 1, i0 + 1)
      const f = p - i0
      out[i] = mono[i0] * (1 - f) + mono[i1] * f
    }
    samples = out
  }
  // Normalize very quiet clips a little for the recognizer.
  if (peak > 0.0001 && peak < 0.08) {
    const gain = 0.5 / peak
    for (let i = 0; i < samples.length; i++) samples[i] = Math.max(-1, Math.min(1, samples[i] * gain))
  }
  return { samples, sampleRate: 16000 }
}

export function transcribeSenseVoiceWav(wavBuffer: Buffer): string {
  if (!init()) throw new Error(initError || 'SenseVoice STT 未就绪')
  const { samples } = parseWav(wavBuffer)
  if (samples.length < 800) return ''
  recognizer.config.modelConfig.senseVoice.language = 'zh'
  addon.offlineRecognizerSetConfig(recognizer.handle, recognizer.config)
  const stream = addon.createOfflineStream(recognizer.handle)
  addon.acceptWaveformOffline(stream, { sampleRate: 16000, samples })
  addon.decodeOfflineStream(recognizer.handle, stream)
  const json = JSON.parse(addon.getOfflineStreamResultAsJson(stream))
  return String(json.text || '').replace(/\s+/g, ' ').trim()
}
