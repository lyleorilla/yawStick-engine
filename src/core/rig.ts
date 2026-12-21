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

export const RIG_OFFSETS: Record<RigJoint, { parent: RigJoint | null; offset: Vec3 }> = {
  hips: { parent: null, offset: [0, 0.87, 0] },
  torso: { parent: 'hips', offset: [0, 0, 0] },
  head: { parent: 'torso', offset: [0, 0.5, 0] },
  upper_arm_l: { parent: 'torso', offset: [0.21, 0.45, 0] },
  upper_arm_r: { parent: 'torso', offset: [-0.21, 0.45, 0] },
  lower_arm_l: { parent: 'upper_arm_l', offset: [0, -0.3, 0] },
  lower_arm_r: { parent: 'upper_arm_r', offset: [0, -0.3, 0] },
  upper_leg_l: { parent: 'hips', offset: [0.1, 0, 0] },
  upper_leg_r: { parent: 'hips', offset: [-0.1, 0, 0] },
  lower_leg_l: { parent: 'upper_leg_l', offset: [0, -0.4, 0] },
  lower_leg_r: { parent: 'upper_leg_r', offset: [0, -0.4, 0] },
  foot_l: { parent: 'lower_leg_l', offset: [0, -0.35, 0] },
  foot_r: { parent: 'lower_leg_r', offset: [0, -0.35, 0] },
};

export function mirrorJoint(joint: RigJoint): RigJoint {
  if (joint.endsWith('_l')) return `${joint.slice(0, -2)}_r` as RigJoint;
  if (joint.endsWith('_r')) return `${joint.slice(0, -2)}_l` as RigJoint;
  return joint;
}

export const WEARABLE_ENVELOPE = {
  center: [0, 0.14, 0] as Vec3,
  size: [0.48, 0.46, 0.48] as Vec3,
};

export type AxisLimit = { min: number; max: number };
export type JointLimits = { x: AxisLimit; y: AxisLimit; z: AxisLimit };

export const JOINT_LIMITS: Record<RigJoint, JointLimits> = {
  hips: { x: { min: -10, max: 10 }, y: { min: -15, max: 15 }, z: { min: -10, max: 10 } },
  torso: { x: { min: -45, max: 45 }, y: { min: -35, max: 35 }, z: { min: -30, max: 30 } },
  head: { x: { min: -50, max: 50 }, y: { min: -80, max: 80 }, z: { min: -40, max: 40 } },
  upper_arm_l: { x: { min: -180, max: 45 }, y: { min: -60, max: 60 }, z: { min: -20, max: 100 } },
  upper_arm_r: { x: { min: -180, max: 45 }, y: { min: -60, max: 60 }, z: { min: -100, max: 20 } },
  lower_arm_l: { x: { min: 0, max: 145 }, y: { min: 0, max: 0 }, z: { min: 0, max: 0 } },
  lower_arm_r: { x: { min: 0, max: 145 }, y: { min: 0, max: 0 }, z: { min: 0, max: 0 } },
  upper_leg_l: { x: { min: -95, max: 50 }, y: { min: -25, max: 25 }, z: { min: -25, max: 25 } },
  upper_leg_r: { x: { min: -95, max: 50 }, y: { min: -25, max: 25 }, z: { min: -25, max: 25 } },
  lower_leg_l: { x: { min: 0, max: 135 }, y: { min: 0, max: 0 }, z: { min: 0, max: 0 } },
  lower_leg_r: { x: { min: 0, max: 135 }, y: { min: 0, max: 0 }, z: { min: 0, max: 0 } },
  foot_l: { x: { min: -40, max: 40 }, y: { min: -25, max: 25 }, z: { min: -15, max: 15 } },
  foot_r: { x: { min: -40, max: 40 }, y: { min: -25, max: 25 }, z: { min: -15, max: 15 } },
};
