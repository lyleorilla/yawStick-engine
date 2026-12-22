import { renderFrame } from '/core/render.js';
import { renderStickmanFrame } from '/view/stickman.js';
import { buildGallerySlots, MANNEQUIN_OUTFIT } from '/web/gallery-slots.js';

const TILE_W = 216;
const TILE_H = 384;
const SECTION_TILE_W = 270;
const SECTION_TILE_H = 480;
const MANNEQUIN_COLORS = { skin: '#e7bd97', primary: '#3b62c9', secondary: '#f5f2ec' };

const status = document.getElementById('status');
const summaryEl = document.getElementById('summary');
const blankListEl = document.getElementById('blankList');
const edgeListEl = document.getElementById('edgeList');
const fillListEl = document.getElementById('fillList');
const copyBtn = document.getElementById('copyBtn');
const reportText = document.getElementById('reportText');
const grid = document.getElementById('grid');
const sectionNav = document.getElementById('sectionNav');
const off = document.createElement('canvas');
off.width = TILE_W;
off.height = TILE_H;

function radPerDeg() { return Math.PI / 180; }

const EMPTY_OUTFIT = { hair: 'empty', hat: 'empty', top: 'empty', bottom: 'empty', shoes: 'empty', accessory: 'empty' };
const DEFAULT_OUTFITS = { male: { hair: 'boy_hair', top: 'tshirt', bottom: 'pants', shoes: 'sneakers' }, female: { hair: 'girl_hair', top: 'tshirt', bottom: 'skirt', shoes: 'sneakers' }, child: { hair: 'boy_hair', top: 'tshirt', bottom: 'shorts', shoes: 'sneakers' } };

const WEARABLE_SLOTS = ['hair', 'hat', 'top', 'bottom', 'shoes', 'accessory'];
const RIG_JOINTS = ['head','torso','hips','upper_arm_l','upper_arm_r','lower_arm_l','lower_arm_r','upper_leg_l','upper_leg_r','lower_leg_l','lower_leg_r','foot_l','foot_r'];

const SLOT_COLOR_KEYS = new Set(['skin', 'primary', 'secondary', ...WEARABLE_SLOTS]);

function emptyOutfit() { return { ...EMPTY_OUTFIT }; }

function fullOutfit(base, override) {
  const outfit = emptyOutfit();
  Object.assign(outfit, DEFAULT_OUTFITS[base] ?? {}, override ?? {});
  return outfit;
}

function resolveColor(colorName) {
  const PALETTE = {
    skin: '#e8b98a', tan: '#d4a574', white: '#ffffff', black: '#1a1a1a', red: '#c93b3b', blue: '#3b62c9',
    green: '#3bc93b', yellow: '#c9c93b', purple: '#8a3bc9', orange: '#c97b3b', pink: '#c93baa', brown: '#8b5a2b',
    grey: '#808080', navy: '#26324f', maroon: '#800000', teal: '#008080', olive: '#808000', lime: '#00ff00',
    cyan: '#00ffff', magenta: '#ff00ff', silver: '#c0c0c0', gold: '#ffd700'
  };
  if (PALETTE[colorName]) return PALETTE[colorName];
  if (/^#[0-9a-fA-F]{6}$/.test(colorName)) return colorName;
  throw new Error(`unknown colour "${colorName}"`);
}

function resolveSlotColors(rawColors) {
  const out = {};
  if (!rawColors) return out;
  for (const key of Object.keys(rawColors)) {
    if (!SLOT_COLOR_KEYS.has(key)) throw new Error(`unexpected key "${key}"`);
    if (key === 'skin' || key === 'primary' || key === 'secondary') continue;
    const value = rawColors[key];
    if (typeof value !== 'string') throw new Error(`colors.${key} must be a colour name or #rrggbb hex`);
    try { out[key] = resolveColor(value); } catch (err) { throw new Error(`colors.${key}: ${err.message}`); }
  }
  return out;
}

function resolveCharacterColors(rawColors) {
  const colors = { skin: '#e8b98a', primary: '#3b62c9', secondary: '#f5f5f2', ...rawColors };
  const out = {};
  for (const key of ['skin', 'primary', 'secondary']) { if (colors[key]) out[key] = resolveColor(colors[key]); }
  return out;
}

function resolveOutfit(character, wearables) {
  const byId = new Map(wearables.map((w) => [w.id, w]));
  const worn = [];
  for (const slot of WEARABLE_SLOTS) {
    const id = character.outfit[slot];
    if (id === 'empty' || !id) continue;
    const def = byId.get(id);
    if (!def) throw new Error(`wearable definition was not provided to resolveOutfit: ${id}`);
    worn.push(def);
  }
  const hiddenWhole = new Set();
  const hiddenTagged = new Set();
  for (const w of worn) {
    for (const h of w.hides) {
      if (h.includes(':')) hiddenTagged.add(h);
      else if (WEARABLE_SLOTS.includes(h)) { for (const other of worn) if (other.slot === h) hiddenWhole.add(other.id); }
      else hiddenWhole.add(h);
    }
  }
  const parts = [];
  for (const w of worn) {
    if (hiddenWhole.has(w.id)) continue;
    let anyVisible = false;
    for (const p of w.parts) {
      if (p.tag && hiddenTagged.has(`${w.slot}:${p.tag}`)) continue;
      anyVisible = true;
      const slotColors = character.slotColors ?? {};
      const colors = character.colors ?? {};
      let partColor = p.color;
      if (partColor === 'primary') partColor = slotColors[w.slot] ?? colors.primary;
      else if (partColor === 'secondary') partColor = colors.secondary;
      else partColor = resolveColor(partColor);
      parts.push({ wearableId: w.id, slot: w.slot, anchor: p.anchor ?? w.anchor, kind: p.kind, size: p.size, pos: p.pos, rot: p.rot, color: partColor, ...(p.fit ? { fit: p.fit } : {}) });
    }
    if (!anyVisible) hiddenWhole.add(w.id);
  }
  return { worn, hidden: [...hiddenWhole].sort(), parts };
}

const EMPTY_OUTFIT_OBJ = { hair: 'empty', hat: 'empty', top: 'empty', bottom: 'empty', shoes: 'empty', accessory: 'empty' };

function mannequinVisual(outfitOverride, wearables, headOnly = false, headNeck = false) {
  const character = { id: 'mannequin', base: 'male', colors: MANNEQUIN_COLORS, slotColors: {}, seed: 7, outfit: { ...EMPTY_OUTFIT_OBJ, ...MANNEQUIN_OUTFIT, ...(outfitOverride ?? {}) } };
  return { skin: MANNEQUIN_COLORS.skin, outfit: resolveOutfit(character, wearables), headOnly, headNeck };
}

const SECTIONS = [
  { id: 'all', label: 'All', filter: () => true },
  { id: 'wearables', label: 'Wearables', filter: (s) => s.label.startsWith('wearable ') || s.label.startsWith('hat over ') },
  { id: 'wearables-head', label: 'Wearables-head', filter: (s) => s.label.startsWith('head ') },
  { id: 'faces', label: 'Faces', filter: (s) => s.label.startsWith('face ') || s.label.startsWith('mouth ') },
  { id: 'walk', label: 'Walk', filter: (s) => s.label.startsWith('clip walk ') },
  { id: 'sit', label: 'Sit', filter: (s) => s.label.startsWith('clip sit ') },
  { id: 'fall', label: 'Fall', filter: (s) => s.label.startsWith('clip fall ') },
  { id: 'samples', label: 'Samples', filter: (s) => s.label.startsWith('sample shot ') },
];

// Figure tiles: the edge-touching and 55-85% fill rules apply to these only.
function isFigureTile(id) {
  return id.startsWith('clip ') || id.startsWith('face ') || id.startsWith('mouth ') ||
    id.startsWith('wearable ') || id.startsWith('hat over ') || id.startsWith('head ');
}

function getSectionFromUrl() {
  const params = new URLSearchParams(window.location.search);
  return params.get('section') || 'all';
}

function setSectionInUrl(sectionId) {
  const url = new URL(window.location.href);
  if (sectionId === 'all') url.searchParams.delete('section');
  else url.searchParams.set('section', sectionId);
  window.history.replaceState({}, '', url);
}

function createSectionNav(activeSection) {
  sectionNav.innerHTML = '';
  for (const sec of SECTIONS) {
    const btn = document.createElement('button');
    btn.textContent = sec.label;
    btn.dataset.section = sec.id;
    if (sec.id === activeSection) btn.classList.add('active');
    btn.onclick = () => { setSectionInUrl(sec.id); location.reload(); };
    sectionNav.append(btn);
  }
}

function tileFor(label, isSection) {
  const tile = document.createElement('div');
  tile.className = 'tile';
  const canvas = document.createElement('canvas');
  canvas.width = isSection ? SECTION_TILE_W : TILE_W;
  canvas.height = isSection ? SECTION_TILE_H : TILE_H;
  const text = document.createElement('div');
  text.className = 'label';
  text.textContent = label;
  tile.append(canvas, text);
  grid.append(tile);
  return canvas;
}

function computeSubjectBBox(frame) {
  if (!frame.actors.length) {
    if (frame.assets.length) {
      const asset = frame.assets[0];
      return { min: [asset.pos[0] - 0.5, 0, asset.pos[2] - 0.5], max: [asset.pos[0] + 0.5, asset.box.max[1], asset.pos[2] + 0.5] };
    }
    return { min: [-1, 0, -1], max: [1, 2, 1] };
  }
  const actor = frame.actors[0];
  const joints = Object.values(actor.positions);
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const pos of joints) {
    minX = Math.min(minX, pos[0]);
    minY = Math.min(minY, pos[1]);
    minZ = Math.min(minZ, pos[2]);
    maxX = Math.max(maxX, pos[0]);
    maxY = Math.max(maxY, pos[1]);
    maxZ = Math.max(maxZ, pos[2]);
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

// Target fraction of tile height filled by the subject. Depth of 3D poses
// projects above/below this, so target below the 55-85% band.
const TARGET_FILL = 0.60;

function recomputeCamera(frame, label, targetHeight = null, fov = 45, headCentre = null) {
  const bbox = computeSubjectBBox(frame);
  // Pad the box so mesh extents beyond joints never reach the tile edge.
  bbox.min[0] -= 0.06; bbox.min[1] -= 0.06; bbox.min[2] -= 0.06;
  bbox.max[0] += 0.06; bbox.max[1] += 0.06; bbox.max[2] += 0.06;
  const height = bbox.max[1] - bbox.min[1];
  const width = bbox.max[0] - bbox.min[0];
  const depth = bbox.max[2] - bbox.min[2];
  const centerX = (bbox.min[0] + bbox.max[0]) / 2;
  const centerY = (bbox.min[1] + bbox.max[1]) / 2;
  const centerZ = (bbox.min[2] + bbox.max[2]) / 2;
  const subjectH = targetHeight || height;
  const aspect = TILE_W / TILE_H;
  const isFace = label.startsWith('face ') || label.startsWith('mouth ');
  const isFlatAsset = label.startsWith('asset ground') || label.startsWith('asset road');
  // Distance so the subject height fills the fill target of the tile height.
  // Face close-ups frame the bare head sphere: a square box in a 9:16 tile is
  // width-constrained, so the fill target is the geometric max (~0.53).
  const fill = isFace ? 0.53 : TARGET_FILL;
  let dist = subjectH / (2 * fill * Math.tan((fov / 2) * radPerDeg()));
  if (!isFlatAsset) {
    // Keep width/depth within the horizontal NDC (0.96 -> >=2% side margins).
    const fovX = 2 * Math.atan(Math.tan((fov / 2) * radPerDeg()) * aspect);
    if (isFace) {
      // Face close-ups frame the bare head: cap width on the head sphere
      // (0.147 half), NOT the full-body joint bbox, which would push the
      // camera far back and shrink the head to a fraction of the tile.
      const distW = 0.147 / (Math.tan(fovX / 2) * 0.96);
      dist = Math.max(dist, distW);
    } else {
      const distW = (width / 2) / Math.tan((fovX / 2) * 0.96);
      const distD = (depth / 2) / Math.tan((fovX / 2) * 0.96);
      dist = Math.max(dist, distW, distD);
    }
  }
  let camPos, camLook;
  if (isFace) {
    const cx = headCentre ? headCentre.x : centerX;
    const cy = headCentre ? headCentre.y : centerY;
    const cz = headCentre ? headCentre.z : centerZ;
    camPos = [cx, cy, cz + dist];
    camLook = [cx, cy, cz];
  }
  else if (isFlatAsset) { const angle = radPerDeg() * 30; camPos = [centerX + dist * Math.sin(angle), centerY + dist * Math.sin(angle * 0.5), centerZ + dist * Math.cos(angle)]; camLook = [centerX, centerY, centerZ]; }
  else { camPos = [centerX, centerY, centerZ + dist]; camLook = [centerX, centerY, centerZ]; }
  return { pos: camPos, look: camLook, fov };
}

// Measured camera correction from the rendered pixel bbox. The heuristic
// first camera is refined from actual pixels: perspective near-side effects
// (a part's near edge projects larger than its centre-plane extent), sphere
// silhouette inflation at close range, and mesh-vs-box differences all make a
// pure formula unreliable at close distances.
//
// Conventions: bbox entries are screen fractions; for content spanning
// [x0,x1] the NDC half-extent equals the screen SPAN (cw = x1-x0), because
// NDC = 2*screen - 1. Staying inside NDC 0.94 (screen span 0.94) keeps AA
// pixels clear of the outer-2% edge zone.
function measuredCameraCorrection(camera, bbox, label) {
  const cw = bbox[2] - bbox[0], ch = bbox[3] - bbox[1];
  if (!(cw > 0.02) || !(ch > 0.02)) return null;
  const isFace = label.startsWith('face ') || label.startsWith('mouth ');
  const isHead = label.startsWith('head ');
  const capSpan = 0.94;
  let scale;
  if (isFace) {
    // Head-centred close-up: fit the head WIDTH to the cap; the neck stub
    // crops at the tile bottom, so the measured fill lands ~0.75.
    scale = capSpan / cw;
  } else if (isHead) {
    // Head close-up: the head+hat box is centred by the first pass; the neck
    // crops below. Target total bbox 0.825 (head+hat ~0.65 of tile height,
    // "about 70%"), capped by width and by a 6% top-edge margin so the crown
    // is never cropped: the content top after the zoom is
    // 0.5 - (0.5 - bboxTop) * scale >= 0.06.
    scale = Math.min(0.825 / ch, capSpan / cw, 0.44 / Math.max(0.05, 0.5 - bbox[1]));
  } else {
    // Follow-strip clip: centre the figure and target fill 0.62 (mid-gate),
    // capped by width.
    scale = Math.min(0.62 / ch, capSpan / cw);
  }
  scale = Math.min(scale, 2.5);
  // A bbox clipped at a tile edge hides the true extent (its measured centre
  // and span are biased), so shrink hard to escape the clip; a later pass
  // then fine-tunes from an unclipped measurement. The bottom crop of
  // face/head close-ups (neck stub) is by design and not a clip.
  const isCloseup = isFace || isHead;
  const clipped = bbox[0] <= 0.002 || bbox[1] <= 0.002 || bbox[2] >= 0.998
    || (bbox[3] >= 0.998 && !isCloseup);
  if (clipped) scale = Math.min(scale, 0.92);
  // Content in the outer-2% edge zone always demands a correction, even when
  // the scale change is small.
  const badTouch = bbox[0] <= 0.021 || bbox[1] <= 0.021 || bbox[2] >= 0.979
    || (bbox[3] >= 0.979 && !isCloseup);
  if (!badTouch && !clipped && Math.abs(scale - 1) < 0.03) return null;
  const pos = camera.pos, look = camera.look;
  const vx = pos[0] - look[0], vy = pos[1] - look[1], vz = pos[2] - look[2];
  const dist = Math.hypot(vx, vy, vz);
  const tanY = Math.tan((camera.fov / 2) * radPerDeg());
  const tanX = tanY * (TILE_W / TILE_H);
  let lx = 0, ly = 0, lz = 0;
  if (!isFace) {
    // Recentre the content: shift the camera rig by the content-centre world
    // offset. NDC = 2*screen - 1, so the centre's NDC offset is 2*(centre
    // screen - 0.5). Screen y grows downward (NDC y = -(offset)). Screen
    // right is +x for the front view and -z for the side view (camera at +x).
    // Head tiles keep their first-pass vertical centre (the bbox centre is
    // biased down by the neck crop); faces skip recentring entirely.
    const ox = ((bbox[0] + bbox[2]) / 2 - 0.5) * 2;
    const side = label.includes(' side ');
    lx = side ? 0 : ox * dist * tanX;
    lz = side ? -ox * dist * tanX : 0;
    if (!isHead) {
      const oy = -(((bbox[1] + bbox[3]) / 2 - 0.5) * 2);
      ly = oy * dist * tanY;
    }
  }
  const k = 1 / scale;
  return {
    pos: [look[0] + lx + vx * k, look[1] + ly + vy * k, look[2] + lz + vz * k],
    look: [look[0] + lx, look[1] + ly, look[2] + lz],
    fov: camera.fov,
  };
}

function getHeadCentre(frame) {
  // World position of the head mesh centre (head joint + 0.15 up the neck).
  if (!frame.actors.length) return { x: 0, y: 1.37, z: 0 };
  const actor = frame.actors[0];
  const headPos = actor.positions.head;
  return { x: headPos[0], y: headPos[1] + 0.15, z: headPos[2] };
}

// Head sphere diameter (~0.3 m), used to size the face-tile close-up.
const HEAD_DIAMETER = 0.3;

async function main() {
  const library = await fetch('/api/library').then((r) => r.json());
  const episode = await fetch('/api/episode/sample-episode').then((r) => r.json());
  const allSlots = buildGallerySlots(library, episode);
  const wearables = Object.values(library.wearableDefs);
  const characters = new Map((episode.characters ?? []).map((c) => [c.id, c]));
  const castSeeds = {};
  for (const c of characters.values()) castSeeds[c.id] = c.seed ?? 1;

  const currentSection = getSectionFromUrl();
  const sectionDef = SECTIONS.find(s => s.id === currentSection) || SECTIONS[0];
  const isSection = currentSection !== 'all';
  const slots = allSlots.filter(sectionDef.filter);

  createSectionNav(currentSection);
  if (isSection) grid.classList.add('section');

  // Clip-strip cameras. Walk/run travel along +z, and jump/fall/sit posture
  // changes height dramatically, so those strips get a FOLLOW camera framed on
  // the actor's own (padded) box at each sampled frame — exempt from the 15%
  // strip-variation rule, but each tile must fill 55-85% and not touch edges.
  // All other strips use ONE fixed camera framed on the 5-frame union box.
  const FOLLOW_STRIPS = new Set(['walk', 'run', 'jump', 'fall', 'sit']);
  const stripCameras = new Map();
  for (const slot of allSlots) {
    const m = slot.label.match(/^clip (.+?) (front|side) f(\d+)$/);
    if (!m) continue;
    const [, action, view, fIdx] = m;
    const frameKey = `${action}|${view}|f${fIdx}`;
    if (FOLLOW_STRIPS.has(action)) {
      // Per-frame follow camera for walk/run.
      if (stripCameras.has(frameKey)) continue;
      let f;
      try { f = renderFrame(slot.shot, slot.t, { assets: library.assetDefs, castSeeds }); } catch (_) { continue; }
      if (!f.actors.length) continue;
      let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const pos of Object.values(f.actors[0].positions)) {
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[k]); max[k] = Math.max(max[k], pos[k]); }
      }
      // Pad the box so hand/foot/torso mesh extents (spheres/boxes beyond
      // joints) never reach the tile edge — 0.20 covers a 45deg pitched torso.
      for (let k = 0; k < 3; k++) { min[k] -= 0.2; max[k] += 0.2; }
      const height = max[1] - min[1];
      const width = max[0] - min[0];
      const depth = max[2] - min[2];
      const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
      const fov = 45, aspect = TILE_W / TILE_H;
      let dist = height / (2 * TARGET_FILL * Math.tan((fov / 2) * radPerDeg()));
      const fovX = 2 * Math.atan(Math.tan((fov / 2) * radPerDeg()) * aspect);
      const dw = (width / 2) / Math.tan((fovX / 2) * 0.96);
      const dd = (depth / 2) / Math.tan((fovX / 2) * 0.96);
      dist = Math.max(dist, dw, dd);
      const a = (view === 'front' ? 0 : 90) * radPerDeg();
      stripCameras.set(frameKey, { pos: [cx + dist * Math.sin(a), cy, cz + dist * Math.cos(a)], look: [cx, cy, cz], fov });
      continue;
    }
    const key = `${action}|${view}`;
    if (stripCameras.has(key)) continue;
    const stripSlots = allSlots.filter(s => s.label.startsWith(`clip ${action} ${view} f`));
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const ss of stripSlots) {
      let f;
      try { f = renderFrame(ss.shot, ss.t, { assets: library.assetDefs, castSeeds }); } catch (_) { continue; }
      if (!f.actors.length) continue;
      for (const pos of Object.values(f.actors[0].positions)) {
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[k]); max[k] = Math.max(max[k], pos[k]); }
      }
    }
    if (min[0] === Infinity) continue;
    for (let k = 0; k < 3; k++) { min[k] -= 0.15; max[k] += 0.15; }
    const height = max[1] - min[1];
    const width = max[0] - min[0];
    const depth = max[2] - min[2];
    const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
    const fov = 45, aspect = TILE_W / TILE_H;
    // Lower fill target + NDC margin so the figure (e.g. a raised wave hand)
    // never touches the tile edge.
    const fill = 0.55;
    let dist = height / (2 * fill * Math.tan((fov / 2) * radPerDeg()));
    const fovX = 2 * Math.atan(Math.tan((fov / 2) * radPerDeg()) * aspect);
    const dw = (width / 2) / Math.tan((fovX / 2) * 0.96);
    const dd = (depth / 2) / Math.tan((fovX / 2) * 0.96);
    dist = Math.max(dist, dw, dd);
    const az = view === 'front' ? 0 : 90;
    const a = az * radPerDeg();
    const pos = [cx + dist * Math.sin(a), cy, cz + dist * Math.cos(a)];
    stripCameras.set(key, { pos, look: [cx, cy, cz], fov });
  }

  const offCanvas = document.createElement('canvas');
  offCanvas.width = SECTION_TILE_W;
  offCanvas.height = SECTION_TILE_H;

  let done = 0;
  const failures = [];
  const report = [];
  status.textContent = `rendering ${slots.length} tiles…`;

  for (const slot of slots) {
    const canvas = tileFor(slot.label, isSection);
    let camPos = null, camTarget = null, fov = null;
    try {
      let frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs, castSeeds });
      if (slot.override) {
        for (const actor of frame.actors) {
          if (slot.override.eyesOpen !== undefined) actor.eyesOpen = slot.override.eyesOpen;
          if (slot.override.mouthOpen !== undefined) actor.mouthOpen = slot.override.mouthOpen;
        }
      }
      const stripMatch = slot.label.match(/^clip (.+?) (front|side) f(\d+)$/);
      if (stripMatch) {
        const sc = stripCameras.get(`${stripMatch[1]}|${stripMatch[2]}|f${stripMatch[3]}`)
          ?? stripCameras.get(`${stripMatch[1]}|${stripMatch[2]}`);
        if (sc) frame = { ...frame, camera: sc };
      } else if (slot.label.startsWith('head ') && slot.headBox) {
        // Head close-up (headOnly render: no body below). Target ~70% head+hat
        // box fill per spec; the width constraint keeps the box's true
        // horizontal extent inside the horizontal NDC.
        const centre = getHeadCentre(frame);
        const headJointY = centre.y - 0.15;
        const [lo, hi, halfW] = slot.headBox;
        const boxMidY = headJointY + (lo + hi) / 2;
        const boxH = hi - lo;
        const fov = 45, aspect = TILE_W / TILE_H;
        const hDist = boxH / (2 * 0.70 * Math.tan((fov / 2) * radPerDeg()));
        const tanH = Math.tan((fov / 2) * radPerDeg()) * aspect;
        const wDist = halfW / (tanH * 0.96);
        const dist = Math.max(hDist, wDist);
        const side = slot.label.includes(' side ');
        const cam = side
          ? { pos: [centre.x + dist, boxMidY, centre.z], look: [centre.x, boxMidY, centre.z], fov }
          : { pos: [centre.x, boxMidY, centre.z + dist], look: [centre.x, boxMidY, centre.z], fov };
        frame = { ...frame, camera: cam };
      } else if (slot.shot.camera && slot.shot.camera.length === 1) {
        const isFace = slot.label.startsWith('face ') || slot.label.startsWith('mouth ');
        const headCentre = isFace ? getHeadCentre(frame) : null;
        const newCam = recomputeCamera(frame, slot.label, isFace ? HEAD_DIAMETER * 1.1 : null, 45, headCentre);
        frame = { ...frame, camera: newCam };
      }
      const visuals = {};
      for (const actor of frame.actors) {
        if (slot.cast) {
          const def = characters.get(actor.character);
          if (!def) continue;
          const colors = { skin: 'skin', primary: 'blue', secondary: 'white', ...def.colors };
          const resolvedColors = { skin: resolveColor(colors.skin), primary: resolveColor(colors.primary), secondary: resolveColor(colors.secondary) };
          visuals[actor.id] = {
            skin: resolvedColors.skin ?? MANNEQUIN_COLORS.skin,
            outfit: resolveOutfit(
              { ...def, colors: resolvedColors, slotColors: def.slotColors ?? {}, outfit: { ...EMPTY_OUTFIT_OBJ, ...DEFAULT_OUTFITS[def.base] ?? {}, ...def.outfit } },
              wearables,
            ),
          };
        } else {
          const isCloseup = slot.label.startsWith('face ') || slot.label.startsWith('mouth ') || slot.label.startsWith('head ');
          visuals[actor.id] = mannequinVisual(slot.outfitOverride, wearables, isCloseup, slot.headNeck === true);
        }
      }
      const tileW = isSection ? SECTION_TILE_W : TILE_W;
      const tileH = isSection ? SECTION_TILE_H : TILE_H;
      offCanvas.width = tileW;
      offCanvas.height = tileH;
      renderStickmanFrame(offCanvas, frame, { assetDefs: library.assetDefs, visuals });
      const ctx = canvas.getContext('2d');
      // Close-ups (head/face/mouth) and follow-strip clips have per-tile
      // cameras: measure the rendered pixels and correct the camera, up to
      // two passes (the second absorbs the small perspective shape change
      // between the first pass's distance and the corrected one). Fixed-strip
      // clips keep their one shared camera and are excluded.
      const stripOf = slot.label.match(/^clip (.+?) (front|side) f/);
      const needsMeasuredPass = slot.label.startsWith('face ')
        || slot.label.startsWith('mouth ')
        || slot.label.startsWith('head ')
        || (stripOf && FOLLOW_STRIPS.has(stripOf[1]));
      if (needsMeasuredPass) {
        for (let pass = 0; pass < 4; pass++) {
          ctx.drawImage(offCanvas, 0, 0, tileW, tileH, 0, 0, tileW, tileH);
          const m = pixelReport(canvas);
          if (!m.bbox) break;
          const cam2 = measuredCameraCorrection(frame.camera, m.bbox, slot.label);
          if (!cam2) break;
          frame = { ...frame, camera: cam2 };
          renderStickmanFrame(offCanvas, frame, { assetDefs: library.assetDefs, visuals });
        }
      }
      ctx.drawImage(offCanvas, 0, 0, tileW, tileH, 0, 0, tileW, tileH);
      camPos = frame.camera.pos;
      camTarget = frame.camera.look;
      fov = frame.camera.fov;
      done += 1;
    } catch (err) {
      failures.push(`${slot.label}: ${err instanceof Error ? err.message : String(err)}`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#c0392b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const px = pixelReport(canvas);
    const isCloseup = slot.label.startsWith('face ') || slot.label.startsWith('mouth ') || slot.label.startsWith('head ');
    const edgeReason = px.touchesEdge ? (isCloseup ? 'close-up-bottom-crop' : 'unexpected') : null;
    report.push({
      id: slot.label,
      camPos, camTarget, fov,
      ...px,
      figureHeightFrac: isFigureTile(slot.label) && px.bbox ? px.bbox[3] - px.bbox[1] : null,
      edgeReason,
    });
  }

  const blank = report.filter(r => r.nonBackgroundFraction < 0.005);
  const figure = report.filter(r => isFigureTile(r.id));
  // Edge-touching rule applies to figure tiles only (assets/ground/samples excluded).
  // Close-up tiles (face/mouth/head) inherently touch the bottom edge because
  // the body continues below the frame — this is expected.
  const closeupEdge = figure.filter(r => r.touchesEdge && r.edgeReason === 'close-up-bottom-crop');
  const unexpectedEdge = figure.filter(r => r.touchesEdge && r.edgeReason === 'unexpected');
  const drawn = report.length - blank.length;
  // Projected figure height fraction (from pixel bbox) over all figure tiles.
  const withH = figure.filter(r => r.figureHeightFrac !== null);
  const hfMin = withH.length ? Math.min(...withH.map(r => r.figureHeightFrac)) : null;
  const hfMax = withH.length ? Math.max(...withH.map(r => r.figureHeightFrac)) : null;
  const outside = withH.filter(r => r.figureHeightFrac < 0.55 || r.figureHeightFrac > 0.85);

  status.textContent = failures.length === 0
    ? `${done} / ${slots.length} tiles rendered (section: ${sectionDef.label})`
    : `${done} / ${slots.length} rendered — ${failures.length} failed: ${failures.join(' | ')}`;
  summaryEl.textContent = `drawn ${drawn} / ${slots.length}, blank ${blank.length}, edge-touching ${unexpectedEdge.length} unexpected (${closeupEdge.length} expected close-up crops), figure fill min ${(hfMin * 100).toFixed(1)}% max ${(hfMax * 100).toFixed(1)}% (${outside.length} outside 55-85%)`;
  blankListEl.textContent = blank.length ? `blank: ${blank.map(b => b.id).join(', ')}` : '';
  edgeListEl.textContent = unexpectedEdge.length ? `edge-touching (unexpected): ${unexpectedEdge.map(e => e.id).join(', ')}` : (closeupEdge.length ? `edge-touching: ${closeupEdge.length} expected close-up crops` : 'edge-touching: none');
  fillListEl.textContent = outside.length ? `fill outside 55-85%: ${outside.map(r => `${r.id} ${(r.figureHeightFrac * 100).toFixed(1)}%`).join(', ')}` : 'figure fill: all tiles within 55-85%';
  window.__FIGURE_FILL_OUTSIDE__ = outside.map(r => ({ id: r.id, frac: r.figureHeightFrac }));

  copyBtn.onclick = () => {
    const json = JSON.stringify(report, null, 1);
    reportText.value = json;
    try { navigator.clipboard.writeText(json); } catch (_) {}
  };

  window.__GALLERY_REPORT__ = report;
  window.__GALLERY_READY__ = true;
}

function pixelReport(canvas) {
  const w = canvas.width, h = canvas.height;
  const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let nonBG = 0;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      // scene day background = #eef1f5 (238,241,245); night = #232b3c; golden = #f2d3a0
      const diff = Math.abs(r - 238) + Math.abs(g - 241) + Math.abs(b - 245);
      if (diff > 30) {
        nonBG++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const frac = nonBG / (w * h);
  const bbox = nonBG > 0 ? [minX / w, minY / h, maxX / w, maxY / h] : null;
  const touchesEdge = nonBG > 0 && (minX <= w * 0.02 || minY <= h * 0.02 || maxX >= w * 0.98 || maxY >= h * 0.98);
  return { nonBackgroundFraction: frac, bbox, touchesEdge };
}

main().catch((err) => {
  status.textContent = `gallery failed: ${err instanceof Error ? err.message : String(err)}`;
});