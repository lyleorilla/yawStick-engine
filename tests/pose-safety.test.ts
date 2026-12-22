import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClip, computeWalkMotion, type ClipParams } from '../src/core/clips.js';
import { evalKeyframes, forwardKinematics, poseHasFiniteValues } from '../src/core/pose.js';
import { JOINT_LIMITS, RIG_JOINTS } from '../src/core/rig.js';

type RootExpect = (t: number, dur: number) => { min: number; max: number };

const CASES: Array<{ label: string; action: Parameters<typeof buildClip>[0]; params: ClipParams; root: RootExpect }> = [
  { label: 'walk', action: 'walk', params: { disp: [2, 0], dur: 2.5 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'run', action: 'run', params: { disp: [3, 0], dur: 1.2 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'turn cw', action: 'turn', params: { yaw0: 0, faceYaw: 150 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'turn wrap', action: 'turn', params: { yaw0: 170, faceYaw: -170 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'look', action: 'look', params: { headYaw: 60, headPitch: 20 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'point right', action: 'point', params: { aimYaw: 30, aimPitch: 10 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'point left-up', action: 'point', params: { aimYaw: -70, aimPitch: 40 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'wave', action: 'wave', params: { dur: 1.6 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'talk', action: 'talk', params: { dur: 2.0 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  {
    label: 'sit',
    action: 'sit',
    params: { dur: 1.0 },
    root: (t, dur) => (t >= dur - 1e-9 ? { min: -0.368, max: -0.366 } : { min: -0.368, max: 1e-9 }),
  },
  { label: 'stand', action: 'stand', params: { dur: 1.2 }, root: () => ({ min: -0.25, max: 0.05 }) },
  { label: 'jump', action: 'jump', params: { dur: 1.2 }, root: () => ({ min: -0.09, max: 0.46 }) },
  { label: 'fall', action: 'fall', params: { dur: 1.2 }, root: () => ({ min: -0.43, max: 0.01 }) },
  { label: 'cheer', action: 'cheer', params: { dur: 1.4 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'shrug', action: 'shrug', params: { dur: 1.0 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'emote', action: 'emote', params: { dur: 1.2 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
  { label: 'idle', action: 'idle', params: { dur: 2.0 }, root: () => ({ min: -1e-9, max: 1e-9 }) },
];

const SIT_END = -0.367;
const JUMP_PEAK = 0.45;
const FALL_END = -0.42;

test('every clip sampled over its full duration stays finite, in limits and above ground', () => {
  for (const c of CASES) {
    const clip = buildClip(c.action, c.params);
    const steps = 60;
    for (let s = 0; s <= steps; s++) {
      const t = (s / steps) * clip.duration;
      const pose = evalKeyframes(clip, t);
      const ctx = `${c.label}@${t.toFixed(3)}s`;
      assert.equal(poseHasFiniteValues(pose), true, `${ctx}: non-finite pose`);
      assert.ok(Math.abs(pose.yaw) <= 180 + 1e-9, `${ctx}: yaw ${pose.yaw} out of range`);
      const rootBand = c.root(t, clip.duration);
      assert.ok(
        pose.rootOffset[1] >= rootBand.min - 1e-9 && pose.rootOffset[1] <= rootBand.max + 1e-9,
        `${ctx}: rootOffset y ${pose.rootOffset[1]} outside [${rootBand.min}, ${rootBand.max}]`,
      );
      for (const joint of RIG_JOINTS) {
        const rot = pose.joints[joint];
        if (!rot) continue;
        const lim = JOINT_LIMITS[joint];
        for (const axis of ['x', 'y', 'z'] as const) {
          const v = rot[axis === 'x' ? 0 : axis === 'y' ? 1 : 2];
          assert.ok(
            v >= lim[axis].min - 1e-9 && v <= lim[axis].max + 1e-9,
            `${ctx}: ${joint}.${axis}=${v} outside [${lim[axis].min}, ${lim[axis].max}]`,
          );
        }
      }
      const positions = forwardKinematics(pose, 0, [0, 0, 0]);
      for (const foot of ['foot_l', 'foot_r'] as const) {
        assert.ok(positions[foot][1] >= -0.01, `${ctx}: ${foot} y=${positions[foot][1]} below ground`);
      }
      for (const joint of RIG_JOINTS) {
        assert.ok(positions[joint].every(Number.isFinite), `${ctx}: non-finite FK at ${joint}`);
      }
    }
  }
});

test('elbows and knees never bend backward (single-sided limits)', () => {
  assert.deepEqual(JOINT_LIMITS.lower_arm_l.x, { min: 0, max: 145 });
  assert.deepEqual(JOINT_LIMITS.lower_arm_r.x, { min: 0, max: 145 });
  assert.deepEqual(JOINT_LIMITS.lower_leg_l.x, { min: 0, max: 135 });
  assert.deepEqual(JOINT_LIMITS.lower_leg_r.x, { min: 0, max: 135 });
});

test('sit ends seated, jump peaks at 0.45 m, fall ends collapsed', () => {
  const sit = evalKeyframes(buildClip('sit', { dur: 1 }), 1);
  assert.ok(Math.abs(sit.rootOffset[1] - SIT_END) <= 1e-6, `sit end ${sit.rootOffset[1]}`);
  const jump = buildClip('jump', { dur: 1.2 });
  const peak = Math.max(...Array.from({ length: 61 }, (_, i) => evalKeyframes(jump, (i / 60) * 1.2).rootOffset[1]));
  assert.ok(Math.abs(peak - JUMP_PEAK) <= 0.01, `jump peak ${peak}`);
  const fall = evalKeyframes(buildClip('fall', { dur: 1.2 }), 1.2);
  assert.ok(Math.abs(fall.rootOffset[1] - FALL_END) <= 1e-6, `fall end ${fall.rootOffset[1]}`);
});

test('walk motion facts: speed, duration and cycle counts', () => {
  const walk = computeWalkMotion('walk', { disp: [1.4, 0] });
  assert.equal(walk.speed, 1.4);
  assert.equal(walk.suggestedDur, 1.0);
  assert.equal(walk.targetYaw, -90);
  assert.ok(walk.cycles >= 1);
  const run = computeWalkMotion('run', { disp: [3, 0] });
  assert.equal(run.speed, 3.0);
  assert.equal(run.suggestedDur, 1.0);
});
