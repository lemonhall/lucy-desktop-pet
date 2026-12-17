import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { randomUUID } from 'node:crypto'

export interface Fact {
  id: string
  text: string
  createdAt: number
  importance: number
}

export interface Reminder {
  id: string
  text: string
  dueAt: number
  fired: boolean
}

interface MemoryData {
  facts: Fact[]
  reminders: Reminder[]
}

const MAX_FACTS = 120

export class MemoryStore {
  private filePath: string
  private facts: Fact[] = []
  private reminders: Reminder[] = []

  constructor() {
    this.filePath = path.join(app.getPath('userData'), 'memory.json')
    this.load()
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<MemoryData>
        this.facts = Array.isArray(raw.facts) ? raw.facts : []
        this.reminders = Array.isArray(raw.reminders) ? raw.reminders : []
      }
    } catch (e) {
      console.error('[memory] load failed', e)
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true })
    const tmp = this.filePath + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify({ facts: this.facts, reminders: this.reminders }, null, 2), 'utf8')
    fs.renameSync(tmp, this.filePath)
  }

  public listFacts(): Fact[] {
    return this.facts.slice()
  }

  public addFact(text: string, importance = 2): Fact {
    const clean = text.trim().slice(0, 500)
    if (!clean) throw new Error('empty memory text')
    const existing = this.facts.find(f => f.text === clean)
    if (existing) {
      existing.createdAt = Date.now()
      existing.importance = Math.max(existing.importance, importance)
      this.save()
      return existing
    }
    const fact: Fact = { id: randomUUID().slice(0, 8), text: clean, createdAt: Date.now(), importance: Math.max(1, Math.min(5, Math.round(importance))) }
    this.facts.push(fact)
    while (this.facts.length > MAX_FACTS) {
      this.facts.sort((a, b) => a.importance - b.importance || a.createdAt - b.createdAt)
      this.facts.shift()
    }
    this.save()
    return fact
  }

  public removeFact(query: string): number {
    const q = query.trim().toLowerCase()
    if (!q) return 0
    const before = this.facts.length
    this.facts = this.facts.filter(f => f.id !== q && !f.text.toLowerCase().includes(q))
    const removed = before - this.facts.length
    if (removed > 0) this.save()
    return removed
  }

  public searchFacts(query: string, limit = 8): Fact[] {
    const q = query.trim().toLowerCase()
    if (!q) return this.facts.slice().sort((a, b) => b.importance - a.importance || b.createdAt - a.createdAt).slice(0, limit)
    const tokens = q.split(/[\s,，。.、!?！？]+/).filter(t => t.length > 0)
    const scored = this.facts.map(f => {
      const text = f.text.toLowerCase()
      let score = f.importance * 0.2
      if (text.includes(q)) score += 5
      for (const t of tokens) if (text.includes(t)) score += 1
      return { f, score }
    })
    return scored.filter(x => x.score > 0.5).sort((a, b) => b.score - a.score || b.f.createdAt - a.f.createdAt).slice(0, limit).map(x => x.f)
  }

  public listReminders(): Reminder[] {
    return this.reminders.filter(r => !r.fired).sort((a, b) => a.dueAt - b.dueAt)
  }

  public addReminder(text: string, dueAt: number): Reminder {
    const reminder: Reminder = { id: randomUUID().slice(0, 8), text: text.trim().slice(0, 300), dueAt, fired: false }
    this.reminders.push(reminder)
    this.save()
    return reminder
  }

  public cancelReminder(id: string): boolean {
    const before = this.reminders.length
    this.reminders = this.reminders.filter(r => r.id !== id)
    if (this.reminders.length !== before) {
      this.save()
      return true
    }
    return false
  }

  public markFired(id: string): void {
    const r = this.reminders.find(x => x.id === id)
    if (r) { r.fired = true; this.save() }
  }

  public dueReminders(now = Date.now()): Reminder[] {
    return this.reminders.filter(r => !r.fired && r.dueAt <= now)
  }

  public memorySummary(limit = 24): string {
    const facts = this.facts.slice().sort((a, b) => b.importance - a.importance || b.createdAt - a.createdAt).slice(0, limit)
    if (facts.length === 0) return '(目前还没有长期记忆)'
    return facts.map(f => `- [${f.id}] (重要度${f.importance}) ${f.text}`).join('\n')
  }

  public remindersSummary(): string {
    const rs = this.listReminders()
    if (rs.length === 0) return '(无)'
    return rs.map(r => `- [${r.id}] ${new Date(r.dueAt).toLocaleString()} ${r.text}`).join('\n')
  }
}
