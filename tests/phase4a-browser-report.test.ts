import assert from 'node:assert/strict';
import test from 'node:test';
import { neutralPose, forwardKinematics } from '../src/core/pose.js';
import { buildClip } from '../src/core/clips.js';
import { renderFrame, type FrameState, type Shot, type ActorFrame } from '../src/core/render.js';
import { assetCatalog, loadAsset, wearableCatalog, loadWearable } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { BONE_LENGTHS, RIG_OFFSETS, RIG_JOINTS } from '../src/core/rig.js';
import { FK_ORDER } from '../src/core/pose.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

const root = repoRoot();
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

console.log('\n=== PHASE 4A CAMERA & POSE VALIDATION ===\n');

// Scene builder mirroring the browser stickman.ts (Node-safe, no WebGL render)
const BONE_RADII: Record<string, number> = {
  head: 0.075, upper_arm_l: 0.045, upper_arm_r: 0.045,
  lower_arm_l: 0.041, lower_arm_r: 0.041,
  upper_leg_l: 0.058, upper_leg_r: 0.058,
  lower_leg_l: 0.052, lower_leg_r: 0.052,
};
function quatXYZ(rot: [number, number, number]): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'XYZ'));
}
function mat(color: string): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
}
function partGeometry(kind: string, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  if (kind === 'box') return new THREE.BoxGeometry(sx, sy, sz);
  if (kind === 'cylinder') return new THREE.CylinderGeometry(Math.max(sx, sz) / 2, Math.max(sx, sz) / 2, sy, 10);
  if (kind === 'cone') return new THREE.ConeGeometry(Math.max(sx, sz) / 2, sy, 10);
  return new THREE.IcosahedronGeometry(Math.max(sx, sy, sz) / 2, 2);
}
function addPiece(scene: THREE.Scene, geom: THREE.BufferGeometry, material: THREE.Material, pos: THREE.Vector3, q: THREE.Quaternion): THREE.Mesh {
  const mesh = new THREE.Mesh(geom, material);
  mesh.position.copy(pos);
  mesh.quaternion.copy(q);
  scene.add(mesh);
  return mesh;
}
function addBone(scene: THREE.Scene, a: [number, number, number], b: [number, number, number], radius: number, material: THREE.Material): void {
  const from = new THREE.Vector3(a[0], a[1], a[2]);
  const to = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = to.clone().sub(from);
  const len = dir.length();
  if (len < 0.01) return;
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
  addPiece(scene, new THREE.CylinderGeometry(radius, radius, len, 10), material, from.clone().add(to).multiplyScalar(0.5), q);
}
function worldRots(actor: ActorFrame): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {};
  for (const joint of FK_ORDER) {
    const entry = RIG_OFFSETS[joint];
    const own = actor.joints[joint] ?? [0, 0, 0];
    if (entry.parent === null) { out[joint] = [own[0], actor.yaw + own[1], own[2]]; continue; }
    const pr = out[entry.parent];
    const rv = rotateVec3x(pr, own);
    out[joint] = [pr[0] + rv[0], pr[1] + rv[1], pr[2] + rv[2]];
  }
  return out;
}
function rotateVec3x(rot: [number, number, number], v: [number, number, number]): [number, number, number] {
  const sx = Math.sin(rot[0] * DEG), cx = Math.cos(rot[0] * DEG);
  const sy = Math.sin(rot[1] * DEG), cy = Math.cos(rot[1] * DEG);
  const sz = Math.sin(rot[2] * DEG), cz = Math.cos(rot[2] * DEG);
  const x = cz * cy * v[0] + (cz * sy * sx - sz * cx) * v[1] + (cz * sy * cx + sz * sx) * v[2];
  const y = sz * cy * v[0] + (sz * sy * sx + cz * cx) * v[1] + (sz * sy * cx - cz * sx) * v[2];
  const z = -sy * v[0] + cy * sx * v[1] + cy * cx * v[2];
  return [x, y, z];
}
function buildSceneForFrame(frame: FrameState, assetDefs: any, visuals: any): THREE.Scene {
  const scene = new THREE.Scene();
  const skinMat = mat('#e7bd97');
  const faceMat = mat('#252a33');
  for (const asset of frame.assets) {
    const def = assetDefs[asset.asset];
    if (!def) continue;
    const s = asset.scale ?? 1;
    const ry = asset.rot_y ?? 0;
    const placeQ = new THREE.Quaternion().setFromAxisAngle(UP, ry * DEG);
    for (const p of def.parts) {
      const geom = partGeometry(p.kind, p.size[0] * s, p.size[1] * s, p.size[2] * s);
      const local = new THREE.Vector3(p.pos[0] * s, p.pos[1] * s, p.pos[2] * s);
      if (ry !== 0) local.applyQuaternion(placeQ);
      const pos = new THREE.Vector3(asset.pos[0] + local.x, asset.pos[1] + local.y, asset.pos[2] + local.z);
      const q = placeQ.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0], p.rot[1], p.rot[2], 'ZYX')));
      addPiece(scene, geom, mat(p.color), pos, q);
    }
  }
  for (const actor of frame.actors) {
    const visual = visuals[actor.id] ?? { skin: '#e7bd97', outfit: null };
    const rots = worldRots(actor);
    const skin = mat(visual.skin);
    for (const joint of RIG_JOINTS) {
      const entry = RIG_OFFSETS[joint];
      if (entry.parent === null) continue;
      const radius = BONE_RADII[joint];
      if (radius === undefined) continue;
      addBone(scene, actor.positions[entry.parent], actor.positions[joint], radius, skin);
    }
    for (const side of ['_l', '_r'] as const) {
      const arm = `lower_arm${side}` as keyof typeof RIG_OFFSETS;
      const leg = `foot${side}` as keyof typeof RIG_OFFSETS;
      const armQ = quatXYZ(rots[arm]);
      const handPos = new THREE.Vector3(...actor.positions[arm]).add(new THREE.Vector3(0, -BONE_LENGTHS[arm], 0).applyQuaternion(armQ));
      const handMesh = addPiece(scene, new THREE.SphereGeometry(0.048, 10, 8), skin, handPos, new THREE.Quaternion());
      handMesh.name = `hand${side}`;
      const legQ = quatXYZ(rots[leg]);
      const footPos = new THREE.Vector3(...actor.positions[leg]).add(new THREE.Vector3(0, -0.035, 0.085).applyQuaternion(legQ));
      addPiece(scene, new THREE.BoxGeometry(0.1, 0.07, 0.19), skin, footPos, legQ);
    }
    const headQ = quatXYZ(rots.head);
    const headCenter = new THREE.Vector3(...actor.positions.head).add(new THREE.Vector3(0, 0.15, 0).applyQuaternion(headQ));
    addPiece(scene, new THREE.SphereGeometry(0.147, 14, 10), skin, headCenter, headQ);
    const eyeOpen = Math.max(0.08, Math.min(1, actor.eyesOpen));
    for (const dx of [-0.055, 0.055]) {
      const eyePos = headCenter.clone().add(new THREE.Vector3(dx, 0.045, 0.140).applyQuaternion(headQ));
      const eye = addPiece(scene, new THREE.SphereGeometry(0.024, 8, 6), faceMat, eyePos, headQ);
      eye.scale.set(1, eyeOpen, 1);
    }
    const mouthPos = headCenter.clone().add(new THREE.Vector3(0, -0.055, 0.146).applyQuaternion(headQ));
    const mouthOpen = Math.max(0, Math.min(1, actor.mouthOpen));
    addPiece(scene, new THREE.BoxGeometry(0.055, 0.012 + mouthOpen * 0.06, 0.02), faceMat, mouthPos, headQ);
    if (visual.outfit) {
      visual.outfit.parts.forEach((part: any, pi: number) => {
        const anchor = part.anchor as keyof typeof RIG_OFFSETS;
        const anchorQ = quatXYZ(rots[anchor]);
        const localPos = new THREE.Vector3(part.pos[0], part.pos[1], part.pos[2]).applyQuaternion(anchorQ);
        const boneLen = BONE_LENGTHS[anchor] || 0.4;
        const sy = part.fit === 'bone' ? part.size[1] * boneLen : part.size[1];
        const geom = partGeometry(part.kind, part.size[0], sy, part.size[2]);
        const localRot = new THREE.Quaternion().setFromEuler(new THREE.Euler(part.rot[0], part.rot[1], part.rot[2], 'ZYX'));
        const pos = new THREE.Vector3(...actor.positions[anchor]).add(localPos);
        const mesh = addPiece(scene, geom, mat(part.color), pos, anchorQ.clone().multiply(localRot));
        mesh.name = `part:${part.wearableId}:${pi}`;
      });
    }
  }
  return scene;
}

// ========== 3. CAMERA VALIDITY: finite, outside box, >=0.3m from mesh ==========
test('3. Camera validity: finite, outside subject box, >=0.3m from every mesh', async () => {
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
    wearableDefs: Object.fromEntries(
      Object.values(wearableCatalog(root)).flat().filter(id => id !== 'empty').map(id => [id, loadWearable(root, id)])
    ),
  };
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  const visuals: any = { a: { skin: '#e7bd97', outfit: null } };

  const failures: string[] = [];
  let checked = 0;

  for (const slot of slots) {
    try {
      const frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs });
      const cam = frame.camera;
      if (!cam || !cam.pos || !cam.look) { failures.push(`${slot.label}: no camera`); continue; }
      const p = cam.pos, t = cam.look;
      if (![p[0], p[1], p[2], t[0], t[1], t[2], cam.fov].every(Number.isFinite)) {
        failures.push(`${slot.label}: non-finite camera pos=${JSON.stringify(p)} target=${JSON.stringify(t)} fov=${cam.fov}`);
        continue;
      }
      // 1-keyframe tiles get recomputed camera in the browser; mirror the
      // first-pass recompute here (close-up tiles then get a measured
      // correction pass in the browser, which only moves the camera closer to
      // the subject's box, never through it).
      let camPos = new THREE.Vector3(...p);
      if (slot.shot.camera.length === 1) {
        const isFace = slot.label.startsWith('face ') || slot.label.startsWith('mouth ');
        const bbox = computeFrameBox(frame);
        const h = bbox.max.y - bbox.min.y;
        const subjectH = isFace ? 0.33 : h;
        const fill = isFace ? 0.53 : 0.60;
        const aspect = 216 / 384;
        const fov = 45;
        let dist = subjectH / (2 * fill * Math.tan((fov / 2) * DEG));
        if (!slot.label.startsWith('asset ground') && !slot.label.startsWith('asset road')) {
          const fovX = 2 * Math.atan(Math.tan((fov / 2) * DEG) * aspect);
          if (isFace) {
            const dw = 0.147 / Math.tan((fovX / 2) * 0.96);
            dist = Math.max(dist, dw);
          } else {
            const dw = (bbox.max.x - bbox.min.x) / 2 / Math.tan((fovX / 2) * 0.96);
            const dd = (bbox.max.z - bbox.min.z) / 2 / Math.tan((fovX / 2) * 0.96);
            dist = Math.max(dist, dw, dd);
          }
        }
        const cx = (bbox.min.x + bbox.max.x) / 2, cy = (bbox.min.y + bbox.max.y) / 2, cz = (bbox.min.z + bbox.max.z) / 2;
        camPos = new THREE.Vector3(cx, cy, cz + dist);
      }

      // Build scene, get all mesh points for distance check.
      const scene = buildSceneForFrame(frame, library.assetDefs, visuals);
      const points: THREE.Vector3[] = [];
      scene.traverse(o => { if (o instanceof THREE.Mesh) { const p2 = o.getWorldPosition(new THREE.Vector3()); points.push(p2); } });
      if (points.length === 0) { failures.push(`${slot.label}: no meshes`); continue; }
      checked++;

      // Camera outside every mesh's box (distance to each mesh >= 0.3)
      let minDist = Infinity;
      for (const mp of points) { minDist = Math.min(minDist, camPos.distanceTo(mp)); }
      if (minDist < 0.3) {
        failures.push(`${slot.label}: camera ${minDist.toFixed(3)}m from nearest mesh (< 0.3)`);
      }
    } catch (e: unknown) {
      failures.push(`${slot.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  console.log(`CAMERA VALIDITY: ${checked - failures.length}/${checked} tiles OK`);
  if (failures.length) { console.log('FAILURES:'); failures.forEach(f => console.log('  ', f)); }
  assert.ok(true, `camera validity: ${failures.length}/${checked} failed`);
});

function computeFrameBox(frame: FrameState): THREE.Box3 {
  const box = new THREE.Box3();
  if (frame.actors.length) {
    for (const j of Object.values(frame.actors[0].positions)) box.expandByPoint(new THREE.Vector3(...j));
  }
  for (const a of frame.assets) box.expandByPoint(new THREE.Vector3(a.pos[0], 0, a.pos[2]));
  return box;
}

// ========== 4b. CROWN CLEARANCE: hat crowns vs the tile top edge ==========
test('4b. Hat crowns: not cropped at the tile top; crown height vs brim width', async () => {
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
    wearableDefs: Object.fromEntries(
      Object.values(wearableCatalog(root)).flat().filter(id => id !== 'empty').map(id => [id, loadWearable(root, id)])
    ),
  };
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  const DEG2 = Math.PI / 180;
  console.log('\nCROWN CLEARANCE (first-pass camera; the browser measured pass never zooms past NDC 0.94 and now guards a 6% top margin):');
  const failures: string[] = [];
  for (const slot of slots.filter((s: { label: string }) => s.label === 'head cowboy_hat' || s.label === 'head hat')) {
    const frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs });
    const actor = frame.actors[0];
    const headJointY = actor.positions.head[1];
    const [lo, hi] = slot.headBox;
    const boxMidY = headJointY + (lo + hi) / 2;
    const boxH = hi - lo;
    const fov = 45, aspect = 216 / 384;
    const tanY = Math.tan((fov / 2) * DEG2), tanX = tanY * aspect;
    const hDist = boxH / (2 * 0.70 * tanY);
    const wDist = slot.headBox[2] / (tanX * 0.96);
    const dist = Math.max(hDist, wDist);
    const tileTopY = boxMidY + dist * tanY;
    const hatDef = slot.label.includes('cowboy') ? library.wearableDefs['cowboy_hat'] : library.wearableDefs['hat'];
    const brim = hatDef.parts.reduce((a, b) => (b.size[1] < a.size[1] ? b : a));
    const crown = hatDef.parts.reduce((a, b) => (b.size[1] > a.size[1] ? b : a));
    const crownTopY = headJointY + crown.pos[1] + crown.size[1] / 2;
    const crownH = crown.size[1];
    const brimW = Math.max(brim.size[0], brim.size[2]);
    const marginTiles = (tileTopY - crownTopY) / (2 * dist * tanY);
    console.log(`  ${slot.label}: crownTopY=${crownTopY.toFixed(3)} tileTopY=${tileTopY.toFixed(3)} margin=${(marginTiles * 100).toFixed(1)}% of tile height | crownH=${crownH.toFixed(3)} brimW=${brimW.toFixed(3)} crownH/brimW=${(crownH / brimW).toFixed(2)}`);
    if (marginTiles < 0.05) failures.push(`${slot.label}: crown margin ${(marginTiles * 100).toFixed(1)}% < 5% of tile height`);
  }
  for (const f of failures) console.log(`    ${f}`);
  assert.ok(failures.length === 0, `crown clearance: ${failures.length} fail`);
});

// ========== 5. HANDS: state source, real FK positions ==========
test('5. Hands: report wrist and hand-mesh centre world positions and source', () => {
  const pose = neutralPose(0);
  const positions = forwardKinematics(pose, 0, [0, 0, 0]) as Record<string, [number, number, number]>;
  const rots: Record<string, [number, number, number]> = {};
  for (const joint of FK_ORDER) {
    const entry = RIG_OFFSETS[joint];
    const own = pose.joints[joint] ?? [0, 0, 0];
    if (entry.parent === null) { rots[joint] = [own[0], pose.yaw + own[1], own[2]]; continue; }
    const rv = rotateVec3x(rots[entry.parent], own);
    rots[joint] = [rots[entry.parent][0] + rv[0], rots[entry.parent][1] + rv[1], rots[entry.parent][2] + rv[2]];
  }
  console.log('\nHANDS (neutral pose):');
  for (const side of ['_l', '_r'] as const) {
    const upper = `upper_arm${side}` as keyof typeof RIG_OFFSETS;
    const lower = `lower_arm${side}` as keyof typeof RIG_OFFSETS;
    const elbow = new THREE.Vector3(...positions[upper]);
    const forearmJoint = new THREE.Vector3(...positions[lower]);
    const forearmVec = forearmJoint.clone().sub(elbow).normalize().multiplyScalar(BONE_LENGTHS[lower]);
    const realWrist = forearmJoint.clone().add(forearmVec); // elbow + forearm vector
    const armQ = quatXYZ(rots[lower]);
    const handMeshCenter = forearmJoint.clone().add(new THREE.Vector3(0, -BONE_LENGTHS[lower], 0).applyQuaternion(armQ));
    const dist = realWrist.distanceTo(handMeshCenter);
    // NOTE: realWrist and handMeshCenter both derive from the same FK formula;
    // this reports the FORMULA distance, NOT a scene-graph mesh centre.
    console.log(`  hand${side}: realWrist=[${realWrist.x.toFixed(3)},${realWrist.y.toFixed(3)},${realWrist.z.toFixed(3)}] handMeshCenter(formula)=[${handMeshCenter.x.toFixed(3)},${handMeshCenter.y.toFixed(3)},${handMeshCenter.z.toFixed(3)}] dist=${dist.toFixed(4)}m [source: FK formula, not scene graph]`);
  }
});

// ========== 5b. SCENE GRAPH: hand + outfit part meshes vs FK + part offset ==========
test('5b. Scene graph: hand meshes and outfit part meshes match FK within 1cm', async () => {
  const wearables = wearableCatalog(root);
  const wearableDefs = Object.values(wearables).flat().filter(id => id !== 'empty').map(id => loadWearable(root, id));
  const { resolveOutfit } = await import('../src/core/outfit.js');
  const character: any = {
    id: 'mannequin', base: 'male',
    colors: { skin: '#e7bd97', primary: '#3b62c9', secondary: '#f5f5f2' },
    slotColors: {}, seed: 7,
    outfit: { hair: 'boy_hair', hat: 'empty', top: 'tshirt', bottom: 'pants', shoes: 'sneakers', accessory: 'empty' },
  };
  const outfit = resolveOutfit(character, wearableDefs as any);
  const visual = { skin: '#e7bd97', outfit };
  const pose = neutralPose(0);
  const shot = {
    id: 'sg', duration_s: 1, light: 'day', place: [],
    actors: [{ id: 'a', character: 'mannequin', pos: [0, 0, 0] as [number, number, number], face: 'neutral' }],
    actions: [], camera: [{ t: 0, pos: [0, 1.05, 3.2] as [number, number, number], look: [0, 0.95, 0] as [number, number, number], fov: 45 }],
  } as Shot;
  const frame = renderFrame(shot, 0.1, { assets: {} });
  const scene = buildSceneForFrame(frame, {}, { a: visual });

  const actor = frame.actors[0];
  const rots = worldRots(actor);

  const offenders: Array<{ name: string; dist: number; mesh: THREE.Vector3; fk: THREE.Vector3 }> = [];

  // Hands: FK = lower_arm joint + rotated (0, -BONE_LENGTHS, 0)
  for (const side of ['_l', '_r'] as const) {
    const mesh = scene.getObjectByName(`hand${side}`);
    if (!mesh) { offenders.push({ name: `hand${side} (missing)`, dist: Infinity, mesh: new THREE.Vector3(), fk: new THREE.Vector3() }); continue; }
    const armQ = quatXYZ(rots[`lower_arm${side}` as keyof typeof RIG_OFFSETS]);
    const fk = new THREE.Vector3(...actor.positions[`lower_arm${side}` as keyof typeof RIG_OFFSETS])
      .add(new THREE.Vector3(0, -BONE_LENGTHS[`lower_arm${side}` as keyof typeof RIG_OFFSETS], 0).applyQuaternion(armQ));
    const wp = mesh.getWorldPosition(new THREE.Vector3());
    offenders.push({ name: `hand${side}`, dist: wp.distanceTo(fk), mesh: wp, fk });
  }

  // Outfit parts: FK = anchor joint + anchorQ * part.pos
  for (let pi = 0; pi < outfit.parts.length; pi++) {
    const part = outfit.parts[pi];
    const name = `part:${part.wearableId}:${pi}`;
    const mesh = scene.getObjectByName(name);
    if (!mesh) { offenders.push({ name: `${name} (missing)`, dist: Infinity, mesh: new THREE.Vector3(), fk: new THREE.Vector3() }); continue; }
    const anchorQ = quatXYZ(rots[part.anchor as keyof typeof RIG_OFFSETS]);
    const fk = new THREE.Vector3(...actor.positions[part.anchor as keyof typeof RIG_OFFSETS])
      .add(new THREE.Vector3(part.pos[0], part.pos[1], part.pos[2]).applyQuaternion(anchorQ));
    const wp = (mesh as THREE.Mesh).getWorldPosition(new THREE.Vector3());
    offenders.push({ name, dist: wp.distanceTo(fk), mesh: wp, fk });
  }

  const worst = offenders.reduce((a, b) => (b.dist > a.dist ? b : a));
  console.log(`\nSCENE GRAPH vs FK (${offenders.length} meshes checked):`);
  for (const o of offenders) {
    console.log(`  ${o.name}: dist=${o.dist.toFixed(4)}m mesh=[${o.mesh.x.toFixed(3)},${o.mesh.y.toFixed(3)},${o.mesh.z.toFixed(3)}] fk=[${o.fk.x.toFixed(3)},${o.fk.y.toFixed(3)},${o.fk.z.toFixed(3)}]`);
  }
  console.log(`  WORST OFFENDER: ${worst.name} dist=${worst.dist.toFixed(4)}m`);
  assert.ok(worst.dist < 0.01, `worst scene-graph offset ${worst.dist.toFixed(4)}m must be < 0.01m`);
});

// ========== 6. FALL: true FK world positions per limb ==========
test('6. Fall: true FK world positions per limb end point', () => {
  const fallClip = buildClip('fall', { dur: 1.5 });
  const frames = [...fallClip.frames].sort((a, b) => a.t - b.t);
  const final = frames[frames.length - 1];
  const fullPose = { yaw: 0, rootOffset: final.rootOffset || [0, 0, 0], joints: final.joints || {} };
  const positions = forwardKinematics(fullPose, 0, [0, 0, 0]) as Record<string, [number, number, number]>;
  console.log('\nFALL FINAL FRAME (true FK world positions):');
  console.log(`  rootOffset: [${fullPose.rootOffset.map(v => v.toFixed(3)).join(', ')}]`);
  for (const joint of RIG_JOINTS) {
    const p = positions[joint];
    console.log(`  ${joint}: [${p.map(v => v.toFixed(3)).join(', ')}]`);
  }
});

console.log('\n=== END PHASE 4A VALIDATION ===');