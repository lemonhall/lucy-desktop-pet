import { app, safeStorage } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'

export interface PublicSettings {
  apiBaseUrl: string
  model: string
  voiceEnabled: boolean
  wakeWordRequired: boolean
  wakeWord: string
  ttsVoice: string
  ttsRate: number
  speakReplies: boolean
  confirmRisky: boolean
  autoStart: boolean
  petAlwaysOnTop: boolean
  petX: number | null
  petY: number | null
  sttUrl: string
  sttApiKey: string
  ttsUrl: string
  ttsApiKey: string
  hasApiKey: boolean
}

const DEFAULTS: Omit<PublicSettings, 'hasApiKey'> = {
  apiBaseUrl: 'https://api.deepseek.com',
  model: 'deepseek-chat',
  voiceEnabled: true,
  wakeWordRequired: false,
  wakeWord: 'lucy',
  ttsVoice: 'zh-CN-XiaoyiNeural',
  ttsRate: 2,
  speakReplies: true,
  confirmRisky: true,
  autoStart: false,
  petAlwaysOnTop: true,
  petX: null,
  petY: null,
  sttUrl: '',
  sttApiKey: '',
  ttsUrl: '',
  ttsApiKey: '',
}

export class ConfigStore {
  private dataDir: string
  private settingsPath: string
  private secretPath: string
  private settings: Omit<PublicSettings, 'hasApiKey'>
  private apiKey = ''

  constructor() {
    this.dataDir = app.getPath('userData')
    fs.mkdirSync(this.dataDir, { recursive: true })
    this.settingsPath = path.join(this.dataDir, 'settings.json')
    this.secretPath = path.join(this.dataDir, 'secret.json')
    this.settings = { ...DEFAULTS }
    this.load()
  }

  private load(): void {
    try {
      if (fs.existsSync(this.settingsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'))
        for (const k of Object.keys(DEFAULTS) as (keyof typeof DEFAULTS)[]) {
          if (raw[k] !== undefined) (this.settings as any)[k] = raw[k]
        }
      }
    } catch (e) {
      console.error('[config] settings load failed', e)
    }
    try {
      if (fs.existsSync(this.secretPath)) {
        const raw = JSON.parse(fs.readFileSync(this.secretPath, 'utf8'))
        if (raw.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
          this.apiKey = safeStorage.decryptString(Buffer.from(raw.apiKeyEnc, 'base64'))
        } else if (raw.apiKeyPlain) {
          this.apiKey = Buffer.from(raw.apiKeyPlain, 'base64').toString('utf8')
        }
      }
    } catch (e) {
      console.error('[config] secret load failed', e)
    }
  }

  private save(): void {
    fs.writeFileSync(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8')
  }

  private saveSecret(): void {
    if (!this.apiKey) {
      try { fs.rmSync(this.secretPath, { force: true }) } catch {}
      return
    }
    let payload: Record<string, string>
    if (safeStorage.isEncryptionAvailable()) {
      payload = { apiKeyEnc: safeStorage.encryptString(this.apiKey).toString('base64') }
    } else {
      payload = { apiKeyPlain: Buffer.from(this.apiKey, 'utf8').toString('base64') }
    }
    fs.writeFileSync(this.secretPath, JSON.stringify(payload), 'utf8')
  }

  public getApiKey(): string {
    if (this.apiKey) return this.apiKey
    return process.env.DEEPSEEK_API_KEY || ''
  }

  public publicSettings(): PublicSettings {
    // Never send secrets (LLM key or optional STT/TTS keys) to a renderer.
    return { ...this.settings, sttApiKey: '', ttsApiKey: '', hasApiKey: !!this.getApiKey() }
  }

  public get(): Omit<PublicSettings, 'hasApiKey'> {
    return { ...this.settings }
  }

  /** Main-process only: full settings including optional speech API keys. */
  public internalSettings(): Omit<PublicSettings, 'hasApiKey'> {
    return { ...this.settings }
  }

  public update(partial: any): PublicSettings {
    if (partial && typeof partial === 'object') {
      const boolKeys = ['voiceEnabled', 'wakeWordRequired', 'speakReplies', 'confirmRisky', 'autoStart', 'petAlwaysOnTop']
      const strKeys = ['apiBaseUrl', 'model', 'wakeWord', 'ttsVoice', 'sttUrl', 'sttApiKey', 'ttsUrl', 'ttsApiKey']
      for (const k of boolKeys) {
        if (typeof partial[k] === 'boolean') (this.settings as any)[k] = partial[k]
      }
      for (const k of strKeys) {
        if (typeof partial[k] === 'string') (this.settings as any)[k] = partial[k].trim()
      }
      if (typeof partial.ttsRate === 'number' && Number.isFinite(partial.ttsRate)) {
        this.settings.ttsRate = Math.max(-10, Math.min(10, Math.round(partial.ttsRate)))
      }
      if (partial.petX !== undefined) this.settings.petX = typeof partial.petX === 'number' ? Math.round(partial.petX) : null
      if (partial.petY !== undefined) this.settings.petY = typeof partial.petY === 'number' ? Math.round(partial.petY) : null
      if (typeof partial.apiKey === 'string' && partial.apiKey.trim() !== '') {
        this.apiKey = partial.apiKey.trim()
        this.saveSecret()
      }
      if (partial.clearApiKey === true) {
        this.apiKey = ''
        this.saveSecret()
      }
      this.save()
    }
    return this.publicSettings()
  }

  public dataDirectory(): string {
    return this.dataDir
  }
}
