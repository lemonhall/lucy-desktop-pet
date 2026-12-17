import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, type VRM } from '@pixiv/three-vrm'
import { VRMAnimationLoaderPlugin, createVRMAnimationClip, type VRMAnimation } from '@pixiv/three-vrm-animation'
import type { LucyRig } from './lucyModel'

/** Load the optional free "自然な立ち待機モーション" VRMA (not committed). */
async function loadIdleVrma(): Promise<VRMAnimation | null> {
  try {
    const data: any = await window.lucy.getAnimationData()
    if (!data || data.byteLength < 1000) return null
    const bytes = data instanceof ArrayBuffer
      ? new Uint8Array(data)
      : new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength)
    const loader = new GLTFLoader()
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser))
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const gltf: any = await new Promise((resolve, reject) => {
      loader.parse(buffer, '', (g) => resolve(g), (err) => reject(err))
    })
    const animations = gltf.userData.vrmAnimations as VRMAnimation[] | undefined
    return animations && animations.length ? animations[0] : null
  } catch (e) {
    console.warn('VRMA idle load failed:', e)
    return null
  }
}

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
  const lua = humanoid?.getNormalizedBoneNode('leftUpperArm')
  const rua = humanoid?.getNormalizedBoneNode('rightUpperArm')
  const lla = humanoid?.getNormalizedBoneNode('leftLowerArm')
  const rla = humanoid?.getNormalizedBoneNode('rightLowerArm')

  // Prefer a real pre-made VRMA idle motion. If the local file is missing (for
  // example on a fresh GitHub clone) fall back to the simple hanging-arm pose.
  let mixer: THREE.AnimationMixer | null = null
  let idleAction: THREE.AnimationAction | null = null
  const idleAnim = await loadIdleVrma()
  if (idleAnim) {
    try {
      const clip = createVRMAnimationClip(idleAnim, vrm)
      mixer = new THREE.AnimationMixer(vrm.scene)
      idleAction = mixer.clipAction(clip)
      idleAction.setLoop(THREE.LoopRepeat, Infinity)
      idleAction.play()
      mixer.update(0)
      console.log('[vrm] idle VRMA loaded; duration=' + clip.duration.toFixed(2) + 's tracks=' + clip.tracks.length)
    } catch (e) {
      console.warn('VRMA idle bind failed, using manual pose:', e)
      mixer = null
      idleAction = null
    }
  } else {
    console.log('[vrm] no VRMA idle file; using manual hanging-arm pose')
  }
  if (!mixer) {
    // Fallback: relax the T-pose into a simple hanging-arm standing pose.
    if (lua) lua.rotation.z = 1.22
    if (rua) rua.rotation.z = -1.22
    if (lla) lla.rotation.z = 0
    if (rla) rla.rotation.z = 0
  }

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
    if (mixer) {
      // Mixer drives normalized humanoid bones; vrm.update() then applies them
      // to the render bones, expressions and spring bones.
      if (blinkName) setExp(blinkName, 1 - blinkValue)
      if (mouthName) setExp(mouthName, state === 'speaking' ? mouthValue * 0.85 : 0)
      mixer.update(Math.min(0.05, Math.max(0.001, dt)))
      model.update(Math.min(0.05, Math.max(0.001, dt)))
      return
    }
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

    model.update(Math.min(0.05, Math.max(0.001, dt)))
  }

  return { root, head: headProxy, setMouth, setBlink, update }
}
