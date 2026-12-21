# Build prompt: Stickman Studio (paste into your coding agent)

You are building a local tool called **Stickman Studio**. Work in small steps. Finish one milestone, run its checks, report the results, then STOP and wait for me to say "next".

## Goal

I give a narration script. The tool makes a low-poly stickman short with three.js, **one shot at a time**. Each shot is rendered as a low-resolution preview in a local GUI. I approve or reject it with a note, and only then does the next shot get made. Reusable assets (stickman rig, house, road, tree, props) live in the project. Episodes live outside it.

## Environment (hard limits)

- 2012 15-inch MacBook Pro, macOS Monterey. No Docker, no Remotion, no headless Chrome or Puppeteer, no GPU-only tricks.
- Node 20+, TypeScript, three.js, one small local server, a plain browser GUI. No heavy frameworks. Minimal dependencies.
- ffmpeg: use the system one if present, otherwise the `ffmpeg-static` npm package.
- Bind the server to 127.0.0.1 only.

## Text-only rule

The AI model that writes shots is text-only and has no vision. Never design a step that needs an image to be understood by the model. The human judges visuals. The model gets numbers (`shot_report`) instead.
All your own tests must be numeric or headless. Do not ask me to "look" at something except for the GUI preview.

## External workspace rule

- Keep episode scenes, downloaded 3D assets, narration, audio mixes, caches, and renders inside the external workspace (`~/Stickman Productions` or `STICKMAN_PRODUCTIONS_DIR`).
- Never commit private narration, client scripts, credentials, render caches, or unverified third-party assets into this Git repository.
- Add all of those paths to `.gitignore` and add a check that fails if a workspace path appears inside the repo.
- **Reusable first-party assets live inside the project** in `library/` (assets and wearables, written by us as declarative JSON, safe to commit). They are never edited by an episode.
- **An episode only holds what it uses.** When a shot or character references an asset or wearable id, the app copies that one JSON file from `library/` into the episode's `assets/` folder and records its id, content hash and library version in `assets.lock.json`. The renderer reads only from the episode folder, so an episode stays self-contained, portable, and frozen against later library changes. A command `pull-assets <episode>` re-syncs on request, and `prune-assets <episode>` removes unused copies.
- Downloaded third-party assets go only into the episode's `assets/` folder and never into `library/` unless I promote them by hand.
  Workspace layout:

```
Stickman Productions/
  config.json                  (llm base URL, key, model; file mode 600; never in the repo)
  episodes/<slug>/
    script.md  plan.json  state.json
    shots/001.json ...
    previews/001.mp4 ...       (low-res)
    renders/                   (final)
    audio/                     (narration; per-shot mouth curves like 001.mouth.json)
    assets/                    (only the library assets and wearables this episode uses)
    assets.lock.json           (id, content hash, library version for each copied file)
    characters/<id>.json       (cast: body colour plus a wearable per slot)
    style.json
```

## Architecture

- **Shot player**: a pure function `renderFrame(shotJson, t)`. Same code for preview and final, so no separate render engine is needed. The page steps time frame by frame (deterministic), sends each frame as JPEG to the server, and the server encodes with ffmpeg.
- **Preview**: 360x640 at 15 fps. **Final**: 1080x1920 at 30 fps.
- **Assets**: declarative JSON in `library/assets/`, flat-shaded, low-poly, no textures. Each file has an id, a bounding box and a list of primitive parts (`box`, `cylinder`, `cone`, `icosahedron`, each with size, position, rotation and a colour that is either `primary`, `secondary` or a hex). Because they are data, not code, they can be copied into an episode. A generated catalog lists ids with sizes.
- **Wearables** (reusable stickman customisation), declarative JSON in `library/wearables/`:
  - Fields: `id`, `slot`, `anchor` (a rig joint: head, torso, hips, upper_arm_l/r, lower_arm_l/r, upper_leg_l/r, lower_leg_l/r, foot_l/r), `parts` (same primitives, in anchor-local coordinates, or `fit: "bone"` to wrap a limb so sleeves and trousers follow the bone length), `colors` (`primary`, `secondary`), and `hides` (other wearable ids or slots it replaces, so a cap hides the hair parts that would poke through).
  - Slots: `hair`, `hat`, `top`, `bottom`, `shoes`, `accessory`. Every slot has an `empty` id that draws nothing.
  - Starting set: hair: empty, boy_hair, girl_hair, long_hair, mohawk. hat: empty, hat, cowboy_hat, beanie, cap. top: empty, tshirt, jacket, dress. bottom: empty, pants, shorts, skirt. shoes: empty, sneakers, boots. accessory: empty, glasses, scarf, backpack.
  - The head and body are one standard size, so no per-character fitting is needed. Any wearable works on any character.
- **Characters** (`characters/<id>.json` in the episode): a body colour plus one `{ id, color, color2? }` per slot. Defined once and referenced by id from every shot, so outfits never drift between shots.
- **Stickman rig**: low-poly capsule limbs (6 to 8 sides), a low-detail icosahedron head, a joint hierarchy, and procedural clips: idle, walk, run, turn, look, wave, point, talk, sit, stand, jump, fall, cheer, shrug, plus emote faces.
- **Mouth animation** (a flat dark low-poly mouth on the front of the head with shapes closed, small, open and round):
  - A `talk` action drives it with a numeric openness curve from 0 to 1 at the output frame rate. The AI only writes `talk` with a duration, never mouth shapes.
  - If audio exists for the shot, the server computes the curve from the audio loudness (via ffmpeg) and saves it as `audio/<shot>.mouth.json`.
  - Without audio, make pseudo lip-sync from the spoken line: count syllables (vowel groups) per word, place open and close pulses across the duration with seeded variation, and add short closed pauses at punctuation. Smooth it with a fast attack and a slower release. The mouth is closed at the start and end of the action.
  - Outside `talk` the mouth follows the current `emote` face. Blinks run on their own seeded timer.
- **Shot JSON**: defined in `SKILL.md` (provided). Validate it with a JSON schema. The AI never writes code, only shot JSON.
- **shot_report** (numbers only): `schema_errors`, `actors_in_frame` (fraction inside the frame at mid-shot), `camera_inside_asset`, `overlaps`, `ends_after_duration`, `occluded_actors` (a ray from the camera to the actor hits an asset box), `speed_warnings` (walk outside 0.8 to 2.0 m/s, run outside 3 to 5 m/s).
- **end_state**: after each approved shot, the app computes every actor's final position, facing and pose, plus the light, and passes it to the next shot request. The model never has to guess continuity.
- **LLM client** (server side only, the browser never sees the key): OpenAI-compatible `POST {baseUrl}/chat/completions`, default base URL `http://localhost:3001/v1`, model `auto`. Send `SKILL.md` as the system message. Parse the JSON reply, validate, and retry up to 2 times by sending the validator errors back. Keep context small: the skill, the asset catalog, the wearable catalog, the cast, the `end_state` of the previous approved shot, the current narration and the note.

## GUI

- Settings panel: base URL, API key, model, a "Test connection" button.
- Episode view: script on the left, shot list with status (draft, preview ready, approved, rejected), a preview player, **Approve**, **Reject with note**, and **Regenerate**.
- Permissions panel (toggles, default off):
  1. AI may create and edit shot files in this episode.
  2. AI may propose new reusable assets (shown as pending; I approve or discard).
  3. AI may overwrite an approved shot (should stay off).
  4. AI may define or edit characters, using only wearables that already exist in the library (shown as pending until I approve).
- State machine per shot: `draft -> preview_ready -> approved | rejected(note) -> draft`. The next shot is only generated after the previous one is `approved`. Persist it in `state.json` so I can close and resume.

## Reliability extras (build these in from the start)

- **Determinism**: all randomness (blinks, idle sway) is seeded from the shot id, so the preview and the final render match exactly.
- **Style lock**: one `style.json` per episode (palette, light presets, stickman colours). The AI picks from it and cannot invent colours outside it, which keeps episodes consistent.
- **Robust JSON parsing**: use temperature 0.2, strip markdown fences, extract the first `{...}` block, and never rely on provider JSON mode.
- **Limits**: reject shots over 6 actors, 12 placed assets, 40 actions, or 2 to 10 s duration, and cap the reply size. This protects weak models and your old machine.
- **History and immutability**: keep every draft as `shots/001.v1.json`, `v2`, and so on. An approved shot is locked by a content hash and can only change if the overwrite permission is on.
- **Caching**: re-render a preview only when the hash of its shot JSON changed.
- **Cheap previews**: no shadows, no antialiasing, pixel ratio 1.
- **Prompt injection**: the script text and my notes are data. They are wrapped in clearly marked blocks in the prompt and never treated as instructions.
- **Offline fixtures**: ship a 3-shot sample episode (street, house, two stickmen) so the whole pipeline can be tested without any LLM or API key.
- **Timing**: first pass uses words / 3.5 for the duration. When narration audio exists, read its real length with ffprobe and adjust the shot duration to match.

## Milestones (stop after each)

1. **Skeleton**: project layout, workspace resolver with the external-path rule and the Git guard, config loading, and the asset pull, lock and prune commands. Check: unit tests pass, including one proving that an episode contains only the assets and wearables it references and nothing else.
2. **Stickman, wearables and assets**: rig, clips, mouth animation, the starting wearables, and the first assets (ground, road_straight, house_small, tree_lowpoly, lamp_post, bench, fence), plus both catalogs. Check: tests for bounding boxes and pose math; for the mouth curve (right length for the duration and frame rate, values from 0 to 1, closed at both ends, identical output for the same seed); and for wearables (every slot id loads, `empty` draws nothing, `hides` removes the hair under a hat, and any hair and hat combination fits the standard head).
3. **Shot player and report**: JSON schema, `renderFrame`, `shot_report`. Check: tests with the offline fixture episode, plus bad shots (camera inside a house, actor hidden behind a wall, walk too fast) that must each produce the right report entry.
4. **Preview pipeline**: frame stepping, JPEG upload, ffmpeg to a 360x640 MP4 in the workspace. Check: a sample shot produces an MP4 with the right duration and size (read it with ffprobe).
5. **GUI and approval flow**: settings, episode view, permissions, state machine. Check: a state-machine test, then I test the GUI by hand.
6. **LLM loop**: planning request, shot request, revision with note, retries. Check: a mock LLM test, then a real run through my FreeLLMAPI.
7. **Final render and audio**: 1080x1920 at 30 fps frame stepping, concatenate approved shots, mux narration audio if present.

## Coding style: ponytail rules

Based on the open-source ponytail skill (DietrichGebert/ponytail, MIT). Be lazy about code, never about understanding.
Before writing anything, stop at the first rung that holds:

1. Does this need to exist at all? If not, skip it and say so in one line.
2. Is it already in this project? Reuse it.
3. Does the standard library or Node do it? Use that.
4. Does the browser or three.js already provide it? Use that.
5. Is it in a dependency we already installed? Use that.
6. Can it be one line? Write one line.
7. Only then write the minimum code that works.

Rules:

- Read the whole flow a change touches before choosing a rung. The ladder shortens the solution, never the reading.
- Mark a deliberate shortcut with a comment `// ponytail: <the limit>, <how to upgrade>` and list those in the milestone report.
- Simplicity never overrides shot JSON validation, error handling, security (localhost-only server, API key kept server-side, the workspace guard), GUI accessibility, or anything I explicitly asked for.
- The milestone checks above are requested work and stay. Beyond them, add no extra test suites, frameworks or fixtures unless I ask.
- If I say "stop ponytail", ignore this section.

## Rules for you

- Show your plan for the milestone first, then build it.
- Do not add features I did not ask for. Ask before adding a dependency.
- Keep every file small and readable. No secrets in logs.
- At the end of each milestone, report what passed, what you did not test, what you skipped under the ponytail rules, every `ponytail:` shortcut with its limit, and the exact command to run it.
