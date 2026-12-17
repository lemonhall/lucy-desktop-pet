import { app, clipboard, desktopCapturer, dialog, screen, shell } from 'electron'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { parseJsonOutput, runPwshFile } from './ps'
import type { ConfigStore, PublicSettings } from './config'
import type { MemoryStore, Reminder } from './memory'

export type ToolRisk = 'observe' | 'action' | 'confirm'

export interface ToolDef {
  name: string
  description: string
  parameters: Record<string, any>
  risk: ToolRisk
}

export interface ToolExecutionResult {
  ok: boolean
  result?: any
  error?: string
  denied?: boolean
}

export type ConfirmHandler = (name: string, risk: ToolRisk, description: string, args: Record<string, any>) => Promise<boolean>
export type ReminderHandler = (reminder: Reminder) => void

function schemaString(description: string): any { return { type: 'string', description } }

export class DesktopTools {
  private config: ConfigStore
  private memory: MemoryStore
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private confirmHandler: ConfirmHandler
  private reminderHandler: ReminderHandler | null = null
  public auditPath: string

  constructor(config: ConfigStore, memory: MemoryStore) {
    this.config = config
    this.memory = memory
    this.auditPath = path.join(config.dataDirectory(), 'audit.log')
    this.confirmHandler = async (name, risk, description) => {
      const res = await dialog.showMessageBox({
        type: 'warning',
        title: '露西想操作你的桌面',
        message: description,
        detail: `工具：${name}（${risk === 'confirm' ? '需要确认' : risk}）\n仅在本次操作生效。`,
        buttons: ['允许一次', '拒绝'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      return res.response === 0
    }
  }

  public setConfirmHandler(fn: ConfirmHandler): void { this.confirmHandler = fn }
  public setReminderHandler(fn: ReminderHandler): void { this.reminderHandler = fn }

  public definitions(): ToolDef[] {
    const noParams = { type: 'object', properties: {}, additionalProperties: false }
    return [
      { name: 'get_time', risk: 'observe', description: '获取当前本地时间、日期和星期。', parameters: noParams },
      { name: 'get_active_window', risk: 'observe', description: '查看当前前台窗口的标题和进程。', parameters: noParams },
      { name: 'list_windows', risk: 'observe', description: '列出桌面上打开的可见窗口（进程、标题、PID）。', parameters: noParams },
      {
        name: 'take_screenshot', risk: 'observe', description: '截取主显示器屏幕，保存为 PNG 并返回文件路径。只保存到本地，不会上传。',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
      },
      { name: 'clipboard_read', risk: 'observe', description: '读取当前系统剪贴板里的文本（只读）。', parameters: noParams },
      {
        name: 'clipboard_write', risk: 'action', description: '把一段文本写入系统剪贴板（覆盖原内容）。',
        parameters: { type: 'object', properties: { text: schemaString('要写入的文本') }, required: ['text'], additionalProperties: false },
      },
      {
        name: 'open_url', risk: 'action', description: '用系统默认浏览器打开一个 http/https URL。',
        parameters: { type: 'object', properties: { url: schemaString('要打开的 http:// 或 https:// 地址') }, required: ['url'], additionalProperties: false },
      },
      {
        name: 'open_app', risk: 'action', description: '打开本机应用、文件或文件夹。支持 notepad、calc、explorer、paint、terminal、code 等别名，也支持已存在的绝对路径。',
        parameters: { type: 'object', properties: { target: schemaString('应用别名或已存在的绝对路径') }, required: ['target'], additionalProperties: false },
      },
      {
        name: 'media_control', risk: 'action', description: '控制媒体播放：play_pause、next、prev、stop。',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['play_pause', 'next', 'prev', 'stop'] } }, required: ['action'], additionalProperties: false },
      },
      {
        name: 'volume_control', risk: 'action', description: '控制系统音量：up、down、mute。up/down 默认按 5 步。',
        parameters: { type: 'object', properties: { action: { type: 'string', enum: ['up', 'down', 'mute'] }, steps: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['action'], additionalProperties: false },
      },
      {
        name: 'type_text', risk: 'confirm', description: '把文本通过剪贴板粘贴到当前前台窗口。会修改你的剪贴板并在之后恢复；需要用户确认。',
        parameters: { type: 'object', properties: { text: schemaString('要输入到当前窗口的文本') }, required: ['text'], additionalProperties: false },
      },
      {
        name: 'press_hotkey', risk: 'confirm', description: '向当前前台窗口发送组合键，如 ctrl+c、ctrl+shift+s、alt+tab、ctrl+v。需要用户确认。',
        parameters: { type: 'object', properties: { keys: schemaString('用 + 连接的按键，例如 ctrl+s 或 alt+tab') }, required: ['keys'], additionalProperties: false },
      },
      {
        name: 'run_shell', risk: 'confirm', description: '在本机执行一条 PowerShell 命令并返回输出。仅在用户明确同意时使用；需要用户确认。',
        parameters: { type: 'object', properties: { command: schemaString('要执行的 PowerShell 命令') }, required: ['command'], additionalProperties: false },
      },
      {
        name: 'create_reminder', risk: 'action', description: '创建定时提醒（到点弹系统通知并让露西提醒你）。delay_seconds 表示多少秒后；at 为 ISO 时间字符串，二选一。',
        parameters: {
          type: 'object', properties: {
            text: schemaString('提醒内容'),
            delay_seconds: { type: 'number', minimum: 1, description: '多少秒后提醒' },
            at: schemaString('也可用 ISO 时间，如 2026-01-01T09:00:00+08:00'),
          }, required: ['text'], additionalProperties: false,
        },
      },
      { name: 'list_reminders', risk: 'observe', description: '列出尚未触发的提醒。', parameters: noParams },
      {
        name: 'cancel_reminder', risk: 'action', description: '按 id 取消一个提醒。',
        parameters: { type: 'object', properties: { id: schemaString('提醒 id') }, required: ['id'], additionalProperties: false },
      },
      {
        name: 'remember', risk: 'action', description: '把关于用户的重要信息写入长期记忆（称呼、偏好、生日、忌口、常用软件等）。不要存密码、API key、身份证号等敏感凭据。',
        parameters: { type: 'object', properties: { text: schemaString('一句简洁的长期记忆'), importance: { type: 'integer', minimum: 1, maximum: 5 } }, required: ['text'], additionalProperties: false },
      },
      {
        name: 'recall_memory', risk: 'observe', description: '按关键词检索长期记忆。',
        parameters: { type: 'object', properties: { query: schemaString('关键词；留空可列出重要记忆') }, additionalProperties: false },
      },
      {
        name: 'forget_memory', risk: 'action', description: '按关键词或 id 删除长期记忆。',
        parameters: { type: 'object', properties: { query: schemaString('要忘掉的关键词或记忆 id') }, required: ['query'], additionalProperties: false },
      },
    ]
  }

  public riskOf(name: string): ToolRisk {
    return this.definitions().find(t => t.name === name)?.risk ?? 'confirm'
  }

  private writeAudit(name: string, risk: ToolRisk, ok: boolean, summary: string): void {
    try {
      fs.appendFileSync(this.auditPath, JSON.stringify({ ts: new Date().toISOString(), tool: name, risk, ok, summary: summary.slice(0, 300) }) + '\n', 'utf8')
    } catch {}
  }

  public async execute(name: string, args: Record<string, any>): Promise<ToolExecutionResult> {
    const def = this.definitions().find(t => t.name === name)
    if (!def) return { ok: false, error: `未知工具：${name}` }
    const a = args && typeof args === 'object' ? args : {}
    let summary = name
    try {
      if (def.risk === 'confirm') {
        const settings = this.config.publicSettings()
        if (settings.confirmRisky) {
          const desc = this.describeConfirmation(name, a)
          const allowed = await this.confirmHandler(name, def.risk, desc, a)
          if (!allowed) {
            this.writeAudit(name, def.risk, false, 'user denied')
            return { ok: false, denied: true, error: '用户拒绝了这个操作，已停止，不要重试。' }
          }
        }
      }
      let result: any
      switch (name) {
        case 'get_time': result = this.getTime(); break
        case 'get_active_window': result = await this.getActiveWindow(); break
        case 'list_windows': result = await this.listWindows(); break
        case 'take_screenshot': result = await this.takeScreenshot(); summary = result.path; break
        case 'clipboard_read': result = { text: await clipboard.readText() }; summary = `chars=${String(result.text || '').length}`; break
        case 'clipboard_write': this.requireString(a.text, 'text'); await clipboard.writeText(String(a.text)); result = { ok: true, chars: String(a.text).length }; summary = `chars=${result.chars}`; break
        case 'open_url': result = await this.openUrl(String(a.url || '')); summary = String(a.url || ''); break
        case 'open_app': result = await this.openApp(String(a.target || '')); summary = String(a.target || ''); break
        case 'media_control': result = await this.mediaControl(String(a.action || '')); break
        case 'volume_control': result = await this.volumeControl(String(a.action || ''), Number(a.steps || 5)); break
        case 'type_text': result = await this.typeText(String(a.text || '')); summary = `chars=${String(a.text || '').length}`; break
        case 'press_hotkey': result = await this.pressHotkey(String(a.keys || '')); summary = String(a.keys || ''); break
        case 'run_shell': result = await this.runShell(String(a.command || '')); summary = String(a.command || '').slice(0, 120); break
        case 'create_reminder': result = this.createReminder(a); summary = result.reminder?.text || ''; break
        case 'list_reminders': result = { reminders: this.memory.listReminders().map(r => ({ id: r.id, text: r.text, dueAt: new Date(r.dueAt).toLocaleString(), dueAtMs: r.dueAt })) }; break
        case 'cancel_reminder': result = { cancelled: this.cancelReminder(String(a.id || '')) }; break
        case 'remember': result = { ok: true, fact: this.memory.addFact(String(a.text || ''), Number(a.importance || 2)) }; summary = `fact=${result.fact.id}`; break
        case 'recall_memory': result = { facts: this.memory.searchFacts(String(a.query || ''), 12).map(f => ({ id: f.id, text: f.text, importance: f.importance })) }; break
        case 'forget_memory': result = { removed: this.memory.removeFact(String(a.query || '')) }; break
        default: throw new Error(`工具未实现：${name}`)
      }
      this.writeAudit(name, def.risk, true, summary)
      return { ok: true, result }
    } catch (e: any) {
      const err = e?.message || String(e)
      this.writeAudit(name, def.risk, false, err)
      return { ok: false, error: err }
    }
  }

  private requireString(v: any, name: string): void {
    if (typeof v !== 'string' || v.trim() === '') throw new Error(`缺少参数 ${name}`)
  }

  private describeConfirmation(name: string, a: Record<string, any>): string {
    if (name === 'type_text') return `露西想把这段文字输入到你当前窗口：\n\n${String(a.text || '').slice(0, 400)}`
    if (name === 'press_hotkey') return `露西想发送按键组合：${String(a.keys || '')}`
    if (name === 'run_shell') return `露西想执行 PowerShell 命令：\n\n${String(a.command || '').slice(0, 600)}`
    return `露西想使用 ${name}`
  }

  private getTime(): any {
    const now = new Date()
    return {
      iso: now.toISOString(),
      local: now.toLocaleString('zh-CN', { hour12: false }),
      weekday: now.toLocaleString('zh-CN', { weekday: 'long' }),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
  }

  private async getActiveWindow(): Promise<any> {
    const r = await runPwshFile('win-helper.ps1', ['-Action', 'active-window'], 10000)
    const j = parseJsonOutput(r.stdout)
    if (!j || r.code !== 0) throw new Error(r.stderr || 'active-window failed')
    return j
  }

  private async listWindows(): Promise<any> {
    const r = await runPwshFile('win-helper.ps1', ['-Action', 'list-windows'], 15000)
    const j = parseJsonOutput(r.stdout)
    if (!j || r.code !== 0) throw new Error(r.stderr || 'list-windows failed')
    return j
  }

  private async takeScreenshot(): Promise<any> {
    const display = screen.getPrimaryDisplay()
    const size = display.size
    const scale = Math.min(1, 1600 / Math.max(1, size.width))
    const width = Math.max(320, Math.round(size.width * scale))
    const height = Math.max(200, Math.round(size.height * scale))
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })
    if (!sources.length) throw new Error('没有找到可截图的显示器')
    const img = sources[0].thumbnail
    if (!img || img.isEmpty()) throw new Error('截图返回空图像（Windows 可能禁止了屏幕捕获）')
    const dir = path.join(this.config.dataDirectory(), 'screenshots')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `screen-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
    fs.writeFileSync(file, img.toPNG())
    return { path: file, width: img.getSize().width, height: img.getSize().height }
  }

  private async openUrl(url: string): Promise<any> {
    if (!/^https?:\/\//i.test(url)) throw new Error('只支持 http:// 或 https:// URL；不要用它打开本地文件')
    await shell.openExternal(url)
    return { opened: url }
  }

  private async openApp(target: string): Promise<any> {
    const t = target.trim()
    if (!t) throw new Error('缺少 target')
    const aliases: Record<string, string> = {
      notepad: 'notepad.exe', calc: 'calc.exe', calculator: 'calc.exe', explorer: 'explorer.exe',
      paint: 'mspaint.exe', mspaint: 'mspaint.exe', terminal: 'wt.exe', wt: 'wt.exe',
      cmd: 'cmd.exe', powershell: 'powershell.exe', pwsh: 'pwsh.exe', code: 'code.cmd',
      taskmgr: 'taskmgr.exe', snippingtool: 'snippingtool.exe',
    }
    const key = t.toLowerCase()
    if (aliases[key]) {
      const child = spawn(aliases[key], [], { detached: true, stdio: 'ignore', windowsHide: false })
      child.unref()
      return { launched: aliases[key] }
    }
    if (path.isAbsolute(t) && fs.existsSync(t)) {
      const err = await shell.openPath(t)
      if (err) throw new Error(err)
      return { opened: t }
    }
    throw new Error(`只能打开已知应用别名（${Object.keys(aliases).join(', ')}）或已存在的绝对路径：${t}`)
  }

  private async mediaControl(action: string): Promise<any> {
    const map: Record<string, string> = { play_pause: 'play_pause', next: 'next', prev: 'prev', stop: 'stop' }
    const key = map[action]
    if (!key) throw new Error('media_control 只支持 play_pause / next / prev / stop')
    const r = await runPwshFile('win-helper.ps1', ['-Action', 'key', '-Arg', key], 8000)
    if (r.code !== 0) throw new Error(r.stderr || 'media key failed')
    return { ok: true, action }
  }

  private async volumeControl(action: string, steps: number): Promise<any> {
    let key: string
    let count = 1
    if (action === 'mute') key = 'mute'
    else if (action === 'up') { key = 'vol_up'; count = Math.max(1, Math.min(20, Math.round(steps))) }
    else if (action === 'down') { key = 'vol_down'; count = Math.max(1, Math.min(20, Math.round(steps))) }
    else throw new Error('volume_control 只支持 up / down / mute')
    const r = await runPwshFile('win-helper.ps1', ['-Action', 'key', '-Arg', key, '-Count', String(count)], 12000)
    if (r.code !== 0) throw new Error(r.stderr || 'volume key failed')
    return { ok: true, action, steps: count }
  }

  private async typeText(text: string): Promise<any> {
    if (!text) throw new Error('没有要输入的文字')
    const old = await clipboard.readText()
    await clipboard.writeText(text)
    try {
      const r = await runPwshFile('win-helper.ps1', ['-Action', 'hotkey', '-Arg', 'ctrl+v'], 8000)
      if (r.code !== 0) throw new Error(r.stderr || 'paste failed')
      await new Promise(r => setTimeout(r, 500))
      return { ok: true, chars: text.length }
    } finally {
      // Restore the previous clipboard text after the paste has been consumed.
      setTimeout(() => { try { clipboard.writeText(old) } catch {} }, 350)
    }
  }

  private async pressHotkey(keys: string): Promise<any> {
    const clean = keys.trim()
    if (!/^[A-Za-z0-9_+\- ]+$/.test(clean)) throw new Error('热键格式不支持；用 + 连接，例如 ctrl+s')
    const r = await runPwshFile('win-helper.ps1', ['-Action', 'hotkey', '-Arg', clean], 8000)
    if (r.code !== 0) throw new Error(r.stderr || 'hotkey failed')
    return { ok: true, keys: clean }
  }

  private async runShell(command: string): Promise<any> {
    const cmd = command.trim()
    if (!cmd) throw new Error('没有可执行的命令')
    return await new Promise((resolve, reject) => {
      let stdout = ''
      let stderr = ''
      let timedOut = false
      const p = spawn('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const timer = setTimeout(() => { timedOut = true; try { p.kill() } catch {} }, 30000)
      p.stdout?.setEncoding('utf8')
      p.stderr?.setEncoding('utf8')
      p.stdout?.on('data', (d: string) => { stdout += d })
      p.stderr?.on('data', (d: string) => { stderr += d })
      p.on('error', err => { clearTimeout(timer); reject(err) })
      p.on('close', code => {
        clearTimeout(timer)
        resolve({ exit_code: code, timed_out: timedOut, stdout: stdout.slice(0, 20000), stderr: stderr.slice(0, 4000) })
      })
    })
  }

  private createReminder(a: Record<string, any>): any {
    const text = String(a.text || '').trim()
    if (!text) throw new Error('缺少提醒内容 text')
    let dueAt: number
    if (typeof a.delay_seconds === 'number' && Number.isFinite(a.delay_seconds)) {
      dueAt = Date.now() + Math.max(1, a.delay_seconds) * 1000
    } else if (typeof a.at === 'string' && a.at.trim()) {
      dueAt = Date.parse(a.at)
      if (!Number.isFinite(dueAt)) throw new Error('at 不是有效的 ISO 时间')
    } else {
      throw new Error('需要 delay_seconds 或 at 其中一个')
    }
    if (dueAt <= Date.now()) throw new Error('提醒时间已经过去了')
    const reminder = this.memory.addReminder(text, dueAt)
    this.scheduleReminder(reminder)
    return { ok: true, reminder: { id: reminder.id, text: reminder.text, dueAt: new Date(reminder.dueAt).toLocaleString() } }
  }

  public scheduleAllReminders(): void {
    for (const r of this.memory.listReminders()) this.scheduleReminder(r)
  }

  private scheduleReminder(r: Reminder): void {
    this.cancelTimer(r.id)
    const delay = Math.max(0, r.dueAt - Date.now())
    if (delay > 2147480000) return // longer than ~24d: will be picked up on a later start
    const timer = setTimeout(() => {
      this.timers.delete(r.id)
      if (r.fired) return
      this.memory.markFired(r.id)
      this.reminderHandler?.(r)
    }, delay)
    this.timers.set(r.id, timer)
  }

  private cancelTimer(id: string): void {
    const t = this.timers.get(id)
    if (t) { clearTimeout(t); this.timers.delete(id) }
  }

  private cancelReminder(id: string): boolean {
    this.cancelTimer(id)
    return this.memory.cancelReminder(id)
  }
}
