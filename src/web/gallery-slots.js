const DEG = Math.PI / 180;

export const MANNEQUIN_OUTFIT = {
  hair: 'boy_hair',
  hat: 'empty',
  top: 'tshirt',
  bottom: 'pants',
  shoes: 'sneakers',
  accessory: 'empty',
};

export const EMOTE_FACES = ['happy', 'sad', 'angry', 'shock', 'neutral'];

export const CLIP_SPECS = [
  { action: 'walk', params: { to: [0, 0, 2.4], dur: 3.0 }, follow: [0, 0, 2.4] },
  { action: 'run', params: { to: [0, 0, 4.0], dur: 1.6 }, follow: [0, 0, 4.0] },
  { action: 'turn', params: { face_toward: [0, 0, 3], dur: 1.2 } },
  { action: 'look', params: { at: [1.5, 1.4, 2.5], dur: 1.4 } },
  { action: 'wave', params: { dur: 1.4 } },
  { action: 'point', params: { at: [1.8, 1.2, 2.6], dur: 1.4 } },
  { action: 'talk', params: { line: 'hello there', dur: 2.0 } },
  { action: 'sit', params: { dur: 1.6 } },
  { action: 'jump', params: { dur: 1.0 } },
  { action: 'fall', params: { dur: 1.5 } },
  { action: 'cheer', params: { dur: 1.2 } },
  { action: 'shrug', params: { dur: 1.8 } },
];

function cam(pos, look, fov) {
  return [{ t: 0, pos, look, fov }];
}

function mannequinShot(id, opts = {}) {
  const actors = opts.actors ?? [{ id: 'a', character: 'mannequin', pos: opts.actorPos ?? [0, 0, 0] }];
  const shot = {
    id,
    duration_s: opts.dur ?? 2,
    light: opts.light ?? 'day',
    place: opts.place ?? [],
    actors,
    actions: opts.actions ?? [],
    camera: opts.camera ?? cam([0, 1.05, 3.2], [0, 0.95, 0], 45),
  };
  if (opts.hideHairHat) shot.actors[0].outfit = { hair: 'empty', hat: 'empty' };
  return shot;
}

function assetCamera(def) {
  const [w, h, d] = def.bbox;
  const fov = 50;
  const r = Math.max(Math.hypot(w, d), h) / (2 * Math.tan((fov / 2) * DEG)) + 0.7;
  // Three-quarter view: camera at 45° azimuth, 30° elevation
  const azimuth = DEG * 45;
  const elevation = DEG * 30;
  const x = r * Math.cos(elevation) * Math.sin(azimuth);
  const y = r * Math.sin(elevation) + h * 0.5;
  const z = r * Math.cos(elevation) * Math.cos(azimuth);
  return cam([x, Math.max(1.0, y), z], [0, h * 0.4, 0], fov);
}

function followCam(disp, dur) {
  const end = [disp[0], 1.05, disp[2] === 0 ? 3.2 : disp[2] + 3.2];
  return [
    { t: 0, pos: [0, 1.05, disp[2] === 0 ? 3.2 : disp[2] + 3.2], look: [0, 0.95, disp[2]], fov: 45 },
    { t: dur, pos: end, look: [disp[0], 0.95, disp[2]], fov: 45 },
  ];
}

function sideFollowCam(disp, dur) {
  const xOffset = 3.2;
  return [
    { t: 0, pos: [xOffset, 1.05, 0], look: [0, 0.95, 0], fov: 45 },
    { t: dur, pos: [xOffset, 1.05, disp[2]], look: [0, 0.95, disp[2]], fov: 45 },
  ];
}

function sideCam(disp, dur) {
  const end = [disp[0] === 0 ? 3.2 : disp[0] + 3.2, 1.05, disp[2]];
  return [
    { t: 0, pos: [disp[0] === 0 ? 3.2 : disp[0] + 3.2, 1.05, disp[2]], look: [disp[0], 0.95, 0], fov: 45 },
    { t: dur, pos: end, look: [disp[0], 0.95, 0], fov: 45 },
  ];
}

export function buildGallerySlots(library, episode) {
  const slots = [];

  for (const assetId of library.assets) {
    const def = library.assetDefs[assetId];
    if (!def) continue;
    slots.push({
      label: `asset ${assetId}`,
      shot: mannequinShot(`asset-${assetId}`, {
        actors: [],
        place: [{ id: 'p', asset: assetId, pos: [0, 0, 0] }],
        camera: assetCamera(def),
      }),
      t: 0,
    });
  }

  for (const assetId of ['house_small', 'bench']) {
    const def = library.assetDefs[assetId];
    if (!def) continue;
    const actorPos = assetId === 'house_small' ? [1.9, 0, 1.0] : [0.8, 0, 0.5];
    slots.push({
      label: `scale ${assetId}`,
      outfitOverride: MANNEQUIN_OUTFIT,
      shot: mannequinShot(`scale-${assetId}`, {
        actorPos,
        place: [{ id: 'p', asset: assetId, pos: [0, 0, 0] }],
        camera: assetCamera(def),
      }),
      t: 0,
    });
  }

  for (const [slot, ids] of Object.entries(library.wearables)) {
    for (const id of ids) {
      if (id === 'empty') continue;
      slots.push({
        label: `wearable ${id}`,
        outfitOverride: { [slot]: id },
        shot: mannequinShot(`wearable-${id}`),
        t: 0.1,
      });
    }
  }

  for (const hair of ['long_hair', 'girl_hair', 'mohawk']) {
    slots.push({
      label: `hat over ${hair}`,
      outfitOverride: { hair, hat: 'hat' },
      shot: mannequinShot(`hat-over-${hair}`),
      t: 0.1,
    });
  }

  const headCam = cam([0, 1.5, 1.05], [0, 1.4, 0], 34);
  for (const face of EMOTE_FACES) {
    slots.push({
      label: `face ${face}`,
      outfitOverride: MANNEQUIN_OUTFIT,
      override: { eyesOpen: 1 },
      hideHairHat: true,
      shot: mannequinShot(`face-${face}`, {
        actions: [{ t: 0, actor: 'a', do: 'emote', dur: 1.2, face }],
        camera: headCam,
      }),
      t: 0.6,
    });
  }

  for (const openness of [0, 0.5, 1]) {
    slots.push({
      label: `mouth ${openness}`,
      outfitOverride: MANNEQUIN_OUTFIT,
      override: { mouthOpen: openness, eyesOpen: 1 },
      hideHairHat: true,
      shot: mannequinShot(`mouth-${openness}`, {
        actions: [{ t: 0, actor: 'a', do: 'talk', dur: 2, line: 'hello there' }],
        camera: headCam,
      }),
      t: 0.6,
    });
  }

  for (const spec of CLIP_SPECS) {
    const dur = spec.params.dur;
    const front = spec.follow ? followCam(spec.follow, dur) : cam([0, 1.05, 3.2], [0, 0.95, 0], 45);
    const side = spec.follow ? sideFollowCam(spec.follow, dur) : cam([3.2, 1.05, 0], [0, 0.95, 0], 45);
    for (const [view, camera] of [['front', front], ['side', side]]) {
      for (let i = 1; i <= 5; i++) {
        const t = (dur * i) / 6;
        slots.push({
          label: `clip ${spec.action} ${view} f${i}`,
          outfitOverride: MANNEQUIN_OUTFIT,
          shot: mannequinShot(`clip-${spec.action}-${view}-${i}`, {
            dur: dur + 0.4,
            actions: [{ t: 0, actor: 'a', do: spec.action, ...spec.params }],
            camera,
          }),
          t,
        });
      }
    }
  }

  for (const entry of episode.shots) {
    const dur = entry.json.duration_s;
    const times = [0, dur / 2, Math.max(0, dur - 0.05)];
    times.forEach((t, i) => {
      slots.push({
        label: `sample shot ${entry.id} t${t.toFixed(2)}`,
        cast: true,
        shot: entry.json,
        t,
      });
    });
  }

  return slots;
}