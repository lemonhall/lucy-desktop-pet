interface LucyEvent { type: string; [k: string]: any }
interface LucyApi {
  getState(): Promise<any>
  sendMessage(text: string): Promise<any>
  clearChat(): Promise<any>
  updateSettings(partial: Record<string, any>): Promise<any>
  openDataFolder(): void
  quitApp(): void
  openChat(): void
  hideChat(): void
  setIgnoreMouse(ignore: boolean): void
  movePetBy(dx: number, dy: number): void
  savePetPosition(): void
  voiceUtterance(wav: Uint8Array): void
  voiceTtsEnded(): void
  voiceState(state: string, detail?: string): void
  getVrmData(): Promise<Uint8Array | null>
  getAnimationData(): Promise<Uint8Array | null>
  onEvent(cb: (event: LucyEvent) => void): () => void
}
interface Window { lucy: LucyApi }
