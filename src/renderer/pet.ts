import * as THREE from 'three'
import { createLucy, type LucyRig } from './lucyModel'
import { createVRMLucy } from './vrmLucy'
import { VoiceListener } from './voice'

const stage = document.getElementById('stage') as HTMLDivElement
const bubble = document.getElementById('bubble') as HTMLDivElement
const bubbleText = document.getElementById('bubble-text') as HTMLSpanElement
const mic = document.getElementById('mic') as HTMLDivElement

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' })
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
renderer.setSize(window.innerWidth, window.innerHeight)
renderer.setClearColor(0x000000, 0)
renderer.outputColorSpace = THREE.SRGBColorSpace
renderer.toneMapping = THREE.ACESFilmicToneMapping
renderer.toneMappingExposure = 0.95
stage.appendChild(renderer.domElement)
renderer.domElement.style.display = 'block'

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(27, window.innerWidth / window.innerHeight, 0.1, 30)
camera.position.set(0, 1.36, 6.25)
camera.lookAt(0, 1.19, 0)

scene.add(new THREE.HemisphereLight(0xd9f4ff, 0x1b0e25, 0.36))
const key = new THREE.DirectionalLight(0xfff3ee, 0.58)
key.position.set(2.4, 3.6, 4.6)
scene.add(key)
const fill = new THREE.DirectionalLight(0x7bdfff, 0.12)
fill.position.set(-3.2, 1.8, 2.6)
scene.add(fill)
const rimCyan = new THREE.PointLight(0x55e9ff, 3.5, 6, 2)
rimCyan.position.set(-1.15, 2.05, -1.25)
scene.add(rimCyan)
const rimPink = new THREE.PointLight(0xff58c7, 3, 6, 2)
rimPink.position.set(1.25, 1.65, -1.4)
scene.add(rimPink)
const rimWarm = new THREE.PointLight(0xffb58a, 1.2, 4, 2)
rimWarm.position.set(0.2, 0.55, 1.2)
scene.add(rimWarm)

// Soft contact shadow (transparent window friendly)
const shadowCanvas = document.createElement('canvas')
shadowCanvas.width = 256
shadowCanvas.height = 128
const sctx = shadowCanvas.getContext('2d')!
const grad = sctx.createRadialGradient(128, 64, 2, 128, 64, 120)
grad.addColorStop(0, 'rgba(0,0,0,0.52)')
grad.addColorStop(0.55, 'rgba(0,0,0,0.28)')
grad.addColorStop(1, 'rgba(0,0,0,0)')
sctx.fillStyle = grad
sctx.fillRect(0, 0, 256, 128)
const shadowTex = new THREE.CanvasTexture(shadowCanvas)
const shadow = new THREE.Mesh(
  new THREE.PlaneGeometry(1.15, 0.56),
  new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.9 }),
)
shadow.rotation.x = -Math.PI / 2
shadow.position.set(0, 0.004, 0.03)
scene.add(shadow)

let rig: LucyRig = createLucy()
scene.add(rig.root)
void createVRMLucy().then((vrmRig) => {
  if (!vrmRig) return
  scene.remove(rig.root)
  rig = vrmRig
  scene.add(rig.root)
}).catch((err) => { console.warn('VRM load failed, keeping procedural fallback:', err) })

let petState = 'idle'
let settings: any = { voiceEnabled: true, wakeWordRequired: false }
let muted = false
let smoke = false
let voiceActive = false
let voiceStarting = false
let voice: VoiceListener | null = null
let audioPlaying = false
let audioEl: HTMLAudioElement | null = null
let bubbleHideAt = 0
let pointerX = 0
let pointerY = 0
let headLook = 0
let blinkCountdown = 2.6
let blinkT = -1
let interactive = false
let drag: { id: number; lastX: number; lastY: number; startX: number; startY: number; moved: boolean } | null = null

const raycaster = new THREE.Raycaster()
const ndc = new THREE.Vector2()

function hitModel(clientX: number, clientY: number): boolean {
  ndc.x = (clientX / window.innerWidth) * 2 - 1
  ndc.y = -(clientY / window.innerHeight) * 2 + 1
  raycaster.setFromCamera(ndc, camera)
  rig.root.updateMatrixWorld(true)
  const hits = raycaster.intersectObject(rig.root, true)
  return hits.length > 0
}

function insideBubble(clientX: number, clientY: number): boolean {
  if (!bubble.classList.contains('show')) return false
  const r = bubble.getBoundingClientRect()
  return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom
}

function setInteractive(v: boolean): void {
  if (interactive === v) return
  interactive = v
  window.lucy.setIgnoreMouse(!v)
  document.body.classList.toggle('over-pet', v)
}

function showBubble(text: string, kind: 'user' | 'assistant', ttl = 6000): void {
  const clean = text.replace(/\s+/g, ' ').trim()
  bubbleText.textContent = clean.length > 230 ? clean.slice(0, 228) + '…' : clean
  bubble.dataset.kind = kind
  bubble.classList.add('show')
  bubbleHideAt = performance.now() + ttl
}

function setStatus(state: string): void {
  mic.dataset.state = state
  mic.title = state === 'listening' ? '常开监听中 · Ctrl+Shift+M 静音' : state === 'muted' ? '麦克风已静音' : state === 'error' ? '麦克风不可用' : state
}

async function applyVoice(): Promise<void> {
  if (!voice) {
    voice = new VoiceListener()
    voice.onUtterance = (wav) => {
      voice?.suppress(true)
      window.lucy.voiceUtterance(wav)
    }
  }
  if (voiceStarting) return
  const shouldRun = !!settings.voiceEnabled && !muted && !smoke
  if (shouldRun) {
    if (voice.isRunning()) { voice.suppress(false); return }
    voiceStarting = true
    try {
      await voice.start()
      voiceActive = true
      setStatus('listening')
      window.lucy.voiceState('listening')
    } catch (e: any) {
      voiceActive = false
      const msg = String(e?.message || e)
      console.warn('[voice] mic unavailable', msg)
      setStatus('error')
      window.lucy.voiceState('error', msg.slice(0, 140))
    } finally {
      voiceStarting = false
    }
  } else {
    if (voice.isRunning()) await voice.stop()
    voiceActive = false
    setStatus(muted ? 'muted' : (settings.voiceEnabled ? 'starting' : 'disabled'))
  }
}

function stopAudio(): void {
  try { audioEl?.pause() } catch {}
  audioEl = null
  audioPlaying = false
}

function playSpeech(ev: any): void {
  stopAudio()
  voice?.suppress(true)
  petState = 'speaking'
  try {
    const audio = new Audio(`data:${ev.mime || 'audio/wav'};base64,${ev.audioBase64}`)
    audioEl = audio
    audioPlaying = true
    audio.onended = () => {
      if (audioEl === audio) {
        audioPlaying = false
        audioEl = null
        petState = 'idle'
        window.lucy.voiceTtsEnded()
      }
    }
    audio.onerror = () => {
      if (audioEl === audio) {
        audioPlaying = false
        audioEl = null
        petState = 'idle'
        window.lucy.voiceTtsEnded()
      }
    }
    void audio.play().catch(() => {
      if (audioEl === audio) {
        audioPlaying = false
        audioEl = null
        petState = 'idle'
        window.lucy.voiceTtsEnded()
      }
    })
  } catch {
    audioPlaying = false
    petState = 'idle'
    window.lucy.voiceTtsEnded()
  }
}

function setPetState(state: string): void {
  petState = state
  if (state === 'idle' && !audioPlaying) {
    voice?.suppress(false)
  }
  if (state === 'thinking' || state === 'speaking') {
    voice?.suppress(true)
  }
}

window.lucy.onEvent((ev) => {
  if (!ev || !ev.type) return
  switch (ev.type) {
    case 'state':
      settings = ev.settings || settings
      muted = !!ev.muted
      smoke = !!ev.smoke
      setStatus(muted ? 'muted' : (ev.voiceStatus || 'starting'))
      void applyVoice()
      break
    case 'settings':
    case 'voice_config':
      settings = ev.settings || settings
      void applyVoice()
      break
    case 'mute':
      muted = !!ev.muted
      if (muted) stopAudio()
      void applyVoice()
      if (muted) setStatus('muted')
      break
    case 'pet_bubble':
      showBubble(String(ev.text || ''), ev.kind === 'user' ? 'user' : 'assistant', Number(ev.ttl || 6500))
      break
    case 'pointer': {
      // Main process polls screen.getCursorScreenPoint() and pushes the
      // window-relative position here. This works even while the window is
      // click-through, so hover can reliably re-enable mouse input.
      if (drag) break
      if (!ev.inside) {
        pointerX = 0
        pointerY = 0
        setInteractive(false)
        break
      }
      const x = Number(ev.x || 0)
      const y = Number(ev.y || 0)
      pointerX = (x / window.innerWidth) * 2 - 1
      pointerY = (y / window.innerHeight) * 2 - 1
      setInteractive(hitModel(x, y) || insideBubble(x, y))
      break
    }
    case 'pet_state':
      setPetState(String(ev.state || 'idle'))
      break
    case 'voice_speak':
      playSpeech(ev)
      break
    case 'voice_state':
      if (ev.state === 'error') setStatus('error')
      else if (ev.state === 'disabled') setStatus('disabled')
      else if (ev.state === 'muted') setStatus('muted')
      else if (!muted && settings.voiceEnabled && ev.state === 'listening') setStatus('listening')
      break
  }
})

async function boot(): Promise<void> {
  try {
    const st = await window.lucy.getState()
    settings = st.settings || settings
    muted = !!st.muted
    smoke = !!st.smoke
    setStatus(muted ? 'muted' : (st.voiceStatus || 'starting'))
    void applyVoice()
  } catch (e) { console.warn('state failed', e) }
  // Until the pointer is over the actual 3D silhouette, clicks pass through.
  window.lucy.setIgnoreMouse(true)
}

// Pointer position / interactivity is driven by the main-process cursor
// polling above. The old local mousemove handler conflicted with it (the
// first real mousemove after enabling input used different client coordinates
// and immediately flipped the window back to click-through).
const canvas = renderer.domElement
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  if (!hitModel(e.clientX, e.clientY) && !insideBubble(e.clientX, e.clientY)) return
  drag = { id: e.pointerId, lastX: e.screenX, lastY: e.screenY, startX: e.screenX, startY: e.screenY, moved: false }
  try { canvas.setPointerCapture(e.pointerId) } catch {}
  setInteractive(true)
  e.preventDefault()
})
window.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  const dx = e.screenX - drag.lastX
  const dy = e.screenY - drag.lastY
  drag.lastX = e.screenX
  drag.lastY = e.screenY
  if (!drag.moved && Math.abs(e.screenX - drag.startX) + Math.abs(e.screenY - drag.startY) > 4) drag.moved = true
  if (dx !== 0 || dy !== 0) window.lucy.movePetBy(dx, dy)
})
window.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  const wasMoved = drag.moved
  drag = null
  try { canvas.releasePointerCapture(e.pointerId) } catch {}
  if (wasMoved) window.lucy.savePetPosition()
  else window.lucy.openChat()
  // Re-evaluate at the release point so a click immediately after a drag
  // still works even before the cursor moves again.
  setInteractive(hitModel(e.clientX, e.clientY) || insideBubble(e.clientX, e.clientY))
})

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
})

let last = performance.now()
let elapsed = 0
function frame(now: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000))
  last = now
  elapsed += dt
  // blink loop
  blinkCountdown -= dt
  if (blinkT < 0 && blinkCountdown <= 0) blinkT = 0
  if (blinkT >= 0) {
    blinkT += dt
    const dur = 0.14
    if (blinkT >= dur) { blinkT = -1; blinkCountdown = 2.4 + Math.random() * 3.2; rig.setBlink(1) }
    else rig.setBlink(1 - Math.sin((blinkT / dur) * Math.PI) * 0.93)
  }
  rig.update(elapsed, dt, petState)
  // cursor-following head look (only when pointer is near/over the pet)
  const targetLook = interactive ? THREE.MathUtils.clamp(pointerX * 0.32, -0.3, 0.3) : 0
  headLook += (targetLook - headLook) * Math.min(1, dt * 4.5)
  rig.head.rotation.y = headLook + Math.sin(elapsed * 0.5) * 0.03
  if (petState === 'listening') rig.head.rotation.x += -0.02
  // bubble fade
  if (bubble.classList.contains('show') && performance.now() > bubbleHideAt) bubble.classList.remove('show')
  // breathing halo pulse
  rimCyan.intensity = 3.5 + Math.sin(elapsed * 1.3) * 0.8
  rimPink.intensity = 3 + Math.sin(elapsed * 1.1 + 1.4) * 0.7
  renderer.render(scene, camera)
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
void boot()
