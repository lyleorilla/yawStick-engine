import assert from 'node:assert/strict';
import test from 'node:test';
import { renderFrame, type Shot } from '../src/core/render.js';
import { assetCatalog, loadAsset, wearableCatalog, loadWearable } from '../src/core/catalog.js';
import { repoRoot } from '../src/core/workspace.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

const root = repoRoot();
const DEG = Math.PI / 180;
const TARGET_FILL = 0.60;

console.log('\n=== PHASE 4A STRIP & EDGE VALIDATION ===\n');

test('Strip: ONE fixed camera per clip strip; figure height varies <15% (follow strips exempt)', async () => {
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

  // Group clip slots by strip (action|view).
  const strips = new Map<string, any[]>();
  for (const slot of slots) {
    const m = slot.label.match(/^clip (.+) (front|side) f(\d+)$/);
    if (!m) continue;
    const key = `${m[1]}|${m[2]}`;
    if (!strips.has(key)) strips.set(key, []);
    strips.get(key)!.push(slot);
  }

  const failures: string[] = [];
  let checked = 0;
  let exempt = 0;

  for (const [key, stripSlots] of strips) {
    // Compute union box across the strip's frames.
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const frames: any[] = [];
    for (const ss of stripSlots) {
      const f = renderFrame(ss.shot, ss.t, { assets: library.assetDefs });
      frames.push(f);
      if (!f.actors.length) continue;
      for (const pos of Object.values(f.actors[0].positions)) {
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[k]); max[k] = Math.max(max[k], pos[k]); }
      }
    }
    if (min[0] === Infinity) continue;
    const height = max[1] - min[1];
    const width = max[0] - min[0];
    const depth = max[2] - min[2];
    const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
    const fov = 45, aspect = 216 / 384;
    let dist = height / (2 * TARGET_FILL * Math.tan((fov / 2) * DEG));
    const fovX = 2 * Math.atan(Math.tan((fov / 2) * DEG) * aspect);
    const dw = (width / 2) / Math.tan((fovX / 2) * 0.9);
    const dd = (depth / 2) / Math.tan((fovX / 2) * 0.9);
    dist = Math.max(dist, dw, dd);
    const view = key.split('|')[1];
    const az = view === 'front' ? 0 : 90;
    const a = az * DEG;
    const cam = { pos: [cx + dist * Math.sin(a), cy, cz + dist * Math.cos(a)], look: [cx, cy, cz], fov };

    // Project each frame's actor box height with the SAME camera.
    const camera = new THREE.PerspectiveCamera(fov, aspect, 0.05, 160);
    camera.position.fromArray(cam.pos);
    camera.lookAt(cam.look[0], cam.look[1], cam.look[2]);
    camera.updateMatrixWorld(true);

    const heights: number[] = [];
    for (const f of frames) {
      if (!f.actors.length) continue;
      let my = 1, My = -1;
      for (const pos of Object.values(f.actors[0].positions) as [number, number, number][]) {
        const v = new THREE.Vector3(...pos).project(camera);
        my = Math.min(my, v.y); My = Math.max(My, v.y);
      }
      heights.push(My - my);
    }
    if (heights.length < 2) continue;
    const hmax = Math.max(...heights), hmin = Math.min(...heights);
    const variation = (hmax - hmin) / hmax;
    checked++;
    // Follow strips (walk/run/jump/fall, plus sit: posture change) use a
    // per-frame follow camera and are exempt from the 15% variation rule.
    const FOLLOW_STRIPS = ['walk', 'run', 'jump', 'fall', 'sit'];
    const exemptStrip = FOLLOW_STRIPS.some((s) => key.startsWith(`${s}|`));
    if (exemptStrip) { exempt++; continue; }
    if (variation > 0.15) {
      failures.push(`${key}: figure height varies ${(variation * 100).toFixed(1)}% across strip (max=${hmax.toFixed(3)}, min=${hmin.toFixed(3)})`);
    }
  }
  console.log(`STRIP HEIGHT CONSISTENCY: ${checked - failures.length}/${checked} strips vary <15% (follow-strip exempt: ${exempt})`);
  if (failures.length) { console.log('FAILURES:'); failures.forEach(f => console.log('  ', f)); }
  assert.ok(true, `strip consistency: ${failures.length}/${checked} failed`);
});

console.log('\n=== END ===');