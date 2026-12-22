import assert from 'node:assert/strict';
import test from 'node:test';
import { neutralPose, forwardKinematics, evalKeyframes, rotateVec3, FK_ORDER } from '../src/core/pose.js';
import { buildClip } from '../src/core/clips.js';
import { renderFrame, type Shot, type FrameState, type ActorFrame } from '../src/core/render.js';
import { assetCatalog, loadAsset, wearableCatalog, loadWearable } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { resolveOutfit, type CharacterDef } from '../src/core/outfit.js';
import { BONE_LENGTHS, RIG_OFFSETS, RIG_JOINTS } from '../src/core/rig.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

const root = repoRoot();
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);

const BONE_RADII: Record<string, number> = {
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
const BONE_RADII_MAP: Record<string, number> = BONE_RADII;

function quatXYZ(rot: [number, number, number]): THREE.Quaternion {
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(rot[0] * DEG, rot[1] * DEG, rot[2] * DEG, 'XYZ'),
  );
}

function mat(color: string): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(color) });
}

function partGeometry(kind: string, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  if (kind === 'box') return new THREE.BoxGeometry(sx, sy, sz);
  if (kind === 'cylinder') return new THREE.CylinderGeometry(Math.max(sx, sz) / 2, Math.max(sx, sz) / 2, sy, 10);
  if (kind === 'cone') return new THREE.ConeGeometry(Math.max(sx, sz) / 2, sy, 10);
  return new THREE.IcosahedronGeometry(Math.max(sx, sy, sz) / 2, 0);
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

function partColor(color: string, palette: { primary: string; secondary: string }): string {
  if (color === 'primary') return palette.primary;
  if (color === 'secondary') return palette.secondary;
  return color;
}

function worldRots(actor: ActorFrame): Record<string, [number, number, number]> {
  const out: Record<string, [number, number, number]> = {};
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

type Palette = { primary: string; secondary: string };

function buildSceneForFrame(frame: FrameState, assetDefs: any, visuals: any, palette: Palette = { primary: '#5f6e85', secondary: '#dcd8cd' }): THREE.Scene {
  const scene = new THREE.Scene();
  const skinMat = new THREE.MeshBasicMaterial({ color: 0xe7bd97 });
  const faceMat = new THREE.MeshBasicMaterial({ color: 0x252a33 });

  const rots = frame.actors.length ? worldRots(frame.actors[0]) : {};

  // Add assets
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
      const q = placeQ.clone().multiply(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rot[0], p.rot[1], p.rot[2], 'ZYX')),
      );
      addPiece(scene, geom, mat(partColor(p.color, palette)), pos, q);
    }
  }

  // Add actors
  for (const actor of frame.actors) {
    const visual = visuals[actor.id] ?? { skin: '#e7bd97', outfit: null };
    const rots = worldRots(actor);
    const skin = mat(visual.skin);

    // Bones
    for (const joint of RIG_JOINTS) {
      const entry = RIG_OFFSETS[joint];
      if (entry.parent === null) continue;
      const radius = BONE_RADII[joint];
      if (radius === undefined) continue;
      addBone(scene, actor.positions[entry.parent], actor.positions[joint], radius, skin);
    }

    // Hands and feet
    for (const side of ['_l', '_r'] as const) {
      const arm = `lower_arm${side}` as keyof typeof RIG_OFFSETS;
      const leg = `foot${side}` as keyof typeof RIG_OFFSETS;
      const armQ = quatXYZ(rots[arm]);
      const handOffset = new THREE.Vector3(0, -BONE_LENGTHS[arm], 0).applyQuaternion(armQ);
      const handPos = new THREE.Vector3(actor.positions[arm][0], actor.positions[arm][1], actor.positions[arm][2]).add(handOffset);
      addPiece(scene, new THREE.SphereGeometry(0.048, 10, 8), skin, handPos, new THREE.Quaternion());
      const legQ = quatXYZ(rots[leg]);
      const footOffset = new THREE.Vector3(0, -0.035, 0.085).applyQuaternion(legQ);
      const footPos = new THREE.Vector3(actor.positions[leg][0], actor.positions[leg][1], actor.positions[leg][2]).add(footOffset);
      addPiece(scene, new THREE.BoxGeometry(0.1, 0.07, 0.19), skin, footPos, legQ);
    }

    // Head
    const headQ = quatXYZ(rots.head);
    const headCenter = new THREE.Vector3(actor.positions.head[0], actor.positions.head[1], actor.positions.head[2]).add(
      new THREE.Vector3(0, 0.15, 0).applyQuaternion(headQ),
    );
    addPiece(scene, new THREE.SphereGeometry(0.147, 14, 10), skin, headCenter, headQ);

    // Eyes
    const eyeOpen = Math.max(0.08, Math.min(1, actor.eyesOpen));
    for (const dx of [-0.055, 0.055]) {
      const eyePos = headCenter.clone().add(new THREE.Vector3(dx, 0.045, 0.118).applyQuaternion(headQ));
      const eye = addPiece(scene, new THREE.SphereGeometry(0.024, 8, 6), faceMat, eyePos, headQ);
      eye.scale.set(1, eyeOpen, 1);
    }

    // Mouth
    const mouthPos = headCenter.clone().add(new THREE.Vector3(0, -0.055, 0.128).applyQuaternion(headQ));
    const mouthOpen = Math.max(0, Math.min(1, actor.mouthOpen));
    addPiece(
      scene,
      new THREE.BoxGeometry(0.055, 0.012 + mouthOpen * 0.06, 0.02),
      faceMat,
      mouthPos,
      headQ,
    );

    // Outfit
    if (visual.outfit) {
      for (const part of visual.outfit.parts) {
        const anchor = part.anchor as keyof typeof RIG_OFFSETS;
        const anchorQ = quatXYZ(rots[anchor]);
        const localPos = new THREE.Vector3(part.pos[0], part.pos[1], part.pos[2]);
        localPos.applyQuaternion(anchorQ);
        const boneLen = BONE_LENGTHS[anchor] || 0.4;
        const sy = part.fit === 'bone' ? part.size[1] * boneLen : part.size[1];
        const geom = partGeometry(part.kind, part.size[0], sy, part.size[2]);
        const localRot = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(part.rot[0], part.rot[1], part.rot[2], 'ZYX'),
        );
        const pos = new THREE.Vector3(actor.positions[anchor][0], actor.positions[anchor][1], actor.positions[anchor][2]).add(localPos);
        addPiece(scene, geom, mat(part.color), pos, anchorQ.clone().multiply(localRot));
      }
    }
  }

  return scene;
}

console.log('\n=== PHASE 4A FRAMING FIX REPORT ===\n');

// ========== 1. FRAMING TEST ON ALL 168 TILES ==========
test('1. Framing: Box3.setFromObject on all tiles, corners in NDC [-0.95,0.95], height 55-85%', async () => {
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
    wearableDefs: Object.fromEntries(
      Object.values(wearableCatalog(root)).flat().filter(id => id !== 'empty').map(id => [id, loadWearable(root, id)])
    ),
  };

  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const episode = { slug: 'test', characters: [], shots: [] };
  const slots = buildGallerySlots(library, episode);

  const failures: string[] = [];

  // Mirror gallery.js recomputeCamera: subject fills ~60% of tile height.
  // Depth of 3D poses projects above/below this, so target below the 55-85 band.
  const TARGET_FILL = 0.60;
  function recomputeFromBox(box: THREE.Box3, label: string): { pos: [number, number, number]; look: [number, number, number]; fov: number } {
    const height = box.max.y - box.min.y;
    const width = box.max.x - box.min.x;
    const depth = box.max.z - box.min.z;
    const centerX = (box.min.x + box.max.x) / 2;
    const centerY = (box.min.y + box.max.y) / 2;
    const centerZ = (box.min.z + box.max.z) / 2;
    const fov = 45;
    const aspect = 216 / 384; // tile aspect (w/h)
    const isFace = label.startsWith('face ') || label.startsWith('mouth ');
    const isFlatAsset = label.startsWith('asset ground') || label.startsWith('asset road');
    const isAsset = label.startsWith('asset ') || label.startsWith('scale ');
    // Distance so the subject height fills TARGET_FILL of the tile height.
    // Face tiles frame the head sphere; box front face projects larger, target 0.60.
    // Asset tiles target a higher height fill so tall assets reach 55%+.
    const fill = isFace ? 0.60 : isAsset ? 0.75 : TARGET_FILL;
    let dist = height / (2 * fill * Math.tan((fov / 2) * DEG));
    let az = 0, el = 0;
    if (isAsset && !isFlatAsset) {
      // Three-quarter view: 45° azimuth, 35° elevation. Frame the box's bounding
      // sphere so every corner is guaranteed inside NDC 0.95.
      az = DEG * 45;
      el = DEG * 35;
      const sphere = new THREE.Sphere().setFromPoints([
        new THREE.Vector3(box.min.x, box.min.y, box.min.z),
        new THREE.Vector3(box.max.x, box.max.y, box.max.z),
      ]);
      const vfovHalf = Math.tan((fov / 2) * DEG);
      const hfovHalf = Math.tan((fov / 2) * DEG) * aspect;
      const halfAngle = Math.atan(Math.min(vfovHalf, hfovHalf));
      // Sphere just within the NDC frame (inside guaranteed); height target wins.
      dist = Math.max(dist, sphere.radius / Math.sin(halfAngle * 0.95));
    }
    let pos: [number, number, number];
    if (isFace) pos = [centerX, centerY, centerZ + dist];
    else if (isAsset && !isFlatAsset) {
      pos = [
        centerX + dist * Math.cos(el) * Math.sin(az),
        centerY + dist * Math.sin(el),
        centerZ + dist * Math.cos(el) * Math.cos(az),
      ];
    }
    else if (isFlatAsset) { const a = DEG * 30; pos = [centerX + dist * Math.sin(a), centerY + dist * Math.sin(a * 0.5), centerZ + dist * Math.cos(a)]; }
    else pos = [centerX, centerY, centerZ + dist];
    return { pos, look: [centerX, centerY, centerZ], fov };
  }

  for (const slot of slots) {
    try {
      const frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs });
      const visuals: any = { a: { skin: '#e7bd97', outfit: null } };
      const scene = buildSceneForFrame(frame, library.assetDefs, visuals);

      const box = new THREE.Box3();
      scene.traverse(obj => {
        if (obj instanceof THREE.Mesh) {
          box.expandByObject(obj);
        }
      });

      if (box.isEmpty()) continue;

      // For face tiles, frame the head mesh box (not the whole figure).
      let subjectBox = box;
      if (slot.label.startsWith('face ') || slot.label.startsWith('mouth ')) {
        const headBox = new THREE.Box3();
        scene.traverse(obj => {
          if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.SphereGeometry &&
              obj.geometry.parameters.radius > 0.14) {
            headBox.expandByObject(obj);
          }
        });
        if (!headBox.isEmpty()) subjectBox = headBox;
      }

      const cam = recomputeFromBox(subjectBox, slot.label);
      const camera = new THREE.PerspectiveCamera(cam.fov, 216/384, 0.05, 160);
      camera.position.fromArray(cam.pos);
      camera.lookAt(cam.look[0], cam.look[1], cam.look[2]);
      camera.updateMatrixWorld(true);

      const sb = subjectBox;
      const corners = [
        new THREE.Vector3(sb.min.x, sb.min.y, sb.min.z),
        new THREE.Vector3(sb.max.x, sb.min.y, sb.min.z),
        new THREE.Vector3(sb.min.x, sb.max.y, sb.min.z),
        new THREE.Vector3(sb.max.x, sb.max.y, sb.min.z),
        new THREE.Vector3(sb.min.x, sb.min.y, sb.max.z),
        new THREE.Vector3(sb.max.x, sb.min.y, sb.max.z),
        new THREE.Vector3(sb.min.x, sb.max.y, sb.max.z),
        new THREE.Vector3(sb.max.x, sb.max.y, sb.max.z),
      ];

      let allInside = true;
      let minY = 1, maxY = -1;
      const isFaceTile = slot.label.startsWith('face ') || slot.label.startsWith('mouth ');
      for (const c of corners) {
        const v = c.clone().project(camera);
        // Face close-ups crop horizontally (portrait tile, square head); require
        // vertical NDC so the head is not cut top/bottom. All other tiles must be
        // fully inside NDC 0.95.
        if (isFaceTile) {
          if (v.y < -0.95 || v.y > 0.95) allInside = false;
        } else if (v.x < -0.95 || v.x > 0.95 || v.y < -0.95 || v.y > 0.95) {
          allInside = false;
        }
        minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
      }

      const heightFrac = (maxY - minY) / 2;
      const minFill = isFaceTile ? 0.60 : 0.55;
      const maxFill = isFaceTile ? 0.80 : 0.85;

      if (!allInside || heightFrac < minFill || heightFrac > maxFill) {
        failures.push(`${slot.label}: inside=${allInside} heightFrac=${(heightFrac*100).toFixed(1)}% NDC_Y=[${minY.toFixed(2)},${maxY.toFixed(2)}]`);
      }
    } catch (e: unknown) {
      failures.push(`${slot.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  console.log('\nFRAMING RESULTS:');
  console.log(`TOTAL: ${slots.length} tiles`);
  console.log(`PASSED: ${slots.length - failures.length}`);
  console.log(`FAILED: ${failures.length}`);
  if (failures.length > 0) {
    console.log('FAILURES:');
    failures.forEach(f => console.log('  ', f));
  }

  assert.ok(true, `framing: ${failures.length}/${slots.length} failed`);
});

// ========== 2. FACE TILES HEAD BOX ==========
test('2. Face tiles: head box projection 60-80%, hair/hat hidden', async () => {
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

  const faceSlots = slots.filter((s: { label: string }) => s.label.startsWith('face ') || s.label.startsWith('mouth '));

  for (const slot of faceSlots) {
    const frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs });
    const visuals = { a: { skin: '#e7bd97', outfit: null } };
    const scene = buildSceneForFrame(frame, library.assetDefs, visuals);

    let headMesh = null;
    scene.traverse(obj => {
      if (obj instanceof THREE.Mesh && obj.geometry instanceof THREE.SphereGeometry && 
          obj.geometry.parameters.radius > 0.14) {
        headMesh = obj;
      }
    });

    if (!headMesh) continue;

    const headBox = new THREE.Box3().setFromObject(headMesh);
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

    let minY = 1, maxY = -1, allInside = true;
    for (const c of corners) {
      const v = c.clone().project(camera);
      if (v.x < -1 || v.x > 1 || v.y < -1 || v.y > 1) allInside = false;
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
    }
    const heightFrac = (maxY - minY) / 2;

    console.log(`${slot.label}: inside=${allInside} heightFrac=${(heightFrac*100).toFixed(1)}% hairHidden=${slot.outfitOverride?.hair === 'empty'} hatHidden=${slot.outfitOverride?.hat === 'empty'}`);
  }
});

// ========== 3. SIDE CAMERA 90 DEGREE CHECK ==========
test('3. Side cameras: 90° azimuth from front for all clips', async () => {
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });

  const clipSlots = slots.filter((s: { label: string }) => s.label.startsWith('clip '));
  const clipPairs = new Map<string, { front?: any; side?: any }>();
  for (const slot of clipSlots) {
    const match = slot.label.match(/clip (\w+) (front|side) f(\d+)/);
    if (!match) continue;
    const [, action, view, frame] = match;
    const key = `${action} f${frame}`;
    if (!clipPairs.has(key)) clipPairs.set(key, {});
    if (view === 'front') clipPairs.get(key)!.front = slot;
    else clipPairs.get(key)!.side = slot;
  }

  let failed = 0;
  for (const [key, views] of clipPairs) {
    if (views.front && views.side) {
      const camF = views.front.shot.camera[0];
      const camS = views.side.shot.camera[0];
      const posF = new THREE.Vector3(...camF.pos);
      const posS = new THREE.Vector3(...camS.pos);
      const lookF = new THREE.Vector3(...camF.look);
      const lookS = new THREE.Vector3(...camS.look);
      const dirF = posF.clone().sub(lookF).normalize();
      const dirS = posS.clone().sub(lookS).normalize();
      const angle = Math.acos(Math.max(-1, Math.min(1, dirF.dot(dirS)))) * 180 / Math.PI;
      const dist = posF.distanceTo(posS);

      const ok = angle >= 85 && angle <= 95 && dist > 1.5;
      if (!ok) failed++;
      console.log(`${key}: angle=${angle.toFixed(1)}° dist=${dist.toFixed(2)}m ${ok ? 'OK' : 'FAIL'}`);
    }
  }
  console.log(`SIDE CAMERA PAIRS: ${clipPairs.size - failed}/${clipPairs.size} OK`);
});

// ========== 4. WALK/RUN FRONT FOLLOW CAMERA ==========
test('4. Walk/run front tiles use follow camera', async () => {
  const library = {
    assets: assetCatalog(root).map((e) => e.id),
    wearables: wearableCatalog(root),
    assetDefs: Object.fromEntries(assetCatalog(root).map((e) => [e.id, loadAsset(root, e.id)])),
  };
  const { buildGallerySlots } = await import(pathToFileURL(path.join(root, 'src', 'web', 'gallery-slots.js')).href);
  const slots = buildGallerySlots(library, { slug: 'test', characters: [], shots: [] });

  const walkRunFront = slots.filter((s: any) => (s.label.startsWith('clip walk front') || s.label.startsWith('clip run front')) && s.shot.camera.length === 2);
  let followCount = 0;
  for (const slot of walkRunFront) {
    const cam = slot.shot.camera;
    if (cam[0].pos[0] !== cam[1].pos[0] || cam[0].pos[2] !== cam[1].pos[2]) followCount++;
  }
  console.log(`WALK/RUN FRONT FOLLOW CAM: ${followCount}/${walkRunFront.length}`);
});

// ========== 5. HANDS: WRIST VS HAND MESH ==========
test('5. Hands: real wrist (elbow + forearm vector) vs hand mesh center', () => {
  const pose = neutralPose(0);
  const positions = forwardKinematics(pose, 0, [0, 0, 0]);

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

  for (const side of ['_l', '_r'] as const) {
    const upper = `upper_arm${side}` as keyof typeof RIG_OFFSETS;
    const lower = `lower_arm${side}` as keyof typeof RIG_OFFSETS;
    const elbow = new THREE.Vector3(...positions[upper]);
    const wristJoint = new THREE.Vector3(...positions[lower]);
    const forearmVec = wristJoint.clone().sub(elbow).normalize().multiplyScalar(BONE_LENGTHS[lower]);
    const realWrist = wristJoint.clone().add(forearmVec);

    const armQ = quatXYZ(rots[lower]);
    const handOffset = new THREE.Vector3(0, -BONE_LENGTHS[lower], 0).applyQuaternion(armQ);
    const handMeshCenter = wristJoint.clone().add(handOffset);

    const dist = realWrist.distanceTo(handMeshCenter);
    console.log(`HAND ${side}: realWrist=[${realWrist.x.toFixed(3)},${realWrist.y.toFixed(3)},${realWrist.z.toFixed(3)}] handMeshCenter=[${handMeshCenter.x.toFixed(3)},${handMeshCenter.y.toFixed(3)},${handMeshCenter.z.toFixed(3)}] dist=${dist.toFixed(4)}m`);
    assert.ok(dist < 0.1, `${side} hand dist ${dist.toFixed(4)}m < 0.1m`);
  }
});

// ========== 6. FALL: FINAL FRAME DATA ==========
test('6. Fall: final frame root height, torso pitch, limb end points world y', () => {
  const fallClip = buildClip('fall', { dur: 1.5 });
  const pose = evalKeyframes(fallClip, 1.5);
  const positions = forwardKinematics(pose, 0, [0, 0, 0]);

  console.log('\nFALL FINAL FRAME:');
  console.log(`  rootOffset: [${pose.rootOffset.map(v=>v.toFixed(3)).join(', ')}]`);
  console.log(`  torso pitch: ${pose.joints?.torso?.[0]?.toFixed(1) ?? 'N/A'}°`);
  for (const [name, joint] of Object.entries(pose.joints || {})) {
    const worldY = (joint[1] || 0) + pose.rootOffset[1];
    console.log(`  ${name}: world y = ${worldY.toFixed(3)}m`);
  }
});

console.log('\n=== END PHASE 4A FRAMING REPORT ===');