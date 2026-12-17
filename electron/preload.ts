import { contextBridge, ipcRenderer } from 'electron'

const api = {
  getState: () => ipcRenderer.invoke('app:get-state'),
  sendMessage: (text: string) => ipcRenderer.invoke('chat:send', text),
  clearChat: () => ipcRenderer.invoke('chat:clear'),
  updateSettings: (partial: Record<string, any>) => ipcRenderer.invoke('settings:update', partial),
  openDataFolder: () => ipcRenderer.send('app:open-data'),
  quitApp: () => ipcRenderer.send('app:quit'),
  openChat: () => ipcRenderer.send('app:open-chat'),
  hideChat: () => ipcRenderer.send('chat:hide'),
  setIgnoreMouse: (ignore: boolean) => ipcRenderer.send('pet:set-ignore-mouse', ignore),
  movePetBy: (dx: number, dy: number) => ipcRenderer.send('pet:move-by', dx, dy),
  savePetPosition: () => ipcRenderer.send('pet:save-position'),
  voiceUtterance: (wav: Uint8Array) => ipcRenderer.send('voice:utterance', wav),
  voiceTtsEnded: () => ipcRenderer.send('voice:tts-ended'),
  voiceState: (state: string, detail?: string) => ipcRenderer.send('voice:state', { state, detail }),
  getVrmData: () => ipcRenderer.invoke('model:get-vrm'),
  getAnimationData: () => ipcRenderer.invoke('model:get-animation'),
  onEvent: (cb: (event: any) => void) => {
    const listener = (_e: any, payload: any) => cb(payload)
    ipcRenderer.on('lucy:event', listener)
    return () => ipcRenderer.removeListener('lucy:event', listener)
  },
}

contextBridge.exposeInMainWorld('lucy', api)
export type LucyApi = typeof api
