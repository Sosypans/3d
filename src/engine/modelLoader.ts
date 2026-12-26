import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import {
  parseBlendFile,
  type ExtractedBlendImage,
  type ExtractedBlendObject,
  type ParsedBlendFile,
} from '../core/blendParser';
import { extractBasename, getFileExtension, matchTextureFile } from '../core/uvMath';
import type { BlendCompatibilityReport } from '../types/scene';

export interface LoadedModelResult {
  name: string;
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  report: BlendCompatibilityReport;
  externalTextureMap: Map<string, string>;
}

export interface ImportModelOptions {
  /** Pass true when `/api/pipeline/status` confirms headless Blender is installed on the host. */
  blenderInstalled?: boolean;
}

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tga', 'tif', 'tiff']);

// Similarity transform matrix converting Blender Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
const BLENDER_TO_THREE = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 0, 1, 0,
  0, -1, 0, 0,
  0, 0, 0, 1,
);
const THREE_TO_BLENDER = BLENDER_TO_THREE.clone().invert();

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function loadTextureFromFile(file: File, isColor: boolean): Promise<THREE.Texture> {
  const ext = getFileExtension(file.name);
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const onLoad = (tex: THREE.Texture) => {
      tex.name = file.name;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      resolve(tex);
    };
    const onErr = (err: unknown) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    if (ext === 'tga') {
      new TGALoader().load(url, onLoad, undefined, onErr);
    } else {
      new THREE.TextureLoader().load(url, onLoad, undefined, onErr);
    }
  });
}

function loadTextureFromUrlAsync(
  url: string,
  name: string,
  isColor: boolean,
  extHint: string,
): Promise<THREE.Texture | null> {
  const applySettings = (tex: THREE.Texture) => {
    tex.name = name;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.flipY = true;
    tex.anisotropy = 4;
  };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: THREE.Texture | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    // Never stall scene loading if an embedded or external image fails to decode
    const timer = setTimeout(() => finish(null), 4000);
    const onLoad = (loaded: THREE.Texture) => {
      clearTimeout(timer);
      const img = loaded.image as { width?: number; height?: number } | undefined;
      if (!img || (img.width === 0 && img.height === 0)) {
        loaded.dispose();
        finish(null);
        return;
      }
      applySettings(loaded);
      loaded.needsUpdate = true;
      finish(loaded);
    };
    const onError = () => {
      clearTimeout(timer);
      finish(null);
    };

    if (extHint === 'tga') {
      new TGALoader().load(url, onLoad, undefined, onError);
    } else {
      new THREE.TextureLoader().load(url, onLoad, undefined, onError);
    }
  });
}

function blenderEulerOrder(rotMode: number): THREE.EulerOrder {
  switch (rotMode) {
    case 2:
      return 'XZY';
    case 3:
      return 'YXZ';
    case 4:
      return 'YZX';
    case 5:
      return 'ZXY';
    case 6:
      return 'ZYX';
    default:
      return 'XYZ';
  }
}

function computeObjectWorldMatrixYUp(ob: ExtractedBlendObject): THREE.Matrix4 {
  const blenderMat = new THREE.Matrix4();
  if (ob.worldMatrix && ob.worldMatrix.length === 16) {
    blenderMat.fromArray(ob.worldMatrix);
  } else {
    const pos = new THREE.Vector3(ob.location[0], ob.location[1], ob.location[2]);
    let quat: THREE.Quaternion;
    if (ob.rotMode === 0) {
      // Blender stores quaternions as [w, x, y, z]
      quat = new THREE.Quaternion(ob.quat[1], ob.quat[2], ob.quat[3], ob.quat[0]);
      if (quat.lengthSq() > 1e-12) quat.normalize();
      else quat.identity();
    } else {
      quat = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(ob.rotation[0], ob.rotation[1], ob.rotation[2], blenderEulerOrder(ob.rotMode)),
      );
    }
    const scale = new THREE.Vector3(ob.scale[0], ob.scale[1], ob.scale[2]);
    blenderMat.compose(pos, quat, scale);
  }
  return new THREE.Matrix4()
    .multiplyMatrices(BLENDER_TO_THREE, blenderMat)
    .multiply(THREE_TO_BLENDER);
}

function buildBlendImageLookup(
  images: ExtractedBlendImage[],
  externalTextureMap: Map<string, string>,
  availNames: string[],
): (refName: string | undefined, isColor: boolean) => Promise<THREE.Texture | null> {
  const imageByName = new Map<string, ExtractedBlendImage>();
  const imageByLower = new Map<string, ExtractedBlendImage>();
  const imageByBase = new Map<string, ExtractedBlendImage>();

  for (const img of images) {
    imageByName.set(img.name, img);
    imageByLower.set(img.name.toLowerCase(), img);
    const base = extractBasename(img.filepath || img.name).toLowerCase();
    if (base) imageByBase.set(base, img);
  }

  const textureCache = new Map<string, Promise<THREE.Texture | null>>();
  const objectUrlCache = new Map<string, string>();

  return (refName: string | undefined, isColor: boolean): Promise<THREE.Texture | null> => {
    if (!refName) return Promise.resolve(null);
    const cacheKey = `${refName.toLowerCase()}::${isColor ? 'srgb' : 'lin'}`;
    const cached = textureCache.get(cacheKey);
    if (cached) return cached;

    const lower = refName.toLowerCase();
    const base = extractBasename(refName).toLowerCase();
    const img = imageByName.get(refName) ?? imageByLower.get(lower) ?? imageByBase.get(base);

    let promise: Promise<THREE.Texture | null> | null = null;

    // 1. Packed image bytes embedded directly inside the .blend file (zero-copy Uint8Array -> Blob)
    if (img && img.packed && img.data && img.data.byteLength > 0) {
      let url = objectUrlCache.get(img.name);
      if (!url) {
        const mime = img.mimeType || 'image/png';
        const copy = new Uint8Array(img.data.byteLength);
        copy.set(img.data);
        url = URL.createObjectURL(new Blob([copy], { type: mime }));
        objectUrlCache.set(img.name, url);
      }
      const extHint = getFileExtension(img.filepath || img.name) || img.mimeType.split('/')[1] || '';
      promise = loadTextureFromUrlAsync(url, img.name, isColor, extHint);
    } else if (img && img.packed && img.base64) {
      // 2. Fallback: base64 payload (only if serialized from an external source)
      const mime = img.mimeType || 'image/png';
      const url = `data:${mime};base64,${img.base64}`;
      const extHint = getFileExtension(img.filepath || img.name);
      promise = loadTextureFromUrlAsync(url, img.name, isColor, extHint);
    } else {
      // 3. External linked texture matched against files uploaded in the same batch
      const candidatePath = img?.filepath || refName;
      const matched = matchTextureFile(candidatePath, availNames) ?? matchTextureFile(refName, availNames);
      if (matched) {
        const url = externalTextureMap.get(matched.toLowerCase());
        if (url) {
          promise = loadTextureFromUrlAsync(url, matched, isColor, getFileExtension(matched));
        }
      }
    }

    const result = promise ?? Promise.resolve(null);
    textureCache.set(cacheKey, result);
    return result;
  };
}

async function buildGroupFromParsedBlend(
  parsed: ParsedBlendFile,
  filename: string,
  externalTextureMap: Map<string, string>,
  availNames: string[],
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = filename.replace(/\.blend$/i, '') || 'Blender_Scene';

  const resolveTexture = buildBlendImageLookup(parsed.images, externalTextureMap, availNames);

  // Build PBR materials in parallel, preserving linear RGB, Bump vs Normal maps, RGBA alpha, and physical properties
  const matMap = new Map<string, THREE.MeshStandardMaterial>();
  const builtMaterials = await Promise.all(
    parsed.materials.map(async (m, idx) => {
      const usesRgbaAlpha =
        Boolean(m.textures.alphaFromRgba) ||
        Boolean(m.textures.alpha && m.textures.baseColor && m.textures.alpha === m.textures.baseColor);

      const [mapTex, normalTex, bumpTex, roughnessTex, metalnessTex, emissiveTex, alphaTex] =
        await Promise.all([
          resolveTexture(m.textures.baseColor, true),
          resolveTexture(m.textures.normal, false),
          resolveTexture(m.textures.bump, false),
          resolveTexture(m.textures.roughness, false),
          resolveTexture(m.textures.metallic, false),
          resolveTexture(m.textures.emissive, true),
          usesRgbaAlpha ? Promise.resolve(null) : resolveTexture(m.textures.alpha, false),
        ]);

      const baseColor = new THREE.Color().setRGB(
        m.color[0],
        m.color[1],
        m.color[2],
        THREE.LinearSRGBColorSpace,
      );
      const emissiveColor = new THREE.Color().setRGB(
        m.emissive[0],
        m.emissive[1],
        m.emissive[2],
        THREE.LinearSRGBColorSpace,
      );

      const isTransparent =
        m.alpha < 0.99 ||
        Boolean(alphaTex) ||
        usesRgbaAlpha;

      const commonParams: THREE.MeshStandardMaterialParameters = {
        name: m.name || `Material_${idx}`,
        color: mapTex ? new THREE.Color(0xffffff) : baseColor,
        map: mapTex,
        normalMap: normalTex,
        bumpMap: bumpTex,
        bumpScale: bumpTex ? 0.04 : 0,
        roughnessMap: roughnessTex,
        metalnessMap: metalnessTex,
        emissive: emissiveTex ? new THREE.Color(0xffffff) : emissiveColor,
        emissiveMap: emissiveTex,
        emissiveIntensity: m.emissiveIntensity,
        alphaMap: usesRgbaAlpha ? null : alphaTex,
        alphaTest: m.alphaCutoff > 0 && isTransparent ? m.alphaCutoff : 0,
        roughness: roughnessTex ? 1.0 : m.roughness,
        metalness: metalnessTex ? 1.0 : m.metallic,
        opacity: m.alpha,
        transparent: isTransparent && !(m.alphaCutoff > 0 && !alphaTex && m.alpha >= 0.99),
        side: THREE.DoubleSide,
      };

      const needsPhysical = m.clearcoat > 0.001 || m.transmission > 0.001;
      const mat: THREE.MeshStandardMaterial = needsPhysical
        ? new THREE.MeshPhysicalMaterial({
            ...commonParams,
            clearcoat: m.clearcoat,
            transmission: m.transmission,
            ior: m.ior || 1.45,
          })
        : new THREE.MeshStandardMaterial(commonParams);

      return { name: m.name, mat };
    }),
  );
  for (const { name, mat } of builtMaterials) {
    matMap.set(name, mat);
  }

  const defaultMat = new THREE.MeshStandardMaterial({
    name: 'Blender_Default_Material',
    color: 0xa0a8b8,
    roughness: 0.55,
    metalness: 0.15,
    side: THREE.DoubleSide,
  });

  // Build shared BufferGeometry cache keyed by mesh name for zero-copy instancing
  const geometryCache = new Map<
    string,
    {
      geometry: THREE.BufferGeometry;
      materials: THREE.Material | THREE.Material[];
      materialNames: Array<string | null>;
      hasVertexColors: boolean;
      slotCount: number;
      hasMultiGroup: boolean;
    }
  >();

  const vertexColorMatCache = new Map<THREE.Material, THREE.Material>();
  const getMaterialWithVertexColors = (base: THREE.Material, enabled: boolean): THREE.Material => {
    if (!enabled) return base;
    const cached = vertexColorMatCache.get(base);
    if (cached) return cached;
    const cloned = base.clone();
    if ((cloned as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      (cloned as THREE.MeshStandardMaterial).vertexColors = true;
    }
    vertexColorMatCache.set(base, cloned);
    return cloned;
  };

  for (const meshData of parsed.meshes) {
    if (meshData.positions.length < 9 || meshData.triangleCount < 1) continue;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(meshData.positions, 3));

    if (meshData.indices && meshData.indices.length >= 3) {
      geom.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
    }

    if (meshData.normals && meshData.normals.length === meshData.positions.length) {
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(meshData.normals, 3));
    } else {
      geom.computeVertexNormals();
    }

    const hasVertexColors = Boolean(meshData.colors && meshData.colors.length === meshData.positions.length);
    if (hasVertexColors && meshData.colors) {
      geom.setAttribute('color', new THREE.Float32BufferAttribute(meshData.colors, 3));
    }

    meshData.uvChannels.forEach((uvCh, idx) => {
      if (uvCh.data.length >= meshData.vertexCount * 2) {
        const attrName = idx === 0 ? 'uv' : `uv${idx}`;
        geom.setAttribute(attrName, new THREE.Float32BufferAttribute(uvCh.data, 2));
      }
    });

    const slotCount = Math.max(meshData.materialNames.length, 1);
    const hasMultiGroup = (meshData.groups.length > 1 || slotCount > 1) && meshData.groups.length > 0;
    let assignedMaterials: THREE.Material | THREE.Material[] = defaultMat;

    if (hasMultiGroup) {
      const matArray: THREE.Material[] = [];
      for (let i = 0; i < slotCount; i++) {
        const slotName = meshData.materialNames[i];
        const base = (slotName ? matMap.get(slotName) : null) ?? defaultMat;
        matArray.push(getMaterialWithVertexColors(base, hasVertexColors));
      }
      geom.clearGroups();
      for (const g of meshData.groups) {
        const safeIdx = Math.min(Math.max(g.materialIndex, 0), matArray.length - 1);
        geom.addGroup(g.start, g.count, safeIdx);
      }
      assignedMaterials = matArray;
    } else {
      const firstMatName = meshData.materialNames.find((n) => Boolean(n));
      const base = firstMatName ? (matMap.get(firstMatName) ?? defaultMat) : defaultMat;
      assignedMaterials = getMaterialWithVertexColors(base, hasVertexColors);
    }

    geometryCache.set(meshData.name, {
      geometry: geom,
      materials: assignedMaterials,
      materialNames: meshData.materialNames,
      hasVertexColors,
      slotCount,
      hasMultiGroup,
    });
  }

  const armatureMap = new Map(parsed.armatures.map((a) => [a.name, a]));
  const lightMap = new Map(parsed.lights.map((l) => [l.name, l]));
  const cameraMap = new Map(parsed.cameras.map((c) => [c.name, c]));

  const createdNodes = new Map<string, THREE.Object3D>();
  const worldMatrices = new Map<string, THREE.Matrix4>();
  const instancedMeshNames = new Set<string>();
  let createdMeshes = 0;

  // Create Three.js nodes for every Object datablock in the .blend scene
  for (const ob of parsed.objects) {
    let node: THREE.Object3D;

    if (ob.meshName && geometryCache.has(ob.meshName)) {
      const entry = geometryCache.get(ob.meshName)!;
      let resolvedMats = entry.materials;

      // Apply per-object material slot overrides (Object.mat + Object.matbits[i] === 1)
      if (ob.materialOverrides && ob.materialBits && ob.materialBits.some((bit) => bit === 1)) {
        const count = Math.max(entry.slotCount, ob.materialOverrides.length);
        if (entry.hasMultiGroup) {
          const matArray: THREE.Material[] = [];
          for (let i = 0; i < count; i++) {
            const useObj = ob.materialBits[i] === 1;
            const slotName = useObj ? ob.materialOverrides[i] : entry.materialNames[i];
            const base = (slotName ? matMap.get(slotName) : null) ?? defaultMat;
            matArray.push(getMaterialWithVertexColors(base, entry.hasVertexColors));
          }
          resolvedMats = matArray;
        } else if (ob.materialBits[0] === 1 && ob.materialOverrides[0]) {
          const base = matMap.get(ob.materialOverrides[0]) ?? defaultMat;
          resolvedMats = getMaterialWithVertexColors(base, entry.hasVertexColors);
        }
      }

      const mesh = new THREE.Mesh(entry.geometry, resolvedMats);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      node = mesh;
      instancedMeshNames.add(ob.meshName);
      createdMeshes++;
    } else if (ob.armatureName && armatureMap.has(ob.armatureName)) {
      const armData = armatureMap.get(ob.armatureName)!;
      const armGroup = new THREE.Group();
      armGroup.userData.isArmature = true;

      const boneNodes = new Map<string, THREE.Bone>();
      for (const b of armData.bones) {
        const bone = new THREE.Bone();
        bone.name = b.name;
        boneNodes.set(b.name, bone);
      }
      for (const b of armData.bones) {
        const bone = boneNodes.get(b.name)!;
        if (b.parentName && boneNodes.has(b.parentName)) {
          const parentData = armData.bones.find((pb) => pb.name === b.parentName);
          if (parentData) {
            bone.position.set(
              b.head[0] - parentData.head[0],
              b.head[1] - parentData.head[1],
              b.head[2] - parentData.head[2],
            );
          } else {
            bone.position.set(b.head[0], b.head[1], b.head[2]);
          }
          boneNodes.get(b.parentName)!.add(bone);
        } else {
          bone.position.set(b.head[0], b.head[1], b.head[2]);
          armGroup.add(bone);
        }
      }
      node = armGroup;
    } else if (ob.lightName && lightMap.has(ob.lightName)) {
      const l = lightMap.get(ob.lightName)!;
      const col = new THREE.Color().setRGB(
        l.color[0],
        l.color[1],
        l.color[2],
        THREE.LinearSRGBColorSpace,
      );
      const intensity = Math.max(0.1, Math.min(l.energy / 100, 12));
      if (l.type === 'directional') {
        node = new THREE.DirectionalLight(col, intensity);
      } else if (l.type === 'spot') {
        node = new THREE.SpotLight(col, intensity);
      } else {
        node = new THREE.PointLight(col, intensity);
      }
    } else if (ob.cameraName && cameraMap.has(ob.cameraName)) {
      const c = cameraMap.get(ob.cameraName)!;
      const fovDeg =
        c.lens > 0
          ? THREE.MathUtils.radToDeg(2 * Math.atan(c.sensorWidth / (2 * c.lens)))
          : 50;
      node = new THREE.PerspectiveCamera(
        Math.min(120, Math.max(10, fovDeg)),
        16 / 9,
        Math.max(0.01, c.clipStart),
        Math.max(10, c.clipEnd),
      );
    } else {
      node = new THREE.Group();
    }

    node.name = ob.name;
    createdNodes.set(ob.name, node);
    worldMatrices.set(ob.name, computeObjectWorldMatrixYUp(ob));
  }

  // Wire parent-child hierarchy using local transform = inv(parentWorld) * childWorld
  const parentInv = new THREE.Matrix4();
  const localMat = new THREE.Matrix4();
  for (const ob of parsed.objects) {
    const node = createdNodes.get(ob.name);
    const wMat = worldMatrices.get(ob.name);
    if (!node || !wMat) continue;

    const parentNode = ob.parentName ? createdNodes.get(ob.parentName) : null;
    const parentWMat = ob.parentName ? worldMatrices.get(ob.parentName) : null;

    if (parentNode && parentWMat && parentNode !== node) {
      parentInv.copy(parentWMat).invert();
      localMat.multiplyMatrices(parentInv, wMat);
      localMat.decompose(node.position, node.quaternion, node.scale);
      parentNode.add(node);
    } else {
      wMat.decompose(node.position, node.quaternion, node.scale);
      group.add(node);
    }
  }

  // Expand Collection Instances (Empty objects with instance_collection / dup_group)
  if (parsed.collections && parsed.collections.length > 0) {
    const colMap = new Map(parsed.collections.map((c) => [c.name, c]));
    const collectMembers = (colName: string, visited = new Set<string>()): string[] => {
      if (visited.has(colName)) return [];
      visited.add(colName);
      const col = colMap.get(colName);
      if (!col) return [];
      const names = [...col.objectNames];
      for (const childCol of col.childCollectionNames) {
        names.push(...collectMembers(childCol, visited));
      }
      return names;
    };

    for (const ob of parsed.objects) {
      if (!ob.instanceCollectionName || !colMap.has(ob.instanceCollectionName)) continue;
      const targetEmpty = createdNodes.get(ob.name);
      if (!targetEmpty) continue;
      const members = collectMembers(ob.instanceCollectionName);
      for (const mName of members) {
        if (mName === ob.name) continue;
        const srcNode = createdNodes.get(mName);
        if (!srcNode) continue;
        const clone = srcNode.clone(true);
        clone.name = `${ob.name}_${mName}`;
        targetEmpty.add(clone);
      }
    }
  }

  // Attach any decoded mesh datablocks that had no referencing OB block
  for (const [meshName, entry] of geometryCache.entries()) {
    if (instancedMeshNames.has(meshName)) continue;
    const mesh = new THREE.Mesh(entry.geometry, entry.materials);
    mesh.name = meshName;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    createdMeshes++;
  }

  // If the .blend file had no extractable geometry at all (e.g. Geometry Nodes / modifiers / empty scene),
  // show clean material-preview spheres so users can still inspect extracted materials & textures.
  if (createdMeshes === 0 && parsed.materials.length > 0) {
    const mats = parsed.materials.slice(0, 8);
    mats.forEach((m, idx) => {
      const x = (idx - (mats.length - 1) / 2) * 1.45;
      const mat = matMap.get(m.name) ?? defaultMat;
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.52, 32, 24), mat);
      sphere.name = `MaterialPreview_${m.name}`;
      sphere.position.set(x, 0.52, 0);
      sphere.castShadow = true;
      sphere.receiveShadow = true;
      group.add(sphere);
    });
  }

  return group;
}

function normalizeAndGround(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return;
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  if (maxDim > 0 && (maxDim > 25 || maxDim < 0.08)) {
    const scale = 3.2 / maxDim;
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    box.getCenter(center);
  }
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= box.min.y;
}

function enforcePbrDefaults(root: THREE.Object3D) {
  const tangentComputed = new Set<THREE.BufferGeometry>();
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    mats.forEach((mat) => {
      const std = mat as THREE.MeshStandardMaterial;
      if (!std || !std.isMeshStandardMaterial) return;
      if (std.map) {
        std.map.colorSpace = THREE.SRGBColorSpace;
        std.map.anisotropy = 4;
      }
      if (std.emissiveMap) {
        std.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      }
      if (std.normalMap) {
        std.normalMap.colorSpace = THREE.NoColorSpace;
        const posCount = mesh.geometry?.attributes.position?.count ?? 0;
        if (
          mesh.geometry &&
          !tangentComputed.has(mesh.geometry) &&
          posCount <= 50_000 &&
          mesh.geometry.attributes.uv &&
          mesh.geometry.attributes.normal
        ) {
          tangentComputed.add(mesh.geometry);
          try {
            mesh.geometry.computeTangents();
          } catch {
            // non-indexed or degenerate UVs safely ignored
          }
        }
      }
      if (std.bumpMap) std.bumpMap.colorSpace = THREE.NoColorSpace;
      if (std.roughnessMap) std.roughnessMap.colorSpace = THREE.NoColorSpace;
      if (std.metalnessMap) std.metalnessMap.colorSpace = THREE.NoColorSpace;
      if (std.aoMap) {
        std.aoMap.colorSpace = THREE.NoColorSpace;
        if (mesh.geometry && mesh.geometry.attributes.uv && !mesh.geometry.attributes.uv1) {
          mesh.geometry.setAttribute('uv1', mesh.geometry.attributes.uv);
        }
      }
    });
  });
}

function reportFromParsedBlend(
  filename: string,
  parsed: ParsedBlendFile,
  availNames: string[],
): BlendCompatibilityReport {
  return {
    filename,
    sourceFormat: 'blend',
    pipelineUsed: 'binary-sdna-parser',
    blenderVersion: parsed.header.versionFormatted,
    pointerSize: parsed.header.pointerSize,
    endianness: parsed.header.endianness,
    compression: parsed.header.compression,
    sdnaStructCount: parsed.sdnaStructCount,
    blockCount: parsed.blockCount,
    objectCount: parsed.objects.length,
    meshCount: parsed.meshes.length,
    materialCount: parsed.materials.length,
    imageCount: parsed.images.length,
    packedImageCount: parsed.images.filter((i) => i.packed).length,
    armatureCount: parsed.armatures.length,
    actionCount: parsed.actions.length,
    externalTexturePaths: parsed.externalTexturePaths,
    missingTextures: parsed.externalTexturePaths.filter((p) => !matchTextureFile(p, availNames)),
    warnings: parsed.warnings,
    notes: parsed.notes,
    parsedAt: new Date().toISOString(),
  };
}

export async function importModelFiles(
  fileList: File[],
  onProgress?: (pct: number, label: string) => void,
  options?: ImportModelOptions,
): Promise<LoadedModelResult> {
  if (!fileList.length) {
    throw new Error('No files provided.');
  }

  const externalTextureMap = new Map<string, string>();
  const textureFiles: File[] = [];
  let mtlFile: File | null = null;
  let mainFile: File | null = null;

  const modelPriority = ['blend', 'glb', 'gltf', 'fbx', 'obj', 'stl', 'ply'];
  for (const f of fileList) {
    const ext = getFileExtension(f.name);
    if (IMAGE_EXTENSIONS.has(ext)) {
      textureFiles.push(f);
      externalTextureMap.set(f.name.toLowerCase(), URL.createObjectURL(f));
    } else if (ext === 'mtl') {
      mtlFile = f;
    } else if (modelPriority.includes(ext)) {
      if (!mainFile || modelPriority.indexOf(ext) < modelPriority.indexOf(getFileExtension(mainFile.name))) {
        mainFile = f;
      }
    }
  }

  if (!mainFile) {
    throw new Error(
      'No supported 3D model file found. Supported formats: .blend, .glb, .gltf, .fbx, .obj (+ .mtl), .stl, .ply.',
    );
  }

  const ext = getFileExtension(mainFile.name);
  onProgress?.(15, `Reading ${mainFile.name}...`);

  const manager = new THREE.LoadingManager();
  const availNames = textureFiles.map((f) => f.name);
  const missingTextures: string[] = [];
  manager.setURLModifier((url) => {
    if (url.startsWith('data:') || url.startsWith('blob:')) return url;
    const matched = matchTextureFile(url, availNames);
    if (matched) {
      return externalTextureMap.get(matched.toLowerCase()) ?? url;
    }
    const base = extractBasename(url);
    if (base && !base.endsWith('.bin') && !missingTextures.includes(base)) {
      missingTextures.push(base);
    }
    return url;
  });

  // 1. BLENDER (.blend) pipeline — use headless Blender only when confirmed installed,
  // otherwise parse directly in-browser with zero upload / JSON serialization overhead.
  if (ext === 'blend') {
    const tryServerBlender = options?.blenderInstalled === true;
    if (tryServerBlender) {
      onProgress?.(30, `Converting ${mainFile.name} via headless Blender...`);
      try {
        const formData = new FormData();
        formData.append('file', mainFile);
        const resp = await fetch('/api/blend/convert', {
          method: 'POST',
          body: formData,
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data.mode === 'blender-headless' && data.glbBase64) {
            onProgress?.(70, 'Decoding Blender-converted GLB scene...');
            const buf = base64ToArrayBuffer(data.glbBase64);
            const gltf = await new GLTFLoader(manager).parseAsync(buf, '');
            const root = new THREE.Group();
            root.name = mainFile.name.replace(/\.blend$/i, '');
            root.add(gltf.scene);
            enforcePbrDefaults(root);
            normalizeAndGround(root);
            onProgress?.(100, `Loaded ${mainFile.name} via headless Blender`);
            return {
              name: mainFile.name,
              root,
              animations: gltf.animations ?? [],
              report: data.report,
              externalTextureMap,
            };
          }
        }
      } catch {
        // Fall through to native client-side SDNA parser
      }
    }

    onProgress?.(45, 'Parsing .blend binary structure & decompressing...');
    const buffer = await mainFile.arrayBuffer();
    const parsed = parseBlendFile(buffer, mainFile.name);

    onProgress?.(78, `Building ${parsed.meshes.length} mesh(es) & ${parsed.materials.length} material(s)...`);
    // Yield to browser paint loop before heavy Three.js geometry/material creation
    await new Promise((r) => setTimeout(r, 0));

    const root = await buildGroupFromParsedBlend(parsed, mainFile.name, externalTextureMap, availNames);
    enforcePbrDefaults(root);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name} in ${parsed.parseTimeMs}ms`);

    return {
      name: mainFile.name,
      root,
      animations: [],
      externalTextureMap,
      report: reportFromParsedBlend(mainFile.name, parsed, availNames),
    };
  }

  // 2. GLB / GLTF
  if (ext === 'glb' || ext === 'gltf') {
    onProgress?.(45, `Parsing ${ext.toUpperCase()} scene...`);
    const buffer = await mainFile.arrayBuffer();
    const loader = new GLTFLoader(manager);
    const gltf = await loader.parseAsync(buffer, '');
    const root = new THREE.Group();
    root.name = mainFile.name.replace(/\.(glb|gltf)$/i, '');
    root.add(gltf.scene);
    enforcePbrDefaults(root);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name}`);
    return {
      name: mainFile.name,
      root,
      animations: gltf.animations ?? [],
      externalTextureMap,
      report: makeLoaderReport(mainFile.name, ext, root, gltf.animations?.length ?? 0, missingTextures),
    };
  }

  // 3. FBX
  if (ext === 'fbx') {
    onProgress?.(45, 'Parsing FBX hierarchy & skin weights...');
    const buffer = await mainFile.arrayBuffer();
    const loader = new FBXLoader(manager);
    const fbxGroup = loader.parse(buffer, '');
    const root = new THREE.Group();
    root.name = mainFile.name.replace(/\.fbx$/i, '');
    root.add(fbxGroup);
    enforcePbrDefaults(root);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name}`);
    return {
      name: mainFile.name,
      root,
      animations: fbxGroup.animations ?? [],
      externalTextureMap,
      report: makeLoaderReport(mainFile.name, 'fbx', root, fbxGroup.animations?.length ?? 0, missingTextures),
    };
  }

  // 4. OBJ (+ optional MTL)
  if (ext === 'obj') {
    onProgress?.(45, 'Parsing OBJ geometry...');
    const objText = await mainFile.text();
    const objLoader = new OBJLoader(manager);
    if (mtlFile) {
      const mtlText = await mtlFile.text();
      const mtlLoader = new MTLLoader(manager);
      const materials = mtlLoader.parse(mtlText, '');
      materials.preload();
      objLoader.setMaterials(materials);
    }
    const objGroup = objLoader.parse(objText);
    const root = new THREE.Group();
    root.name = mainFile.name.replace(/\.obj$/i, '');
    root.add(objGroup);
    enforcePbrDefaults(root);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name}`);
    return {
      name: mainFile.name,
      root,
      animations: [],
      externalTextureMap,
      report: makeLoaderReport(mainFile.name, 'obj', root, 0, missingTextures),
    };
  }

  // 5. STL
  if (ext === 'stl') {
    onProgress?.(45, 'Parsing STL mesh...');
    const buffer = await mainFile.arrayBuffer();
    const geom = new STLLoader().parse(buffer);
    geom.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      name: 'STL_Standard_Material',
      color: 0xb6becb,
      roughness: 0.48,
      metalness: 0.25,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = mainFile.name.replace(/\.stl$/i, '');
    const root = new THREE.Group();
    root.name = mesh.name;
    root.add(mesh);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name}`);
    return {
      name: mainFile.name,
      root,
      animations: [],
      externalTextureMap,
      report: makeLoaderReport(mainFile.name, 'stl', root, 0, []),
    };
  }

  // 6. PLY
  if (ext === 'ply') {
    onProgress?.(45, 'Parsing PLY mesh...');
    const buffer = await mainFile.arrayBuffer();
    const geom = new PLYLoader().parse(buffer);
    geom.computeVertexNormals();
    const hasColors = Boolean(geom.attributes.color);
    const mat = new THREE.MeshStandardMaterial({
      name: 'PLY_Material',
      color: hasColors ? 0xffffff : 0xb6becb,
      vertexColors: hasColors,
      roughness: 0.55,
      metalness: 0.1,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = mainFile.name.replace(/\.ply$/i, '');
    const root = new THREE.Group();
    root.name = mesh.name;
    root.add(mesh);
    normalizeAndGround(root);
    onProgress?.(100, `Loaded ${mainFile.name}`);
    return {
      name: mainFile.name,
      root,
      animations: [],
      externalTextureMap,
      report: makeLoaderReport(mainFile.name, 'ply', root, 0, []),
    };
  }

  throw new Error(`Unsupported file extension: .${ext}`);
}

function makeLoaderReport(
  filename: string,
  ext: string,
  root: THREE.Object3D,
  animCount: number,
  missingTextures: string[],
): BlendCompatibilityReport {
  let objectCount = 0;
  let meshCount = 0;
  const matSet = new Set<THREE.Material>();
  let armatureCount = 0;
  root.traverse((o) => {
    objectCount++;
    if ((o as THREE.Mesh).isMesh) {
      meshCount++;
      const mats = Array.isArray((o as THREE.Mesh).material)
        ? ((o as THREE.Mesh).material as THREE.Material[])
        : [(o as THREE.Mesh).material as THREE.Material];
      mats.forEach((m) => m && matSet.add(m));
    }
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) armatureCount++;
  });
  return {
    filename,
    sourceFormat: ext,
    pipelineUsed: 'threejs-loader',
    objectCount,
    meshCount,
    materialCount: matSet.size,
    imageCount: 0,
    packedImageCount: 0,
    armatureCount,
    actionCount: animCount,
    externalTexturePaths: missingTextures,
    missingTextures,
    warnings: missingTextures.length
      ? [`${missingTextures.length} referenced texture file(s) could not be found in the uploaded batch.`]
      : [],
    notes: [`Imported ${ext.toUpperCase()} asset with preserved hierarchy, normals, and UVs.`],
    parsedAt: new Date().toISOString(),
  };
}
