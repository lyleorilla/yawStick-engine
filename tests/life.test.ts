import assert from 'node:assert/strict';
import test from 'node:test';
import { applyIdleLayer, blink, faceState, FACES, idleSway, mulberry32 } from '../src/core/life.js';
import { neutralPose } from '../src/core/pose.js';
import { JOINT_LIMITS } from '../src/core/rig.js';

test('idleSway is deterministic per seed and stays inside joint limits', () => {
  const a = idleSway(1.3, 42);
  const b = idleSway(1.3, 42);
  assert.deepEqual(a, b);
  const c = idleSway(1.3, 43);
  assert.notDeepEqual(a, c);
  for (let i = 0; i <= 200; i++) {
    const sway = idleSway(i / 7, 42);
    for (const [joint, rot] of Object.entries(sway)) {
      const lim = JOINT_LIMITS[joint as keyof typeof JOINT_LIMITS];
      assert.ok(rot![0] >= lim.x.min && rot![0] <= lim.x.max, `${joint}.x ${rot![0]}`);
      assert.ok(rot![1] >= lim.y.min && rot![1] <= lim.y.max, `${joint}.y ${rot![1]}`);
      assert.ok(rot![2] >= lim.z.min && rot![2] <= lim.z.max, `${joint}.z ${rot![2]}`);
    }
  }
});

test('blink windows are deterministic per seed and differ between seeds', () => {
  const samplesA = Array.from({ length: 200 }, (_, i) => blink(i / 10, 5));
  const samplesB = Array.from({ length: 200 }, (_, i) => blink(i / 10, 5));
  assert.deepEqual(samplesA, samplesB);
  const samplesC = Array.from({ length: 200 }, (_, i) => blink(i / 10, 6));
  assert.notDeepEqual(samplesA, samplesC);
  assert.ok(samplesA.some(Boolean), 'seeded blinking must close sometimes');
  assert.ok(samplesA.some((v) => !v));
});

test('faceState covers the five emote faces and sets eyes plus resting mouth', () => {
  assert.deepEqual([...FACES].sort(), ['angry', 'happy', 'neutral', 'sad', 'shock']);
  assert.equal(faceState('happy').eyes, 'soft');
  assert.equal(faceState('shock').restingMouthOpen > faceState('neutral').restingMouthOpen, true);
  assert.equal(faceState('neutral').restingMouthOpen < 0.05, true);
  assert.throws(() => faceState('smug' as never), /unknown face "smug"/);
});

test('applyIdleLayer adds sway on top of the pose without losing joints', () => {
  const pose = neutralPose(30);
  pose.joints.head = [5, 10, 0];
  const out = applyIdleLayer(pose, 0.5, 9);
  assert.equal(out.yaw, 30);
  assert.equal(out.joints.head![1], 10 + idleSway(0.5, 9).head![1]);
  assert.ok(out.joints.upper_arm_l !== undefined);
});

test('mulberry32 is a stable deterministic generator', () => {
  const rng = mulberry32(1);
  const seq = [rng(), rng(), rng()];
  const rng2 = mulberry32(1);
  assert.deepEqual(seq, [rng2(), rng2(), rng2()]);
  assert.ok(seq.every((v) => v >= 0 && v < 1));
});
