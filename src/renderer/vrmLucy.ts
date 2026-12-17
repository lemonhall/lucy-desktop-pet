import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, type VRM } from '@pixiv/three-vrm'
import type { LucyRig } from './lucyModel'

/**
 * Loads the user-supplied Kaoz "Lucy [VRoid] [CyberPunk]" VRM (local, not
 * committed) through @pixiv/three-vrm. Exposes the small LucyRig surface used
 * by pet.ts: root/head proxy, setMouth, setBlink, update.
 */
export async function createVRMLucy(): Promise<LucyRig | null> {
  let data: any = null
  try {
    data = await window.lucy.getVrmData()
  } catch (e) {
    console.warn('VRM IPC failed:', e)
    return null
  }
  if (!data || data.byteLength < 1000) return null
  const bytes = data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength)

  const loader = new GLTFLoader()
  loader.register((parser) => new VRMLoaderPlugin(parser))
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const gltf: any = await new Promise((resolve, reject) => {
    loader.parse(buffer, '', (g) => resolve(g), (err) => reject(err))
  })
  const vrm = gltf.userData.vrm as VRM | undefined
  if (!vrm) {
    console.warn('VRM extension missing in model file')
    return null
  }

  // VRM 0.0 models face -Z; flip so she looks toward our +Z camera.
  const model: VRM = vrm
  const metaVersion = String((vrm.meta as any)?.metaVersion ?? '0')
  if (metaVersion === '0' || (vrm.meta as any)?.metaVersion === undefined) vrm.scene.rotation.y = Math.PI
  vrm.update(0)

  const box = new THREE.Box3().setFromObject(vrm.scene)
  const size = box.getSize(new THREE.Vector3())
  if (!isFinite(size.y) || size.y <= 0.01) {
    console.warn('VRM has invalid bounding box', size)
    return null
  }
  const targetHeight = 2.28
  const scale = targetHeight / size.y
  vrm.scene.scale.multiplyScalar(scale)
  vrm.update(0)
  box.setFromObject(vrm.scene)
  vrm.scene.position.x -= (box.min.x + box.max.x) / 2
  vrm.scene.position.z -= (box.min.z + box.max.z) / 2
  vrm.scene.position.y -= box.min.y

  const root = new THREE.Group()
  root.name = 'lucy-vrm'
  root.add(vrm.scene)

  const humanoid = vrm.humanoid
  // Relax the T-pose into a natural standing pose: arms closer to the body,
  // elbows bent slightly forward and fingers gently curled (instead of the
  // stiff flat "chopsticks" default).
  const nb = (name: string): THREE.Object3D | null | undefined => humanoid?.getNormalizedBoneNode(name as any)
  const lua = nb('leftUpperArm')
  const rua = nb('rightUpperArm')
  const lla = nb('leftLowerArm')
  const rla = nb('rightLowerArm')
  if (lua) lua.rotation.set(0.04, 0.03, 1.44)
  if (rua) rua.rotation.set(0.04, -0.03, -1.44)
  if (lla) lla.rotation.set(0, -0.12, 0.02)
  if (rla) rla.rotation.set(0, 0.12, -0.02)
  // Relax the wrists inward so the hands follow the line of the thighs instead
  // of pointing diagonally away from the body (see the anime pose reference).
  const lh = nb('leftHand')
  const rh = nb('rightHand')
  if (lh) lh.rotation.z = 0.14
  if (rh) rh.rotation.z = -0.14
  for (const side of ['left', 'right']) {
    const s = side === 'left' ? -1 : 1
    for (const [finger, a, b, c] of [['Index', 0.14, 0.2, 0.12], ['Middle', 0.17, 0.22, 0.12], ['Ring', 0.2, 0.24, 0.14], ['Little', 0.24, 0.26, 0.16]] as [string, number, number, number][]) {
      const proximal = nb(`${side}${finger}Proximal`)
      const intermediate = nb(`${side}${finger}Intermediate`)
      const distal = nb(`${side}${finger}Distal`)
      if (proximal) proximal.rotation.z = s * a
      if (intermediate) intermediate.rotation.z = s * b
      if (distal) distal.rotation.z = s * c
    }
    const thumbProximal = nb(`${side}ThumbProximal`)
    const thumbDistal = nb(`${side}ThumbDistal`)
    if (thumbProximal) thumbProximal.rotation.z = s * 0.1
    if (thumbDistal) thumbDistal.rotation.z = s * 0.12
  }
  // Remember the pose so update() can add breathing / idle micro-motion.
  const luaZ = lua ? lua.rotation.z : 0
  const ruaZ = rua ? rua.rotation.z : 0
  const llaY = lla ? lla.rotation.y : 0
  const rlaY = rla ? rla.rotation.y : 0

  const headBone = humanoid?.getNormalizedBoneNode('head')
  const headBase = headBone ? headBone.rotation.clone() : null
  const headProxy = new THREE.Group()
  headProxy.name = 'vrm-head-control'

  const em: any = (vrm as any).expressionManager
  const names: string[] = (em?.expressions || []).map((e: any) => String(e.expressionName || '').toLowerCase())
  const pick = (...cands: string[]): string | null => {
    for (const c of cands) { const hit = names.find(n => n === c.toLowerCase()); if (hit) return hit }
    return null
  }
  const blinkName = pick('blink', 'blink_l', 'blink_r')
  const mouthName = pick('aa', 'a', 'oh', 'o')
  console.log('[vrm] loaded; expressions=' + names.join(','))

  let mouthValue = 0
  let blinkValue = 1
  let baseY = vrm.scene.position.y

  function setExp(name: string | null, v: number): void {
    if (!name || !em) return
    try { em.setValue(name, Math.max(0, Math.min(1, v))) } catch {}
  }

  function setMouth(open: number): void { mouthValue = Math.max(0, Math.min(1, open)) }
  function setBlink(v: number): void { blinkValue = Math.max(0.02, Math.min(1, v)) }

  function update(t: number, dt: number, state: string): void {
    // Apply the tiny control proxy (written by pet.ts for cursor-follow head look).
    if (headBone && headBase) {
      const yaw = headProxy.rotation.y
      const pitch = headProxy.rotation.x
      headBone.rotation.set(headBase.x + pitch * 0.75, headBase.y + yaw * 0.85, headBase.z + Math.sin(t * 0.55) * 0.018)
    }
    headProxy.rotation.x = 0

    if (blinkName) setExp(blinkName, 1 - blinkValue)
    if (mouthName) setExp(mouthName, state === 'speaking' ? mouthValue * 0.85 : 0)
    // breathing: small vertical offset of the whole model
    model.scene.position.y = baseY + Math.sin(t * 1.35) * 0.006

    // Subtle idle sway through the normalized hips/spine.
    const spine = humanoid?.getNormalizedBoneNode('spine')
    if (spine) spine.rotation.z = Math.sin(t * 0.8) * 0.012
    const hips = humanoid?.getNormalizedBoneNode('hips')
    if (hips) hips.rotation.y = Math.sin(t * 0.37) * 0.025
    // Relaxed arm sway + breathing; while speaking the forearms lift a little
    // as a tiny conversational gesture rather than staying statue-still.
    const breathe = Math.sin(t * 1.25)
    if (lua) lua.rotation.z = luaZ + breathe * 0.012
    if (rua) rua.rotation.z = ruaZ - Math.sin(t * 1.25 + 0.4) * 0.012
    const speakingLift = state === 'speaking' ? 0.055 + Math.sin(t * 2.6) * 0.035 : 0
    if (lla) lla.rotation.y = llaY - Math.sin(t * 1.05 + 0.6) * 0.025 - speakingLift
    if (rla) rla.rotation.y = rlaY + Math.sin(t * 1.05 + 1.1) * 0.025 + speakingLift

    model.update(Math.min(0.05, Math.max(0.001, dt)))
  }

  return { root, head: headProxy, setMouth, setBlink, update }
}
