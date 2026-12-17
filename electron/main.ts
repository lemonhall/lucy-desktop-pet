import {
  app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, globalShortcut, screen, Notification, shell, session,
} from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { ConfigStore, type PublicSettings } from './config'
import { MemoryStore, type Reminder } from './memory'
import { DesktopTools } from './tools'
import { LucyAgent, type UiMessage } from './agent'
import { synthesizeSpeech, transcribeWav } from './voice'
import { appRoot, resourcePath } from './ps'

const IS_SMOKE = process.argv.includes('--smoke')
// Pick the first writable data directory. On a fresh machine or in a locked
// down launch environment %APPDATA%\lucy-desktop-pet may be missing or
// restricted; Electron's app.setPath('userData') then throws before any window
// exists (after SmartScreen "Run anyway" it looked like nothing happened).
// Fall back to a data folder beside the portable exe in that case.
function chooseDataDir(): string {
  const normal = app.isPackaged ? path.join(app.getPath('appData'), 'lucy-desktop-pet') : path.join(appRoot(), 'data')
  const candidates = [process.env.LUCY_DATA_DIR, normal, path.join(path.dirname(process.execPath), 'data')].filter(Boolean) as string[]
  for (const c of candidates) {
    try {
      fs.mkdirSync(c, { recursive: true })
      fs.accessSync(c, fs.constants.R_OK | fs.constants.W_OK)
      return c
    } catch {}
  }
  return normal
}
const DATA_DIR = chooseDataDir()
app.setPath('userData', DATA_DIR)
const DEBUG_MAIN = process.argv.includes('--debug-main')
function dbg(msg: string): void {
  if (!DEBUG_MAIN) return
  try {
    const dir = path.join(app.getPath('userData'), 'logs')
    fs.mkdirSync(dir, { recursive: true })
    fs.appendFileSync(path.join(dir, 'main-debug.log'), `${new Date().toISOString()} ${msg}\n`)
  } catch {}
}
process.on('uncaughtException', (e) => { dbg('uncaughtException ' + (e?.stack || e)); console.error(e) })
process.on('unhandledRejection', (e: any) => { dbg('unhandledRejection ' + (e?.stack || e)); console.error(e) })
dbg('main module loaded')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
const PET_W = 380
const PET_H = 640
const CHAT_W = 460
const CHAT_H = 720
const APP_TITLE = 'Lucy Desktop Pet'

let petWindow: BrowserWindow | null = null
let chatWindow: BrowserWindow | null = null
let tray: Tray | null = null
let config: ConfigStore
let memory: MemoryStore
let tools: DesktopTools
let agent: LucyAgent
let isQuitting = false
let muted = false
let busy = false
let voiceStatus = 'starting'
let voiceDetail = ''
let ttsSpeaking = false
let ttsTimer: ReturnType<typeof setTimeout> | null = null

dbg('before whenReady')
// Note: Electron's requestSingleInstanceLock can crash inside Chromium's
// sandboxed/embedded launch environments on Windows, so the MVP keeps a
// plain process (a tray app must be closed from its tray menu).
app.whenReady().then(() => { dbg('whenReady resolved'); return onReady() }).catch((e: any) => dbg('whenReady failed ' + (e?.stack || e)))
app.on('window-all-closed', () => { /* keep alive in tray */ })
app.on('before-quit', () => { isQuitting = true; unregisterShortcuts() })
app.on('activate', () => { showChat() })

function broadcast(type: string, payload: Record<string, any> = {}): void {
  const event = { type, ...payload }
  for (const w of [petWindow, chatWindow]) {
    if (w && !w.isDestroyed()) w.webContents.send('lucy:event', event)
  }
}

function sendToPet(type: string, payload: Record<string, any> = {}): void {
  if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send('lucy:event', { type, ...payload })
}

function sendToChat(type: string, payload: Record<string, any> = {}): void {
  if (chatWindow && !chatWindow.isDestroyed()) chatWindow.webContents.send('lucy:event', { type, ...payload })
}

function publicSettings(): PublicSettings {
  const s = config.publicSettings()
  if (IS_SMOKE) s.voiceEnabled = false
  return s
}

function chatHistory(): UiMessage[] {
  return agent?.history || []
}

function setVoiceState(state: string, detail = ''): void {
  voiceStatus = state
  voiceDetail = detail
  broadcast('voice_state', { state, detail })
}

function rendererState(): any {
  return {
    settings: publicSettings(),
    history: chatHistory(),
    muted,
    voiceStatus,
    voiceDetail,
    busy,
    smoke: IS_SMOKE,
    version: app.getVersion(),
    platform: process.platform,
  }
}

async function onReady(): Promise<void> {
  dbg('onReady start')
  config = new ConfigStore()
  memory = new MemoryStore()
  tools = new DesktopTools(config, memory)
  agent = new LucyAgent(config, memory, tools)
  tools.setReminderHandler(onReminder)
  tools.scheduleAllReminders()
  dbg('core objects ready')
  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === 'media')
    })
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media')
  } catch (e) { console.error('[permissions]', e) }
  registerIpc()
  dbg('ipc registered')
  createPetWindow()
  dbg('pet window created')
  createChatWindow()
  dbg('chat window created')
  createTray()
  dbg('tray created')
  registerShortcuts()
  dbg('shortcuts registered')
  startPetPointerTracking()
  applyAutoStart(config.get().autoStart)
  setVoiceState('starting')
  sendToChat('history', { messages: chatHistory() })
  sendToChat('settings', { settings: publicSettings() })
  sendToChat('mute', { muted })
  sendToChat('busy', { busy })
  if (IS_SMOKE) runSmoke()
  dbg('onReady done')
}

// Poll the cursor from the main process instead of relying on
// setIgnoreMouseEvents(forward:true) to deliver mousemove events. Forwarding
// is unreliable for a frameless transparent non-focusable window on Windows,
// which left the pet click-through forever (no drag, no click-to-chat).
let petPointerTimer: ReturnType<typeof setInterval> | null = null
function startPetPointerTracking(): void {
  if (petPointerTimer) return
  let lastInside = false
  let lastX = -1
  let lastY = -1
  petPointerTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed()) return
    const point = screen.getCursorScreenPoint()
    const cb = petWindow.getContentBounds()
    const inside = point.x >= cb.x && point.x < cb.x + cb.width && point.y >= cb.y && point.y < cb.y + cb.height
    if (!inside) {
      if (lastInside) { lastInside = false; sendToPet('pointer', { inside: false, x: 0, y: 0 }) }
      return
    }
    const x = point.x - cb.x
    const y = point.y - cb.y
    if (lastInside && Math.abs(x - lastX) < 0.5 && Math.abs(y - lastY) < 0.5) return
    lastInside = true
    lastX = x
    lastY = y
    sendToPet('pointer', { inside: true, x, y })
  }, 33)
}

function petWindowPosition(): { x: number; y: number } {
  const s = config.get()
  const primary = screen.getPrimaryDisplay()
  if (s.petX == null || s.petY == null) {
    const wa = primary.workArea
    return { x: Math.round(wa.x + wa.width - PET_W - 28), y: Math.round(wa.y + wa.height - PET_H - 20) }
  }
  return clampToDisplays(Number(s.petX), Number(s.petY))
}

function clampToDisplays(x: number, y: number): { x: number; y: number } {
  const displays = screen.getAllDisplays()
  let best = displays[0]
  let bestDist = Infinity
  for (const d of displays) {
    const wa = d.workArea
    const cx = Math.max(wa.x, Math.min(x, wa.x + wa.width - PET_W))
    const cy = Math.max(wa.y, Math.min(y, wa.y + wa.height - PET_H))
    const dist = Math.abs(cx - x) + Math.abs(cy - y)
    if (dist < bestDist) { bestDist = dist; best = d }
  }
  const wa = best.workArea
  return {
    x: Math.round(Math.max(wa.x, Math.min(x, wa.x + wa.width - PET_W))),
    y: Math.round(Math.max(wa.y, Math.min(y, wa.y + wa.height - PET_H))),
  }
}

function createPetWindow(): void {
  dbg('createPetWindow begin')
  const pos = petWindowPosition()
  petWindow = new BrowserWindow({
    width: PET_W, height: PET_H, x: pos.x, y: pos.y,
    transparent: true, frame: false, resizable: false, movable: true,
    minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, hasShadow: false, alwaysOnTop: true, focusable: false,
    show: false, backgroundColor: '#00000000', title: APP_TITLE,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false,
    },
  })
  try { petWindow.setAlwaysOnTop(true, 'screen-saver') } catch {}
  petWindow.webContents.on('did-finish-load', () => sendToPet('state', rendererState()))
  petWindow.once('ready-to-show', () => { if (!IS_SMOKE) petWindow?.showInactive() })
  petWindow.on('closed', () => { petWindow = null; if (!isQuitting) app.quit() })
  petWindow.on('blur', () => { /* pet window is non-activating on purpose */ })
  petWindow.webContents.on('render-process-gone', (_e, d) => dbg('pet renderer gone ' + JSON.stringify(d)))
  petWindow.webContents.on('console-message', (_e, _level, message) => dbg('pet console: ' + message))
  petWindow.loadFile(path.join(appRoot(), 'dist', 'renderer', 'index.html')).then(() => dbg('pet loadFile resolved')).catch(e => dbg('pet load error ' + e))
  dbg('createPetWindow end')
}

function createChatWindow(): void {
  const display = screen.getPrimaryDisplay()
  const wa = display.workArea
  const pb = petWindow && !petWindow.isDestroyed() ? petWindow.getBounds() : null
  const preferredX = pb ? pb.x - CHAT_W - 12 : wa.x + wa.width - CHAT_W - 40
  const chatX = Math.round(Math.max(wa.x + 8, Math.min(preferredX, wa.x + wa.width - CHAT_W - 8)))
  const chatY = Math.round(Math.max(wa.y + 8, Math.min(pb ? pb.y - 20 : wa.y + 40, wa.y + wa.height - CHAT_H - 8)))
  chatWindow = new BrowserWindow({
    width: CHAT_W, height: CHAT_H,
    x: chatX, y: chatY,
    frame: false, resizable: true, minimizable: true, maximizable: false,
    show: false, alwaysOnTop: true, backgroundColor: '#0b1019', title: 'Lucy — 聊天',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false,
    },
  })
  chatWindow.webContents.on('did-finish-load', () => {
    sendToChat('history', { messages: chatHistory() })
    sendToChat('settings', { settings: publicSettings() })
    sendToChat('mute', { muted })
    sendToChat('voice_state', { state: voiceStatus, detail: voiceDetail })
  })
  chatWindow.on('close', (e) => {
    if (!isQuitting) { e.preventDefault(); chatWindow?.hide() }
  })
  chatWindow.on('closed', () => { chatWindow = null })
  chatWindow.loadFile(path.join(appRoot(), 'dist', 'renderer', 'chat.html')).catch(e => console.error('[chat load]', e))
}

function showChat(): void {
  if (!chatWindow || chatWindow.isDestroyed()) return
  chatWindow.show()
  chatWindow.focus()
}

function toggleChat(): void {
  if (!chatWindow) return
  if (chatWindow.isVisible()) chatWindow.hide(); else showChat()
}

function createTray(): void {
  try {
    const img = nativeImage.createFromPath(resourcePath('tray.png'))
    tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 20, height: 20 }))
  } catch (e) {
    console.error('[tray]', e)
  }
  if (!tray) return
  tray.setToolTip('Lucy Desktop Pet')
  tray.on('click', () => { toggleChat() })
  tray.on('double-click', () => { toggleChat() })
  refreshTrayMenu()
}

function refreshTrayMenu(): void {
  if (!tray) return
  const menu = Menu.buildFromTemplate([
    { label: chatWindow?.isVisible() ? '隐藏聊天' : '和露西说话', click: () => toggleChat() },
    { label: muted ? '🔇 取消静音' : '🎙️ 静音麦克风', click: () => toggleMute() },
    { type: 'separator' },
    { label: '打开设置', click: () => { showChat(); sendToChat('open_settings') } },
    { label: '打开数据文件夹', click: () => { shell.openPath(config.dataDirectory()) } },
    { type: 'separator' },
    { label: '退出 Lucy', click: () => { isQuitting = true; app.quit() } },
  ])
  tray.setContextMenu(menu)
  tray.setToolTip(muted ? 'Lucy — 麦克风已静音' : 'Lucy — 在线')
}

function toggleMute(): void {
  muted = !muted
  broadcast('mute', { muted })
  setVoiceState(muted ? 'muted' : (config.get().voiceEnabled ? 'listening' : 'disabled'))
  refreshTrayMenu()
}

const SHORTCUTS: [string, () => void][] = [
  ['CommandOrControl+Shift+L', () => toggleChat()],
  ['CommandOrControl+Shift+M', () => toggleMute()],
]

function registerShortcuts(): void {
  for (const [acc, fn] of SHORTCUTS) {
    try { globalShortcut.register(acc, fn) } catch (e) { console.error('[shortcut]', acc, e) }
  }
}

function unregisterShortcuts(): void {
  try { globalShortcut.unregisterAll() } catch {}
}

function applyAutoStart(enabled: boolean): void {
  try {
    if (process.platform === 'win32' && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: ['--autostart'] })
    }
  } catch (e) { console.error('[autostart]', e) }
}

async function runSmoke(): Promise<void> {
  try {
    const smokeDelay = Math.max(500, Number(process.env.LUCY_SMOKE_DELAY || 3800))
    await new Promise(r => setTimeout(r, smokeDelay))
    // Fake messages only for the smoke screenshot; no history mutation.
    const samples: UiMessage[] = [
      { role: 'user', text: '露西，帮我看看现在前台是什么窗口？', ts: Date.now() - 2000 },
      { role: 'assistant', text: '正在看——前台是 Visual Studio Code，老板。要我帮你切回聊天窗口吗？', ts: Date.now() - 1000 },
      { role: 'user', text: '不用，先待在桌面上。', ts: Date.now() - 500 },
    ]
    sendToChat('history', { messages: samples })
    sendToPet('pet_bubble', { kind: 'assistant', text: '我在。有事叫我名字就行。', ttl: 5000 })
    petWindow?.showInactive()
    chatWindow?.show()
    await new Promise(r => setTimeout(r, 1200))
    try {
      const info = await petWindow?.webContents.executeJavaScript("(()=>{const b=document.getElementById('bubble');const r=b.getBoundingClientRect();const cs=getComputedStyle(b);return JSON.stringify({cls:b.className,rect:[r.x,r.y,r.width,r.height],display:cs.display,opacity:cs.opacity,visibility:cs.visibility,text:b.innerText})})()")
      dbg('bubbleInfo ' + info)
    } catch (e) { dbg('bubbleInfoErr ' + e) }
    const dir = app.isPackaged ? path.join(app.getPath('userData'), 'shots') : path.join(appRoot(), 'shots')
    fs.mkdirSync(dir, { recursive: true })
    if (petWindow) {
      const img = await petWindow.webContents.capturePage()
      fs.writeFileSync(path.join(dir, 'lucy_pet_smoke.png'), img.toPNG())
    }
    if (chatWindow) {
      const img = await chatWindow.webContents.capturePage()
      fs.writeFileSync(path.join(dir, 'lucy_chat_smoke.png'), img.toPNG())
      try {
        await chatWindow.webContents.executeJavaScript("document.getElementById('btn-settings').click()")
        await new Promise(r => setTimeout(r, 300))
        const simg = await chatWindow.webContents.capturePage()
        fs.writeFileSync(path.join(dir, 'lucy_settings_smoke.png'), simg.toPNG())
      } catch (e) { dbg('settings smoke failed ' + e) }
    }
    console.log('[smoke] screenshots saved')
  } catch (e) {
    console.error('[smoke] failed', e)
  } finally {
    isQuitting = true
    app.quit()
  }
}

function onReminder(r: Reminder): void {
  try {
    if (Notification.isSupported()) new Notification({ title: '露西的提醒', body: r.text }).show()
  } catch {}
  const msg: UiMessage = { role: 'assistant', text: `⏰ 提醒你：${r.text}`, ts: Date.now() }
  agent.history.push(msg)
  sendToChat('chat_message', { message: msg })
  sendToPet('pet_bubble', { kind: 'assistant', text: `⏰ ${r.text}`, ttl: 12000 })
  const s = config.publicSettings()
  if (s.voiceEnabled && s.speakReplies) void speakAndSend(msg.text)
}

function registerIpc(): void {
ipcMain.handle('app:get-state', () => rendererState())
ipcMain.handle('model:get-vrm', () => {
  try {
    const p = resourcePath('models/lucy.vrm')
    return fs.existsSync(p) ? fs.readFileSync(p) : null
  } catch { return null }
})
ipcMain.handle('model:get-animation', () => {
  try {
    const p = resourcePath('animations/natural-idle.vrma')
    return fs.existsSync(p) ? fs.readFileSync(p) : null
  } catch { return null }
})
  ipcMain.handle('chat:send', async (_e, rawText: any) => {
    const text = String(rawText || '').trim()
    if (!text) return { ok: false, error: 'empty' }
    void handleUserText(text, 'text')
    return { ok: true }
  })
  ipcMain.handle('chat:clear', () => {
    agent.reset()
    broadcast('history', { messages: [] })
    return { ok: true }
  })
  ipcMain.handle('settings:update', (_e, partial: any) => {
    const before = config.get()
    const updated = config.update(partial)
    sendToChat('settings', { settings: publicSettings() })
    applyAutoStart(updated.autoStart)
    if (petWindow && !petWindow.isDestroyed()) {
      try { petWindow.setAlwaysOnTop(updated.petAlwaysOnTop, 'screen-saver') } catch {}
    }
    if (before.voiceEnabled !== updated.voiceEnabled || before.wakeWordRequired !== updated.wakeWordRequired || before.wakeWord !== updated.wakeWord) {
      broadcast('voice_config', { settings: publicSettings() })
    }
    refreshTrayMenu()
    return { ok: true, settings: publicSettings() }
  })
  ipcMain.on('app:open-data', () => { shell.openPath(config.dataDirectory()) })
  ipcMain.on('app:quit', () => { isQuitting = true; app.quit() })
  ipcMain.on('app:open-chat', () => showChat())
  ipcMain.on('chat:hide', () => chatWindow?.hide())
  ipcMain.on('pet:set-ignore-mouse', (_e, ignore: any) => {
    if (!petWindow || petWindow.isDestroyed()) return
    dbg('ignoreMouse ' + (!!ignore))
    try { petWindow.setIgnoreMouseEvents(!!ignore, { forward: true }) } catch {}
  })
  ipcMain.on('pet:move-by', (_e, dx: any, dy: any) => {
    if (!petWindow || petWindow.isDestroyed()) return
    const [x, y] = petWindow.getPosition()
    const nx = Math.round(Number(x) + Number(dx || 0))
    const ny = Math.round(Number(y) + Number(dy || 0))
    petWindow.setPosition(nx, ny, false)
  })
  ipcMain.on('pet:save-position', () => {
    if (!petWindow || petWindow.isDestroyed()) return
    const [x, y] = petWindow.getPosition()
    config.update({ petX: x, petY: y })
  })
  ipcMain.on('voice:state', (_e, payload: any) => {
    const st = String(payload?.state || '')
    const detail = String(payload?.detail || '')
    if (st) setVoiceState(st, detail)
  })
  ipcMain.on('voice:tts-ended', () => {
    ttsSpeaking = false
    if (ttsTimer) { clearTimeout(ttsTimer); ttsTimer = null }
    if (!muted && config.get().voiceEnabled) setVoiceState('listening')
    else setVoiceState(muted ? 'muted' : 'disabled')
    sendToPet('pet_state', { state: 'idle' })
  })
  ipcMain.on('voice:utterance', (_e, wavLike: any) => { void handleVoiceUtterance(wavLike) })
}

async function handleVoiceUtterance(wavLike: any): Promise<void> {
  if (IS_SMOKE || muted || !config.get().voiceEnabled) return
  if (busy) return
  try {
    const wav = Buffer.isBuffer(wavLike) ? wavLike : Buffer.from(wavLike)
    if (wav.length < 2000) return
    setVoiceState('processing', '正在听写…')
    sendToPet('pet_state', { state: 'thinking' })
    const tr = await transcribeWav(wav, config.internalSettings())
    let text = String(tr.text || '').trim()
    if (!text) {
      setVoiceState('listening')
      sendToPet('pet_state', { state: 'idle' })
      return
    }
    const s = config.get()
    if (s.wakeWordRequired) {
      const w = (s.wakeWord || 'lucy').trim().toLowerCase()
      if (w && !text.toLowerCase().includes(w)) {
        setVoiceState('listening')
        sendToPet('pet_state', { state: 'idle' })
        return
      }
      if (w) text = text.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), '').replace(/^[\s,，。.!！?？、:：]+/, '').trim()
      if (!text) { setVoiceState('listening'); sendToPet('pet_state', { state: 'idle' }); return }
    }
    await handleUserText(text, 'voice')
  } catch (e: any) {
    console.error('[voice] transcription failed', e)
    setVoiceState('error', String(e?.message || e).slice(0, 120))
    sendToPet('pet_state', { state: 'idle' })
    setTimeout(() => { if (voiceStatus === 'error') setVoiceState(muted ? 'muted' : 'listening') }, 3500)
  }
}

async function handleUserText(text: string, source: 'text' | 'voice'): Promise<void> {
  const clean = text.trim()
  if (!clean) return
  if (busy) {
    if (source === 'voice') setVoiceState('listening')
    return
  }
  busy = true
  try {
    broadcast('busy', { busy: true })
    sendToPet('pet_state', { state: 'thinking' })
    if (source === 'voice') setVoiceState('thinking', '露西在想…')
    // UI user message is shown immediately; the authoritative copy is pushed by LucyAgent.
    sendToChat('chat_message', { message: { role: 'user', text: clean, ts: Date.now(), source } })
    if (source === 'voice') sendToPet('pet_bubble', { kind: 'user', text: clean, ttl: 4500 })
    const res = await agent.handleUserMessage(clean, source)
    const msg: UiMessage = { role: 'assistant', text: res.reply, ts: Date.now() }
    sendToChat('chat_message', { message: msg })
    sendToPet('pet_bubble', { kind: 'assistant', text: res.reply, ttl: Math.max(4500, Math.min(14000, res.reply.length * 180)) })
    busy = false
    broadcast('busy', { busy: false })
    const s = config.get()
    const shouldSpeak = res.reply && s.voiceEnabled && (source === 'voice' || s.speakReplies)
    if (shouldSpeak) {
      void speakAndSend(res.reply)
    } else {
      sendToPet('pet_state', { state: 'idle' })
      if (source === 'voice') setVoiceState(muted ? 'muted' : (s.voiceEnabled ? 'listening' : 'disabled'))
    }
  } catch (e: any) {
    busy = false
    broadcast('busy', { busy: false })
    sendToPet('pet_state', { state: 'idle' })
    console.error('[chat] turn failed', e)
  }
}

async function speakAndSend(text: string): Promise<void> {
  if (!text) return
  try {
    const s = config.internalSettings()
    const audio = await synthesizeSpeech(text, s)
    ttsSpeaking = true
    setVoiceState('speaking', '露西在说话')
    sendToPet('pet_state', { state: 'speaking' })
    sendToPet('voice_speak', { text, audioBase64: audio.audioBase64, mime: audio.mime, id: Date.now() })
    // The pet renderer reports voice:tts-ended when audio finishes; if it never comes, recover.
    if (ttsTimer) clearTimeout(ttsTimer)
    ttsTimer = setTimeout(() => {
      if (ttsSpeaking) {
        ttsSpeaking = false
        setVoiceState(muted ? 'muted' : (config.get().voiceEnabled ? 'listening' : 'disabled'))
        sendToPet('pet_state', { state: 'idle' })
      }
      ttsTimer = null
    }, 60000)
  } catch (e: any) {
    console.error('[tts] failed', e)
    setVoiceState(muted ? 'muted' : 'listening')
    sendToPet('pet_state', { state: 'idle' })
  }
}
