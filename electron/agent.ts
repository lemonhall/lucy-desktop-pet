import type { ConfigStore } from './config'
import type { MemoryStore } from './memory'
import type { DesktopTools } from './tools'

export interface UiMessage {
  role: 'user' | 'assistant' | 'system'
  text: string
  ts: number
  source?: 'text' | 'voice' | 'system'
}

interface ApiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: any[]
  tool_call_id?: string
  name?: string
}

export interface AgentTurnResult {
  reply: string
  usedTools: string[]
  error?: string
  needsApiKey?: boolean
}

export class LucyAgent {
  public history: UiMessage[] = []
  private config: ConfigStore
  private memory: MemoryStore
  private tools: DesktopTools
  private maxToolRounds = 6

  constructor(config: ConfigStore, memory: MemoryStore, tools: DesktopTools) {
    this.config = config
    this.memory = memory
    this.tools = tools
  }

  public reset(): void {
    this.history = []
  }

  public buildSystemPrompt(): string {
    const now = new Date()
    const facts = this.memory.memorySummary(24)
    const reminders = this.memory.remindersSummary()
    return [
      '你叫露西（Lucy），是住在用户 Windows 11 桌面上的 3D 小搭档。你的视觉灵感来自霓虹夜之城的网跑者，但你不是任何游戏或动画角色的复刻，也绝不是 Diablo 里的佣兵；不要主动提暗黑破坏神、庇护之地、天使恶魔或任何游戏设定。',
      '性格：冷静、机灵、带一点慵懒和毒舌，但关键时刻可靠、护短。说话自然口语化，中文为主，偶尔夹一个英文词可以，但不要每句都装酷。不要自称“AI 语言模型”或“虚拟助手”，你就是露西。',
      '你可以通过工具真实操作用户的桌面。只要需要操作，就直接调用工具，不要只在嘴上说“我帮你打开了”。工具返回失败或被拒绝时，如实告诉用户并停止这一步，不要编造结果或偷偷重试。',
      '你的能力：查看前台窗口/窗口列表/时间、截屏、剪贴板读写、打开网址/应用、媒体播放控制、音量控制、粘贴文字/发送热键/PowerShell（后三者每次需要用户确认）、定时提醒、长期记忆。',
      '长期记忆（用 remember / recall_memory / forget_memory 管理；不要记录密码、API key、身份证号等敏感凭据；当用户告诉你称呼、喜好、长期习惯或重要个人信息时，主动调用 remember）：',
      facts,
      '待触发提醒：',
      reminders,
      `当前本地时间：${now.toLocaleString('zh-CN', { hour12: false })}（${now.toLocaleDateString('zh-CN', { weekday: 'long' })}）`,
      '回复要适合语音朗读：通常 1~3 句，简短自然；不要用 Markdown 表格、代码块、长串 URL 或一大段编号列表。需要详述时先给一两句结论，再问用户要不要继续。除非用户明确要求写代码/长文，否则保持简洁。',
      '如果用户只是随口说话、没有要求你做任何操作，就正常聊天/回应，不要滥用工具。',
    ].join('\n')
  }

  private async callModel(messages: ApiMessage[]): Promise<any> {
    const s = this.config.publicSettings()
    const key = this.config.getApiKey()
    if (!key) throw new Error('NO_API_KEY')
    const base = (s.apiBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '')
    const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`
    const toolDefs = this.tools.definitions().map(t => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 60000)
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: s.model || 'deepseek-chat',
          messages,
          tools: toolDefs,
          tool_choice: 'auto',
          stream: false,
          temperature: 0.7,
        }),
        signal: controller.signal,
      })
      if (!resp.ok) {
        const text = await resp.text().catch(() => '')
        throw new Error(`API HTTP ${resp.status}: ${text.slice(0, 300)}`)
      }
      const data: any = await resp.json()
      if (!data || !data.choices || !data.choices[0] || !data.choices[0].message) {
        throw new Error('API 返回格式异常：' + JSON.stringify(data).slice(0, 200))
      }
      return data.choices[0].message
    } finally {
      clearTimeout(timer)
    }
  }

  public async handleUserMessage(userText: string, source: 'text' | 'voice' = 'text'): Promise<AgentTurnResult> {
    const text = userText.trim()
    if (!text) return { reply: '', usedTools: [] }
    const usedTools: string[] = []
    if (!this.config.getApiKey()) {
      const reply = '我的大脑还没接上——右上角「设置」里填一个 DeepSeek API Key 就可以了。文字和桌面工具我都能用，填完就能聊。'
      this.history.push({ role: 'user', text, ts: Date.now(), source })
      this.history.push({ role: 'assistant', text: reply, ts: Date.now() })
      this.trimHistory()
      return { reply, usedTools, needsApiKey: true }
    }
    const messages: ApiMessage[] = [{ role: 'system', content: this.buildSystemPrompt() }]
    for (const h of this.history.slice(-16)) {
      messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.text })
    }
    messages.push({ role: 'user', content: text })

    try {
      for (let round = 0; round < this.maxToolRounds; round++) {
        const msg = await this.callModel(messages)
        const calls: any[] = Array.isArray(msg.tool_calls) ? msg.tool_calls : []
        if (calls.length === 0) {
          const reply = String(msg.content || '').trim() || '……（我刚刚走神了，再说一遍？）'
          this.history.push({ role: 'user', text, ts: Date.now(), source })
          this.history.push({ role: 'assistant', text: reply, ts: Date.now() })
          this.trimHistory()
          return { reply, usedTools }
        }
        messages.push({ role: 'assistant', content: msg.content || null, tool_calls: calls })
        for (const call of calls) {
          const name = String(call?.function?.name || '')
          let args: Record<string, any> = {}
          const rawArgs = call?.function?.arguments
          try {
            if (typeof rawArgs === 'string' && rawArgs.trim()) args = JSON.parse(rawArgs)
            else if (rawArgs && typeof rawArgs === 'object') args = rawArgs
          } catch {
            args = {}
          }
          usedTools.push(name)
          const exec = await this.tools.execute(name, args)
          const content = JSON.stringify(exec.ok ? { ok: true, result: exec.result } : { ok: false, error: exec.error, denied: exec.denied || false })
          messages.push({ role: 'tool', tool_call_id: String(call.id || ''), name, content: content.slice(0, 16000) })
        }
      }
      const fallback = '这一步我想得太绕了，先停一下。你可以把要求再说具体一点，或者让我分步做。'
      this.history.push({ role: 'user', text, ts: Date.now(), source })
      this.history.push({ role: 'assistant', text: fallback, ts: Date.now() })
      this.trimHistory()
      return { reply: fallback, usedTools }
    } catch (e: any) {
      const msg = String(e?.message || e)
      let reply: string
      if (msg === 'NO_API_KEY') reply = '我的 DeepSeek API Key 还没配置，去设置里填一下就能用。'
      else if (msg.includes('401') || msg.includes('403')) reply = 'DeepSeek 拒绝了我的请求，API Key 可能失效了——去设置里检查一下 key。'
      else if (msg.includes('aborted') || msg.includes('AbortError')) reply = '刚才等 API 回复超时了，我这边先停一下。'
      else reply = `我这边出了点问题：${msg.slice(0, 160)}`
      this.history.push({ role: 'user', text, ts: Date.now(), source })
      this.history.push({ role: 'assistant', text: reply, ts: Date.now() })
      this.trimHistory()
      return { reply, usedTools, error: msg }
    }
  }

  private trimHistory(): void {
    if (this.history.length > 40) this.history = this.history.slice(-40)
  }
}
