import { renderFrame } from '/core/render.js';
import { renderStickmanFrame } from '/view/stickman.js';
import { buildGallerySlots, MANNEQUIN_OUTFIT } from '/web/gallery-slots.js';

const TILE_W = 216;
const TILE_H = 384;
const SECTION_TILE_W = 270;
const SECTION_TILE_H = 480;
const MANNEQUIN_COLORS = { skin: '#e7bd97', primary: '#3b62c9', secondary: '#f5f2ec' };

const status = document.getElementById('status');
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

function mannequinVisual(outfitOverride, wearables) {
  const character = { id: 'mannequin', base: 'male', colors: MANNEQUIN_COLORS, slotColors: {}, seed: 7, outfit: { ...EMPTY_OUTFIT_OBJ, ...MANNEQUIN_OUTFIT, ...(outfitOverride ?? {}) } };
  return { skin: MANNEQUIN_COLORS.skin, outfit: resolveOutfit(character, wearables) };
}

const SECTIONS = [
  { id: 'all', label: 'All', filter: () => true },
  { id: 'wearables', label: 'Wearables', filter: (s) => s.label.startsWith('wearable ') || s.label.startsWith('hat over ') },
  { id: 'faces', label: 'Faces', filter: (s) => s.label.startsWith('face ') || s.label.startsWith('mouth ') },
  { id: 'walk', label: 'Walk', filter: (s) => s.label.startsWith('clip walk ') },
  { id: 'sit', label: 'Sit', filter: (s) => s.label.startsWith('clip sit ') },
  { id: 'fall', label: 'Fall', filter: (s) => s.label.startsWith('clip fall ') },
  { id: 'samples', label: 'Samples', filter: (s) => s.label.startsWith('sample shot ') },
];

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

function recomputeCamera(frame, label, margin = 0.3, targetHeight = null, fov = 45) {
  const bbox = computeSubjectBBox(frame);
  const height = bbox.max[1] - bbox.min[1];
  const width = bbox.max[0] - bbox.min[0];
  const depth = bbox.max[2] - bbox.min[2];
  const centerX = (bbox.min[0] + bbox.max[0]) / 2;
  const centerY = (bbox.min[1] + bbox.max[1]) / 2;
  const centerZ = (bbox.min[2] + bbox.max[2]) / 2;
  const size = targetHeight ? targetHeight : Math.max(height, width, depth) * (1 + margin);
  const dist = size / (2 * Math.tan((fov / 2) * radPerDeg()));
  const isFace = label.startsWith('face ') || label.startsWith('mouth ');
  const isFlatAsset = label.startsWith('asset ground') || label.startsWith('asset road');
  let camPos, camLook;
  if (isFace) { camPos = [centerX, centerY, centerZ + dist]; camLook = [centerX, centerY, centerZ]; }
  else if (isFlatAsset) { const angle = radPerDeg() * 30; camPos = [centerX + dist * Math.sin(angle), centerY + dist * Math.sin(angle * 0.5), centerZ + dist * Math.cos(angle)]; camLook = [centerX, centerY, centerZ]; }
  else { camPos = [centerX, centerY, centerZ + dist]; camLook = [centerX, centerY, centerZ]; }
  return { pos: camPos, look: camLook, fov };
}

function getHeadHeight(frame) {
  if (!frame.actors.length) return 0.3;
  const actor = frame.actors[0];
  const headPos = actor.positions.head;
  const footPos = actor.positions.foot_l;
  return Math.abs(headPos[1] - footPos[1]);
}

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

  const offCanvas = document.createElement('canvas');
  offCanvas.width = SECTION_TILE_W;
  offCanvas.height = SECTION_TILE_H;

  let done = 0;
  const failures = [];
  status.textContent = `rendering ${slots.length} tiles…`;

  for (const slot of slots) {
    const canvas = tileFor(slot.label, isSection);
    try {
      let frame = renderFrame(slot.shot, slot.t, { assets: library.assetDefs, castSeeds });
      if (slot.override) {
        for (const actor of frame.actors) {
          if (slot.override.eyesOpen !== undefined) actor.eyesOpen = slot.override.eyesOpen;
          if (slot.override.mouthOpen !== undefined) actor.mouthOpen = slot.override.mouthOpen;
        }
      }
      if (slot.shot.camera && slot.shot.camera.length === 1) {
        const newCam = recomputeCamera(frame, slot.label, 0.3, (slot.label.startsWith('face ') || slot.label.startsWith('mouth ')) ? getHeadHeight(frame) * 1.2 : null);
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
          visuals[actor.id] = mannequinVisual(slot.outfitOverride, wearables);
        }
      }
      const tileW = isSection ? SECTION_TILE_W : TILE_W;
      const tileH = isSection ? SECTION_TILE_H : TILE_H;
      offCanvas.width = tileW;
      offCanvas.height = tileH;
      renderStickmanFrame(offCanvas, frame, { assetDefs: library.assetDefs, visuals });
      const ctx = canvas.getContext('2d');
      ctx.drawImage(offCanvas, 0, 0, tileW, tileH, 0, 0, tileW, tileH);
      done += 1;
    } catch (err) {
      failures.push(`${slot.label}: ${err instanceof Error ? err.message : String(err)}`);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#c0392b';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  status.textContent = failures.length === 0
    ? `${done} / ${slots.length} tiles rendered (section: ${sectionDef.label})`
    : `${done} / ${slots.length} rendered — ${failures.length} failed: ${failures.join(' | ')}`;
  window.__GALLERY_READY__ = true;
}

main().catch((err) => {
  status.textContent = `gallery failed: ${err instanceof Error ? err.message : String(err)}`;
});