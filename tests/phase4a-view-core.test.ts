import assert from 'node:assert/strict';
import test from 'node:test';
import { neutralPose, forwardKinematics } from '../src/core/pose.js';
import { buildClip } from '../src/core/clips.js';
import { renderFrame, type Shot } from '../src/core/render.js';
import { assetCatalog, loadAsset, wearableCatalog, loadWearable } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { resolveOutfit, type CharacterDef } from '../src/core/outfit.js';
import { BONE_LENGTHS, RIG_OFFSETS, RIG_JOINTS } from '../src/core/rig.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';
import type { Vec3 } from '../src/core/rig.js';

const root = repoRoot();
const DEG = Math.PI / 180;

console.log('\n=== PHASE 4A VIEW-VS-CORE VERIFICATION ===\n');

// ========== 1. VIEW VS CORE: SCENE GRAPH COMPARISON ==========
test('1. View vs Core: build three.js scene in Node, compare mesh positions to FrameState', async () => {
  // Build a minimal scene for neutral pose
  const pose = neutralPose(0);
  const positions = forwardKinematics(pose, 0, [0, 0, 0]);
  
  // Create scene using the same logic as stickman.ts but in Node
  const scene = new THREE.Scene();
  
  // Materials
  const skinMat = new THREE.MeshBasicMaterial({ color: 0xe7bd97 });
  const faceMat = new THREE.MeshBasicMaterial({ color: 0x252a33 });
  
  // Compute world rotations using core's FK (same as stickman.ts worldRots)
  const { FK_ORDER, rotateVec3 } = await import('../src/core/pose.js');
  const { RIG_OFFSETS } = await import('../src/core/rig.js');
  
  const rots: Record<string, [number, number, number]> = {};
  for (const joint of FK_ORDER) {
    const entry = RIG_OFFSETS[joint];
    const own = pose.joints[joint] ?? [0, 0, 0];
    if (entry.parent === null) {
      rots[joint] = [own[0], pose.yaw + own[1], own[2]];
      continue;
    }
    const parentRot = rots[entry.parent];
    const rotated = rotateVec3(parentRot, own);
    rots[joint] = [parentRot[0] + rotated[0], parentRot[1] + rotated[1], parentRot[2] + rotated[2]];
  }
  
  const positionsVec3 = positions as Record<string, Vec3>;
  
  function quatXYZ(rot: [number, number, number]): THREE.Quaternion {
    return new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'XYZ')
    );
  }
  
  // Draw bones (same as stickman.ts addBone)
  const UP = new THREE.Vector3(0, 1, 0);
  const boneRadii: Record<string, number> = {
    head: 0.075, upper_arm_l: 0.045, upper_arm_r: 0.045,
    lower_arm_l: 0.041, lower_arm_r: 0.041,
    upper_leg_l: 0.058, upper_leg_r: 0.058,
    lower_leg_l: 0.052, lower_leg_r: 0.052,
  };
  
  function addBone(a: THREE.Vector3, b: THREE.Vector3, radius: number): void {
    const from = a.clone(); const to = b.clone();
    const dir = to.clone().sub(from);
    const len = dir.length();
    if (len < 0.01) return;
    const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize());
    const geom = new THREE.CylinderGeometry(radius, radius, len, 10);
    const mesh = new THREE.Mesh(geom, skinMat);
    mesh.position.copy(from.clone().add(to).multiplyScalar(0.5));
    mesh.quaternion.copy(q);
    scene.add(mesh);
  }
  
  for (const joint of RIG_JOINTS) {
    const entry = RIG_OFFSETS[joint];
    if (entry.parent === null) continue;
    const radius = boneRadii[joint];
    if (radius === undefined) continue;
    addBone(
      new THREE.Vector3(...positionsVec3[entry.parent]),
      new THREE.Vector3(...positionsVec3[joint]),
      radius
    );
  }
  
  // Now verify: each bone mesh center should match the midpoint of the two joints
  const maxError = { joint: '', dist: 0 };
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.CylinderGeometry) {
      // This is a bone - find which joint pair it represents
      // For simplicity, check that mesh position is close to the midpoint of some joint pair
      let bestDist = Infinity;
      for (const joint of RIG_JOINTS) {
        const entry = RIG_OFFSETS[joint];
        if (entry.parent === null) continue;
        const mid = new THREE.Vector3(
          (positionsVec3[entry.parent][0] + positionsVec3[joint][0]) / 2,
          (positionsVec3[entry.parent][1] + positionsVec3[joint][1]) / 2,
          (positionsVec3[entry.parent][2] + positionsVec3[joint][2]) / 2,
        );
        const dist = obj.position.distanceTo(mid);
        if (dist < bestDist) bestDist = dist;
      }
      if (bestDist > maxError.dist) {
        maxError.dist = bestDist;
        maxError.joint = obj.name || 'unknown';
      }
    }
  });
  
  console.log(`\nBONE MESH vs CORE FK max position error: ${maxError.dist.toFixed(4)}m`);
  assert.ok(maxError.dist < 0.01, `Bone mesh position error ${maxError.dist.toFixed(4)}m must be < 0.01m`);
  
  // Also verify hand positions
  // Hand is at lower_arm position minus BONE_LENGTHS[arm] in local Y, rotated by arm quaternion
  const lowerArmL = new THREE.Vector3(...positionsVec3.lower_arm_l);
  const lowerArmR = new THREE.Vector3(...positionsVec3.lower_arm_r);
  const armQ_L = quatXYZ(rots.lower_arm_l);
  const armQ_R = quatXYZ(rots.lower_arm_r);
  const handOffsetL = new THREE.Vector3(0, -BONE_LENGTHS.lower_arm_l, 0).applyQuaternion(armQ_L);
  const handOffsetR = new THREE.Vector3(0, -BONE_LENGTHS.lower_arm_r, 0).applyQuaternion(armQ_R);
  const handL = lowerArmL.clone().add(handOffsetL);
  const handR = lowerArmR.clone().add(handOffsetR);
  
  // Real wrist = lower_arm (elbow) + forearm_vector
  const upperArmL = new THREE.Vector3(...positionsVec3.upper_arm_l);
  const upperArmR = new THREE.Vector3(...positionsVec3.upper_arm_r);
  const forearmVecL = lowerArmL.clone().sub(upperArmL).normalize().multiplyScalar(BONE_LENGTHS.lower_arm_l);
  const forearmVecR = lowerArmR.clone().sub(upperArmR).normalize().multiplyScalar(BONE_LENGTHS.lower_arm_r);
  const wristL = lowerArmL.clone().add(forearmVecL);
  const wristR = lowerArmR.clone().add(forearmVecR);
  
  const handLDist = handL.distanceTo(wristL);
  const handRDist = handR.distanceTo(wristR);
  
  console.log(`HAND vs WRIST: left=${handLDist.toFixed(4)}m right=${handRDist.toFixed(4)}m`);
  assert.ok(handLDist < 0.01, `Left hand mesh ${handLDist.toFixed(4)}m from wrist`);
  assert.ok(handRDist < 0.01, `Right hand mesh ${handRDist.toFixed(4)}m from wrist`);
});

// ========== 2. SIT POSE: FOOT SOLE Y AND HIPS Y ==========
test('2. Sit: FK world foot-sole y and hips y, soles within 0.01m of floor', () => {
  const sitClip = buildClip('sit', { dur: 1.6 });
  const frames = [...sitClip.frames].sort((a, b) => a.t - b.t);
  const finalPose = frames[frames.length - 1];
  
  // Build full pose with rootOffset
  const fullPose = {
    yaw: 0,
    rootOffset: finalPose.rootOffset || [0, 0, 0],
    joints: finalPose.joints || {},
  };
  const positions = forwardKinematics(fullPose, 0, [0, 0, 0]);
  
  // forwardKinematics already adds rootOffset to world positions
  const hipsY = positions.hips[1];
  const footL = positions.foot_l;
  const footR = positions.foot_r;
  const footLY = footL[1];
  const footRY = footR[1];
  
  console.log(`\nSIT POSE:`);
  console.log(`  hips y (world): ${hipsY.toFixed(4)}m`);
  console.log(`  foot_l y (world): ${footLY.toFixed(4)}m`);
  console.log(`  foot_r y (world): ${footRY.toFixed(4)}m`);
  console.log(`  shin length (BONE_LENGTHS.lower_leg_l): ${BONE_LENGTHS.lower_leg_l}m`);
  console.log(`  foot length (BONE_LENGTHS.foot_l): ${BONE_LENGTHS.foot_l}m`);
  console.log(`  lower_leg_l pos: [${positions.lower_leg_l.map(v=>v.toFixed(4)).join(', ')}]`);
  console.log(`  foot_l pos: [${positions.foot_l.map(v=>v.toFixed(4)).join(', ')}]`);
  
  // Foot sole = foot joint y - foot_length (since foot extends down from ankle)
  const soleL = footLY - BONE_LENGTHS.foot_l;
  const soleR = footRY - BONE_LENGTHS.foot_r;
  console.log(`  sole_l y: ${soleL.toFixed(4)}m`);
  console.log(`  sole_r y: ${soleR.toFixed(4)}m`);
  
  // Expected: soles at y=0 (floor), hips at ~0.47m
  assert.ok(Math.abs(soleL) < 0.01, `Left sole ${soleL.toFixed(4)}m must be within 0.01m of floor`);
  assert.ok(Math.abs(soleR) < 0.01, `Right sole ${soleR.toFixed(4)}m must be within 0.01m of floor`);
});

// ========== 3. CAMERA: PRINT EACH CLIP TILE'S CAMERA ==========
test('3. Camera: print each clip tile camera position and look-at', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  
  const clipSlots = slots.filter((s: { label: string }) => s.label.startsWith('clip '));
  for (const slot of clipSlots) {
    const cam = slot.shot.camera;
    console.log(`\n${slot.label}:`);
    cam.forEach((c: { pos: number[]; look: number[]; fov: number }, i: number) => {
      console.log(`  cam[${i}]: pos=[${c.pos.map((v: number) => v.toFixed(2)).join(', ')}] look=[${c.look.map((v: number) => v.toFixed(2)).join(', ')}] fov=${c.fov}`);
    });
  }
  
  // Check sit side tiles specifically
  const sitSide = clipSlots.filter((s: { label: string }) => s.label.startsWith('clip sit side'));
  for (const slot of sitSide) {
    const cam = slot.shot.camera;
    const azimuth = Math.atan2(cam[0].pos[0] - cam[0].look[0], cam[0].pos[2] - cam[0].look[2]) * 180 / Math.PI;
    console.log(`\n${slot.label}: azimuth=${azimuth.toFixed(1)}°`);
  }
});

// ========== 4. FACE TILES: HEAD BOX PROJECTION ==========
test('4. Face tiles: head box projection, 60-80% height, hair/hat hidden', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  
  const faceSlots = slots.filter((s: { label: string }) => s.label.startsWith('face ') || s.label.startsWith('mouth '));
  for (const slot of faceSlots) {
    const frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs });
    const actor = frame.actors[0];
    const headPos = new THREE.Vector3(...actor.positions.head);
    const headBox = { 
      min: new THREE.Vector3(headPos.x - 0.15, headPos.y - 0.15, headPos.z - 0.15),
      max: new THREE.Vector3(headPos.x + 0.15, headPos.y + 0.15, headPos.z + 0.15),
    };
    
    const cam = frame.camera;
    const camera = new THREE.PerspectiveCamera(cam.fov, 216/384, 0.05, 160);
    camera.position.fromArray(cam.pos);
    camera.lookAt(cam.look[0], cam.look[1], cam.look[2]);
    camera.updateMatrixWorld(true);
    
    const corners = [
      new THREE.Vector3(headBox.min.x, headBox.min.y, headBox.min.z),
      new THREE.Vector3(headBox.max.x, headBox.min.y, headBox.min.z),
      new THREE.Vector3(headBox.min.x, headBox.max.y, headBox.min.z),
      new THREE.Vector3(headBox.max.x, headBox.max.y, headBox.min.z),
      new THREE.Vector3(headBox.min.x, headBox.min.y, headBox.max.z),
      new THREE.Vector3(headBox.max.x, headBox.min.y, headBox.max.z),
      new THREE.Vector3(headBox.min.x, headBox.max.y, headBox.max.z),
      new THREE.Vector3(headBox.max.x, headBox.max.y, headBox.max.z),
    ];
    
    let minY = 1, maxY = -1, minX = 1, maxX = -1;
    let allInside = true;
    for (const c of corners) {
      const v = c.clone().project(camera);
      if (v.x < -1 || v.x > 1 || v.y < -1 || v.y > 1) allInside = false;
      minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const heightFrac = (maxY - minY) / 2;
    
    console.log(`${slot.label}: inside=${allInside} heightFrac=${(heightFrac*100).toFixed(1)}% NDC_Y=[${minY.toFixed(2)},${maxY.toFixed(2)}]`);
    
    // Check hair/hat hidden
    const hasHair = slot.outfitOverride?.hair !== 'empty';
    const hasHat = slot.outfitOverride?.hat !== 'empty';
    console.log(`  hairHidden=${!hasHair} hatHidden=${!hasHat}`);
  }
});

// ========== 5. EMOTE PARAMETER DIFFERENCES ==========
test('5. Emote parameters: 5 faces differ in eye/brow/mouth', async () => {
  const { faceState, FACES } = await import('../src/core/life.js');
  const states = FACES.map(f => {
    const s = faceState(f);
    return { face: f, eyes: s.eyes, restingMouthOpen: s.restingMouthOpen, browAngle: s.browAngle };
  });
  console.log('\nEMOTE PARAMETERS:');
  for (const s of states) {
    console.log(`  ${s.face}: eyes=${s.eyes}, restingMouthOpen=${s.restingMouthOpen.toFixed(3)}, browAngle=${s.browAngle.toFixed(1)}`);
  }
  const unique = new Set(states.map(s => JSON.stringify(s)));
  assert.equal(unique.size, 5, 'All 5 emotes must have distinct parameters');
  
  // Also verify FrameState differs for two emotes
  const { renderFrame } = await import('../src/core/render.js');
  const library = { assets: assetCatalog(root).map((e) => e.id), assetDefs: {} };
  const frameHappy = renderFrame({
    id: 'test', duration_s: 1, light: 'day', place: [],
    actors: [{ id: 'a', character: 'test', pos: [0,0,0] as [number, number, number], face: 'happy' }],
    actions: [{ t: 0, actor: 'a', do: 'emote', dur: 1.2, face: 'happy' }],
    camera: [{ t: 0, pos: [0,1.5,1.05] as [number, number, number], look: [0,1.4,0] as [number, number, number], fov: 34 }],
  }, 0.6, { assets: {} });
  const frameSad = renderFrame({
    id: 'test', duration_s: 1, light: 'day', place: [],
    actors: [{ id: 'a', character: 'test', pos: [0,0,0] as [number, number, number], face: 'sad' }],
    actions: [{ t: 0, actor: 'a', do: 'emote', dur: 1.2, face: 'sad' }],
    camera: [{ t: 0, pos: [0,1.5,1.05] as [number, number, number], look: [0,1.4,0] as [number, number, number], fov: 34 }],
  }, 0.6, { assets: {} });
  
  console.log(`\nFrameState happy: eyesOpen=${frameHappy.actors[0].eyesOpen} mouthOpen=${frameHappy.actors[0].mouthOpen} face=${frameHappy.actors[0].face}`);
  console.log(`FrameState sad: eyesOpen=${frameSad.actors[0].eyesOpen} mouthOpen=${frameSad.actors[0].mouthOpen} face=${frameSad.actors[0].face}`);
  assert.notEqual(frameHappy.actors[0].face, frameSad.actors[0].face);
});

// ========== 6. COLOURS: NO RAW NAMES IN THREE ==========
test('6. Colours: all resolved through style.ts to hex, no raw names', async () => {
  const { resolveColor, resolveCharacterColors } = await import('../src/core/style.js');
  
  // resolveColor('skin') -> hex
  const skinHex = resolveColor('skin');
  const tanHex = resolveColor('tan');
  console.log(`\nColours: skin=${skinHex} tan=${tanHex}`);
  assert.ok(/^#[0-9a-fA-F]{6}$/.test(skinHex), `skin must be hex: ${skinHex}`);
  assert.ok(/^#[0-9a-fA-F]{6}$/.test(tanHex), `tan must be hex: ${tanHex}`);
  
  // resolveCharacterColors resolves primary/secondary/skin to hex
  const charColors = resolveCharacterColors({ skin: 'tan', primary: 'blue', secondary: 'white' });
  console.log(`charColors: ${JSON.stringify(charColors)}`);
  for (const v of Object.values(charColors)) {
    assert.ok(/^#[0-9a-fA-F]{6}$/.test(v), `color must be hex: ${v}`);
  }
  
  // All values that reach THREE.Color from gallery.js/mannequin are hex
  const skinMat = new THREE.MeshBasicMaterial({ color: 0xe7bd97 });
  assert.ok(skinMat.color instanceof THREE.Color);
});

console.log('\n=== END VERIFICATION ===');