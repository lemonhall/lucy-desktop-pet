import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'
import { parseJsonOutput, runPwshFile } from './ps'
import type { PublicSettings } from './config'
import { isSenseVoiceAvailable, transcribeSenseVoiceWav } from './sensevoice'

function tmpDir(): string {
  const d = path.join(app.getPath('userData'), 'tmp')
  fs.mkdirSync(d, { recursive: true })
  return d
}

export interface SpeechResult { audioBase64: string; mime: string; engine: string }

/** Text -> speech. Edge neural TTS first (natural voices), Windows SAPI fallback offline. */
export async function synthesizeSpeech(text: string, settings: Omit<PublicSettings, 'hasApiKey'>): Promise<SpeechResult> {
  if (settings.ttsUrl) {
    const resp = await fetch(settings.ttsUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(settings.ttsApiKey ? { Authorization: `Bearer ${settings.ttsApiKey}` } : {}),
      },
      body: JSON.stringify({ model: process.env.LUCY_TTS_MODEL || 'tts-1', input: text, voice: process.env.LUCY_TTS_VOICE || 'alloy', response_format: 'wav' }),
    })
    if (!resp.ok) throw new Error(`TTS HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`)
    const buf = Buffer.from(await resp.arrayBuffer())
    return { audioBase64: buf.toString('base64'), mime: resp.headers.get('content-type') || 'audio/wav', engine: 'http' }
  }
  const dir = tmpDir()
  const id = randomUUID().slice(0, 8)
  // 1) Edge Read Aloud neural voices — much more natural than SAPI, no API key.
  const edgeVoice = /Neural$/i.test(settings.ttsVoice || '') ? settings.ttsVoice : 'zh-CN-XiaoyiNeural'
  const mp3 = path.join(dir, `tts-${id}.mp3`)
  try {
    const { EdgeTTS } = require('node-edge-tts')
    const pct = Math.max(-50, Math.min(50, Math.round((settings.ttsRate ?? 2) * 5)))
    const tts = new EdgeTTS({
      voice: edgeVoice, lang: edgeVoice.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US',
      rate: `${pct >= 0 ? '+' : ''}${pct}%`, pitch: '+0Hz', volume: '+0%',
      proxy: process.env.LUCY_TTS_PROXY || undefined, timeout: 15000,
    })
    await tts.ttsPromise(text, mp3)
    if (fs.existsSync(mp3) && fs.statSync(mp3).size > 1000) {
      return { audioBase64: fs.readFileSync(mp3).toString('base64'), mime: 'audio/mpeg', engine: 'edge' }
    }
  } catch (e) {
    console.warn('[tts] edge failed, falling back to SAPI:', e)
  } finally {
    try { fs.rmSync(mp3, { force: true }) } catch {}
  }
  // 2) Offline fallback: Windows PowerShell 5.1 desktop SAPI voices.
  const txt = path.join(dir, `tts-${id}.txt`)
  const wav = path.join(dir, `tts-${id}.wav`)
  fs.writeFileSync(txt, text, 'utf8')
  try {
    const sapiVoice = /^Microsoft .*(Desktop|Huihui|Yaoyao|Zira|David)/.test(settings.ttsVoice || '') ? settings.ttsVoice : 'Microsoft Huihui Desktop'
    const r = await runPwshFile('tts-sapi.ps1', ['-TextFile', txt, '-OutFile', wav, '-Voice', sapiVoice, '-Rate', String(settings.ttsRate ?? 2)], 30000, true)
    if (r.timedOut) throw new Error('SAPI TTS timeout')
    if (r.code !== 0 || !fs.existsSync(wav)) throw new Error(`SAPI TTS failed: ${r.stderr || r.stdout}`)
    return { audioBase64: fs.readFileSync(wav).toString('base64'), mime: 'audio/wav', engine: 'sapi' }
  } finally {
    try { fs.rmSync(txt, { force: true }) } catch {}
    try { fs.rmSync(wav, { force: true }) } catch {}
  }
}

export interface TranscriptResult { text: string; confidence: number; recognizer: string; engine: string }

/** WAV -> text. Default is the Windows desktop speech recognizer (zh-CN dictation). */
export async function transcribeWav(wavBuffer: Buffer, settings: Omit<PublicSettings, 'hasApiKey'>): Promise<TranscriptResult> {
  if (settings.sttUrl) {
    const fd = new FormData()
    fd.append('file', new Blob([wavBuffer as any], { type: 'audio/wav' }), 'utterance.wav')
    fd.append('model', process.env.LUCY_STT_MODEL || 'whisper-1')
    const resp = await fetch(settings.sttUrl, {
      method: 'POST',
      headers: settings.sttApiKey ? { Authorization: `Bearer ${settings.sttApiKey}` } : {},
      body: fd,
    })
    if (!resp.ok) throw new Error(`STT HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`)
    const j: any = await resp.json()
    return { text: String(j.text || '').trim(), confidence: 0, recognizer: 'http', engine: 'http' }
  }
  // Preferred local engine: SenseVoice via sherpa-onnx (same model family the
  // game's voice bridge uses). It works offline and is far better at Chinese
  // than the Windows desktop recognizer.
  try {
    if (isSenseVoiceAvailable()) {
      const text = transcribeSenseVoiceWav(wavBuffer)
      return { text, confidence: 0, recognizer: 'sensevoice', engine: 'sensevoice' }
    }
  } catch (e) {
    console.warn('[stt] sensevoice failed, trying SAPI:', e)
  }
  const dir = tmpDir()
  const wav = path.join(dir, `stt-${randomUUID().slice(0, 8)}.wav`)
  fs.writeFileSync(wav, wavBuffer)
  try {
    const r = await runPwshFile('stt-sapi.ps1', ['-WavFile', wav, '-Culture', 'zh-CN'], 30000, false)
    if (r.timedOut) throw new Error('SAPI STT timeout')
    const j = parseJsonOutput<{ ok: boolean; text?: string; confidence?: number; recognizer?: string }>(r.stdout)
    if (!j || !j.ok) throw new Error(`SAPI STT failed: ${r.stderr || r.stdout}`)
    return { text: String(j.text || '').trim(), confidence: Number(j.confidence || 0), recognizer: String(j.recognizer || 'sapi'), engine: 'sapi' }
  } finally {
    try { fs.rmSync(wav, { force: true }) } catch {}
  }
}
