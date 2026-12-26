import * as THREE from 'three';
import {
  createArmorPanelTextures,
  createBrushedMetalTextures,
  createConcreteTextures,
  createGripTextures,
  createWoodTextures,
} from './proceduralTextures';
import type { BlendCompatibilityReport } from '../types/scene';

export interface SampleModelResult {
  id: string;
  name: string;
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  report: BlendCompatibilityReport;
}

export const SAMPLE_MODELS_META = [
  {
    id: 'atlas-mech',
    name: 'Atlas Rigged Mech',
    subtitle: '16-bone skeleton · 5 PBR materials · 2 UV channels · 2 animations',
  },
  {
    id: 'optica-camera',
    name: 'Optica Cinema Rig',
    subtitle: 'Optical glass · Brushed titanium · Knurled grip · Multi-UV',
  },
  {
    id: 'cinder-pavilion',
    name: 'Cinder Pavilion Scene',
    subtitle: 'Multi-object hierarchy · Glass transparency · Lights & Camera',
  },
] as const;

function addSecondaryUv(geom: THREE.BufferGeometry) {
  const uv = geom.attributes.uv;
  if (!uv) return;
  // Create a distinct second UV channel (e.g., lightmap/AO atlas scaled inset)
  const uv1 = new Float32Array(uv.array.length);
  for (let i = 0; i < uv.count; i++) {
    uv1[i * 2] = uv.getX(i) * 0.45 + 0.05;
    uv1[i * 2 + 1] = uv.getY(i) * 0.45 + 0.5;
  }
  geom.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
}

function buildRoundedBox(w: number, h: number, d: number, r = 0.06, seg = 2): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, d - r * 2),
    bevelEnabled: true,
    bevelThickness: r,
    bevelSize: r * 0.65,
    bevelSegments: seg,
    curveSegments: 8,
  });
  geom.center();
  geom.computeVertexNormals();
  addSecondaryUv(geom);
  return geom;
}

/**
 * Creates a smooth skinned cylinder torso connecting Pelvis -> Spine -> Chest bones
 * so posing spine/chest genuinely deforms the mesh with smooth skin weights!
 */
function createSkinnedTorsoGeometry(
  height: number,
  topR: number,
  botR: number,
  radialSegs = 24,
  heightSegs = 12,
): THREE.BufferGeometry {
  const geom = new THREE.CylinderGeometry(topR, botR, height, radialSegs, heightSegs, false);
  geom.scale(1.18, 1, 0.72);
  const pos = geom.attributes.position;
  const skinIndices = new Uint16Array(pos.count * 4);
  const skinWeights = new Float32Array(pos.count * 4);
  // Bone indices: 1=Pelvis, 2=Spine, 3=Chest
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = THREE.MathUtils.clamp((y + height / 2) / height, 0, 1);
    if (t < 0.5) {
      const k = t * 2;
      skinIndices[i * 4] = 1;
      skinIndices[i * 4 + 1] = 2;
      skinWeights[i * 4] = 1 - k;
      skinWeights[i * 4 + 1] = k;
    } else {
      const k = (t - 0.5) * 2;
      skinIndices[i * 4] = 2;
      skinIndices[i * 4 + 1] = 3;
      skinWeights[i * 4] = 1 - k;
      skinWeights[i * 4 + 1] = k;
    }
  }
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  addSecondaryUv(geom);
  return geom;
}

export function buildAtlasMech(): SampleModelResult {
  const root = new THREE.Group();
  root.name = 'Atlas_Rigged_Mech';

  const armorTex = createArmorPanelTextures('#4e5868', '#e67e22');
  const metalTex = createBrushedMetalTextures('#adb7c7');
  const gripTex = createGripTextures('#292d34');

  const matArmor = new THREE.MeshStandardMaterial({
    name: 'Mat_Armor_Slate',
    color: 0xffffff,
    map: armorTex.map,
    normalMap: armorTex.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: armorTex.roughnessMap,
    aoMap: armorTex.aoMap,
    aoMapIntensity: 0.7,
    roughness: 0.72,
    metalness: 0.35,
  });

  const matAccent = new THREE.MeshStandardMaterial({
    name: 'Mat_Anodized_Amber',
    color: 0xd97324,
    normalMap: metalTex.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.32,
    metalness: 0.68,
  });

  const matMetal = new THREE.MeshStandardMaterial({
    name: 'Mat_Brushed_Titanium',
    color: 0xffffff,
    map: metalTex.map,
    normalMap: metalTex.normalMap,
    roughnessMap: metalTex.roughnessMap,
    roughness: 0.34,
    metalness: 0.88,
  });

  const matJoint = new THREE.MeshStandardMaterial({
    name: 'Mat_Rubber_Joint',
    color: 0xffffff,
    map: gripTex.map,
    normalMap: gripTex.normalMap,
    roughnessMap: gripTex.roughnessMap,
    roughness: 0.84,
    metalness: 0.15,
  });

  const matVisor = new THREE.MeshPhysicalMaterial({
    name: 'Mat_Optical_Visor',
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.4,
    roughness: 0.12,
    metalness: 0.1,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  // Build 14-bone hierarchical armature
  const bRoot = new THREE.Bone(); bRoot.name = 'Root'; bRoot.position.set(0, 0, 0);
  const bPelvis = new THREE.Bone(); bPelvis.name = 'Pelvis'; bPelvis.position.set(0, 1.05, 0);
  const bSpine = new THREE.Bone(); bSpine.name = 'Spine'; bSpine.position.set(0, 0.28, 0);
  const bChest = new THREE.Bone(); bChest.name = 'Chest'; bChest.position.set(0, 0.34, 0);
  const bNeck = new THREE.Bone(); bNeck.name = 'Neck'; bNeck.position.set(0, 0.28, 0);
  const bHead = new THREE.Bone(); bHead.name = 'Head'; bHead.position.set(0, 0.12, 0);

  const bUpperArmL = new THREE.Bone(); bUpperArmL.name = 'UpperArm_L'; bUpperArmL.position.set(0.46, 0.16, 0);
  const bForearmL = new THREE.Bone(); bForearmL.name = 'Forearm_L'; bForearmL.position.set(0.08, -0.44, 0);
  const bHandL = new THREE.Bone(); bHandL.name = 'Hand_L'; bHandL.position.set(0.02, -0.36, 0);

  const bUpperArmR = new THREE.Bone(); bUpperArmR.name = 'UpperArm_R'; bUpperArmR.position.set(-0.46, 0.16, 0);
  const bForearmR = new THREE.Bone(); bForearmR.name = 'Forearm_R'; bForearmR.position.set(-0.08, -0.44, 0);
  const bHandR = new THREE.Bone(); bHandR.name = 'Hand_R'; bHandR.position.set(-0.02, -0.36, 0);

  const bThighL = new THREE.Bone(); bThighL.name = 'Thigh_L'; bThighL.position.set(0.21, -0.06, 0);
  const bShinL = new THREE.Bone(); bShinL.name = 'Shin_L'; bShinL.position.set(0, -0.48, 0);
  const bThighR = new THREE.Bone(); bThighR.name = 'Thigh_R'; bThighR.position.set(-0.21, -0.06, 0);
  const bShinR = new THREE.Bone(); bShinR.name = 'Shin_R'; bShinR.position.set(0, -0.48, 0);

  bRoot.add(bPelvis);
  bPelvis.add(bSpine, bThighL, bThighR);
  bSpine.add(bChest);
  bChest.add(bNeck, bUpperArmL, bUpperArmR);
  bNeck.add(bHead);
  bUpperArmL.add(bForearmL);
  bForearmL.add(bHandL);
  bUpperArmR.add(bForearmR);
  bForearmR.add(bHandR);
  bThighL.add(bShinL);
  bThighR.add(bShinR);

  const bones = [
    bRoot, bPelvis, bSpine, bChest, bNeck, bHead,
    bUpperArmL, bForearmL, bHandL,
    bUpperArmR, bForearmR, bHandR,
    bThighL, bShinL, bThighR, bShinR,
  ];
  const armature = new THREE.Group();
  armature.name = 'Atlas_Armature';
  armature.userData.isArmature = true;
  armature.add(bRoot);
  root.add(armature);

  // Skinned core torso mesh bound to Pelvis/Spine/Chest
  const torsoGeom = createSkinnedTorsoGeometry(0.72, 0.28, 0.23, 28, 12);
  const torsoMesh = new THREE.SkinnedMesh(torsoGeom, matArmor);
  torsoMesh.name = 'Torso_Core_Skinned';
  torsoMesh.castShadow = true;
  torsoMesh.receiveShadow = true;
  torsoMesh.position.set(0, 1.36, 0);
  const skeleton = new THREE.Skeleton(bones);
  armature.updateMatrixWorld(true);
  torsoMesh.bind(skeleton);
  root.add(torsoMesh);

  const makePart = (
    name: string,
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
  ): THREE.Mesh => {
    addSecondaryUv(geom);
    const m = new THREE.Mesh(geom, mat);
    m.name = name;
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };

  // Pelvis armor
  bPelvis.add(makePart('Pelvis_Guard', buildRoundedBox(0.56, 0.22, 0.36, 0.04), matArmor, [0, 0, 0]));
  bPelvis.add(makePart('Waist_Piston', new THREE.CylinderGeometry(0.14, 0.16, 0.22, 20), matJoint, [0, 0.14, 0]));

  // Chest plating & reactor core
  bChest.add(makePart('Chest_Plate', buildRoundedBox(0.74, 0.42, 0.42, 0.05), matArmor, [0, 0.04, 0.02]));
  bChest.add(makePart('Chest_Trim_Upper', buildRoundedBox(0.54, 0.09, 0.46, 0.02), matAccent, [0, 0.18, 0.04]));
  bChest.add(makePart('Chest_Core_Ring', new THREE.TorusGeometry(0.085, 0.018, 12, 24), matMetal, [0, 0.03, 0.255]));
  bChest.add(makePart('Chest_Core_Lens', new THREE.CircleGeometry(0.072, 24), matVisor, [0, 0.03, 0.258]));
  // Backpack thruster module
  bChest.add(makePart('Backpack_Hull', buildRoundedBox(0.46, 0.44, 0.24, 0.04), matMetal, [0, 0.04, -0.3]));
  bChest.add(makePart('Thruster_L', new THREE.CylinderGeometry(0.055, 0.08, 0.18, 16), matJoint, [0.14, -0.14, -0.38], [0.22, 0, 0]));
  bChest.add(makePart('Thruster_R', new THREE.CylinderGeometry(0.055, 0.08, 0.18, 16), matJoint, [-0.14, -0.14, -0.38], [0.22, 0, 0]));

  // Neck & Head assembly
  bNeck.add(makePart('Neck_Strut', new THREE.CylinderGeometry(0.075, 0.095, 0.14, 16), matJoint, [0, 0.04, 0]));
  bHead.add(makePart('Head_Helmet', buildRoundedBox(0.32, 0.27, 0.34, 0.05), matArmor, [0, 0.13, 0.01]));
  bHead.add(makePart('Head_Crest', buildRoundedBox(0.08, 0.08, 0.36, 0.02), matAccent, [0, 0.28, 0.0]));
  bHead.add(makePart('Head_Visor', buildRoundedBox(0.27, 0.095, 0.08, 0.02), matVisor, [0, 0.13, 0.165]));
  bHead.add(makePart('Antenna_L', new THREE.CylinderGeometry(0.012, 0.016, 0.22, 10), matMetal, [0.17, 0.26, -0.04], [0, 0, -0.12]));
  bHead.add(makePart('Antenna_R', new THREE.CylinderGeometry(0.012, 0.016, 0.16, 10), matMetal, [-0.17, 0.23, -0.04], [0, 0, 0.12]));

  // Helper for symmetric arms
  const buildArm = (side: 'L' | 'R', sign: number, upper: THREE.Bone, fore: THREE.Bone, hand: THREE.Bone) => {
    upper.add(makePart(`Shoulder_Pauldron_${side}`, buildRoundedBox(0.25, 0.24, 0.28, 0.045), matAccent, [sign * 0.04, 0.02, 0]));
    upper.add(makePart(`Shoulder_Joint_${side}`, new THREE.SphereGeometry(0.095, 18, 14), matJoint, [0, -0.06, 0]));
    upper.add(makePart(`UpperArm_Sleeve_${side}`, new THREE.CylinderGeometry(0.075, 0.068, 0.36, 16), matMetal, [sign * 0.04, -0.24, 0]));

    fore.add(makePart(`Elbow_Joint_${side}`, new THREE.CylinderGeometry(0.065, 0.065, 0.14, 14), matJoint, [0, 0, 0], [0, 0, Math.PI / 2]));
    fore.add(makePart(`Forearm_Armor_${side}`, buildRoundedBox(0.16, 0.3, 0.19, 0.03), matArmor, [sign * 0.01, -0.18, 0]));

    hand.add(makePart(`Wrist_Ring_${side}`, new THREE.CylinderGeometry(0.055, 0.055, 0.06, 14), matMetal, [0, 0, 0]));
    hand.add(makePart(`Hand_Gauntlet_${side}`, buildRoundedBox(0.13, 0.16, 0.14, 0.025), matJoint, [0, -0.1, 0.01]));
  };
  buildArm('L', 1, bUpperArmL, bForearmL, bHandL);
  buildArm('R', -1, bUpperArmR, bForearmR, bHandR);

  // Helper for symmetric legs
  const buildLeg = (side: 'L' | 'R', sign: number, thigh: THREE.Bone, shin: THREE.Bone) => {
    thigh.add(makePart(`Hip_Joint_${side}`, new THREE.SphereGeometry(0.095, 16, 14), matJoint, [0, -0.02, 0]));
    thigh.add(makePart(`Thigh_Armor_${side}`, buildRoundedBox(0.21, 0.42, 0.24, 0.035), matArmor, [0, -0.24, 0]));

    shin.add(makePart(`Knee_Cap_${side}`, buildRoundedBox(0.16, 0.13, 0.12, 0.025), matAccent, [0, 0.02, 0.11]));
    shin.add(makePart(`Shin_Greave_${side}`, buildRoundedBox(0.19, 0.4, 0.23, 0.035), matMetal, [0, -0.22, -0.01]));
    shin.add(makePart(`Foot_Chassis_${side}`, buildRoundedBox(0.23, 0.11, 0.38, 0.025), matJoint, [sign * 0.01, -0.455, 0.06]));
    shin.add(makePart(`Foot_Toe_${side}`, buildRoundedBox(0.21, 0.075, 0.14, 0.02), matArmor, [sign * 0.01, -0.47, 0.22]));
  };
  buildLeg('L', 1, bThighL, bShinL);
  buildLeg('R', -1, bThighR, bShinR);

  // Ensure model rests cleanly at Y = 0
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (Math.abs(box.min.y) > 0.001) {
    bPelvis.position.y -= box.min.y;
    torsoMesh.position.y -= box.min.y;
  }

  // Real keyframe animations
  const qIdentity = new THREE.Quaternion();
  const qWaveUp = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -2.15));
  const qWaveMid = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -1.85));
  const qForeWaveA = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.55));
  const qForeWaveB = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.25));
  const qHeadTiltA = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.18, 0.06));
  const qHeadTiltB = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.18, -0.06));
  const qSpineBreath = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.055, 0, 0));

  const idleClip = new THREE.AnimationClip('Idle_Breathe', 2.6, [
    new THREE.QuaternionKeyframeTrack(
      'Spine.quaternion',
      [0, 1.3, 2.6],
      [...qIdentity.toArray(), ...qSpineBreath.toArray(), ...qIdentity.toArray()],
    ),
    new THREE.QuaternionKeyframeTrack(
      'Head.quaternion',
      [0, 0.65, 1.95, 2.6],
      [
        ...qIdentity.toArray(),
        ...qHeadTiltA.toArray(),
        ...qHeadTiltB.toArray(),
        ...qIdentity.toArray(),
      ],
    ),
    new THREE.QuaternionKeyframeTrack(
      'UpperArm_L.quaternion',
      [0, 1.3, 2.6],
      [
        ...new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0, 0.06)).toArray(),
        ...new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.04, 0, 0.12)).toArray(),
        ...new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0, 0.06)).toArray(),
      ],
    ),
  ]);

  const waveClip = new THREE.AnimationClip('Wave_Greeting', 2.4, [
    new THREE.QuaternionKeyframeTrack(
      'UpperArm_R.quaternion',
      [0, 0.5, 1.0, 1.5, 1.9, 2.4],
      [
        ...qIdentity.toArray(),
        ...qWaveUp.toArray(),
        ...qWaveMid.toArray(),
        ...qWaveUp.toArray(),
        ...qWaveMid.toArray(),
        ...qIdentity.toArray(),
      ],
    ),
    new THREE.QuaternionKeyframeTrack(
      'Forearm_R.quaternion',
      [0, 0.5, 0.85, 1.2, 1.55, 1.9, 2.4],
      [
        ...qIdentity.toArray(),
        ...qForeWaveA.toArray(),
        ...qForeWaveB.toArray(),
        ...qForeWaveA.toArray(),
        ...qForeWaveB.toArray(),
        ...qForeWaveA.toArray(),
        ...qIdentity.toArray(),
      ],
    ),
    new THREE.QuaternionKeyframeTrack(
      'Head.quaternion',
      [0, 0.6, 1.8, 2.4],
      [...qIdentity.toArray(), ...qHeadTiltA.toArray(), ...qHeadTiltA.toArray(), ...qIdentity.toArray()],
    ),
  ]);

  return {
    id: 'atlas-mech',
    name: 'Atlas Rigged Mech',
    root,
    animations: [idleClip, waveClip],
    report: {
      filename: 'atlas_rigged_mech.blend',
      sourceFormat: 'procedural-sample',
      pipelineUsed: 'procedural-sample',
      blenderVersion: 'Built-in Demo Rig',
      objectCount: 28,
      meshCount: 26,
      materialCount: 5,
      imageCount: 9,
      packedImageCount: 9,
      armatureCount: 1,
      actionCount: 2,
      externalTexturePaths: [],
      missingTextures: [],
      warnings: [],
      notes: [
        'Loaded built-in Atlas Rigged Mech sample with a live 16-bone skeleton, skinned torso mesh, 2 UV channels (uv & uv1), 5 PBR materials, and 2 keyframe animations.',
        'Drop any .blend, .glb, .gltf, .fbx, .obj, or .stl file directly onto the viewport to inspect and convert your own assets.',
      ],
      parsedAt: new Date().toISOString(),
    },
  };
}

export function buildOpticaCamera(): SampleModelResult {
  const root = new THREE.Group();
  root.name = 'Optica_Cinema_Rig';

  const metalTex = createBrushedMetalTextures('#98a2b3');
  const gripTex = createGripTextures('#22262e');

  const matBody = new THREE.MeshStandardMaterial({
    name: 'Mat_Leatherette_Body',
    color: 0xffffff,
    map: gripTex.map,
    normalMap: gripTex.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: gripTex.roughnessMap,
    roughness: 0.85,
    metalness: 0.12,
  });

  const matTitanium = new THREE.MeshStandardMaterial({
    name: 'Mat_Machined_Titanium',
    color: 0xffffff,
    map: metalTex.map,
    normalMap: metalTex.normalMap,
    roughnessMap: metalTex.roughnessMap,
    roughness: 0.28,
    metalness: 0.92,
  });

  const matCopper = new THREE.MeshStandardMaterial({
    name: 'Mat_Anodized_Copper',
    color: 0xc87533,
    normalMap: metalTex.normalMap,
    roughness: 0.34,
    metalness: 0.88,
  });

  const matGlass = new THREE.MeshPhysicalMaterial({
    name: 'Mat_Optical_Element',
    color: 0x38bdf8,
    roughness: 0.04,
    metalness: 0.12,
    transparent: true,
    opacity: 0.36,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.56,
  });

  const matRec = new THREE.MeshStandardMaterial({
    name: 'Mat_Rec_Indicator',
    color: 0xd93838,
    emissive: 0xef4444,
    emissiveIntensity: 1.2,
    roughness: 0.25,
    metalness: 0.1,
  });

  const body = new THREE.Mesh(buildRoundedBox(1.5, 0.98, 1.12, 0.08, 3), matBody);
  body.name = 'Camera_Body_Housing';
  body.position.set(0, 0.62, -0.1);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body);

  const topPlate = new THREE.Mesh(buildRoundedBox(1.48, 0.14, 1.1, 0.03), matTitanium);
  topPlate.name = 'Top_Chassis_Plate';
  topPlate.position.set(0, 1.14, -0.1);
  topPlate.castShadow = true;
  root.add(topPlate);

  const basePlate = new THREE.Mesh(buildRoundedBox(1.36, 0.12, 1.04, 0.025), matTitanium);
  basePlate.name = 'Base_Tripod_Plate';
  basePlate.position.set(0, 0.08, -0.1);
  basePlate.castShadow = true;
  basePlate.receiveShadow = true;
  root.add(basePlate);

  // Lens assembly
  const lensGroup = new THREE.Group();
  lensGroup.name = 'Prime_Lens_Assembly';
  lensGroup.position.set(-0.08, 0.62, 0.56);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.72, 36), matTitanium);
  barrel.name = 'Lens_Outer_Barrel';
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.22;
  barrel.castShadow = true;
  addSecondaryUv(barrel.geometry);
  lensGroup.add(barrel);

  const focusRing = new THREE.Mesh(new THREE.CylinderGeometry(0.445, 0.445, 0.26, 36), matBody);
  focusRing.name = 'Focus_Grip_Ring';
  focusRing.rotation.x = Math.PI / 2;
  focusRing.position.z = 0.28;
  focusRing.castShadow = true;
  addSecondaryUv(focusRing.geometry);
  lensGroup.add(focusRing);

  const copperRing = new THREE.Mesh(new THREE.TorusGeometry(0.415, 0.026, 16, 42), matCopper);
  copperRing.name = 'Aperture_Accent_Ring';
  copperRing.position.z = 0.48;
  lensGroup.add(copperRing);

  const matBaffle = new THREE.MeshStandardMaterial({
    name: 'Mat_Optical_Baffle',
    color: 0x0b0e14,
    roughness: 0.96,
    metalness: 0.05,
  });
  const innerBaffle = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.22, 0.22, 32), matBaffle);
  innerBaffle.name = 'Lens_Inner_Baffle';
  innerBaffle.rotation.x = Math.PI / 2;
  innerBaffle.position.z = 0.48;
  lensGroup.add(innerBaffle);

  const glassElement = new THREE.Mesh(new THREE.SphereGeometry(0.34, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.4), matGlass);
  glassElement.name = 'Front_Optical_Glass';
  glassElement.rotation.x = Math.PI / 2;
  glassElement.position.z = 0.36;
  glassElement.renderOrder = 2;
  lensGroup.add(glassElement);

  root.add(lensGroup);

  // Top handle
  const handleArch = new THREE.Mesh(buildRoundedBox(0.18, 0.12, 1.05, 0.03), matTitanium);
  handleArch.name = 'Top_Handle_Bar';
  handleArch.position.set(0, 1.56, -0.05);
  handleArch.castShadow = true;
  root.add(handleArch);
  for (const z of [-0.42, 0.32]) {
    const post = new THREE.Mesh(buildRoundedBox(0.14, 0.38, 0.14, 0.02), matTitanium);
    post.name = z < 0 ? 'Handle_Post_Rear' : 'Handle_Post_Front';
    post.position.set(0, 1.36, z);
    post.castShadow = true;
    root.add(post);
  }

  // Control dials & tally light
  const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 28), matCopper);
  dial.name = 'ISO_Shutter_Dial';
  dial.position.set(0.46, 1.26, -0.15);
  dial.castShadow = true;
  root.add(dial);

  const recLed = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), matRec);
  recLed.name = 'Tally_Indicator';
  recLed.position.set(0.55, 0.92, 0.46);
  root.add(recLed);

  return {
    id: 'optica-camera',
    name: 'Optica Cinema Rig',
    root,
    animations: [],
    report: {
      filename: 'optica_cinema_rig.blend',
      sourceFormat: 'procedural-sample',
      pipelineUsed: 'procedural-sample',
      blenderVersion: 'Built-in PBR Showcase',
      objectCount: 13,
      meshCount: 12,
      materialCount: 5,
      imageCount: 6,
      packedImageCount: 6,
      armatureCount: 0,
      actionCount: 0,
      externalTexturePaths: [],
      missingTextures: [],
      warnings: [],
      notes: [
        'Precision PBR material test showcasing brushed titanium, knurled rubber grip normal maps, anodized copper, and refractive optical glass.',
      ],
      parsedAt: new Date().toISOString(),
    },
  };
}

export function buildCinderPavilion(): SampleModelResult {
  const root = new THREE.Group();
  root.name = 'Cinder_Pavilion_Scene';

  const concreteTex = createConcreteTextures();
  const woodTex = createWoodTextures();
  const steelTex = createBrushedMetalTextures('#3f4652');

  const matConcrete = new THREE.MeshStandardMaterial({
    name: 'Mat_Architectural_Concrete',
    color: 0xffffff,
    map: concreteTex.map,
    normalMap: concreteTex.normalMap,
    roughnessMap: concreteTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.05,
  });

  const matWood = new THREE.MeshStandardMaterial({
    name: 'Mat_Warm_Oak_Deck',
    color: 0xffffff,
    map: woodTex.map,
    normalMap: woodTex.normalMap,
    roughnessMap: woodTex.roughnessMap,
    roughness: 0.72,
    metalness: 0.0,
  });

  const matSteel = new THREE.MeshStandardMaterial({
    name: 'Mat_Structural_Steel',
    color: 0xffffff,
    map: steelTex.map,
    normalMap: steelTex.normalMap,
    roughness: 0.38,
    metalness: 0.86,
  });

  const matGlass = new THREE.MeshPhysicalMaterial({
    name: 'Mat_Smoked_Curtain_Glass',
    color: 0x90b4ce,
    roughness: 0.06,
    metalness: 0.05,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    clearcoat: 1.0,
    side: THREE.DoubleSide,
  });

  const slab = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.24, 3.8), matConcrete);
  slab.name = 'Foundation_Slab';
  slab.position.set(0, 0.12, 0);
  slab.receiveShadow = true;
  slab.castShadow = true;
  addSecondaryUv(slab.geometry);
  root.add(slab);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.08, 3.0), matWood);
  deck.name = 'Timber_Deck';
  deck.position.set(0, 0.28, 0);
  deck.receiveShadow = true;
  addSecondaryUv(deck.geometry);
  root.add(deck);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.22, 4.1), matConcrete);
  roof.name = 'Cantilever_Roof_Slab';
  roof.position.set(0, 2.38, 0);
  roof.castShadow = true;
  roof.receiveShadow = true;
  addSecondaryUv(roof.geometry);
  root.add(roof);

  const backWall = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.0, 0.24), matConcrete);
  backWall.name = 'Shear_Wall_North';
  backWall.position.set(-0.35, 1.32, -1.35);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  addSecondaryUv(backWall.geometry);
  root.add(backWall);

  // Steel columns
  const colPositions: Array<[number, number]> = [
    [-2.4, 1.4],
    [0.0, 1.4],
    [2.4, 1.4],
    [2.4, -1.4],
  ];
  colPositions.forEach(([x, z], i) => {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.04, 0.14), matSteel);
    col.name = `Steel_Column_${i + 1}`;
    col.position.set(x, 1.3, z);
    col.castShadow = true;
    root.add(col);
  });

  // Curtain glass walls
  const glassFront = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.98), matGlass);
  glassFront.name = 'Curtain_Glass_Front';
  glassFront.position.set(0, 1.3, 1.34);
  glassFront.renderOrder = 2;
  root.add(glassFront);

  const glassEast = new THREE.Mesh(new THREE.PlaneGeometry(2.68, 1.98), matGlass);
  glassEast.name = 'Curtain_Glass_East';
  glassEast.rotation.y = Math.PI / 2;
  glassEast.position.set(2.34, 1.3, 0);
  glassEast.renderOrder = 2;
  root.add(glassEast);

  // Interior timber bench
  const bench = new THREE.Mesh(buildRoundedBox(1.8, 0.1, 0.56, 0.02), matWood);
  bench.name = 'Interior_Bench_Top';
  bench.position.set(-0.5, 0.68, -0.5);
  bench.castShadow = true;
  root.add(bench);

  // Embedded scene camera & light nodes (appear in Outliner!)
  const sceneLight = new THREE.PointLight(0xffb46e, 3.2, 8);
  sceneLight.name = 'Pavilion_Warm_Pendant';
  sceneLight.position.set(0.2, 2.05, 0.0);
  root.add(sceneLight);

  const sceneCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 50);
  sceneCam.name = 'Architectural_Cam_01';
  sceneCam.position.set(5.4, 2.1, 5.2);
  sceneCam.lookAt(0, 1.1, 0);
  root.add(sceneCam);

  return {
    id: 'cinder-pavilion',
    name: 'Cinder Pavilion Scene',
    root,
    animations: [],
    report: {
      filename: 'cinder_pavilion_scene.blend',
      sourceFormat: 'procedural-sample',
      pipelineUsed: 'procedural-sample',
      blenderVersion: 'Multi-Object Scene',
      objectCount: 14,
      meshCount: 10,
      materialCount: 4,
      imageCount: 8,
      packedImageCount: 8,
      armatureCount: 0,
      actionCount: 0,
      externalTexturePaths: [],
      missingTextures: [],
      warnings: [],
      notes: [
        'Multi-object scene containing transparent smoked glass, architectural concrete, oak deck, scene light, and embedded camera nodes.',
      ],
      parsedAt: new Date().toISOString(),
    },
  };
}

export function buildSampleModel(id: string): SampleModelResult {
  if (id === 'optica-camera') return buildOpticaCamera();
  if (id === 'cinder-pavilion') return buildCinderPavilion();
  return buildAtlasMech();
}
