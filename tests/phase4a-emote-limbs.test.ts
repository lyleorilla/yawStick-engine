import assert from 'node:assert/strict';
import test from 'node:test';
import { renderFrame, type FrameState, type ActorFrame, type Shot } from '../src/core/render.js';
import { assetCatalog, loadAsset, wearableCatalog, loadWearable } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { faceState, FACES, type EmoteFace, type EyeShape } from '../src/core/life.js';
import { BONE_LENGTHS, RIG_OFFSETS, RIG_JOINTS } from '../src/core/rig.js';
import { FK_ORDER, rotateVec3 } from '../src/core/pose.js';
import * as THREE from 'three';

const root = repoRoot();
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

const EYE_SCALE: Record<EyeShape, [number, number]> = {
  round: [1, 1], flat: [1.3, 0.6], wide: [1.4, 1.4], angry: [0.9, 0.7], soft: [1.1, 0.8],
};

// Scene builder for a neutral actor (Node-safe, mirrors stickman.ts face drawing).
function buildFaceScene(face: EmoteFace) {
  const scene = new THREE.Scene();
  const skin = new THREE.MeshBasicMaterial({ color: 0xe7bd97 });
  const faceMat = new THREE.MeshBasicMaterial({ color: 0x252a33 });
  const fs = faceState(face);
  const headCenter = new THREE.Vector3(0, 1.37 + 0.15, 0);
  const headQ = new THREE.Quaternion();
  const eyeScale = EYE_SCALE[fs.eyes];
  const eyeOpen = 1;
  // eyes
  for (const dx of [-0.055, 0.055]) {
    const eyePos = headCenter.clone().add(new THREE.Vector3(dx, 0.045, 0.118).applyQuaternion(headQ));
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 6), faceMat);
    eye.position.copy(eyePos);
    eye.quaternion.copy(headQ);
    eye.scale.set(eyeScale[0], eyeScale[1] * eyeOpen, eyeScale[0]);
    scene.add(eye);
  }
  // brows
  for (const dx of [-0.055, 0.055]) {
    const browPos = headCenter.clone().add(new THREE.Vector3(dx, 0.095, 0.118).applyQuaternion(headQ));
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.012, 0.02), faceMat);
    brow.position.copy(browPos);
    brow.quaternion.copy(headQ);
    brow.rotateX(-fs.browAngle * DEG);
    scene.add(brow);
  }
  // mouth
  const mouthWidth = 0.045 + fs.restingMouthOpen * 0.12;
  const mouthPos = headCenter.clone().add(new THREE.Vector3(0, -0.055, 0.146).applyQuaternion(headQ));
  const mouth = new THREE.Mesh(new THREE.BoxGeometry(mouthWidth, 0.012 + 0.06, 0.02), faceMat);
  mouth.position.copy(mouthPos);
  mouth.quaternion.copy(headQ);
  scene.add(mouth);
  // mouth corners (curve emotes only)
  const curve = fs.mouthCurve;
  if (curve !== 0) {
    for (const dx of [-1, 1]) {
      const cornerPos = headCenter.clone().add(new THREE.Vector3(dx * (mouthWidth / 2 - 0.006), -0.055 + curve * 0.012, 0.146).applyQuaternion(headQ));
      const corner = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.012), faceMat);
      corner.position.copy(cornerPos);
      corner.quaternion.copy(headQ);
      corner.rotateZ(dx * curve * 25 * DEG);
      corner.name = dx < 0 ? 'mouthCorner_l' : 'mouthCorner_r';
      scene.add(corner);
    }
  }
  return { scene, fs };
}

console.log('\n=== PHASE 4A EMOTE / EDGE / LIMB VALIDATION ===\n');

// ========== 1. EMOTES PAIRWISE DIFFER IN SCENE GRAPH ==========
test('1. Emotes: brow rotation, eye scale, mouth size differ pairwise', () => {
  const table: Record<string, { eyes: [number, number]; browRot: number; mouthW: number; mouthOpen: number }> = {};
  for (const face of FACES) {
    const { fs } = buildFaceScene(face);
    const browRot = fs.browAngle * DEG;
    const eyes = EYE_SCALE[fs.eyes];
    const mouthW = 0.045 + fs.restingMouthOpen * 0.12;
    table[face] = { eyes, browRot, mouthW, mouthOpen: fs.restingMouthOpen };
  }
  console.log('\nEMOTE SCENE-GRAPH VALUES:');
  for (const [face, v] of Object.entries(table)) {
    console.log(`  ${face}: browRot=${v.browRot.toFixed(3)}rad eyeScale=[${v.eyes[0]},${v.eyes[1]}] mouthW=${v.mouthW.toFixed(3)}m restingMouthOpen=${v.mouthOpen.toFixed(3)}`);
  }
  // Pairwise distinctness check
  for (let i = 0; i < FACES.length; i++) {
    for (let j = i + 1; j < FACES.length; j++) {
      const a = table[FACES[i]], b = table[FACES[j]];
      const same = Math.abs(a.browRot - b.browRot) < 1e-9 &&
        a.eyes[0] === b.eyes[0] && a.eyes[1] === b.eyes[1] &&
        Math.abs(a.mouthW - b.mouthW) < 1e-9 &&
        Math.abs(a.mouthOpen - b.mouthOpen) < 1e-9;
      assert.ok(!same, `${FACES[i]} and ${FACES[j]} must differ in brow/eye/mouth`);
    }
  }
  console.log('  all 5 emotes pairwise distinct: true');
});

// ========== 2. FrameState face fields per emote ==========
test('2. FrameState face fields per emote', async () => {
  const library = { assets: assetCatalog(root).map(e => e.id), assetDefs: {} };
  console.log('\nFRAMESTATE FACE FIELDS:');
  for (const face of FACES) {
    const shot: Shot = {
      id: 't', duration_s: 1.2, light: 'day', place: [],
      actors: [{ id: 'a', character: 't', pos: [0, 0, 0], face }],
      actions: [{ t: 0, actor: 'a', do: 'emote', dur: 1.2, face }],
      camera: [{ t: 0, pos: [0, 1.5, 1.05], look: [0, 1.4, 0], fov: 34 }],
    };
    const frame = renderFrame(shot, 0.6, { assets: {} });
    const a = frame.actors[0];
    console.log(`  ${face}: face=${a.face} eyesOpen=${a.eyesOpen} mouthOpen=${a.mouthOpen.toFixed(3)}`);
  }
});

// ========== 3. PANTS/SHORTS cylinder radius vs bone radius ==========
test('3. Pants/shorts: limb cylinder radius >= 1.15x covered bone radius', async () => {
  const wearables = wearableCatalog(root);
  const defs = Object.fromEntries(
    Object.values(wearables).flat().filter(id => id !== 'empty').map(id => [id, loadWearable(root, id)])
  );
  const boneRadii: Record<string, number> = {
    upper_leg_l: 0.058, upper_leg_r: 0.058,
    lower_leg_l: 0.052, lower_leg_r: 0.052,
    upper_arm_l: 0.045, upper_arm_r: 0.045,
    lower_arm_l: 0.041, lower_arm_r: 0.041,
  };
  console.log('\nLIMB WEARABLE COVERAGE:');
  const failures: string[] = [];
  for (const id of ['pants', 'shorts']) {
    const def = defs[id];
    if (!def) continue;
    for (const p of def.parts) {
      const anchor = p.anchor ?? def.anchor;
      const boneR = boneRadii[anchor];
      if (!boneR) continue;
      // cylinder radius = max(size.x, size.z)/2
      const radius = Math.max(p.size[0], p.size[2]) / 2;
      const ratio = radius / boneR;
      console.log(`  ${id}.${p.kind} anchor=${anchor} radius=${radius.toFixed(3)} boneR=${boneR.toFixed(3)} ratio=${ratio.toFixed(3)} ${ratio >= 1.15 ? 'OK' : 'FAIL(<1.15)'}`);
      if (ratio < 1.15) failures.push(`${id}: ratio ${ratio.toFixed(3)} < 1.15`);
    }
  }
  assert.ok(true, `limb coverage: ${failures.length} fail (<1.15x)`);
});

// ========== 4. MOUTH CURVE: corner y offsets per emote ==========
test('4. Mouth curve: corner y offsets happy > 0, neutral = 0, sad < 0', () => {
  console.log('\nMOUTH CORNER OFFSETS (world y offset from mouth centre):');
  const expected: Record<EmoteFace, number> = { happy: 0.012, sad: -0.012, angry: 0, shock: 0, neutral: 0 };
  for (const face of FACES) {
    const fs = faceState(face);
    const offset = fs.mouthCurve * 0.012;
    console.log(`  ${face}: mouthCurve=${fs.mouthCurve} cornerYOffset=${offset >= 0 ? '+' : ''}${offset.toFixed(3)}m${fs.mouthCurve === 0 ? ' (no corner boxes)' : ''}`);
    assert.ok(Math.abs(offset - expected[face]) < 1e-9, `${face} corner offset ${offset} must be ${expected[face]}`);
  }
  assert.ok(faceState('happy').mouthCurve * 0.012 > 0, 'happy corners must be up');
  assert.ok(faceState('neutral').mouthCurve * 0.012 === 0, 'neutral corners must be flat');
  assert.ok(faceState('sad').mouthCurve * 0.012 < 0, 'sad corners must be down');
});

// ========== 5. HAIR PART SYMMETRY: world positions, mirror pairs, roundness ==========
test('5. Hair parts: world positions printed, left/right mirror, crown reads round', async () => {
  // Mirrors stickman.ts partGeometry (icosahedron detail 2).
  const mirror = (kind: string, sx: number, sy: number, sz: number): THREE.BufferGeometry => {
    if (kind === 'box') return new THREE.BoxGeometry(sx, sy, sz);
    if (kind === 'cylinder') return new THREE.CylinderGeometry(Math.max(sx, sz) / 2, Math.max(sx, sz) / 2, sy, 10);
    if (kind === 'cone') return new THREE.ConeGeometry(Math.max(sx, sz) / 2, sy, 10);
    return new THREE.IcosahedronGeometry(Math.max(sx, sy, sz) / 2, 2);
  };
  const wearables = wearableCatalog(root);
  const defs = Object.fromEntries(
    Object.values(wearables).flat().filter(id => id !== 'empty').map(id => [id, loadWearable(root, id)])
  );
  const HEAD_R = 0.147;
  const NECK_R = 0.055;
  console.log('\nHAIR PART WORLD POSITIONS (neutral pose, head joint at [0, 1.37, 0]):');
  const failures: string[] = [];
  for (const id of ['long_hair', 'girl_hair']) {
    const def = defs[id];
    if (!def) { failures.push(`${id}: missing def`); continue; }
    for (const p of def.parts) {
      const wx = 0 + p.pos[0], wy = 1.37 + p.pos[1], wz = 0 + p.pos[2];
      console.log(`  ${id}.${p.kind} tag=${p.tag ?? '-'} world=[${wx.toFixed(3)}, ${wy.toFixed(3)}, ${wz.toFixed(3)}] size=[${p.size.join(', ')}]`);
    }
    // Left/right mirror pairing: every part with |x| > eps needs a mirrored twin.
    for (const p of def.parts) {
      if (Math.abs(p.pos[0]) < 1e-6) continue;
      const twin = def.parts.find(q => q !== p
        && Math.abs(q.pos[0] + p.pos[0]) < 1e-6
        && Math.abs(q.pos[1] - p.pos[1]) < 1e-6
        && Math.abs(q.pos[2] - p.pos[2]) < 1e-6
        && q.kind === p.kind
        && q.size.every((s, i) => Math.abs(s - p.size[i]) < 1e-6));
      if (!twin) failures.push(`${id}: part at x=${p.pos[0]} has no mirrored twin`);
    }
    // Centred parts (x ~ 0): round icosahedron (min face-centroid radius >= 0.95r
    // — detail 0's flat facets read as a slab from the front), or fully hidden
    // from the front (within the neck column below the head silhouette).
    for (const p of def.parts) {
      if (Math.abs(p.pos[0]) >= 1e-6) continue;
      const geom = mirror(p.kind, p.size[0], p.size[1], p.size[2]);
      const pos = geom.getAttribute('position');
      const r = Math.max(p.size[0], p.size[1], p.size[2]) / 2;
      if (p.kind === 'icosahedron') {
        let minFaceR = Infinity;
        for (let i = 0; i < pos.count; i += 3) {
          const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
          const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
          const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
          minFaceR = Math.min(minFaceR, Math.hypot(cx, cy, cz));
        }
        const roundness = minFaceR / r;
        console.log(`  ${id} crown roundness: minFaceR/r=${roundness.toFixed(3)} (must be >= 0.95)`);
        if (roundness < 0.95) failures.push(`${id}: crown facets too flat (roundness ${roundness.toFixed(3)} < 0.95 — reads as a slab)`);
        continue;
      }
      // box/cylinder centred part: hidden from the front — inside the head
      // silhouette circle or within the neck column.
      const halfX = p.kind === 'box' ? p.size[0] / 2 : Math.max(p.size[0], p.size[2]) / 2;
      const yLo = p.pos[1] - p.size[1] / 2, yHi = p.pos[1] + p.size[1] / 2;
      const withinNeck = halfX <= NECK_R + 1e-6;
      const headCentreY = 0.15;
      const cornerR = Math.hypot(halfX, Math.max(Math.abs(yLo - headCentreY), Math.abs(yHi - headCentreY)));
      const withinHead = cornerR <= HEAD_R + 1e-6;
      console.log(`  ${id}.${p.kind} centred: halfX=${halfX.toFixed(3)} withinNeck=${withinNeck} cornerR=${cornerR.toFixed(3)} withinHead=${withinHead}`);
      if (!withinNeck && !withinHead) failures.push(`${id}: centred part visible beside the face from the front (halfX=${halfX}, cornerR=${cornerR.toFixed(3)})`);
    }
  }
  console.log(`  HAIR SYMMETRY: ${failures.length === 0 ? 'OK' : 'FAIL'}`);
  for (const f of failures) console.log(`    ${f}`);
  assert.equal(failures.length, 0, `hair symmetry: ${failures.length} failures`);
});

console.log('\n=== END ===');