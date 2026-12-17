const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T

let settings: any = {}
let muted = false
let busy = false
let voiceState = 'starting'
let voiceDetail = ''
let messages: any[] = []
let modalOpen = false

const messagesEl = $('messages')
const hero = $('hero')
const input = $<HTMLTextAreaElement>('input')
const sendBtn = $<HTMLButtonElement>('btn-send')
const busyEl = $('busy-indicator')
const busyText = $('busy-text')
const statusLine = $('status-line')
const voiceLine = $('voice-line')
const voiceStatus = $('voice-status')

function scrollBottom(): void {
  requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight })
}

function addMessage(msg: any): void {
  if (!msg || !msg.role) return
  messages.push(msg)
  if (msg.role === 'user' || msg.role === 'assistant') hero.classList.add('hidden')
  const row = document.createElement('div')
  row.className = `msg ${msg.role === 'user' ? 'user' : msg.role === 'system' ? 'system' : 'assistant'}`
  const who = document.createElement('div')
  who.className = 'who'
  who.textContent = msg.role === 'user' ? (msg.source === 'voice' ? '你 · 语音' : '你') : msg.role === 'assistant' ? 'LUCY' : 'SYSTEM'
  const body = document.createElement('div')
  body.className = 'body'
  body.textContent = String(msg.text || '')
  if (msg.role !== 'system') row.appendChild(who)
  row.appendChild(body)
  messagesEl.appendChild(row)
  scrollBottom()
}

function renderHistory(list: any[]): void {
  messages = []
  messagesEl.innerHTML = ''
  hero.classList.remove('hidden')
  for (const m of list || []) addMessage(m)
  scrollBottom()
}

function applyVoiceUI(): void {
  let state = voiceState
  if (muted && state !== 'processing' && state !== 'thinking' && state !== 'speaking') state = 'muted'
  if (settings && settings.voiceEnabled === false) state = 'disabled'
  const labels: Record<string, string> = {
    starting: '麦克风：启动中…',
    listening: '麦克风：常开监听中（直接说话即可）',
    processing: '正在听写…',
    thinking: '露西在想…',
    speaking: '露西在说话…',
    muted: '麦克风已静音（Ctrl+Shift+M 恢复）',
    disabled: '语音已关闭（可在设置里开启）',
    error: '麦克风不可用：' + (voiceDetail || '请检查系统麦克风权限'),
  }
  voiceStatus.textContent = labels[state] || `麦克风：${state || '…'}`
  voiceLine.dataset.state = state
  voiceStatus.title = voiceDetail || ''
  const chip = state === 'listening' ? '在线 · 听你说话' : state === 'speaking' ? '说话中' : state === 'thinking' || state === 'processing' ? '处理中' : state === 'error' ? '语音异常' : state === 'muted' ? '麦克风已静音' : '待机'
  if (statusLine) statusLine.textContent = `夜间频道 · ${chip}`
}

function setBusy(v: boolean): void {
  busy = v
  busyEl.classList.toggle('show', v)
  sendBtn.disabled = v
  input.disabled = v
  busyText.textContent = '露西在想…'
}

function setSettings(s: any): void {
  settings = s || {}
  if (!modalOpen) fillForm()
  applyVoiceUI()
}

function fillForm(): void {
  const s = settings || {}
  $<HTMLInputElement>('set-api-key').value = ''
  $<HTMLInputElement>('set-api-key').placeholder = s.hasApiKey ? '已保存 · 留空保持不变' : '输入 DeepSeek API Key'
  $('key-state').textContent = s.hasApiKey ? '已配置' : '未配置'
  $<HTMLInputElement>('set-clear-key').checked = false
  $<HTMLInputElement>('set-model').value = s.model || ''
  $<HTMLInputElement>('set-base').value = s.apiBaseUrl || ''
  $<HTMLInputElement>('set-voice').checked = !!s.voiceEnabled
  $<HTMLInputElement>('set-wake').checked = !!s.wakeWordRequired
  $<HTMLInputElement>('set-wake-word').value = s.wakeWord || 'lucy'
  $<HTMLInputElement>('set-tts-voice').value = s.ttsVoice || ''
  $<HTMLInputElement>('set-tts-rate').value = String(s.ttsRate ?? 2)
  $<HTMLInputElement>('set-speak').checked = !!s.speakReplies
  $<HTMLInputElement>('set-stt-url').value = s.sttUrl || ''
  $<HTMLInputElement>('set-stt-key').value = ''
  $<HTMLInputElement>('set-tts-url').value = s.ttsUrl || ''
  $<HTMLInputElement>('set-tts-key').value = ''
  $<HTMLInputElement>('set-confirm').checked = !!s.confirmRisky
  $<HTMLInputElement>('set-autostart').checked = !!s.autoStart
  $<HTMLInputElement>('set-on-top').checked = !!s.petAlwaysOnTop
}

function openSettings(open: boolean): void {
  modalOpen = open
  $('settings-modal').classList.toggle('hidden', !open)
  if (open) fillForm()
}

async function saveSettings(): Promise<void> {
  const payload: Record<string, any> = {
    model: $<HTMLInputElement>('set-model').value.trim(),
    apiBaseUrl: $<HTMLInputElement>('set-base').value.trim(),
    voiceEnabled: $<HTMLInputElement>('set-voice').checked,
    wakeWordRequired: $<HTMLInputElement>('set-wake').checked,
    wakeWord: $<HTMLInputElement>('set-wake-word').value.trim(),
    ttsVoice: $<HTMLInputElement>('set-tts-voice').value.trim(),
    ttsRate: Number($<HTMLInputElement>('set-tts-rate').value || 2),
    speakReplies: $<HTMLInputElement>('set-speak').checked,
    sttUrl: $<HTMLInputElement>('set-stt-url').value.trim(),
    ttsUrl: $<HTMLInputElement>('set-tts-url').value.trim(),
    confirmRisky: $<HTMLInputElement>('set-confirm').checked,
    autoStart: $<HTMLInputElement>('set-autostart').checked,
    petAlwaysOnTop: $<HTMLInputElement>('set-on-top').checked,
  }
  const newKey = $<HTMLInputElement>('set-api-key').value.trim()
  if (newKey) payload.apiKey = newKey
  if ($<HTMLInputElement>('set-clear-key').checked) payload.clearApiKey = true
  const sttKey = $<HTMLInputElement>('set-stt-key').value.trim()
  const ttsKey = $<HTMLInputElement>('set-tts-key').value.trim()
  if (sttKey) payload.sttApiKey = sttKey
  if (ttsKey) payload.ttsApiKey = ttsKey
  try {
    const r = await window.lucy.updateSettings(payload)
    if (r && r.settings) setSettings(r.settings)
    openSettings(false)
  } catch (e: any) {
    console.error(e)
  }
}

function sendCurrent(): void {
  const text = input.value.trim()
  if (!text || busy) return
  input.value = ''
  input.style.height = 'auto'
  void window.lucy.sendMessage(text).then((r: any) => {
    if (r && r.ok === false) console.warn('send failed', r)
  })
}

function autoGrow(): void {
  input.style.height = 'auto'
  input.style.height = Math.min(120, Math.max(40, input.scrollHeight)) + 'px'
}

input.addEventListener('input', autoGrow)
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    sendCurrent()
  }
})
sendBtn.addEventListener('click', sendCurrent)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalOpen) openSettings(false)
})
$('btn-hide').addEventListener('click', () => window.lucy.hideChat())
$('btn-settings').addEventListener('click', () => openSettings(true))
$('settings-close').addEventListener('click', () => openSettings(false))
$('settings-cancel').addEventListener('click', () => openSettings(false))
$('settings-save').addEventListener('click', () => { void saveSettings() })
$('btn-folder').addEventListener('click', () => window.lucy.openDataFolder())
$('btn-quit').addEventListener('click', () => window.lucy.quitApp())
$('btn-clear').addEventListener('click', () => { void window.lucy.clearChat(); renderHistory([]) })
document.querySelectorAll<HTMLButtonElement>('.chip').forEach(btn => {
  btn.addEventListener('click', () => {
    input.value = btn.dataset.say || ''
    autoGrow()
    sendCurrent()
  })
})

window.lucy.onEvent((ev) => {
  if (!ev || !ev.type) return
  switch (ev.type) {
    case 'chat_message': addMessage(ev.message); break
    case 'history': renderHistory(ev.messages || []); break
    case 'settings': setSettings(ev.settings); break
    case 'voice_config': setSettings(ev.settings || settings); break
    case 'busy': setBusy(!!ev.busy); break
    case 'mute': muted = !!ev.muted; applyVoiceUI(); break
    case 'voice_state': voiceState = String(ev.state || ''); voiceDetail = String(ev.detail || ''); applyVoiceUI(); break
    case 'open_settings': openSettings(true); break
  }
})

async function boot(): Promise<void> {
  try {
    const st = await window.lucy.getState()
    settings = st.settings || {}
    muted = !!st.muted
    voiceState = st.voiceStatus || 'starting'
    voiceDetail = st.voiceDetail || ''
    fillForm()
    renderHistory(st.history || [])
    setBusy(!!st.busy)
    applyVoiceUI()
  } catch (e) { console.error('boot failed', e) }
}
void boot()
