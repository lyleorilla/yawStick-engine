export type Vec3 = [number, number, number];

export const RIG_JOINTS = [
  'head',
  'torso',
  'hips',
  'upper_arm_l',
  'upper_arm_r',
  'lower_arm_l',
  'lower_arm_r',
  'upper_leg_l',
  'upper_leg_r',
  'lower_leg_l',
  'lower_leg_r',
  'foot_l',
  'foot_r',
] as const;

export type RigJoint = (typeof RIG_JOINTS)[number];

export const STATURE = 1.7;

export const BONE_LENGTHS: Record<RigJoint, number> = {
  head: 0.3,
  torso: 0.5,
  hips: 0,
  upper_arm_l: 0.3,
  upper_arm_r: 0.3,
  lower_arm_l: 0.28,
  lower_arm_r: 0.28,
  upper_leg_l: 0.4,
  upper_leg_r: 0.4,
  lower_leg_l: 0.35,
  lower_leg_r: 0.35,
  foot_l: 0.12,
  foot_r: 0.12,
};

export const HEAD_BBOX = {
  center: [0, 0.13, 0] as Vec3,
  size: [0.4, 0.4, 0.4] as Vec3,
};
