import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClip, computeWalkMotion, type ClipParams } from '../src/core/clips.js';
import { DEFAULT_BLEND_SECONDS, blendPose, evalKeyframes, neutralPose, wrapDeg } from '../src/core/pose.js';
import { ALLOWED_ACTIONS } from '../src/core/clips.js';

test('blendPose interpolates joints, root and wrapped yaw', () => {
  const a = neutralPose(170);
  a.joints.upper_arm_l = [0, 0, 10];
  a.rootOffset = [0, -0.2, 0];
  const b = neutralPose(-170);
  b.joints.upper_arm_l = [40, 10, -20];
  const mid = blendPose(a, b, 0.5);
  assert.equal(mid.yaw, 180);
  assert.deepEqual(mid.joints.upper_arm_l, [20, 5, -5]);
  assert.deepEqual(mid.rootOffset, [0, -0.1, 0]);
  assert.equal(blendPose(a, b, 0).yaw, 170);
  assert.equal(blendPose(a, b, 1).yaw, -170);
});

test('DEFAULT_BLEND_SECONDS is 0.15 for the phase 3 scheduler', () => {
  assert.equal(DEFAULT_BLEND_SECONDS, 0.15);
});

test('evalKeyframes eases segments and clamps yaw interpolation the short way', () => {
  const clip = buildClip('turn', { yaw0: 175, faceYaw: -175, dur: 1 });
  assert.equal(clip.duration, 1);
  const mid = evalKeyframes(clip, 0.5);
  assert.equal(mid.yaw, 180);
  const eased = buildClip('look', { headYaw: 40, dur: 1 });
  const early = evalKeyframes(eased, 0.25);
  assert.ok(early.joints.head![1] < 20, `ease-in should hold back early: ${early.joints.head![1]}`);
});

test('walk clip bakes the yaw ramp and covers the whole duration', () => {
  const clip = buildClip('walk', { disp: [2, 0], yaw0: 0, dur: 2.4 });
  assert.equal(clip.duration, 2.4);
  assert.equal(evalKeyframes(clip, 0).yaw, 0);
  assert.equal(evalKeyframes(clip, 2.4).yaw, -90);
  const last = clip.frames[clip.frames.length - 1];
  assert.equal(last.t, 2.4);
  for (let i = 1; i < clip.frames.length; i++) {
    assert.ok(clip.frames[i].t > clip.frames[i - 1].t, 'frames must strictly increase');
  }
});

test('walk suggested duration rounds up to half seconds', () => {
  assert.equal(computeWalkMotion('walk', { disp: [0.7, 0] }).suggestedDur, 0.5);
  assert.equal(computeWalkMotion('walk', { disp: [2, 0] }).suggestedDur, 1.5);
});

test('point aims the arm with level forearm and side-aware torso twist', () => {
  const clip = buildClip('point', { aimYaw: 0, aimPitch: 0, dur: 1 });
  const pose = evalKeyframes(clip, 1);
  assert.deepEqual(pose.joints.upper_arm_l, [-90, 0, 30]);
  assert.deepEqual(pose.joints.lower_arm_l, [0, 0, 0]);
  const left = buildClip('point', { aimYaw: -60, aimPitch: 20, dur: 1 });
  const lp = evalKeyframes(left, 1);
  assert.equal(lp.joints.upper_arm_l![2], -20);
  assert.ok(lp.joints.torso![1] < 0);
});

test('all fifteen actions build', () => {
  assert.equal(ALLOWED_ACTIONS.length, 15);
  for (const action of ALLOWED_ACTIONS) {
    const extra: ClipParams =
      action === 'walk' || action === 'run' ? { disp: [1, 0] } :
      action === 'turn' ? { faceYaw: 90 } :
      action === 'look' ? { headYaw: 30 } :
      action === 'point' ? { aimYaw: 0, aimPitch: 0 } : {};
    const clip = buildClip(action, extra);
    assert.ok(clip.duration > 0, action);
    assert.ok(clip.frames.length >= 2, action);
  }
});

test('wrapDeg normalises to (-180, 180]', () => {
  assert.equal(wrapDeg(0), 0);
  assert.equal(wrapDeg(180), 180);
  assert.equal(wrapDeg(-180), 180);
  assert.equal(wrapDeg(370), 10);
  assert.equal(wrapDeg(-370), -10);
});
