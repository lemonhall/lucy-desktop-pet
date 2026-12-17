import * as THREE from 'three'

/**
 * Lucy-inspired procedural 3D netrunner (original geometry, no external art).
 * Reference traits: white bob with pink/cyan/yellow tips, blue eyes, black
 * high-collar bodysuit with red piping, cropped white puffer jacket, glowing
 * cyan cyberware lines, thigh rig + glossy thigh-high boots.
 */

export interface LucyRig {
  root: THREE.Group
  head: THREE.Group
  hair?: THREE.Group
  eyeL?: THREE.Group
  eyeR?: THREE.Group
  mouthOpen?: THREE.Mesh
  mouthGroup?: THREE.Group
  chest?: THREE.Group
  aura?: THREE.Group
  setMouth(open: number): void
  setBlink(v: number): void
  update(t: number, dt: number, state: string): void
}

const SKIN = 0xffe1d8
const HAIR = 0xf2f6ff
const PINK = 0xff5fc8
const CYAN = 0x48e6ff
const YELLOW = 0xffd355

function std(color: number, roughness = 0.5, metalness = 0.05, extra: any = {}): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra })
}

function ellipsoid(rx: number, ry: number, rz: number, mat: THREE.Material, pos: [number, number, number], seg = 20): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, seg, Math.max(10, Math.round(seg * 0.7))), mat)
  mesh.position.set(pos[0], pos[1], pos[2])
  mesh.scale.set(rx, ry, rz)
  return mesh
}

function capsuleBetween(a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material, radialSegments = 14): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a)
  const len = dir.length()
  const geo = new THREE.CapsuleGeometry(radius, Math.max(0.001, len), 6, radialSegments)
  const m = new THREE.Mesh(geo, mat)
  m.position.copy(a).add(b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
  return m
}

function taperedLimb(a: THREE.Vector3, b: THREE.Vector3, rA: number, rB: number, mat: THREE.Material, radialSegments = 18): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a)
  const len = dir.length()
  const geo = new THREE.CylinderGeometry(rB, rA, len, radialSegments, 1, false)
  const m = new THREE.Mesh(geo, mat)
  m.position.copy(a).add(b).multiplyScalar(0.5)
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize())
  return m
}

function box(w: number, h: number, d: number, mat: THREE.Material, pos: [number, number, number], rot?: [number, number, number]): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
  m.position.set(pos[0], pos[1], pos[2])
  if (rot) m.rotation.set(rot[0], rot[1], rot[2])
  return m
}

function strip(a: [number, number, number], b: [number, number, number], thickness: number, mat: THREE.Material): THREE.Mesh {
  return capsuleBetween(new THREE.Vector3(...a), new THREE.Vector3(...b), thickness, mat, 8)
}

export function createLucy(): LucyRig {
  const root = new THREE.Group()
  root.name = 'Lucy'
  const M = {
    skin: std(SKIN, 0.58, 0.02),
    skinWarm: std(0xf3b9b5, 0.62, 0.0),
    hair: std(HAIR, 0.34, 0.12),
    hairShade: std(0xcfd9f4, 0.42, 0.08),
    pink: std(PINK, 0.36, 0.1, { emissive: 0x4d123e, emissiveIntensity: 0.35 }),
    cyan: std(CYAN, 0.32, 0.1, { emissive: 0x0b5264, emissiveIntensity: 0.45 }),
    yellow: std(YELLOW, 0.4, 0.06, { emissive: 0x4f3a0c, emissiveIntensity: 0.3 }),
    suit: std(0x10131d, 0.34, 0.32),
    suitMatte: std(0x141827, 0.6, 0.15),
    jacket: std(0xeef3ff, 0.6, 0.03),
    jacketShade: std(0xc6d1ee, 0.55, 0.05),
    red: std(0xde3568, 0.35, 0.15, { emissive: 0x5a0c29, emissiveIntensity: 0.4 }),
    glow: new THREE.MeshBasicMaterial({ color: 0x9af6ff, toneMapped: false }),
    glowPink: new THREE.MeshBasicMaterial({ color: 0xff6dd5, toneMapped: false }),
    boot: std(0x090b12, 0.19, 0.48),
    metal: std(0xaab4c9, 0.26, 0.8),
    dark: std(0x070911, 0.4, 0.2),
    eyeWhite: std(0xf7fbff, 0.18, 0.0),
    iris: std(0x2a9df4, 0.15, 0.1, { emissive: 0x0a4287, emissiveIntensity: 0.55 }),
    pupil: new THREE.MeshBasicMaterial({ color: 0x07111f }),
    mouth: std(0x9a3147, 0.45, 0.05),
    mouthInside: new THREE.MeshBasicMaterial({ color: 0x280811 }),
    blush: new THREE.MeshBasicMaterial({ color: 0xff9ab0, transparent: true, opacity: 0.24, depthWrite: false }),
  }

  // ---------------------------------------------------------------- legs + boots
  for (const side of [-1, 1]) {
    const x = side * 0.082
    // upper thigh skin peeking below the high-cut shorts
    root.add(ellipsoid(0.073, 0.09, 0.078, M.skin, [x * 1.04, 0.99, 0.004]))
    // glossy thigh-high boot: thigh, knee, calf, ankle
    root.add(taperedLimb(new THREE.Vector3(x, 0.935, 0), new THREE.Vector3(x * 1.14, 0.53, 0), 0.079, 0.062, M.boot, 22))
    root.add(taperedLimb(new THREE.Vector3(x * 1.14, 0.56, 0), new THREE.Vector3(x * 1.22, 0.10, 0), 0.066, 0.045, M.boot, 22))
    // knee highlight
    root.add(ellipsoid(0.058, 0.07, 0.064, M.boot, [x * 1.14, 0.53, 0.006]))
    // boot cuff
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.081, 0.083, 0.055, 20), M.boot)
    cuff.position.set(x, 0.905, 0)
    root.add(cuff)
    // sole / foot
    root.add(ellipsoid(0.06, 0.042, 0.125, M.boot, [x * 1.22, 0.043, 0.062]))
    root.add(ellipsoid(0.055, 0.03, 0.05, M.dark, [x * 1.22, 0.025, 0.18]))
    // neon heel + red shin accent
    root.add(box(0.052, 0.025, 0.028, M.red, [x * 1.22, 0.028, -0.065]))
    root.add(box(0.016, 0.34, 0.012, M.red, [x * 1.14, 0.3, 0.062], [0.06, 0, 0]))
    root.add(box(0.012, 0.24, 0.008, M.glow, [x * 1.08 + side * 0.057, 0.57, 0.012], [0, 0, side * 0.04]))
    // garter straps and thigh rings
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.0075, 8, 28), M.suitMatte)
    ring.rotation.x = Math.PI / 2
    ring.position.set(x, 0.80, 0)
    root.add(ring)
    root.add(box(0.026, 0.19, 0.012, M.suitMatte, [x + side * 0.035, 0.91, 0.077], [0, 0, side * 0.08]))
    root.add(box(0.026, 0.19, 0.012, M.suitMatte, [x + side * 0.035, 0.91, -0.075], [0, 0, side * 0.08]))
    // tiny metal buckle
    root.add(box(0.033, 0.025, 0.018, M.metal, [x + side * 0.04, 0.80, 0.085]))
    // thigh holster on her right (viewer's right = +x)
    if (side > 0) {
      root.add(box(0.072, 0.2, 0.062, M.suitMatte, [0.175, 0.96, 0.015], [0, 0, -0.06]))
      root.add(box(0.045, 0.075, 0.068, M.metal, [0.178, 1.035, 0.018]))
      root.add(box(0.074, 0.018, 0.066, M.dark, [0.174, 0.925, 0.016]))
      root.add(box(0.02, 0.03, 0.02, M.red, [0.21, 0.95, 0.035]))
    }
  }

  // ---------------------------------------------------------------- hips / shorts
  root.add(ellipsoid(0.15, 0.125, 0.116, M.suit, [0, 1.085, 0]))
  for (const side of [-1, 1]) root.add(ellipsoid(0.036, 0.087, 0.076, M.skin, [side * 0.126, 1.075, 0.012]))
  // waist belt
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.121, 0.014, 10, 32), M.suitMatte)
  belt.rotation.x = Math.PI / 2
  belt.scale.z = 0.72
  belt.position.set(0, 1.175, 0)
  root.add(belt)
  root.add(box(0.07, 0.045, 0.02, M.metal, [0, 1.175, 0.094]))
  root.add(box(0.043, 0.028, 0.022, M.dark, [0, 1.175, 0.102]))

  // ---------------------------------------------------------------- torso
  const chest = new THREE.Group()
  root.add(chest)
  const abdomen = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.105, 0.33, 24), M.suit)
  abdomen.position.set(0, 1.345, 0)
  abdomen.scale.z = 0.74
  chest.add(abdomen)
  chest.add(ellipsoid(0.166, 0.205, 0.118, M.suit, [0, 1.63, 0], 28))
  // skin neckline/V
  chest.add(ellipsoid(0.067, 0.085, 0.035, M.skin, [0, 1.77, 0.095]))
  chest.add(ellipsoid(0.044, 0.105, 0.032, M.skin, [0, 1.765, 0.108]))
  // thin black suit edges making the V shape
  chest.add(box(0.02, 0.29, 0.02, M.suit, [-0.047, 1.69, 0.115], [0, 0, -0.16]))
  chest.add(box(0.02, 0.29, 0.02, M.suit, [0.047, 1.69, 0.115], [0, 0, 0.16]))
  // red piping
  chest.add(box(0.012, 0.43, 0.016, M.red, [-0.03, 1.44, 0.121], [0, 0, -0.025]))
  chest.add(box(0.012, 0.43, 0.016, M.red, [0.03, 1.44, 0.121], [0, 0, 0.025]))
  chest.add(box(0.026, 0.03, 0.022, M.metal, [0, 1.62, 0.126]))
  // collar
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.079, 0.09, 0.13, 20, 1, true), M.suit)
  collar.position.set(0, 1.885, 0)
  collar.scale.z = 0.88
  chest.add(collar)
  chest.add(ellipsoid(0.055, 0.14, 0.055, M.skin, [0, 1.92, 0]))
  // cyan cyberware lines, front
  chest.add(strip([-0.045, 1.83, 0.094], [-0.13, 1.76, 0.082], 0.0062, M.glow))
  chest.add(strip([-0.13, 1.76, 0.082], [-0.1, 1.72, 0.104], 0.0052, M.glow))
  chest.add(strip([-0.07, 1.79, 0.101], [-0.065, 1.72, 0.113], 0.0048, M.glow))
  chest.add(strip([0.045, 1.83, 0.094], [0.13, 1.76, 0.082], 0.0062, M.glow))
  chest.add(strip([0.13, 1.76, 0.082], [0.1, 1.72, 0.104], 0.0052, M.glow))
  chest.add(strip([0.075, 1.79, 0.101], [0.07, 1.73, 0.112], 0.0048, M.glow))
  chest.add(strip([-0.035, 1.65, 0.12], [-0.09, 1.6, 0.108], 0.0042, M.glow))
  chest.add(strip([0.035, 1.65, 0.12], [0.09, 1.6, 0.108], 0.0042, M.glow))
  // back lines (visible when the pet is turned / for 3D orbit future)
  chest.add(strip([-0.055, 1.78, -0.108], [-0.115, 1.68, -0.105], 0.006, M.glow))
  chest.add(strip([0.055, 1.78, -0.108], [0.115, 1.68, -0.105], 0.006, M.glow))
  chest.add(strip([-0.11, 1.63, -0.104], [0.1, 1.52, -0.1], 0.005, M.glow))
  chest.add(strip([0.1, 1.72, -0.106], [0.07, 1.59, -0.11], 0.0045, M.glow))

  // cropped white jacket (open front: back shell + side panels + lapels)
  chest.add(ellipsoid(0.205, 0.225, 0.115, M.jacket, [0, 1.64, -0.09], 28))
  for (const side of [-1, 1]) {
    chest.add(ellipsoid(0.064, 0.21, 0.135, M.jacket, [side * 0.172, 1.64, -0.01], 22))
    // popped collar wing
    chest.add(box(0.075, 0.19, 0.04, M.jacket, [side * 0.11, 1.84, -0.015], [0.08, side * 0.25, side * -0.42]))
    // front hanging lapel
    chest.add(box(0.062, 0.28, 0.035, M.jacket, [side * 0.128, 1.63, 0.086], [0.03, side * -0.12, side * -0.08]))
    chest.add(box(0.015, 0.23, 0.012, M.jacketShade, [side * 0.152, 1.62, 0.099], [0.03, side * -0.12, side * -0.06]))
    // red inner lining peek
    chest.add(box(0.019, 0.055, 0.02, M.red, [side * 0.096, 1.52, 0.101], [0, 0, side * -0.1]))
    // jacket hem ribbing
    chest.add(box(0.085, 0.032, 0.09, M.jacketShade, [side * 0.16, 1.47, -0.015]))
  }

  // ---------------------------------------------------------------- arms + big sleeves
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Vector3(side * 0.185, 1.745, 0.0)
    const elbow = new THREE.Vector3(side * 0.29, 1.455, 0.012)
    const wrist = new THREE.Vector3(side * 0.305, 1.17, 0.03)
    const hand = new THREE.Vector3(side * 0.31, 1.065, 0.04)
    root.add(ellipsoid(0.095, 0.095, 0.105, M.jacket, [shoulder.x, shoulder.y, shoulder.z]))
    root.add(taperedLimb(shoulder, elbow, 0.105, 0.096, M.jacket, 22))
    root.add(taperedLimb(elbow, wrist, 0.094, 0.108, M.jacket, 22))
    root.add(ellipsoid(0.102, 0.078, 0.104, M.jacket, [side * 0.303, 1.168, 0.03])) // puffy cuff
    const cuffRing = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.091, 0.05, 20), M.jacketShade)
    cuffRing.position.set(side * 0.307, 1.145, 0.033)
    cuffRing.rotation.z = side * -0.08
    root.add(cuffRing)
    // cuff ribs
    for (let i = 0; i < 3; i++) {
      const rib = new THREE.Mesh(new THREE.TorusGeometry(0.089, 0.004, 6, 24), M.jacketShade)
      rib.rotation.x = Math.PI / 2
      rib.position.set(side * 0.307, 1.125 + i * 0.018, 0.033)
      root.add(rib)
    }
    // soft elbow crease accent
    root.add(ellipsoid(0.05, 0.035, 0.06, M.jacketShade, [side * 0.29, 1.44, 0.045], 12))
    // hand: palm + four tiny fingers + thumb
    root.add(ellipsoid(0.043, 0.07, 0.033, M.skin, [hand.x, hand.y, hand.z], 18))
    for (let i = 0; i < 4; i++) {
      const fx = hand.x + side * (i - 1.5) * 0.018
      root.add(capsuleBetween(new THREE.Vector3(fx, hand.y - 0.045, hand.z + 0.006), new THREE.Vector3(fx + side * 0.007, hand.y - 0.1, hand.z + 0.014), 0.0095, M.skin, 10))
    }
    root.add(capsuleBetween(new THREE.Vector3(hand.x - side * 0.035, hand.y - 0.005, hand.z + 0.01), new THREE.Vector3(hand.x - side * 0.06, hand.y - 0.05, hand.z + 0.04), 0.013, M.skin, 10))
    // red seam on sleeve
    root.add(strip([side * 0.22, 1.72, 0.094], [side * 0.31, 1.47, 0.072], 0.0048, M.red))
    root.add(strip([side * 0.31, 1.47, 0.072], [side * 0.325, 1.27, 0.098], 0.0048, M.red))
  }

  // ---------------------------------------------------------------- head
  const head = new THREE.Group()
  head.position.set(0, 2.075, 0)
  root.add(head)
  head.add(ellipsoid(0.168, 0.19, 0.158, M.skin, [0, 0, 0], 32))
  // jaw/chin softening
  head.add(ellipsoid(0.098, 0.085, 0.105, M.skin, [0, -0.095, 0.037], 22))
  // ears
  for (const side of [-1, 1]) head.add(ellipsoid(0.022, 0.045, 0.028, M.skin, [side * 0.161, -0.01, 0], 12))
  // subtle cheek blush
  for (const side of [-1, 1]) head.add(ellipsoid(0.036, 0.018, 0.01, M.blush, [side * 0.095, -0.045, 0.142], 12))

  // eyes
  function makeEye(side: number): THREE.Group {
    const g = new THREE.Group()
    g.position.set(side * 0.067, 0.025, 0.148)
    g.add(ellipsoid(0.046, 0.053, 0.014, M.eyeWhite, [0, 0, 0], 24))
    g.add(ellipsoid(0.029, 0.043, 0.011, M.iris, [side * -0.004, -0.004, 0.012], 24))
    g.add(ellipsoid(0.014, 0.026, 0.008, M.pupil, [side * -0.004, -0.002, 0.02], 18))
    g.add(ellipsoid(0.009, 0.011, 0.005, new THREE.MeshBasicMaterial({ color: 0xffffff }), [-0.012, 0.019, 0.024], 10))
    g.add(ellipsoid(0.0045, 0.006, 0.003, new THREE.MeshBasicMaterial({ color: 0xb5f4ff }), [0.01, -0.012, 0.025], 8))
    // upper lash line
    g.add(ellipsoid(0.05, 0.007, 0.012, M.dark, [0, 0.052, 0.004], 16))
    // lower lash hint
    g.add(ellipsoid(0.036, 0.004, 0.009, M.dark, [0, -0.052, 0.004], 12))
    return g
  }
  const eyeL = makeEye(-1)
  const eyeR = makeEye(1)
  head.add(eyeL, eyeR)
  // brows
  for (const side of [-1, 1]) head.add(ellipsoid(0.043, 0.006, 0.008, M.hairShade, [side * 0.07, 0.1, 0.142], 14))
  // nose
  head.add(ellipsoid(0.011, 0.015, 0.017, M.skinWarm, [0, -0.022, 0.16], 12))
  // mouth: static lips + animated dark opening
  const mouthGroup = new THREE.Group()
  mouthGroup.position.set(0, -0.08, 0.15)
  const mouthOpen = ellipsoid(0.028, 0.022, 0.01, M.mouthInside, [0, 0, 0.006], 16) as THREE.Mesh
  mouthOpen.scale.y = 0.022 * 0.06
  mouthGroup.add(mouthOpen)
  mouthGroup.add(ellipsoid(0.041, 0.008, 0.009, M.mouth, [0, 0.005, 0.001], 16))
  mouthGroup.add(ellipsoid(0.035, 0.008, 0.009, M.mouth, [0, -0.007, 0.002], 16))
  head.add(mouthGroup)

  // hair: back bob, top cap, side locks with colour tips, front bangs
  const hair = new THREE.Group()
  head.add(hair)
  hair.add(ellipsoid(0.222, 0.215, 0.183, M.hair, [0, 0.005, -0.062], 32))
  const capGeo = new THREE.SphereGeometry(0.195, 40, 20, 0, Math.PI * 2, 0, 1.1)
  const cap = new THREE.Mesh(capGeo, M.hair)
  cap.scale.set(1.03, 1.08, 1.0)
  cap.position.set(0, 0.018, -0.012)
  hair.add(cap)
  // a subtle parting seam
  hair.add(strip([-0.02, 0.185, 0.08], [-0.1, 0.12, 0.135], 0.004, M.hairShade))
  for (const side of [-1, 1]) {
    // side locks framing the face
    hair.add(ellipsoid(0.078, 0.17, 0.115, M.hair, [side * 0.16, -0.025, -0.01], 26))
    hair.add(ellipsoid(0.06, 0.17, 0.095, M.hair, [side * 0.13, -0.08, -0.085], 22))
    // colorful under-tips: pink, cyan, yellow
    const tipBase = [
      { x: 0.2, y: -0.15, c: M.pink, rx: 0.04, ry: 0.085, rz: 0.08 },
      { x: 0.16, y: -0.17, c: M.cyan, rx: 0.04, ry: 0.085, rz: 0.08 },
      { x: 0.125, y: -0.165, c: M.yellow, rx: 0.04, ry: 0.07, rz: 0.075 },
    ]
    for (const tb of tipBase) hair.add(ellipsoid(tb.rx, tb.ry, tb.rz, tb.c, [side * tb.x, tb.y, -0.018], 22))
    // outer back tips
    hair.add(ellipsoid(0.047, 0.075, 0.065, side < 0 ? M.cyan : M.pink, [side * 0.2, -0.145, -0.06], 18))
  }
  // front fringe: one smooth bob fringe + a few subtle pointed locks at the hem
  hair.add(ellipsoid(0.168, 0.092, 0.075, M.hair, [0, 0.13, 0.09], 32))
  const bangTips: [number, number, number, number, number][] = [
    [-0.125, 0.073, 0.142, 0.032, 0.044],
    [-0.075, 0.058, 0.156, 0.027, 0.039],
    [-0.025, 0.052, 0.162, 0.024, 0.035],
    [0.03, 0.06, 0.16, 0.025, 0.037],
    [0.085, 0.066, 0.153, 0.028, 0.04],
    [0.132, 0.08, 0.137, 0.03, 0.044],
  ]
  for (const b of bangTips) {
    const m = ellipsoid(b[3], b[4], 0.046, M.hair, [b[0], b[1], b[2]], 20)
    m.rotation.z = -b[0] * 0.55
    hair.add(m)
  }
  // soft shading grooves across the fringe
  hair.add(strip([-0.13, 0.18, 0.142], [-0.1, 0.09, 0.178], 0.0028, M.hairShade))
  hair.add(strip([0.02, 0.185, 0.16], [0.005, 0.1, 0.19], 0.0025, M.hairShade))
  hair.add(strip([0.13, 0.18, 0.142], [0.1, 0.095, 0.177], 0.0028, M.hairShade))
  // face-framing thin locks in front of ears
  for (const side of [-1, 1]) {
    hair.add(ellipsoid(0.027, 0.135, 0.035, M.hair, [side * 0.158, -0.045, 0.082], 16))
    hair.add(ellipsoid(0.024, 0.065, 0.028, side < 0 ? M.pink : M.cyan, [side * 0.163, -0.16, 0.075], 14))
  }
  // hair highlight arc
  const shine = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.008, 8, 30, Math.PI * 1.15), M.hairShade)
  shine.position.set(0, 0.1, 0.055)
  shine.rotation.x = -0.5
  shine.rotation.z = 0.6
  hair.add(shine)

  // ---------------------------------------------------------------- neon aura (subtle, transparent background safe)
  const aura = new THREE.Group()
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x5fe9ff, transparent: true, opacity: 0.32, depthWrite: false })
  const ring1 = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.006, 8, 64), ringMat)
  ring1.rotation.x = Math.PI / 2
  ring1.position.y = 0.012
  aura.add(ring1)
  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.003, 8, 64), new THREE.MeshBasicMaterial({ color: 0xff63c9, transparent: true, opacity: 0.22, depthWrite: false }))
  ring2.rotation.x = Math.PI / 2
  ring2.position.y = 0.014
  aura.add(ring2)
  // floating data motes
  const motes: THREE.Mesh[] = []
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.005 + (i % 3) * 0.002, 6, 6), new THREE.MeshBasicMaterial({ color: i % 2 ? 0x6ff2ff : 0xff6fd0, transparent: true, opacity: 0.55, depthWrite: false }))
    const ang = i * 2.39996
    m.position.set(Math.cos(ang) * (0.25 + (i % 4) * 0.045), 0.04 + (i % 6) * 0.22, Math.sin(ang) * 0.14 - 0.03)
    m.userData.baseY = m.position.y
    m.userData.phase = i * 0.7
    motes.push(m)
    aura.add(m)
  }
  root.add(aura)

  let blinkValue = 0
  let mouthValue = 0

  function setMouth(open: number): void {
    mouthValue = Math.max(0, Math.min(1, open))
    mouthOpen.scale.y = 0.022 * (0.06 + mouthValue * 1.45)
    mouthOpen.scale.x = 0.028 * (0.95 + mouthValue * 0.22)
    mouthGroup.position.y = -0.08 - mouthValue * 0.01
  }

  function setBlink(v: number): void {
    blinkValue = Math.max(0.02, Math.min(1, v))
    eyeL.scale.y = blinkValue
    eyeR.scale.y = blinkValue
  }

  function update(t: number, _dt: number, state: string): void {
    const breathe = Math.sin(t * 1.45)
    root.position.y = breathe * 0.007
    head.rotation.z = Math.sin(t * 0.55) * 0.025 + (state === 'thinking' ? 0.05 : 0)
    head.rotation.x = breathe * 0.012 + (state === 'thinking' ? -0.05 : 0)
    chest.scale.y = 1 + breathe * 0.008
    hair.rotation.z = Math.sin(t * 0.8) * 0.012
    hair.rotation.x = Math.sin(t * 0.63) * 0.008 - (state === 'speaking' ? 0.01 : 0)
    aura.rotation.y = t * 0.16
    for (const child of aura.children) {
      if (child.userData && typeof child.userData.baseY === 'number') {
        child.position.y = child.userData.baseY + Math.sin(t * 0.8 + child.userData.phase) * 0.04
      }
    }
    if (state === 'speaking') {
      const env = 0.45 + 0.35 * Math.sin(t * 19.0) + 0.2 * Math.sin(t * 31.0 + 1.3)
      setMouth(Math.abs(Math.sin(t * 15.5)) * 0.72 + 0.1)
      if (env < 0.05) setMouth(0.1)
    } else if (state === 'listening') {
      setMouth(0.02)
    } else {
      setMouth(0.0)
    }
    if (state === 'thinking') {
      eyeL.rotation.z = 0.02
      eyeR.rotation.z = -0.02
    } else {
      eyeL.rotation.z = 0
      eyeR.rotation.z = 0
    }
  }

  return { root, head, hair, eyeL, eyeR, mouthOpen, mouthGroup, chest, aura, setMouth, setBlink, update }
}
