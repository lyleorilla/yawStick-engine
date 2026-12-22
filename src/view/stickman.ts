import * as THREE from 'three';
import { FK_ORDER, rotateVec3 } from '../core/pose.js';
import { BONE_LENGTHS, RIG_JOINTS, RIG_OFFSETS, mirrorJoint, type RigJoint, type Vec3 } from '../core/rig.js';
import { FRAME_ASPECT, type ActorFrame, type FrameState } from '../core/render.js';
import type { AssetDef, AssetPart } from '../core/catalog.js';
import type { ResolvedOutfit, ResolvedOutfitPart } from '../core/outfit.js';
import { faceState, FACES, type EmoteFace, type EyeShape } from '../core/life.js';

// Eye shape -> horizontal/vertical scale factors applied to the eye geometry.
const EYE_SCALE: Record<EyeShape, [number, number]> = {
  round: [1, 1],
  flat: [1.3, 0.6],
  wide: [1.4, 1.4],
  angry: [0.9, 0.7],
  soft: [1.1, 0.8],
};

export type ActorVisual = { skin: string; outfit: ResolvedOutfit | null; headOnly?: boolean; headNeck?: boolean };

export type Palette = { primary: string; secondary: string };

const DEFAULT_ASSET_PALETTE: Palette = { primary: '#5f6e85', secondary: '#dcd8cd' };

const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

export const LIGHT_BG: Record<string, string> = {
  day: '#eef1f5',
  golden: '#f2d3a0',
  night: '#232b3c',
};

const BONE_RADII: Partial<Record<RigJoint, number>> = {
  head: 0.075,
  upper_arm_l: 0.045,
  upper_arm_r: 0.045,
  lower_arm_l: 0.041,
  lower_arm_r: 0.041,
  upper_leg_l: 0.058,
  upper_leg_r: 0.058,
  lower_leg_l: 0.052,
  lower_leg_r: 0.052,
};

function worldRots(actor: ActorFrame): Record<RigJoint, Vec3> {
  const out = {} as Record<RigJoint, Vec3>;
  for (const joint of FK_ORDER) {
    const entry = RIG_OFFSETS[joint];
    const own = actor.joints[joint] ?? [0, 0, 0];
    if (entry.parent === null) {
      out[joint] = [own[0], actor.yaw + own[1], own[2]];
      continue;
    }
    const parentRot = out[entry.parent];
    const rotated = rotateVec3(parentRot, own);
    out[joint] = [parentRot[0] + rotated[0], parentRot[1] + rotated[1], parentRot[2] + rotated[2]];
  }
  return out;
}

function quat(rot: Vec3): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'ZYX'),
  );
}

function mat(color: string): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
}

function partGeometry(kind: AssetPart['kind'], sx: number, sy: number, sz: number): THREE.BufferGeometry {
  if (kind === 'box') return new THREE.BoxGeometry(sx, sy, sz);
  if (kind === 'cylinder') return new THREE.CylinderGeometry(Math.max(sx, sz) / 2, Math.max(sx, sz) / 2, sy, 10);
  if (kind === 'cone') return new THREE.ConeGeometry(Math.max(sx, sz) / 2, sy, 10);
  // Detail 2: reads as a sphere from every angle — detail 0's flat facets
  // made a centred hair crown look like a slab on one side of the face.
  return new THREE.IcosahedronGeometry(Math.max(sx, sy, sz) / 2, 2);
}

function addPiece(scene: THREE.Scene, geom: THREE.BufferGeometry, material: THREE.Material, pos: THREE.Vector3, q: THREE.Quaternion): THREE.Mesh {
  const mesh = new THREE.Mesh(geom, material);
  mesh.position.copy(pos);
  mesh.quaternion.copy(q);
  scene.add(mesh);
  return mesh;
}

function addBone(scene: THREE.Scene, a: Vec3, b: Vec3, radius: number, material: THREE.Material): void {
  const from = new THREE.Vector3(a[0], a[1], a[2]);
  const to = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 0.01) return;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
  addPiece(scene, new THREE.CylinderGeometry(radius, radius, len, 10), material, from.clone().add(to).multiplyScalar(0.5), q);
}

function addOutfitPart(scene: THREE.Scene, actor: ActorFrame, rots: Record<RigJoint, Vec3>, part: ResolvedOutfitPart, mirror: boolean): void {
  const anchor: RigJoint = mirror ? mirrorJoint(part.anchor) : part.anchor;
  if (mirror && anchor === part.anchor) return;
  const sign = mirror ? -1 : 1;
  const localPos = new THREE.Vector3(sign * part.pos[0], part.pos[1], part.pos[2]);
  const boneLen = BONE_LENGTHS[part.anchor] || BONE_LENGTHS[anchor] || 0.4;
  const sy = part.fit === 'bone' ? part.size[1] * boneLen : part.size[1];
  const geom = partGeometry(part.kind, part.size[0], sy, part.size[2]);
  const anchorQuat = quat(rots[anchor]);
  localPos.applyQuaternion(anchorQuat);
  const localRot = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(part.rot[0], sign * part.rot[1], sign * part.rot[2], 'ZYX'),
  );
  const pos = new THREE.Vector3(actor.positions[anchor][0], actor.positions[anchor][1], actor.positions[anchor][2]).add(localPos);
  addPiece(scene, geom, mat(part.color), pos, anchorQuat.clone().multiply(localRot));
}

function addActor(scene: THREE.Scene, actor: ActorFrame, visual: ActorVisual): void {
  const rots = worldRots(actor);
  const skin = mat(visual.skin);
  // headOnly close-ups render just the head+hair+face: no body bones, hands,
  // feet or body-anchored outfit parts, so nothing reaches the tile bottom.
  const headOnly = visual.headOnly === true;
  if (!headOnly) {
    for (const joint of RIG_JOINTS) {
      const entry = RIG_OFFSETS[joint];
      if (entry.parent === null) continue;
      const radius = BONE_RADII[joint];
      if (radius === undefined) continue;
      addBone(scene, actor.positions[entry.parent], actor.positions[joint], radius, skin);
    }
    for (const side of ['_l', '_r'] as const) {
      const arm = `lower_arm${side}` as RigJoint;
      const leg = `foot${side}` as RigJoint;
      const armQ = quat(rots[arm]);
      const handOffset = new THREE.Vector3(0, -BONE_LENGTHS[arm], 0).applyQuaternion(armQ);
      const handPos = new THREE.Vector3(actor.positions[arm][0], actor.positions[arm][1], actor.positions[arm][2]).add(handOffset);
      addPiece(scene, new THREE.SphereGeometry(0.048, 10, 8), skin, handPos, new THREE.Quaternion());
      const legQ = quat(rots[leg]);
      const footOffset = new THREE.Vector3(0, -0.035, 0.085).applyQuaternion(legQ);
      const footPos = new THREE.Vector3(actor.positions[leg][0], actor.positions[leg][1], actor.positions[leg][2]).add(footOffset);
      addPiece(scene, new THREE.BoxGeometry(0.1, 0.07, 0.19), skin, footPos, legQ);
    }
  }
  const headQ = quat(rots.head);
  const headCenter = new THREE.Vector3(actor.positions.head[0], actor.positions.head[1], actor.positions.head[2]).add(
    new THREE.Vector3(0, 0.15, 0).applyQuaternion(headQ),
  );
  addPiece(scene, new THREE.SphereGeometry(0.147, 14, 10), skin, headCenter, headQ);
  // Close-ups (face/mouth/head tiles) keep a neck stub that always runs past
  // the tile bottom (bottom-crop): the bare head is square, and in a 9:16
  // tile its width caps the fill at ~0.54 — below the 55% gate.
  if (visual.headNeck === true) {
    const headPos = actor.positions.head;
    const neckBottom = new THREE.Vector3(headPos[0], headPos[1], headPos[2]).add(
      new THREE.Vector3(0, -0.6, 0).applyQuaternion(headQ),
    );
    addBone(scene, headPos, [neckBottom.x, neckBottom.y, neckBottom.z], 0.055, skin);
  }
  const faceMat = mat('#252a33');

  // Per-emote face parameters (brow angle, eye shape, resting mouth).
  const fs = (FACES as readonly string[]).includes(actor.face)
    ? faceState(actor.face as EmoteFace)
    : faceState('neutral');
  const eyeOpen = Math.max(0.08, Math.min(1, actor.eyesOpen));
  const eyeScale = EYE_SCALE[fs.eyes] ?? EYE_SCALE.round;
  const browRad = fs.browAngle * DEG;

  // Eyes: placed proud of the local head surface (surface z = 0.129 at this
  // offset; centre at 0.140 keeps the eye cap clearly outside the face and
  // clear of the hair-crown blob, which would otherwise envelop it).
  for (const dx of [-0.055, 0.055]) {
    const eyePos = headCenter.clone().add(new THREE.Vector3(dx, 0.045, 0.140).applyQuaternion(headQ));
    const eye = addPiece(scene, new THREE.SphereGeometry(0.024, 8, 6), faceMat, eyePos, headQ);
    eye.scale.set(eyeScale[0], eyeScale[1] * eyeOpen, eyeScale[0]);
  }

  // Eyebrows: thin dark boxes above each eye, rotated by the emote brow angle.
  for (const dx of [-0.055, 0.055]) {
    const browPos = headCenter.clone().add(new THREE.Vector3(dx, 0.095, 0.118).applyQuaternion(headQ));
    const brow = addPiece(scene, new THREE.BoxGeometry(0.05, 0.012, 0.02), faceMat, browPos, headQ);
    brow.rotateX(-browRad);
  }

  // Mouth: width varies per emote; height grows with openness. Centre pushed to
  // z = 0.146 so the box (depth 0.02) protrudes past the local surface (0.136).
  const mouthWidth = 0.045 + fs.restingMouthOpen * 0.12;
  const mouthPos = headCenter.clone().add(new THREE.Vector3(0, -0.055, 0.146).applyQuaternion(headQ));
  const mouthOpen = Math.max(0, Math.min(1, actor.mouthOpen));
  addPiece(
    scene,
    new THREE.BoxGeometry(mouthWidth, 0.012 + mouthOpen * 0.06, 0.02),
    faceMat,
    mouthPos,
    headQ,
  );

  // Mouth corners: two thin angled boxes suggesting the emote curve — corners
  // up for happy (+0.012 y, tilted +25deg), down for sad (-0.012, -25deg),
  // flat for the other faces (no corner boxes).
  const curve = fs.mouthCurve;
  if (curve !== 0) {
    const cornerY = -0.055 + curve * 0.012;
    for (const dx of [-1, 1]) {
      const cornerPos = headCenter
        .clone()
        .add(new THREE.Vector3(dx * (mouthWidth / 2 - 0.006), cornerY, 0.146).applyQuaternion(headQ));
      const corner = addPiece(scene, new THREE.BoxGeometry(0.016, 0.008, 0.012), faceMat, cornerPos, headQ);
      corner.rotateZ(dx * curve * 25 * DEG);
    }
  }
  for (const part of visual.outfit?.parts ?? []) {
    if (headOnly && part.anchor !== 'head') continue;
    addOutfitPart(scene, actor, rots, part, false);
    addOutfitPart(scene, actor, rots, part, true);
  }
}

function partColor(color: string, palette: Palette): string {
  if (color === 'primary') return palette.primary;
  if (color === 'secondary') return palette.secondary;
  return color;
}

function addAsset(scene: THREE.Scene, place: FrameState['assets'][number], def: AssetDef, palette: Palette): void {
  const s = place.scale ?? 1;
  const ry = place.rot_y ?? 0;
  const placeQ = new THREE.Quaternion().setFromAxisAngle(UP, ry * DEG);
  for (const p of def.parts) {
    const geom = partGeometry(p.kind, p.size[0] * s, p.size[1] * s, p.size[2] * s);
    const local = new THREE.Vector3(p.pos[0] * s, p.pos[1] * s, p.pos[2] * s);
    if (ry !== 0) local.applyQuaternion(placeQ);
    const pos = new THREE.Vector3(place.pos[0] + local.x, place.pos[1] + local.y, place.pos[2] + local.z);
    const q = placeQ.clone().multiply(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0], p.rot[1], p.rot[2], 'ZYX')),
    );
    addPiece(scene, geom, mat(partColor(p.color, palette)), pos, q);
  }
}

type Stage = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
};

const stages = new WeakMap<object, Stage>();

function stageFor(canvas: HTMLCanvasElement): Stage {
  let stage = stages.get(canvas);
  if (!stage) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = false;
    stage = {
      renderer,
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(50, FRAME_ASPECT, 0.05, 160),
    };
    stages.set(canvas, stage);
  }
  return stage;
}

function clearScene(scene: THREE.Scene): void {
  for (const child of [...scene.children]) {
    scene.remove(child);
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose();
      const material = child.material;
      if (Array.isArray(material)) for (const m of material) m.dispose();
      else material.dispose();
    }
  }
}

export type RenderOptions = {
  assetDefs: Record<string, AssetDef>;
  visuals: Record<string, ActorVisual>;
  aspect?: number;
  palette?: Palette;
};

export function renderStickmanFrame(canvas: HTMLCanvasElement, frame: FrameState, opts: RenderOptions): void {
  const { renderer, scene, camera } = stageFor(canvas);
  clearScene(scene);
  scene.background = new THREE.Color(LIGHT_BG[frame.light] ?? LIGHT_BG.day);
  camera.fov = frame.camera.fov;
  camera.aspect = opts.aspect ?? FRAME_ASPECT;
  camera.position.fromArray(frame.camera.pos);
  camera.lookAt(frame.camera.look[0], frame.camera.look[1], frame.camera.look[2]);
  camera.updateProjectionMatrix();
  renderer.setSize(canvas.width, canvas.height, false);
  for (const asset of frame.assets) {
    const def = opts.assetDefs[asset.asset];
    if (def) addAsset(scene, asset, def, opts.palette ?? DEFAULT_ASSET_PALETTE);
  }
  for (const actor of frame.actors) {
    addActor(scene, actor, opts.visuals[actor.id] ?? { skin: '#e7bd97', outfit: null });
  }
  renderer.render(scene, camera);
}

export function disposeStickmanStage(canvas: HTMLCanvasElement): void {
  const stage = stages.get(canvas);
  if (!stage) return;
  clearScene(stage.scene);
  stage.renderer.dispose();
  stages.delete(canvas);
}
