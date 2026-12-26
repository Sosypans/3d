export type ShadingMode = 'wireframe' | 'solid' | 'material' | 'rendered';
export type CameraMode = 'perspective' | 'orthographic';
export type TransformMode = 'select' | 'translate' | 'rotate' | 'scale';
export type CameraViewPreset =
  | 'perspective'
  | 'front'
  | 'back'
  | 'left'
  | 'right'
  | 'top'
  | 'bottom'
  | 'iso';

export type LightingPreset = 'studio' | 'warm' | 'cool' | 'dramatic' | 'neutral';

export type SceneNodeKind =
  | 'group'
  | 'mesh'
  | 'skinnedMesh'
  | 'armature'
  | 'bone'
  | 'camera'
  | 'light';

export interface SceneNodeInfo {
  id: string;
  name: string;
  kind: SceneNodeKind;
  parentId: string | null;
  visible: boolean;
  children: string[];
  materialCount?: number;
  vertexCount?: number;
  triangleCount?: number;
  hasSkeleton?: boolean;
  uvChannels?: string[];
}

export type TextureChannelKey =
  | 'map'
  | 'normalMap'
  | 'roughnessMap'
  | 'metalnessMap'
  | 'aoMap'
  | 'emissiveMap'
  | 'bumpMap';

export interface TextureSlotInfo {
  channel: TextureChannelKey;
  label: string;
  assigned: boolean;
  enabled: boolean;
  name: string;
  width: number;
  height: number;
  colorSpace: 'sRGB' | 'Linear';
  format: string;
  source: 'embedded' | 'procedural' | 'external' | 'missing';
  previewUrl: string | null;
  externalPath?: string;
}

export interface MaterialSlotInfo {
  id: string;
  name: string;
  type: string;
  color: string;
  emissive: string;
  emissiveIntensity: number;
  roughness: number;
  metalness: number;
  opacity: number;
  transparent: boolean;
  doubleSided: boolean;
  clearcoat: number;
  normalScale: number;
  bumpScale: number;
  wireframe: boolean;
  assignedMeshes: string[];
  textures: TextureSlotInfo[];
}

export interface BoneInfo {
  id: string;
  name: string;
  parentId: string | null;
  children: string[];
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
  restRotationDeg: [number, number, number];
  restPosition: [number, number, number];
  depth: number;
}

export interface ArmatureInfo {
  id: string;
  name: string;
  boneIds: string[];
  skinnedMeshNames: string[];
}

export interface AnimationClipInfo {
  index: number;
  name: string;
  duration: number;
  trackCount: number;
}

export interface ModelStats {
  vertices: number;
  edges: number;
  faces: number;
  triangles: number;
  objects: number;
  meshes: number;
  materials: number;
  textures: number;
  bones: number;
  armatures: number;
  animations: number;
  uvChannels: string[];
}

export interface SelectedTransform {
  id: string;
  name: string;
  kind: SceneNodeKind;
  position: [number, number, number];
  rotationDeg: [number, number, number];
  scale: [number, number, number];
  dimensions: [number, number, number];
  visible: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  vertices: number;
  triangles: number;
  uvChannels: string[];
  materialIds: string[];
}

export interface BlendCompatibilityReport {
  filename: string;
  sourceFormat: string;
  pipelineUsed: 'blender-headless' | 'binary-sdna-parser' | 'threejs-loader' | 'procedural-sample';
  blenderVersion?: string;
  pointerSize?: 4 | 8;
  endianness?: 'little' | 'big';
  compression?: 'none' | 'gzip' | 'zstd' | 'unknown';
  sdnaStructCount?: number;
  blockCount?: number;
  objectCount: number;
  meshCount: number;
  materialCount: number;
  imageCount: number;
  packedImageCount: number;
  armatureCount: number;
  actionCount: number;
  externalTexturePaths: string[];
  missingTextures: string[];
  warnings: string[];
  notes: string[];
  parsedAt: string;
}

export interface MissingAssetItem {
  id: string;
  filename: string;
  originalPath: string;
  materialId?: string;
  materialName: string;
  channel: TextureChannelKey;
  resolved: boolean;
}

export type ExportFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl' | 'package';

export interface ExportOptions {
  format: ExportFormat;
  filename: string;
  embedTextures: boolean;
  includeSkeleton: boolean;
  includeAnimations: boolean;
  applyCurrentPose: boolean;
  maxTextureSize: 0 | 512 | 1024 | 2048;
  textureQuality: number;
  binaryStl: boolean;
  selectedOnly: boolean;
}

export interface PipelineStatus {
  blenderInstalled: boolean;
  blenderVersion: string | null;
  blenderPath: string | null;
  pythonAvailable: boolean;
  fallbackParser: string;
  supportedImportFormats: string[];
  supportedExportFormats: string[];
}

export interface RecentProject {
  id: string;
  name: string;
  format: string;
  vertices: number;
  faces: number;
  materials: number;
  bones: number;
  openedAt: string;
  sampleId?: string;
}

export interface ViewportOptions {
  showGrid: boolean;
  showFloor: boolean;
  showShadows: boolean;
  showLighting: boolean;
  showSkeleton: boolean;
  showBackground: boolean;
  backgroundColor: string;
  exposure: number;
  lightingPreset: LightingPreset;
  shadingMode: ShadingMode;
  cameraMode: CameraMode;
  transformMode: TransformMode;
  poseMode: boolean;
}

export interface HistoryCommand {
  label: string;
  undo: () => void;
  redo: () => void;
}
