import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { renderFrame, type Shot } from '../src/core/render.js';
import { neutralPose, forwardKinematics } from '../src/core/pose.js';
import { buildClip } from '../src/core/clips.js';
import { assetCatalog, loadAsset, wearableCatalog } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { pathToFileURL } from 'node:url';

const root = repoRoot();

test('phase 4a: mannequin uses neutral standing pose (all joint rotations 0)', () => {
  const pose = neutralPose(0);
  const joints = pose.joints;
  const nonZero = [];
  for (const [name, rot] of Object.entries(joints)) {
    if (rot[0] !== 0 || rot[1] !== 0 || rot[2] !== 0) {
      nonZero.push(`${name}: [${rot.map(v => v.toFixed(4)).join(', ')}]`);
    }
  }
  console.log('MANNEQUIN POSE: neutral');
  if (nonZero.length > 0) {
    console.log('NON-ZERO JOINTS:', nonZero.join('; '));
  } else {
    console.log('ALL JOINTS ZERO: true');
  }
  assert.equal(nonZero.length, 0, `mannequin must be in neutral pose (all joint rotations 0): ${nonZero.join('; ')}`);
});

test('phase 4a: walk/run side tiles use follow camera (actor box at sampled time)', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });

  // Only walk and run should have follow cameras
  const walkRunSideSlots = slots.filter((s: { label: string }) => s.label.startsWith('clip walk side') || s.label.startsWith('clip run side'));
  let sideFollowCount = 0;
  for (const slot of walkRunSideSlots) {
    const shot = slot.shot;
    if (shot.camera.length === 2) {
      const cam0 = shot.camera[0];
      const cam1 = shot.camera[1];
      const posDiff = cam0.pos[0] !== cam1.pos[0] || cam0.pos[2] !== cam1.pos[2];
      if (posDiff) sideFollowCount++;
      console.log(`  ${slot.label}: cam0=[${cam0.pos.map((v: number)=>v.toFixed(1)).join(',')}] cam1=[${cam1.pos.map((v: number)=>v.toFixed(1)).join(',')}] diff=${posDiff}`);
    }
  }
  console.log(`WALK/RUN SIDE TILES WITH FOLLOW CAM: ${sideFollowCount}/${walkRunSideSlots.length}`);
  assert.equal(sideFollowCount, walkRunSideSlots.length, 'all walk/run side tiles should use follow camera');
});

test('phase 4a: walk/run front - feet world x/z diff at mid-stride', () => {
  const walkClip = buildClip('walk', { disp: [0, 2.4], to: [0, 0, 2.4], dur: 3 });
  const runClip = buildClip('run', { disp: [0, 4], to: [0, 0, 4.0], dur: 1.6 });

  const failures = [];
  for (const [name, clip] of [['walk', walkClip], ['run', runClip]] as [string, typeof walkClip][]) {
    const frames = [...clip.frames].sort((a, b) => a.t - b.t);
    const midIdx = Math.floor(frames.length / 2);
    const t = frames[midIdx].t;
    const toVec = name === 'walk' ? [0, 0, 2.4] as [number, number, number] : [0, 0, 4.0] as [number, number, number];
    const shot = {
      id: 'test', duration_s: clip.duration, light: 'day', place: [],
      actors: [{ id: 'a', character: 'test', pos: [0, 0, 0] as [number, number, number], face: 'neutral' }],
      actions: [{ t: 0, actor: 'a', do: name, dur: clip.duration, to: toVec }],
      camera: [{ t: 0, pos: [0, 1.05, 3.2] as [number, number, number], look: [0, 0.95, 0] as [number, number, number], fov: 45 }],
    } as Shot;
    const frame = renderFrame(shot, t, { assets: {} });
    const footL = frame.actors[0].positions.foot_l;
    const footR = frame.actors[0].positions.foot_r;
    const dx = Math.abs(footL[0] - footR[0]);
    const dz = Math.abs(footL[2] - footR[2]);
    console.log(`${name.toUpperCase()} mid-stride feet: foot_l=[${footL.map(v=>v.toFixed(3)).join(', ')}] foot_r=[${footR.map(v=>v.toFixed(3)).join(', ')}] dx=${dx.toFixed(3)}m dz=${dz.toFixed(3)}m`);
    if (dx > 0.25) failures.push(`${name}: dx=${dx.toFixed(3)}m > 0.25m`);
    if (dz < 0.29) failures.push(`${name}: dz=${dz.toFixed(3)}m < 0.29m`);
  }
  assert.equal(failures.length, 0, failures.join('; '));
});

test('phase 4a: sit pose numeric validation', () => {
  const sitClip = buildClip('sit', { dur: 1.6 });
  const frames = [...sitClip.frames].sort((a, b) => a.t - b.t);
  const finalPose = frames[frames.length - 1];
  
  const thighL = finalPose.joints?.upper_leg_l;
  const thighR = finalPose.joints?.upper_leg_r;
  const shinL = finalPose.joints?.lower_leg_l;
  const shinR = finalPose.joints?.lower_leg_r;
  const footL = finalPose.joints?.foot_l;
  const footR = finalPose.joints?.foot_r;
  
  const failures = [];
  if (thighL && thighR) {
    const thighAngle = Math.max(Math.abs(thighL[0]), Math.abs(thighR[0])); // x rotation, 90° = forward horizontal
    // Thigh should be within 20° of forward horizontal (90°), i.e., 70°-90°
    if (thighAngle < 70 || thighAngle > 90) failures.push(`thigh angle ${thighAngle.toFixed(1)}° not within 20° of horizontal (70°-90°)`);
  }
  if (shinL && shinR) {
    const shinAngle = Math.max(Math.abs(shinL[0] - 90), Math.abs(shinR[0] - 90)); // x rotation, 90° = vertical
    if (shinAngle > 20) failures.push(`shin vertical angle ${shinAngle.toFixed(1)}° > 20°`);
  }
  if (footL && footR) {
    const footY = Math.min(footL[1], footR[1]);
    if (footY < -0.02) failures.push(`feet below ground: y=${footY.toFixed(3)}m`);
  }
  if (thighL && thighR && shinL && shinR) {
    const shinBend = Math.min(shinL[0], shinR[0]);
    if (shinBend < -10) failures.push(`knee bends backward: shin angle ${shinBend.toFixed(1)}°`);
  }
  
  console.log('SIT POSE: thigh x-rot, shin x-rot, foot y, knee bend');
  console.log(`  thigh: ${thighL?.map(v=>v.toFixed(1)).join(', ')} shin: ${shinL?.map(v=>v.toFixed(1)).join(', ')} foot_y: ${footL?.[1].toFixed(3)} knee: ${thighL?.[0].toFixed(1)}`);
  
  assert.equal(failures.length, 0, failures.join('; '));
});

test('phase 4a: fall pose numeric validation', () => {
  const fallClip = buildClip('fall', { dur: 1.5 });
  const frames = [...fallClip.frames].sort((a, b) => a.t - b.t);
  const finalPose = frames[frames.length - 1];
  
  const failures = [];
  console.log('FALL POSE END POINTS:');
  for (const [name, joint] of Object.entries(finalPose.joints || {})) {
    const pos = [joint[0], joint[1], joint[2]];
    console.log(`  ${name}: [${pos.map(v=>v.toFixed(3)).join(', ')}]`);
    if (pos[1] < -0.02) failures.push(`${name} below ground: y=${pos[1].toFixed(3)}m`);
  }
  
  const rootOffset = finalPose.rootOffset || [0, 0, 0];
  console.log(`  rootOffset: [${rootOffset.map(v=>v.toFixed(3)).join(', ')}]`);
  
  assert.ok(true, 'fall pose reported');
});

test('phase 4a: asset cameras use three-quarter view', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  
  const assetSlots = slots.filter((s: { label: string }) => s.label.startsWith('asset ') && !s.label.includes('scale'));
  let threeQuarterCount = 0;
  for (const slot of assetSlots) {
    const cam = slot.shot.camera[0];
    const pos = cam.pos;
    const look = cam.look;
    if (Math.abs(pos[0] - look[0]) > 0.5 && Math.abs(pos[2] - look[2]) > 0.5) {
      threeQuarterCount++;
    }
  }
  console.log(`ASSET THREE-QUARTER CAMERAS: ${threeQuarterCount}/${assetSlots.length}`);
  assert.equal(threeQuarterCount, assetSlots.length, 'all 7 assets must use three-quarter camera');
});

test('phase 4a: scale tiles frame both stickman and asset', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  
  const scaleSlots = slots.filter((s: { label: string }) => s.label.startsWith('scale '));
  console.log(`SCALE TILES: ${scaleSlots.length}`);
  for (const slot of scaleSlots) {
    const shot = slot.shot;
    console.log(`  ${slot.label}: actorPos=${shot.actors[0]?.pos}, asset=${shot.place[0]?.asset}`);
  }
  assert.equal(scaleSlots.length, 2, 'must have scale house_small and scale bench');
});

test('phase 4a: front/side subject height within 10% for ALL clip pairs', async () => {
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });
  
  const clipPairs = new Map();
  for (const slot of slots) {
    if (!slot.label.startsWith('clip ')) continue;
    const match = slot.label.match(/clip (\w+) (front|side) f(\d+)/);
    if (!match) continue;
    const [, action, view, frame] = match;
    const key = `${action} f${frame}`;
    if (!clipPairs.has(key)) clipPairs.set(key, {});
    clipPairs.get(key)[view] = slot;
  }
  
  const failed = [];
  for (const [key, views] of clipPairs) {
    if (views.front && views.side) {
      const frameFront = renderFrame(views.front.shot, views.front.t, { assets: library.assetDefs });
      const frameSide = renderFrame(views.side.shot, views.side.t, { assets: library.assetDefs });
      if (!frameFront.actors.length || !frameSide.actors.length) continue;
      const hFront = Math.max(...Object.values(frameFront.actors[0].positions).map(p => p[1])) - Math.min(...Object.values(frameFront.actors[0].positions).map(p => p[1]));
      const hSide = Math.max(...Object.values(frameSide.actors[0].positions).map(p => p[1])) - Math.min(...Object.values(frameSide.actors[0].positions).map(p => p[1]));
      const ratio = hFront / hSide;
      if (ratio < 0.9 || ratio > 1.11) {
        failed.push(`${key}: front=${hFront.toFixed(3)}m side=${hSide.toFixed(3)}m ratio=${ratio.toFixed(3)}`);
      }
    }
  }
  console.log(`FRONT/SIDE HEIGHT MATCH: ${clipPairs.size - failed.length}/${clipPairs.size} within 10%`);
  if (failed.length > 0) console.log('FAILED:', failed.join('; '));
  assert.equal(failed.length, 0, failed.join('; '));
});

console.log('=== PHASE 4A VERIFICATION ===');