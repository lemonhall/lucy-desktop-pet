import { app } from 'electron'
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

/** App root in dev (repo folder) and when packaged inside app.asar. */
export function appRoot(): string {
  if (app.isPackaged) return app.getAppPath()
  return path.resolve(__dirname, '..', '..')
}

/** Locate a resource both in dev and inside an electron-builder packaged app. */
export function resourcePath(name: string): string {
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath || '', 'app.asar.unpacked', 'resources', name),
        path.join(process.resourcesPath || '', 'resources', name),
        path.join(appRoot(), 'resources', name),
      ]
    : [
        path.join(appRoot(), 'resources', name),
        path.join(app.getAppPath(), 'resources', name),
        path.join(process.resourcesPath || '', 'app.asar.unpacked', 'resources', name),
        path.join(process.resourcesPath || '', 'resources', name),
      ]
  for (const p of candidates) if (fs.existsSync(p)) return p
  return candidates[0]
}

export interface PwshResult { stdout: string; stderr: string; code: number | null; timedOut: boolean }

export function runPwshFile(scriptFile: string, args: string[], timeoutMs = 20000, useWindowsPowerShell = false): Promise<PwshResult> {
  return new Promise(resolve => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let proc: ReturnType<typeof spawn>
    try {
      const exe = useWindowsPowerShell ? 'powershell.exe' : 'pwsh.exe'
      const prefix = useWindowsPowerShell
        ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', resourcePath(scriptFile)]
        : ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', resourcePath(scriptFile)]
      proc = spawn(exe, [...prefix, ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      resolve({ stdout: '', stderr: String(e), code: -1, timedOut: false })
      return
    }
    const timer = setTimeout(() => {
      timedOut = true
      try { proc.kill() } catch {}
    }, timeoutMs)
    proc.stdout?.setEncoding('utf8')
    proc.stderr?.setEncoding('utf8')
    proc.stdout?.on('data', (d: string) => { stdout += d })
    proc.stderr?.on('data', (d: string) => { stderr += d })
    proc.on('error', err => { stderr += String(err) })
    proc.on('close', code => {
      clearTimeout(timer)
      resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code, timedOut })
    })
  })
}

export function parseJsonOutput<T = any>(stdout: string): T | null {
  try { return JSON.parse(stdout.trim().split(/\r?\n/).filter(Boolean).pop() || 'null') as T } catch { return null }
}
