import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { estimateUniqueEdges, radToDeg, degToRad, roundNum } from '../core/uvMath';
import type {
  AnimationClipInfo,
  ArmatureInfo,
  BoneInfo,
  CameraMode,
  CameraViewPreset,
  LightingPreset,
  MaterialSlotInfo,
  ModelStats,
  SceneNodeInfo,
  SceneNodeKind,
  SelectedTransform,
  ShadingMode,
  TextureChannelKey,
  TextureSlotInfo,
  TransformMode,
  ViewportOptions,
} from '../types/scene';

export interface SceneSnapshot {
  nodes: SceneNodeInfo[];
  materials: MaterialSlotInfo[];
  armatures: ArmatureInfo[];
  bones: BoneInfo[];
  animations: AnimationClipInfo[];
  stats: ModelStats;
}

export interface UvMeshExtract {
  meshId: string;
  meshName: string;
  channels: string[];
  uvData: Record<string, Float32Array>;
  indices: Uint16Array | Uint32Array | null;
}

export interface ViewportCallbacks {
  onSceneChanged: (snapshot: SceneSnapshot) => void;
  onSelectionChanged: (id: string | null, transform: SelectedTransform | null) => void;
  onBoneSelected: (boneId: string | null) => void;
  onTransformCommit: (
    objectId: string,
    prev: { pos: THREE.Vector3; rot: THREE.Euler; scale: THREE.Vector3 },
    next: { pos: THREE.Vector3; rot: THREE.Euler; scale: THREE.Vector3 },
  ) => void;
  onAnimationTime: (time: number, duration: number, playing: boolean) => void;
  onCameraQuaternion: (quat: [number, number, number, number]) => void;
  onContextLost: (lost: boolean) => void;
}

const CHANNEL_DEFS: Array<{ key: TextureChannelKey; label: string; isColor: boolean }> = [
  { key: 'map', label: 'Base Color', isColor: true },
  { key: 'normalMap', label: 'Normal', isColor: false },
  { key: 'roughnessMap', label: 'Roughness', isColor: false },
  { key: 'metalnessMap', label: 'Metallic', isColor: false },
  { key: 'aoMap', label: 'Ambient Occlusion', isColor: false },
  { key: 'emissiveMap', label: 'Emissive', isColor: true },
  { key: 'bumpMap', label: 'Bump', isColor: false },
];

const _vec3 = new THREE.Vector3();
const _vec3b = new THREE.Vector3();
const _box = new THREE.Box3();
const _quat = new THREE.Quaternion();

function detectSoftwareGl(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.52)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.2)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeTexturePreviewUrl(tex: THREE.Texture | null | undefined): string | null {
  if (!tex || !tex.image) return null;
  const img = tex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
  const w = (img as HTMLImageElement).naturalWidth || img.width || 0;
  const h = (img as HTMLImageElement).naturalHeight || img.height || 0;
  if (w <= 0 || h <= 0) return null;
  try {
    const thumbSize = 128;
    const c = document.createElement('canvas');
    c.width = thumbSize;
    c.height = thumbSize;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img as CanvasImageSource, 0, 0, thumbSize, thumbSize);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

export class ViewportController {
  private container: HTMLElement;
  private callbacks: ViewportCallbacks;
  public readonly isSoftwareGl: boolean;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private perspCamera: THREE.PerspectiveCamera;
  private orthoCamera: THREE.OrthographicCamera;
  private activeCamera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private controls: OrbitControls;
  private transformControls: TransformControls;
  private envMap: THREE.Texture;

  // Studio environment
  private gridMajor: THREE.GridHelper;
  private gridMinor: THREE.GridHelper;
  private floorMesh: THREE.Mesh;
  private contactShadow: THREE.Mesh;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private lightGroup: THREE.Group;

  // Active model state
  private modelGroup: THREE.Group | null = null;
  private objectMap = new Map<string, THREE.Object3D>();
  private materialMap = new Map<string, THREE.Material>();
  private materialOriginalProps = new Map<
    string,
    {
      wireframe: boolean;
      maps: Partial<Record<TextureChannelKey, THREE.Texture | null>>;
      enabledMaps: Record<TextureChannelKey, boolean>;
    }
  >();
  private solidMaterial = new THREE.MeshStandardMaterial({
    color: 0xaab2bf,
    roughness: 0.62,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  private savedMeshMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private boneRestPose = new Map<
    string,
    { pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }
  >();
  private skeletonHelpers: THREE.SkeletonHelper[] = [];
  private boneMarkerGroup = new THREE.Group();
  private boneMarkers: THREE.Mesh[] = [];
  private selectionBoxHelper: THREE.BoxHelper | null = null;

  // Animation
  private mixer: THREE.AnimationMixer | null = null;
  private clips: THREE.AnimationClip[] = [];
  private activeAction: THREE.AnimationAction | null = null;
  private activeClipIndex = -1;
  private animPlaying = false;
  private animSpeed = 1;
  private animLoop = true;
  private lastTickTime = 0;

  // Selection & Options
  private selectedId: string | null = null;
  private selectedBoneId: string | null = null;
  private isolatedId: string | null = null;
  private dragStartSnapshot: {
    id: string;
    pos: THREE.Vector3;
    rot: THREE.Euler;
    scale: THREE.Vector3;
  } | null = null;
  private options: ViewportOptions;
  private defaultBg = new THREE.Color('#1d2026');

  // Camera transition damping
  private camTransition: {
    targetPos: THREE.Vector3;
    targetLook: THREE.Vector3;
  } | null = null;

  // On-demand render scheduling
  private frameId = 0;
  private renderBusy = false;
  private renderDirty = false;
  private animRunning = false;
  private renderGen = 0;
  private disposed = false;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0 };
  private lastQuatEmit = 0;
  private resizeObserver: ResizeObserver;
  private previewCache = new WeakMap<THREE.Texture, string | null>();
  private boneMarkerGeo = new THREE.OctahedronGeometry(0.048, 0);
  private boneMarkerMat = new THREE.MeshBasicMaterial({
    color: 0xe67e22,
    depthTest: false,
    transparent: true,
    opacity: 0.85,
  });
  private boneMarkerSelectedMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    depthTest: false,
    transparent: true,
    opacity: 1,
  });

  constructor(
    container: HTMLElement,
    initialOptions: ViewportOptions,
    callbacks: ViewportCallbacks,
  ) {
    this.container = container;
    this.options = { ...initialOptions };
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareGl();

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = initialOptions.exposure;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && initialOptions.showShadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // WebGL context listeners
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    this.scene = new THREE.Scene();
    this.defaultBg = new THREE.Color(initialOptions.backgroundColor);
    this.scene.background = initialOptions.showBackground ? this.defaultBg : new THREE.Color('#131519');
    this.scene.fog = new THREE.Fog(this.defaultBg.getHex(), 9, 24);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;
    pmrem.dispose();

    // Cameras
    this.perspCamera = new THREE.PerspectiveCamera(42, w / h, 0.05, 250);
    this.perspCamera.position.set(3.2, 2.35, 3.9);
    const orthoSize = 3.2;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-orthoSize * w) / h,
      (orthoSize * w) / h,
      orthoSize,
      -orthoSize,
      0.05,
      250,
    );
    this.orthoCamera.position.copy(this.perspCamera.position);
    this.activeCamera =
      initialOptions.cameraMode === 'orthographic' ? this.orthoCamera : this.perspCamera;

    // Controls
    this.controls = new OrbitControls(this.activeCamera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 1.0, 0);
    this.controls.minDistance = 0.25;
    this.controls.maxDistance = 80;
    this.controls.addEventListener('start', () => {
      this.camTransition = null;
    });
    this.controls.addEventListener('change', () => {
      this.emitCameraQuat();
      this.requestRender();
    });

    // TransformControls
    this.transformControls = new TransformControls(this.activeCamera, this.renderer.domElement);
    this.transformControls.setSize(0.75);
    this.transformControls.setSpace('local');
    this.scene.add(this.transformControls.getHelper());
    this.transformControls.addEventListener('dragging-changed', (e) => {
      const dragging = Boolean(e.value);
      this.controls.enabled = !dragging;
      if (dragging && this.transformControls.object) {
        const obj = this.transformControls.object;
        this.dragStartSnapshot = {
          id: obj.uuid,
          pos: obj.position.clone(),
          rot: obj.rotation.clone(),
          scale: obj.scale.clone(),
        };
      } else if (!dragging && this.dragStartSnapshot && this.transformControls.object) {
        const obj = this.transformControls.object;
        if (obj.uuid === this.dragStartSnapshot.id) {
          this.callbacks.onTransformCommit(
            obj.uuid,
            {
              pos: this.dragStartSnapshot.pos,
              rot: this.dragStartSnapshot.rot,
              scale: this.dragStartSnapshot.scale,
            },
            {
              pos: obj.position.clone(),
              rot: obj.rotation.clone(),
              scale: obj.scale.clone(),
            },
          );
          this.emitSelectedTransform();
          this.updateBoneMarkers();
        }
        this.dragStartSnapshot = null;
      }
      this.requestRender();
    });
    this.transformControls.addEventListener('objectChange', () => {
      this.updateBoneMarkers();
      this.selectionBoxHelper?.update();
      this.emitSelectedTransform();
      this.requestRender();
    });

    // Studio Grid & Shadow-Catcher Floor (blends seamlessly into background)
    this.gridMinor = new THREE.GridHelper(24, 48, 0x3b4252, 0x2c323e);
    this.gridMinor.position.y = 0.001;
    const minorMats = Array.isArray(this.gridMinor.material)
      ? this.gridMinor.material
      : [this.gridMinor.material];
    minorMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.35;
    });

    this.gridMajor = new THREE.GridHelper(24, 12, 0x525b6e, 0x3b4252);
    this.gridMajor.position.y = 0.002;
    const majorMats = Array.isArray(this.gridMajor.material)
      ? this.gridMajor.material
      : [this.gridMajor.material];
    majorMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.55;
    });
    this.scene.add(this.gridMinor, this.gridMajor);

    this.floorMesh = new THREE.Mesh(
      new THREE.CircleGeometry(18, 64),
      new THREE.ShadowMaterial({
        color: 0x000000,
        opacity: 0.38,
      }),
    );
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.position.y = -0.006;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    this.contactShadow = new THREE.Mesh(
      new THREE.CircleGeometry(1.75, 48),
      new THREE.MeshBasicMaterial({
        map: makeContactShadowTexture(),
        transparent: true,
        depthWrite: false,
        opacity: 0.8,
      }),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = 0.004;
    this.scene.add(this.contactShadow);

    // 3-Point Warm/Cool Studio Rig
    this.lightGroup = new THREE.Group();
    this.hemiLight = new THREE.HemisphereLight(0xd6e4ff, 0x2e2a28, 0.95);
    this.lightGroup.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1dc, 2.35);
    this.keyLight.position.set(5.5, 8.5, 5.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 26;
    const d = 4.8;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.lightGroup.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xaecbff, 0.65);
    this.fillLight.position.set(-5.0, 3.8, 3.5);
    this.lightGroup.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xdcebff, 1.05);
    this.rimLight.position.set(-2.5, 5.0, -6.0);
    this.lightGroup.add(this.rimLight);
    this.scene.add(this.lightGroup);

    this.boneMarkerGroup.renderOrder = 999;
    this.scene.add(this.boneMarkerGroup);

    // Pointer selection listeners on canvas
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.handlePointerUp);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.applyOptions(initialOptions);
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.activeCamera);
    }
    this.requestRender();
  }

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.callbacks.onContextLost(true);
  };

  private handleContextRestored = () => {
    this.callbacks.onContextLost(false);
    this.requestRender();
  };

  private handleResize() {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const orthoHeight = (this.orthoCamera.top - this.orthoCamera.bottom) / 2;
    this.orthoCamera.left = -orthoHeight * aspect;
    this.orthoCamera.right = orthoHeight * aspect;
    this.orthoCamera.updateProjectionMatrix();

    this.renderer.setSize(w, h);
    this.requestRender();
  }

  private handlePointerDown = (e: PointerEvent) => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const dx = e.clientX - this.pointerDownPos.x;
    const dy = e.clientY - this.pointerDownPos.y;
    if (Math.hypot(dx, dy) > 5) return; // drag orbit, not click
    if (!this.modelGroup) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.activeCamera);

    // Prioritize clickable bone markers when in Pose Mode or Skeleton visible
    if ((this.options.poseMode || this.options.showSkeleton) && this.boneMarkers.length > 0) {
      const boneHits = this.raycaster.intersectObjects(this.boneMarkers, false);
      if (boneHits.length > 0) {
        const boneId = boneHits[0].object.userData.boneId as string;
        if (boneId) {
          this.selectBone(boneId);
          return;
        }
      }
    }

    const meshes: THREE.Object3D[] = [];
    this.modelGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.visible) meshes.push(o);
    });
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      this.selectObject(hits[0].object.uuid);
    } else {
      this.selectObject(null);
    }
  };

  private emitCameraQuat() {
    const now = performance.now();
    if (now - this.lastQuatEmit < 40) return;
    this.lastQuatEmit = now;
    const q = this.activeCamera.quaternion;
    this.callbacks.onCameraQuaternion([q.x, q.y, q.z, q.w]);
  }

  public requestRender() {
    if (this.disposed || this.animRunning) return;
    if (this.renderBusy) {
      this.renderDirty = true;
      return;
    }
    this.renderBusy = true;
    const gen = this.renderGen;
    this.frameId = window.requestAnimationFrame(() => {
      if (this.disposed || gen !== this.renderGen) return;
      this.frameId = 0;
      this.renderDirty = false;
      this.stepCameraTransition(0.016);
      this.controls.update();
      this.updateBoneMarkers();
      this.renderer.render(this.scene, this.activeCamera);

      const finish = () => {
        if (this.disposed || gen !== this.renderGen) return;
        this.renderBusy = false;
        if (this.renderDirty || this.camTransition) {
          this.requestRender();
        }
      };
      if (this.isSoftwareGl) {
        this.afterDraw(finish, gen);
      } else {
        finish();
      }
    });
  }

  private afterDraw(cb: () => void, gen = this.renderGen) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(() => {
        if (!this.disposed && gen === this.renderGen) cb();
      }, 60);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed || gen !== this.renderGen) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(() => {
          if (!this.disposed && gen === this.renderGen) cb();
        }, 40);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private stepCameraTransition(dt: number) {
    if (!this.camTransition) return;
    const k = 1 - Math.exp(-10 * dt);
    this.activeCamera.position.lerp(this.camTransition.targetPos, k);
    this.controls.target.lerp(this.camTransition.targetLook, k);
    this.emitCameraQuat();
    if (
      this.activeCamera.position.distanceTo(this.camTransition.targetPos) < 0.01 &&
      this.controls.target.distanceTo(this.camTransition.targetLook) < 0.01
    ) {
      this.activeCamera.position.copy(this.camTransition.targetPos);
      this.controls.target.copy(this.camTransition.targetLook);
      this.camTransition = null;
    }
  }

  private startAnimLoop() {
    if (this.animRunning || this.disposed) return;
    this.animRunning = true;
    this.lastTickTime = performance.now();
    const tick = () => {
      if (this.disposed || !this.animRunning) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTickTime) / 1000));
      this.lastTickTime = now;
      if (this.mixer && this.animPlaying) {
        this.mixer.update(dt * this.animSpeed);
        if (this.activeAction) {
          this.callbacks.onAnimationTime(
            this.activeAction.time,
            this.activeAction.getClip().duration,
            this.animPlaying,
          );
        }
      }
      this.stepCameraTransition(dt);
      this.controls.update();
      this.updateBoneMarkers();
      this.selectionBoxHelper?.update();
      this.renderer.render(this.scene, this.activeCamera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = window.requestAnimationFrame(tick);
      }
    };
    this.frameId = window.requestAnimationFrame(tick);
  }

  private stopAnimLoop() {
    this.animRunning = false;
    this.renderBusy = false;
    this.renderGen++;
    if (this.frameId) {
      window.cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      this.frameId = 0;
    }
  }

  public loadModel(root: THREE.Group, animations: THREE.AnimationClip[]) {
    this.clearModel();
    this.modelGroup = root;
    this.clips = animations;
    this.scene.add(root);

    this.objectMap.clear();
    this.materialMap.clear();
    this.materialOriginalProps.clear();
    this.savedMeshMaterials.clear();
    this.boneRestPose.clear();

    const boneSet = new Set<THREE.Bone>();
    root.updateMatrixWorld(true);

    root.traverse((obj) => {
      this.objectMap.set(obj.uuid, obj);
      if ((obj as THREE.Bone).isBone) {
        boneSet.add(obj as THREE.Bone);
        this.boneRestPose.set(obj.uuid, {
          pos: obj.position.clone(),
          quat: obj.quaternion.clone(),
          scale: obj.scale.clone(),
        });
      }
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        this.savedMeshMaterials.set(mesh, mesh.material);
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((mat) => {
          if (!mat) return;
          if (!this.materialMap.has(mat.uuid)) {
            this.materialMap.set(mat.uuid, mat);
            const std = mat as THREE.MeshStandardMaterial;
            const maps: Partial<Record<TextureChannelKey, THREE.Texture | null>> = {};
            const enabledMaps = {} as Record<TextureChannelKey, boolean>;
            for (const def of CHANNEL_DEFS) {
              const t = (std as unknown as Record<string, THREE.Texture | null>)[def.key] ?? null;
              maps[def.key] = t;
              enabledMaps[def.key] = Boolean(t);
            }
            this.materialOriginalProps.set(mat.uuid, {
              wireframe: Boolean((std as THREE.MeshStandardMaterial).wireframe),
              maps,
              enabledMaps,
            });
          }
        });
      }
    });

    // Build SkeletonHelper & interactive bone joint markers
    if (boneSet.size > 0) {
      const helper = new THREE.SkeletonHelper(root);
      const hMat = helper.material as THREE.LineBasicMaterial;
      hMat.depthTest = false;
      hMat.transparent = true;
      hMat.opacity = 0.8;
      helper.renderOrder = 998;
      helper.visible = this.options.showSkeleton || this.options.poseMode;
      this.scene.add(helper);
      this.skeletonHelpers.push(helper);

      boneSet.forEach((bone) => {
        const marker = new THREE.Mesh(this.boneMarkerGeo, this.boneMarkerMat);
        marker.userData.boneId = bone.uuid;
        marker.renderOrder = 999;
        this.boneMarkerGroup.add(marker);
        this.boneMarkers.push(marker);
      });
      this.boneMarkerGroup.visible = this.options.showSkeleton || this.options.poseMode;
      this.updateBoneMarkers();
    }

    // Mixer setup
    if (animations.length > 0) {
      this.mixer = new THREE.AnimationMixer(root);
      this.activeClipIndex = 0;
      this.activeAction = this.mixer.clipAction(animations[0]);
      this.activeAction.loop = this.animLoop ? THREE.LoopRepeat : THREE.LoopOnce;
      this.activeAction.clampWhenFinished = true;
      this.callbacks.onAnimationTime(0, animations[0].duration, false);
    } else {
      this.mixer = null;
      this.activeAction = null;
      this.activeClipIndex = -1;
      this.callbacks.onAnimationTime(0, 0, false);
    }

    // Update contact shadow size to match model footprint
    _box.setFromObject(root);
    if (!_box.isEmpty()) {
      const size = _box.getSize(_vec3);
      const radius = Math.max(1.0, Math.hypot(size.x, size.z) * 0.68);
      this.contactShadow.scale.set(radius / 1.75, radius / 1.75, 1);
    }

    this.isolatedId = null;
    this.selectedId = null;
    this.selectedBoneId = null;
    this.transformControls.detach();
    this.applyShadingMode(this.options.shadingMode);
    this.fitCameraToObject(root, false);
    this.emitSceneSnapshot();
    this.callbacks.onSelectionChanged(null, null);
    this.callbacks.onBoneSelected(null);
    this.requestRender();
  }

  public clearModel() {
    this.stopAnimLoop();
    this.animPlaying = false;
    this.transformControls.detach();

    if (this.selectionBoxHelper) {
      this.scene.remove(this.selectionBoxHelper);
      this.selectionBoxHelper.dispose();
      this.selectionBoxHelper = null;
    }

    for (const h of this.skeletonHelpers) {
      this.scene.remove(h);
      h.dispose();
    }
    this.skeletonHelpers = [];

    for (const m of this.boneMarkers) {
      this.boneMarkerGroup.remove(m);
    }
    this.boneMarkers = [];

    if (this.modelGroup) {
      this.scene.remove(this.modelGroup);
      this.modelGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const mesh = o as THREE.Mesh;
          mesh.geometry?.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            if (m && m !== this.solidMaterial) m.dispose();
          });
        }
      });
      this.modelGroup = null;
    }

    this.objectMap.clear();
    this.materialMap.clear();
    this.materialOriginalProps.clear();
    this.savedMeshMaterials.clear();
    this.boneRestPose.clear();
    this.clips = [];
    this.mixer = null;
    this.activeAction = null;
    this.selectedId = null;
    this.selectedBoneId = null;
    this.emitSceneSnapshot();
    this.requestRender();
  }

  private updateBoneMarkers() {
    if (!this.boneMarkerGroup.visible || this.boneMarkers.length === 0) return;
    for (const marker of this.boneMarkers) {
      const boneId = marker.userData.boneId as string;
      const bone = this.objectMap.get(boneId);
      if (!bone) continue;
      bone.getWorldPosition(_vec3);
      marker.position.copy(_vec3);
      const isSel = boneId === this.selectedBoneId;
      marker.material = isSel ? this.boneMarkerSelectedMat : this.boneMarkerMat;
      marker.scale.setScalar(isSel ? 1.45 : 1.0);
    }
  }

  public getRootObject(): THREE.Group | null {
    return this.modelGroup;
  }

  public getSelectedObject(): THREE.Object3D | null {
    if (!this.selectedId) return null;
    return this.objectMap.get(this.selectedId) ?? null;
  }

  public getObjectById(id: string): THREE.Object3D | null {
    return this.objectMap.get(id) ?? null;
  }

  public getAnimationClips(): THREE.AnimationClip[] {
    return this.clips;
  }

  public applyOptions(next: Partial<ViewportOptions>) {
    this.options = { ...this.options, ...next };
    this.gridMajor.visible = this.options.showGrid;
    this.gridMinor.visible = this.options.showGrid;
    this.floorMesh.visible = this.options.showFloor;
    this.contactShadow.visible = this.options.showFloor || this.options.showShadows;
    this.lightGroup.visible = this.options.showLighting;
    this.renderer.toneMappingExposure = this.options.exposure;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.options.showShadows;
    this.keyLight.castShadow = !this.isSoftwareGl && this.options.showShadows;

    if (next.backgroundColor !== undefined) {
      this.defaultBg.set(this.options.backgroundColor);
    }
    const bgHex = this.options.showBackground ? this.defaultBg.getHex() : 0x101216;
    this.scene.background = new THREE.Color(bgHex);
    this.scene.fog = new THREE.Fog(bgHex, 9, 24);

    const skelVis = this.options.showSkeleton || this.options.poseMode;
    this.skeletonHelpers.forEach((h) => (h.visible = skelVis));
    this.boneMarkerGroup.visible = skelVis;

    if (next.lightingPreset !== undefined) {
      this.applyLightingPreset(next.lightingPreset);
    }
    if (next.shadingMode !== undefined) {
      this.applyShadingMode(next.shadingMode);
    }
    if (next.cameraMode !== undefined) {
      this.setCameraMode(next.cameraMode);
    }
    if (next.transformMode !== undefined || next.poseMode !== undefined) {
      this.syncTransformGizmo();
    }

    this.requestRender();
  }

  private applyLightingPreset(preset: LightingPreset) {
    if (preset === 'studio') {
      this.keyLight.color.setHex(0xfff1dc);
      this.keyLight.intensity = 2.35;
      this.fillLight.color.setHex(0xaecbff);
      this.fillLight.intensity = 0.65;
      this.rimLight.color.setHex(0xdcebff);
      this.rimLight.intensity = 1.05;
      this.hemiLight.intensity = 0.95;
    } else if (preset === 'warm') {
      this.keyLight.color.setHex(0xffc98b);
      this.keyLight.intensity = 2.6;
      this.fillLight.color.setHex(0x7aa2f7);
      this.fillLight.intensity = 0.5;
      this.rimLight.color.setHex(0xffe0b2);
      this.rimLight.intensity = 0.9;
      this.hemiLight.intensity = 0.78;
    } else if (preset === 'cool') {
      this.keyLight.color.setHex(0xd9ecff);
      this.keyLight.intensity = 2.2;
      this.fillLight.color.setHex(0x8bb8ff);
      this.fillLight.intensity = 0.85;
      this.rimLight.color.setHex(0x7dd3fc);
      this.rimLight.intensity = 1.25;
      this.hemiLight.intensity = 1.05;
    } else if (preset === 'dramatic') {
      this.keyLight.color.setHex(0xffe4c4);
      this.keyLight.intensity = 3.1;
      this.fillLight.color.setHex(0x3a4a6b);
      this.fillLight.intensity = 0.25;
      this.rimLight.color.setHex(0x60a5fa);
      this.rimLight.intensity = 1.6;
      this.hemiLight.intensity = 0.35;
    } else {
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.8;
      this.fillLight.color.setHex(0xffffff);
      this.fillLight.intensity = 1.0;
      this.rimLight.color.setHex(0xffffff);
      this.rimLight.intensity = 0.8;
      this.hemiLight.intensity = 1.1;
    }
  }

  private applyShadingMode(mode: ShadingMode) {
    if (!this.modelGroup) return;
    this.modelGroup.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const saved = this.savedMeshMaterials.get(mesh);
      if (mode === 'solid') {
        mesh.material = this.solidMaterial;
      } else if (saved) {
        mesh.material = saved;
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      mats.forEach((mat) => {
        if (!mat) return;
        const std = mat as THREE.MeshStandardMaterial;
        const orig = this.materialOriginalProps.get(mat.uuid);
        if ('wireframe' in std) {
          std.wireframe = mode === 'wireframe' ? true : Boolean(orig?.wireframe);
        }
      });
    });

    if (mode === 'material') {
      this.renderer.shadowMap.enabled = false;
      this.keyLight.castShadow = false;
    } else {
      const sh = !this.isSoftwareGl && this.options.showShadows;
      this.renderer.shadowMap.enabled = sh;
      this.keyLight.castShadow = sh;
    }
  }

  private setCameraMode(mode: CameraMode) {
    const targetCam = mode === 'orthographic' ? this.orthoCamera : this.perspCamera;
    if (this.activeCamera === targetCam) return;

    const prevPos = this.activeCamera.position.clone();
    const target = this.controls.target.clone();
    const dist = prevPos.distanceTo(target);

    if (mode === 'orthographic') {
      const halfH = Math.tan(degToRad(this.perspCamera.fov / 2)) * dist;
      const aspect = Math.max(0.2, this.container.clientWidth / Math.max(1, this.container.clientHeight));
      this.orthoCamera.top = halfH;
      this.orthoCamera.bottom = -halfH;
      this.orthoCamera.left = -halfH * aspect;
      this.orthoCamera.right = halfH * aspect;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
    }

    targetCam.position.copy(prevPos);
    targetCam.lookAt(target);
    this.activeCamera = targetCam;
    this.controls.object = targetCam;
    this.transformControls.camera = targetCam;
    this.controls.update();
    this.requestRender();
  }

  public setCameraPreset(preset: CameraViewPreset) {
    const box = this.modelGroup ? _box.setFromObject(this.modelGroup) : _box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
    const center = box.getCenter(_vec3).clone();
    const size = box.getSize(_vec3b);
    const dist = Math.max(2.6, Math.max(size.x, size.y, size.z) * 1.95);

    const offsets: Record<CameraViewPreset, THREE.Vector3> = {
      perspective: new THREE.Vector3(dist * 0.72, dist * 0.42, dist * 0.85),
      iso: new THREE.Vector3(dist * 0.65, dist * 0.65, dist * 0.65),
      front: new THREE.Vector3(0, 0, dist),
      back: new THREE.Vector3(0, 0, -dist),
      left: new THREE.Vector3(-dist, 0, 0),
      right: new THREE.Vector3(dist, 0, 0),
      top: new THREE.Vector3(0, dist, 0.001),
      bottom: new THREE.Vector3(0, -dist, 0.001),
    };

    const offset = offsets[preset] ?? offsets.perspective;
    const targetPos = center.clone().add(offset);
    if (this.isSoftwareGl) {
      this.activeCamera.position.copy(targetPos);
      this.controls.target.copy(center);
      this.controls.update();
      this.emitCameraQuat();
      this.requestRender();
    } else {
      this.camTransition = { targetPos, targetLook: center };
      this.requestRender();
    }
  }

  public focusSelected() {
    const obj =
      (this.options.poseMode && this.selectedBoneId && this.objectMap.get(this.selectedBoneId)) ||
      (this.selectedId && this.objectMap.get(this.selectedId)) ||
      this.modelGroup;
    if (!obj) return;
    this.fitCameraToObject(obj, true);
  }

  private fitCameraToObject(obj: THREE.Object3D, animate: boolean) {
    if ((obj as THREE.Bone).isBone) {
      obj.getWorldPosition(_vec3);
      const dir = this.activeCamera.position.clone().sub(this.controls.target).normalize();
      if (dir.lengthSq() < 0.001) dir.set(0.6, 0.4, 0.8).normalize();
      const targetPos = _vec3.clone().addScaledVector(dir, 1.4);
      if (animate && !this.isSoftwareGl) {
        this.camTransition = { targetPos, targetLook: _vec3.clone() };
      } else {
        this.activeCamera.position.copy(targetPos);
        this.controls.target.copy(_vec3);
        this.controls.update();
      }
      this.requestRender();
      return;
    }

    _box.setFromObject(obj);
    if (_box.isEmpty()) return;
    const center = _box.getCenter(new THREE.Vector3());
    const size = _box.getSize(new THREE.Vector3());
    if (
      !Number.isFinite(center.x) ||
      !Number.isFinite(center.y) ||
      !Number.isFinite(center.z) ||
      !Number.isFinite(size.x) ||
      !Number.isFinite(size.y) ||
      !Number.isFinite(size.z)
    ) {
      return;
    }
    const maxDim = Math.max(size.x, size.y, size.z, 0.6);
    const fov = degToRad(this.perspCamera.fov);
    const dist = (maxDim / (2 * Math.tan(fov / 2))) * 1.65;
    const dir = new THREE.Vector3(0.7, 0.36, 0.82).normalize();
    const targetPos = center.clone().addScaledVector(dir, dist);

    if (animate && !this.isSoftwareGl) {
      this.camTransition = { targetPos, targetLook: center };
    } else {
      this.activeCamera.position.copy(targetPos);
      this.controls.target.copy(center);
      this.controls.update();
      this.emitCameraQuat();
    }
    this.requestRender();
  }

  public selectObject(id: string | null) {
    this.selectedId = id;
    if (this.selectionBoxHelper) {
      this.scene.remove(this.selectionBoxHelper);
      this.selectionBoxHelper.dispose();
      this.selectionBoxHelper = null;
    }
    const obj = id ? this.objectMap.get(id) : null;
    if (obj && (obj as THREE.Bone).isBone) {
      this.selectedBoneId = obj.uuid;
      this.callbacks.onBoneSelected(obj.uuid);
    } else if (obj && (obj as THREE.Mesh).isMesh) {
      this.selectionBoxHelper = new THREE.BoxHelper(obj, 0xe67e22);
      this.scene.add(this.selectionBoxHelper);
    }
    this.syncTransformGizmo();
    this.emitSelectedTransform();
    this.requestRender();
  }

  public selectBone(boneId: string | null) {
    this.selectedBoneId = boneId;
    if (boneId) {
      this.selectedId = boneId;
    }
    this.callbacks.onBoneSelected(boneId);
    this.syncTransformGizmo();
    this.updateBoneMarkers();
    this.emitSelectedTransform();
    this.requestRender();
  }

  private syncTransformGizmo() {
    const mode = this.options.transformMode;
    if (mode === 'select') {
      this.transformControls.detach();
      return;
    }
    const targetId = this.options.poseMode ? this.selectedBoneId : this.selectedId;
    const target = targetId ? this.objectMap.get(targetId) : null;
    if (!target) {
      this.transformControls.detach();
      return;
    }
    this.transformControls.setMode(
      this.options.poseMode && mode === 'scale' ? 'rotate' : mode,
    );
    this.transformControls.attach(target);
  }

  public toggleVisibility(id: string) {
    const obj = this.objectMap.get(id);
    if (!obj) return;
    obj.visible = !obj.visible;
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public isolateObject(id: string) {
    if (!this.modelGroup) return;
    if (this.isolatedId === id) {
      this.isolatedId = null;
      this.modelGroup.traverse((o) => (o.visible = true));
    } else {
      this.isolatedId = id;
      const target = this.objectMap.get(id);
      if (!target) return;
      const keep = new Set<THREE.Object3D>();
      let cur: THREE.Object3D | null = target;
      while (cur) {
        keep.add(cur);
        cur = cur.parent;
      }
      target.traverse((c) => keep.add(c));
      this.modelGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.visible = keep.has(o);
        }
      });
    }
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public renameObject(id: string, name: string) {
    const obj = this.objectMap.get(id);
    if (!obj || !name.trim()) return;
    obj.name = name.trim();
    this.emitSceneSnapshot();
    this.emitSelectedTransform();
  }

  public setObjectTransform(
    id: string,
    patch: {
      position?: [number, number, number];
      rotationDeg?: [number, number, number];
      scale?: [number, number, number];
      castShadow?: boolean;
      receiveShadow?: boolean;
      visible?: boolean;
    },
  ) {
    const obj = this.objectMap.get(id);
    if (!obj) return;
    if (patch.position) obj.position.set(...patch.position);
    if (patch.rotationDeg) {
      obj.rotation.set(
        degToRad(patch.rotationDeg[0]),
        degToRad(patch.rotationDeg[1]),
        degToRad(patch.rotationDeg[2]),
      );
    }
    if (patch.scale) obj.scale.set(...patch.scale);
    if (patch.visible !== undefined) obj.visible = patch.visible;
    if ((obj as THREE.Mesh).isMesh) {
      if (patch.castShadow !== undefined) obj.castShadow = patch.castShadow;
      if (patch.receiveShadow !== undefined) obj.receiveShadow = patch.receiveShadow;
    }
    this.selectionBoxHelper?.update();
    this.updateBoneMarkers();
    this.emitSelectedTransform();
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public resetBonePose(boneId: string) {
    const bone = this.objectMap.get(boneId);
    const rest = this.boneRestPose.get(boneId);
    if (!bone || !rest) return;
    bone.position.copy(rest.pos);
    bone.quaternion.copy(rest.quat);
    bone.scale.copy(rest.scale);
    this.updateBoneMarkers();
    this.emitSceneSnapshot();
    this.emitSelectedTransform();
    this.requestRender();
  }

  public resetAllBones() {
    this.boneRestPose.forEach((rest, id) => {
      const bone = this.objectMap.get(id);
      if (!bone) return;
      bone.position.copy(rest.pos);
      bone.quaternion.copy(rest.quat);
      bone.scale.copy(rest.scale);
    });
    this.updateBoneMarkers();
    this.emitSceneSnapshot();
    this.emitSelectedTransform();
    this.requestRender();
  }

  public updateMaterial(
    matId: string,
    patch: Partial<{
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
    }>,
  ) {
    const mat = this.materialMap.get(matId);
    if (!mat) return;
    const std = mat as THREE.MeshStandardMaterial;
    if (patch.color !== undefined && std.color) std.color.set(patch.color);
    if (patch.emissive !== undefined && std.emissive) std.emissive.set(patch.emissive);
    if (patch.emissiveIntensity !== undefined && 'emissiveIntensity' in std) {
      std.emissiveIntensity = patch.emissiveIntensity;
    }
    if (patch.roughness !== undefined && 'roughness' in std) std.roughness = patch.roughness;
    if (patch.metalness !== undefined && 'metalness' in std) std.metalness = patch.metalness;
    if (patch.opacity !== undefined) {
      std.opacity = patch.opacity;
      std.transparent = patch.opacity < 0.99 || Boolean(patch.transparent);
    }
    if (patch.transparent !== undefined) std.transparent = patch.transparent;
    if (patch.doubleSided !== undefined) {
      std.side = patch.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    }
    if (patch.clearcoat !== undefined && (std as THREE.MeshPhysicalMaterial).isMeshPhysicalMaterial) {
      (std as THREE.MeshPhysicalMaterial).clearcoat = patch.clearcoat;
    }
    if (patch.normalScale !== undefined && std.normalScale) {
      std.normalScale.set(patch.normalScale, patch.normalScale);
    }
    if (patch.bumpScale !== undefined && 'bumpScale' in std) std.bumpScale = patch.bumpScale;
    if (patch.wireframe !== undefined && 'wireframe' in std) {
      std.wireframe = patch.wireframe;
      const orig = this.materialOriginalProps.get(matId);
      if (orig) orig.wireframe = patch.wireframe;
    }
    std.needsUpdate = true;
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public toggleMaterialTexture(matId: string, channel: TextureChannelKey, enabled: boolean) {
    const mat = this.materialMap.get(matId) as unknown as Record<string, THREE.Texture | null>;
    const orig = this.materialOriginalProps.get(matId);
    if (!mat || !orig) return;
    orig.enabledMaps[channel] = enabled;
    mat[channel] = enabled ? (orig.maps[channel] ?? null) : null;
    (mat as unknown as THREE.Material).needsUpdate = true;
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public replaceMaterialTexture(
    matId: string,
    channel: TextureChannelKey,
    texture: THREE.Texture,
  ) {
    const mat = this.materialMap.get(matId) as unknown as Record<string, THREE.Texture | null>;
    const orig = this.materialOriginalProps.get(matId);
    if (!mat || !orig) return;
    orig.maps[channel] = texture;
    orig.enabledMaps[channel] = true;
    mat[channel] = texture;
    (mat as unknown as THREE.Material).needsUpdate = true;
    this.emitSceneSnapshot();
    this.requestRender();
  }

  public selectAnimation(index: number) {
    if (!this.mixer || index < 0 || index >= this.clips.length) return;
    if (this.activeAction) {
      this.activeAction.stop();
    }
    this.activeClipIndex = index;
    const clip = this.clips[index];
    this.activeAction = this.mixer.clipAction(clip);
    this.activeAction.reset();
    this.activeAction.loop = this.animLoop ? THREE.LoopRepeat : THREE.LoopOnce;
    this.activeAction.clampWhenFinished = true;
    this.activeAction.play();
    this.callbacks.onAnimationTime(0, clip.duration, this.animPlaying);
    this.requestRender();
  }

  public setAnimationPlaying(playing: boolean) {
    if (!this.mixer || !this.activeAction) return;
    this.animPlaying = playing;
    if (playing) {
      this.activeAction.paused = false;
      this.activeAction.play();
      this.startAnimLoop();
    } else {
      this.stopAnimLoop();
      this.activeAction.paused = true;
      this.requestRender();
    }
    this.callbacks.onAnimationTime(
      this.activeAction.time,
      this.activeAction.getClip().duration,
      playing,
    );
  }

  public scrubAnimation(time: number) {
    if (!this.mixer || !this.activeAction) return;
    const dur = this.activeAction.getClip().duration;
    const clamped = THREE.MathUtils.clamp(time, 0, dur);
    this.activeAction.paused = false;
    this.activeAction.play();
    this.activeAction.time = clamped;
    this.mixer.update(0);
    this.activeAction.paused = !this.animPlaying;
    this.callbacks.onAnimationTime(clamped, dur, this.animPlaying);
    this.updateBoneMarkers();
    this.requestRender();
  }

  public setAnimationConfig(speed: number, loop: boolean) {
    this.animSpeed = speed;
    this.animLoop = loop;
    if (this.activeAction) {
      this.activeAction.loop = loop ? THREE.LoopRepeat : THREE.LoopOnce;
    }
  }

  public getUvDataForMaterial(matId: string): UvMeshExtract[] {
    if (!this.modelGroup) return [];
    const results: UvMeshExtract[] = [];
    this.modelGroup.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const mesh = o as THREE.Mesh;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!mats.some((m) => m && m.uuid === matId)) return;
      const geom = mesh.geometry;
      if (!geom) return;
      const uvData: Record<string, Float32Array> = {};
      const channels: string[] = [];
      for (const attrName of Object.keys(geom.attributes)) {
        if (attrName === 'uv' || /^uv\d+$/.test(attrName)) {
          const attr = geom.attributes[attrName] as THREE.BufferAttribute;
          channels.push(attrName);
          uvData[attrName] = new Float32Array(attr.array as Float32Array);
        }
      }
      if (channels.length > 0) {
        results.push({
          meshId: mesh.uuid,
          meshName: mesh.name || 'Mesh',
          channels,
          uvData,
          indices: geom.index
            ? (geom.index.array as Uint16Array | Uint32Array)
            : null,
        });
      }
    });
    return results;
  }

  public applyRawTransform(
    id: string,
    snap: { pos: THREE.Vector3; rot: THREE.Euler; scale: THREE.Vector3 },
  ) {
    const obj = this.objectMap.get(id);
    if (!obj) return;
    obj.position.copy(snap.pos);
    obj.rotation.copy(snap.rot);
    obj.scale.copy(snap.scale);
    this.selectionBoxHelper?.update();
    this.updateBoneMarkers();
    this.emitSelectedTransform();
    this.emitSceneSnapshot();
    this.requestRender();
  }

  private emitSelectedTransform() {
    if (!this.selectedId) {
      this.callbacks.onSelectionChanged(null, null);
      return;
    }
    const obj = this.objectMap.get(this.selectedId);
    if (!obj) {
      this.callbacks.onSelectionChanged(null, null);
      return;
    }
    const kind = this.classifyNode(obj);
    let vertices = 0;
    let triangles = 0;
    let uvChannels: string[] = [];
    let materialIds: string[] = [];
    const dims: [number, number, number] = [0, 0, 0];

    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry?.attributes.position;
      if (pos) vertices = pos.count;
      if (mesh.geometry?.index) triangles = Math.floor(mesh.geometry.index.count / 3);
      else if (pos) triangles = Math.floor(pos.count / 3);
      uvChannels = Object.keys(mesh.geometry?.attributes ?? {}).filter(
        (k) => k === 'uv' || /^uv\d+$/.test(k),
      );
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      materialIds = mats.filter(Boolean).map((m) => m.uuid);
      _box.setFromObject(mesh);
      const s = _box.getSize(_vec3);
      dims[0] = roundNum(s.x, 3);
      dims[1] = roundNum(s.y, 3);
      dims[2] = roundNum(s.z, 3);
    }

    this.callbacks.onSelectionChanged(obj.uuid, {
      id: obj.uuid,
      name: obj.name || kind,
      kind,
      position: [roundNum(obj.position.x, 3), roundNum(obj.position.y, 3), roundNum(obj.position.z, 3)],
      rotationDeg: [
        roundNum(radToDeg(obj.rotation.x), 1),
        roundNum(radToDeg(obj.rotation.y), 1),
        roundNum(radToDeg(obj.rotation.z), 1),
      ],
      scale: [roundNum(obj.scale.x, 3), roundNum(obj.scale.y, 3), roundNum(obj.scale.z, 3)],
      dimensions: dims,
      visible: obj.visible,
      castShadow: Boolean(obj.castShadow),
      receiveShadow: Boolean(obj.receiveShadow),
      vertices,
      triangles,
      uvChannels,
      materialIds,
    });
  }

  private classifyNode(obj: THREE.Object3D): SceneNodeKind {
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh) return 'skinnedMesh';
    if ((obj as THREE.Mesh).isMesh) return 'mesh';
    if ((obj as THREE.Bone).isBone) return 'bone';
    if (obj.userData?.isArmature) return 'armature';
    if ((obj as THREE.Camera).isCamera) return 'camera';
    if ((obj as THREE.Light).isLight) return 'light';
    return 'group';
  }

  public emitSceneSnapshot() {
    const nodes: SceneNodeInfo[] = [];
    const armatures: ArmatureInfo[] = [];
    const bones: BoneInfo[] = [];
    const uvChannelSet = new Set<string>();
    const matAssigned = new Map<string, string[]>();
    const textureSet = new Set<THREE.Texture>();

    let totalVerts = 0;
    let totalEdges = 0;
    let totalTris = 0;
    let meshCount = 0;

    if (this.modelGroup) {
      const visit = (obj: THREE.Object3D, parentId: string | null, boneDepth: number) => {
        const kind = this.classifyNode(obj);
        const childIds = obj.children.map((c) => c.uuid);
        let vertexCount: number | undefined;
        let triangleCount: number | undefined;
        let materialCount: number | undefined;
        let uvChannels: string[] | undefined;

        if ((obj as THREE.Mesh).isMesh) {
          meshCount++;
          const mesh = obj as THREE.Mesh;
          const geom = mesh.geometry;
          const pos = geom?.attributes.position;
          if (pos) {
            vertexCount = pos.count;
            totalVerts += pos.count;
            const tris = geom.index ? Math.floor(geom.index.count / 3) : Math.floor(pos.count / 3);
            triangleCount = tris;
            totalTris += tris;
            totalEdges += estimateUniqueEdges(
              pos.array,
              geom.index ? geom.index.array : null,
              pos.count,
              tris,
            );
          }
          uvChannels = Object.keys(geom?.attributes ?? {}).filter(
            (k) => k === 'uv' || /^uv\d+$/.test(k),
          );
          uvChannels.forEach((u) => uvChannelSet.add(u));

          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          materialCount = mats.length;
          mats.forEach((m) => {
            if (!m) return;
            const list = matAssigned.get(m.uuid) ?? [];
            list.push(mesh.name || 'Mesh');
            matAssigned.set(m.uuid, list);
          });
        }

        if (kind === 'bone') {
          const rest = this.boneRestPose.get(obj.uuid);
          const restEuler = rest
            ? new THREE.Euler().setFromQuaternion(rest.quat)
            : new THREE.Euler();
          bones.push({
            id: obj.uuid,
            name: obj.name || 'Bone',
            parentId:
              obj.parent && (obj.parent as THREE.Bone).isBone ? obj.parent.uuid : null,
            children: obj.children.filter((c) => (c as THREE.Bone).isBone).map((c) => c.uuid),
            position: [roundNum(obj.position.x, 3), roundNum(obj.position.y, 3), roundNum(obj.position.z, 3)],
            rotationDeg: [
              roundNum(radToDeg(obj.rotation.x), 1),
              roundNum(radToDeg(obj.rotation.y), 1),
              roundNum(radToDeg(obj.rotation.z), 1),
            ],
            scale: [roundNum(obj.scale.x, 3), roundNum(obj.scale.y, 3), roundNum(obj.scale.z, 3)],
            restRotationDeg: [
              roundNum(radToDeg(restEuler.x), 1),
              roundNum(radToDeg(restEuler.y), 1),
              roundNum(radToDeg(restEuler.z), 1),
            ],
            restPosition: rest
              ? [roundNum(rest.pos.x, 3), roundNum(rest.pos.y, 3), roundNum(rest.pos.z, 3)]
              : [0, 0, 0],
            depth: boneDepth,
          });
        }

        if (kind === 'armature') {
          const bIds: string[] = [];
          obj.traverse((c) => {
            if ((c as THREE.Bone).isBone) bIds.push(c.uuid);
          });
          armatures.push({
            id: obj.uuid,
            name: obj.name || 'Armature',
            boneIds: bIds,
            skinnedMeshNames: [],
          });
        }

        nodes.push({
          id: obj.uuid,
          name: obj.name || kind,
          kind,
          parentId,
          visible: obj.visible,
          children: childIds,
          materialCount,
          vertexCount,
          triangleCount,
          hasSkeleton: (obj as THREE.SkinnedMesh).isSkinnedMesh,
          uvChannels,
        });

        const nextDepth = kind === 'bone' ? boneDepth + 1 : boneDepth;
        for (const child of obj.children) {
          visit(child, obj.uuid, nextDepth);
        }
      };
      visit(this.modelGroup, null, 0);

      // Attach any orphan skeleton armature if imported GLB/FBX lacks explicit isArmature marker
      if (armatures.length === 0 && bones.length > 0) {
        armatures.push({
          id: bones[0].id,
          name: 'Imported_Armature',
          boneIds: bones.map((b) => b.id),
          skinnedMeshNames: nodes.filter((n) => n.kind === 'skinnedMesh').map((n) => n.name),
        });
      }
    }

    const materials: MaterialSlotInfo[] = [];
    this.materialMap.forEach((mat, id) => {
      const std = mat as THREE.MeshStandardMaterial;
      const orig = this.materialOriginalProps.get(id);
      const textures: TextureSlotInfo[] = CHANNEL_DEFS.map((def) => {
        const tex = orig?.maps[def.key] ?? null;
        if (tex) textureSet.add(tex);
        const img = tex?.image as HTMLImageElement | HTMLCanvasElement | undefined;
        const w = (img as HTMLImageElement)?.naturalWidth || img?.width || 0;
        const h = (img as HTMLImageElement)?.naturalHeight || img?.height || 0;
        let previewUrl: string | null = null;
        if (tex) {
          if (this.previewCache.has(tex)) {
            previewUrl = this.previewCache.get(tex) ?? null;
          } else {
            previewUrl = makeTexturePreviewUrl(tex);
            this.previewCache.set(tex, previewUrl);
          }
        }
        return {
          channel: def.key,
          label: def.label,
          assigned: Boolean(tex),
          enabled: orig ? orig.enabledMaps[def.key] : Boolean(tex),
          name: tex?.name || `${def.label} Map`,
          width: w,
          height: h,
          colorSpace: def.isColor ? 'sRGB' : 'Linear',
          format: (tex as THREE.CanvasTexture | null)?.isCanvasTexture ? 'Procedural PNG' : 'Image Texture',
          source: tex ? ((tex as THREE.CanvasTexture).isCanvasTexture ? 'procedural' : 'embedded') : 'missing',
          previewUrl,
        };
      });

      materials.push({
        id,
        name: mat.name || 'Material',
        type: mat.type.replace('Material', ''),
        color: std.color ? `#${std.color.getHexString()}` : '#b8bec8',
        emissive: std.emissive ? `#${std.emissive.getHexString()}` : '#000000',
        emissiveIntensity: std.emissiveIntensity ?? 0,
        roughness: roundNum(std.roughness ?? 0.5, 2),
        metalness: roundNum(std.metalness ?? 0, 2),
        opacity: roundNum(std.opacity ?? 1, 2),
        transparent: Boolean(std.transparent),
        doubleSided: std.side === THREE.DoubleSide,
        clearcoat: (std as THREE.MeshPhysicalMaterial).clearcoat ?? 0,
        normalScale: roundNum(std.normalScale?.x ?? 1, 2),
        bumpScale: roundNum(std.bumpScale ?? 0, 2),
        wireframe: Boolean(orig?.wireframe),
        assignedMeshes: matAssigned.get(id) ?? [],
        textures,
      });
    });

    const animations: AnimationClipInfo[] = this.clips.map((c, index) => ({
      index,
      name: c.name || `Animation_${index + 1}`,
      duration: roundNum(c.duration, 2),
      trackCount: c.tracks.length,
    }));

    this.callbacks.onSceneChanged({
      nodes,
      materials,
      armatures,
      bones,
      animations,
      stats: {
        vertices: totalVerts,
        edges: totalEdges,
        faces: totalTris,
        triangles: totalTris,
        objects: nodes.length,
        meshes: meshCount,
        materials: materials.length,
        textures: textureSet.size,
        bones: bones.length,
        armatures: armatures.length,
        animations: animations.length,
        uvChannels: Array.from(uvChannelSet),
      },
    });
  }

  public getCameraQuaternion(): [number, number, number, number] {
    _quat.copy(this.activeCamera.quaternion);
    return [_quat.x, _quat.y, _quat.z, _quat.w];
  }

  public dispose() {
    this.disposed = true;
    this.stopAnimLoop();
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    this.clearModel();
    this.controls.dispose();
    this.transformControls.dispose();
    this.envMap.dispose();
    this.solidMaterial.dispose();
    this.boneMarkerGeo.dispose();
    this.boneMarkerMat.dispose();
    this.boneMarkerSelectedMat.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
