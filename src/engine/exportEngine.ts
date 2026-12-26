import JSZip from 'jszip';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { buildFbxAscii, type FbxBoneData, type FbxMaterialData, type FbxMeshData } from '../core/fbxExporter';
import { radToDeg, sanitizeFilename } from '../core/uvMath';
import type { BlendCompatibilityReport, ExportOptions } from '../types/scene';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function textureToPngBlob(
  tex: THREE.Texture,
  maxSize: number,
  quality: number,
): Promise<Blob | null> {
  const img = tex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap | undefined;
  if (!img) return null;
  const srcW = (img as HTMLImageElement).naturalWidth || img.width || 0;
  const srcH = (img as HTMLImageElement).naturalHeight || img.height || 0;
  if (srcW <= 0 || srcH <= 0) return null;

  let dstW = srcW;
  let dstH = srcH;
  if (maxSize > 0 && Math.max(srcW, srcH) > maxSize) {
    const scale = maxSize / Math.max(srcW, srcH);
    dstW = Math.max(1, Math.round(srcW * scale));
    dstH = Math.max(1, Math.round(srcH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = dstW;
  canvas.height = dstH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(img as CanvasImageSource, 0, 0, dstW, dstH);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), 'image/png', quality),
    );
  } catch {
    return null;
  }
}

function collectMaterialsAndTextures(
  root: THREE.Object3D,
): {
  materials: THREE.MeshStandardMaterial[];
  textureFiles: Map<THREE.Texture, string>;
} {
  const matSet = new Set<THREE.MeshStandardMaterial>();
  const textureFiles = new Map<THREE.Texture, string>();
  let texIdx = 1;

  const registerTex = (tex: THREE.Texture | null | undefined, label: string) => {
    if (!tex || textureFiles.has(tex)) return;
    const rawName = tex.name ? sanitizeFilename(tex.name) : `${label}_${texIdx++}`;
    textureFiles.set(tex, `${rawName}.png`);
  };

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || !(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
      const std = m as THREE.MeshStandardMaterial;
      matSet.add(std);
      registerTex(std.map, 'albedo');
      registerTex(std.normalMap, 'normal');
      registerTex(std.roughnessMap, 'roughness');
      registerTex(std.metalnessMap, 'metallic');
      registerTex(std.aoMap, 'ao');
      registerTex(std.emissiveMap, 'emissive');
    }
  });

  return { materials: Array.from(matSet), textureFiles };
}

function buildMtlFile(
  materials: THREE.MeshStandardMaterial[],
  textureFiles: Map<THREE.Texture, string>,
): string {
  const lines = ['# Material library exported by BlendCraft Studio', ''];
  for (const m of materials) {
    const matName = sanitizeFilename(m.name || 'Material');
    lines.push(`newmtl ${matName}`);
    lines.push(`Kd ${m.color.r.toFixed(4)} ${m.color.g.toFixed(4)} ${m.color.b.toFixed(4)}`);
    const spec = 0.2 + m.metalness * 0.8;
    lines.push(`Ks ${spec.toFixed(4)} ${spec.toFixed(4)} ${spec.toFixed(4)}`);
    lines.push(`Ns ${Math.round((1 - m.roughness) * 200)}`);
    lines.push(`d ${m.opacity.toFixed(4)}`);
    lines.push(`Pr ${m.roughness.toFixed(4)}`);
    lines.push(`Pm ${m.metalness.toFixed(4)}`);
    if (m.map && textureFiles.has(m.map)) {
      lines.push(`map_Kd textures/${textureFiles.get(m.map)}`);
    }
    if (m.normalMap && textureFiles.has(m.normalMap)) {
      lines.push(`map_Bump textures/${textureFiles.get(m.normalMap)}`);
    }
    if (m.roughnessMap && textureFiles.has(m.roughnessMap)) {
      lines.push(`map_Pr textures/${textureFiles.get(m.roughnessMap)}`);
    }
    if (m.metalnessMap && textureFiles.has(m.metalnessMap)) {
      lines.push(`map_Pm textures/${textureFiles.get(m.metalnessMap)}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function extractFbxFromObject(
  root: THREE.Object3D,
  sceneName: string,
  includeSkeleton: boolean,
): string {
  const { materials, textureFiles } = collectMaterialsAndTextures(root);
  const matIndexMap = new Map<THREE.Material, number>();
  const fbxMaterials: FbxMaterialData[] = materials.map((m, idx) => {
    matIndexMap.set(m, idx);
    return {
      name: m.name || `Material_${idx}`,
      color: [m.color.r, m.color.g, m.color.b],
      roughness: m.roughness,
      metalness: m.metalness,
      opacity: m.opacity,
      textureFilename: m.map ? `textures/${textureFiles.get(m.map)}` : undefined,
      normalTextureFilename: m.normalMap ? `textures/${textureFiles.get(m.normalMap)}` : undefined,
    };
  });

  const fbxMeshes: FbxMeshData[] = [];
  const fbxBones: FbxBoneData[] = [];
  const boneIndexMap = new Map<THREE.Bone, number>();

  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (includeSkeleton && (obj as THREE.Bone).isBone) {
      const bone = obj as THREE.Bone;
      const parentIdx =
        bone.parent && (bone.parent as THREE.Bone).isBone
          ? (boneIndexMap.get(bone.parent as THREE.Bone) ?? -1)
          : -1;
      boneIndexMap.set(bone, fbxBones.length);
      fbxBones.push({
        name: bone.name || `Bone_${fbxBones.length}`,
        parentIndex: parentIdx,
        position: [bone.position.x, bone.position.y, bone.position.z],
        rotationDeg: [
          radToDeg(bone.rotation.x),
          radToDeg(bone.rotation.y),
          radToDeg(bone.rotation.z),
        ],
      });
    }

    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const geom = mesh.geometry;
      const posAttr = geom.attributes.position;
      if (!posAttr) return;

      const vertices: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];

      const v = new THREE.Vector3();
      const n = new THREE.Vector3();
      const normMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
      const normAttr = geom.attributes.normal;
      const uvAttr = geom.attributes.uv;

      for (let i = 0; i < posAttr.count; i++) {
        v.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
        vertices.push(v.x, v.y, v.z);
        if (normAttr) {
          n.fromBufferAttribute(normAttr, i).applyMatrix3(normMatrix).normalize();
          normals.push(n.x, n.y, n.z);
        }
        if (uvAttr) {
          uvs.push(uvAttr.getX(i), uvAttr.getY(i));
        }
      }

      if (geom.index) {
        for (let i = 0; i < geom.index.count; i++) {
          indices.push(geom.index.getX(i));
        }
      } else {
        for (let i = 0; i < posAttr.count; i++) {
          indices.push(i);
        }
      }

      const firstMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      fbxMeshes.push({
        name: mesh.name || `Mesh_${fbxMeshes.length}`,
        vertices,
        normals,
        uvs,
        indices,
        materialIndex: matIndexMap.get(firstMat) ?? 0,
      });
    }
  });

  return buildFbxAscii({
    sceneName,
    meshes: fbxMeshes,
    materials: fbxMaterials,
    bones: fbxBones,
  });
}

async function exportGltfBuffer(
  target: THREE.Object3D,
  animations: THREE.AnimationClip[],
  binary: boolean,
  includeAnimations: boolean,
): Promise<ArrayBuffer | Record<string, unknown>> {
  const exporter = new GLTFExporter();
  return await new Promise((resolve, reject) => {
    exporter.parse(
      target,
      (result) => resolve(result as ArrayBuffer | Record<string, unknown>),
      (error) => reject(error),
      {
        binary,
        animations: includeAnimations ? animations : [],
        onlyVisible: true,
        embedImages: true,
      },
    );
  });
}

export async function runExport(
  sourceRoot: THREE.Object3D,
  selectedObject: THREE.Object3D | null,
  animations: THREE.AnimationClip[],
  options: ExportOptions,
  report: BlendCompatibilityReport | null,
  onProgress?: (pct: number, label: string) => void,
): Promise<{ filename: string; bytes: number }> {
  const baseName = sanitizeFilename(options.filename || 'export');
  const exportTarget =
    options.selectedOnly && selectedObject ? selectedObject : sourceRoot;

  onProgress?.(15, `Preparing scene for ${options.format.toUpperCase()} export...`);

  if (options.format === 'glb') {
    const result = (await exportGltfBuffer(
      exportTarget,
      animations,
      true,
      options.includeAnimations,
    )) as ArrayBuffer;
    const blob = new Blob([result], { type: 'model/gltf-binary' });
    const filename = `${baseName}.glb`;
    triggerDownload(blob, filename);
    onProgress?.(100, `Exported ${filename}`);
    return { filename, bytes: blob.size };
  }

  if (options.format === 'gltf') {
    const result = await exportGltfBuffer(
      exportTarget,
      animations,
      false,
      options.includeAnimations,
    );
    const jsonText = JSON.stringify(result, null, 2);
    const blob = new Blob([jsonText], { type: 'model/gltf+json' });
    const filename = `${baseName}.gltf`;
    triggerDownload(blob, filename);
    onProgress?.(100, `Exported ${filename}`);
    return { filename, bytes: blob.size };
  }

  if (options.format === 'stl') {
    const exporter = new STLExporter();
    const result = exporter.parse(exportTarget, { binary: options.binaryStl });
    const blob =
      result instanceof DataView
        ? new Blob([new Uint8Array(result.buffer, result.byteOffset, result.byteLength) as BlobPart], {
            type: 'application/octet-stream',
          })
        : new Blob([result as string], { type: 'text/plain' });
    const filename = `${baseName}.stl`;
    triggerDownload(blob, filename);
    onProgress?.(100, `Exported ${filename}`);
    return { filename, bytes: blob.size };
  }

  if (options.format === 'obj') {
    const objExporter = new OBJExporter();
    const { materials, textureFiles } = collectMaterialsAndTextures(exportTarget);
    const objRaw = objExporter.parse(exportTarget);
    const objText = `mtllib ${baseName}.mtl\n${objRaw}`;
    const mtlText = buildMtlFile(materials, textureFiles);

    if (options.embedTextures && textureFiles.size > 0) {
      onProgress?.(45, 'Bundling OBJ, MTL, and textures...');
      const zip = new JSZip();
      zip.file(`${baseName}.obj`, objText);
      zip.file(`${baseName}.mtl`, mtlText);
      for (const [tex, name] of textureFiles.entries()) {
        const png = await textureToPngBlob(tex, options.maxTextureSize, options.textureQuality);
        if (png) zip.file(`textures/${name}`, png);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const filename = `${baseName}_obj_bundle.zip`;
      triggerDownload(zipBlob, filename);
      onProgress?.(100, `Exported ${filename}`);
      return { filename, bytes: zipBlob.size };
    } else {
      const blob = new Blob([objText], { type: 'text/plain' });
      const filename = `${baseName}.obj`;
      triggerDownload(blob, filename);
      onProgress?.(100, `Exported ${filename}`);
      return { filename, bytes: blob.size };
    }
  }

  if (options.format === 'fbx') {
    onProgress?.(45, 'Serializing FBX 7.4 ASCII scene & skeleton...');
    const fbxText = extractFbxFromObject(exportTarget, baseName, options.includeSkeleton);
    const { textureFiles } = collectMaterialsAndTextures(exportTarget);
    if (options.embedTextures && textureFiles.size > 0) {
      const zip = new JSZip();
      zip.file(`${baseName}.fbx`, fbxText);
      for (const [tex, name] of textureFiles.entries()) {
        const png = await textureToPngBlob(tex, options.maxTextureSize, options.textureQuality);
        if (png) zip.file(`textures/${name}`, png);
      }
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const filename = `${baseName}_fbx_bundle.zip`;
      triggerDownload(zipBlob, filename);
      onProgress?.(100, `Exported ${filename}`);
      return { filename, bytes: zipBlob.size };
    }
    const blob = new Blob([fbxText], { type: 'text/plain' });
    const filename = `${baseName}.fbx`;
    triggerDownload(blob, filename);
    onProgress?.(100, `Exported ${filename}`);
    return { filename, bytes: blob.size };
  }

  // Complete Asset Package (.zip) containing GLB + OBJ + MTL + FBX + textures + manifest
  const zip = new JSZip();
  onProgress?.(25, 'Exporting GLB binary...');
  const glbBuf = (await exportGltfBuffer(
    exportTarget,
    animations,
    true,
    options.includeAnimations,
  )) as ArrayBuffer;
  zip.file(`${baseName}.glb`, glbBuf);

  onProgress?.(50, 'Exporting OBJ + MTL + FBX...');
  const { materials, textureFiles } = collectMaterialsAndTextures(exportTarget);
  const objRaw = new OBJExporter().parse(exportTarget);
  zip.file(`${baseName}.obj`, `mtllib ${baseName}.mtl\n${objRaw}`);
  zip.file(`${baseName}.mtl`, buildMtlFile(materials, textureFiles));
  zip.file(
    `${baseName}.fbx`,
    extractFbxFromObject(exportTarget, baseName, options.includeSkeleton),
  );

  onProgress?.(72, 'Packing PBR textures...');
  let packedCount = 0;
  for (const [tex, name] of textureFiles.entries()) {
    const png = await textureToPngBlob(tex, options.maxTextureSize, options.textureQuality);
    if (png) {
      zip.file(`textures/${name}`, png);
      packedCount++;
    }
  }

  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        generator: 'BlendCraft Studio',
        files: [`${baseName}.glb`, `${baseName}.obj`, `${baseName}.mtl`, `${baseName}.fbx`],
        texturesCount: packedCount,
        sourceReport: report,
      },
      null,
      2,
    ),
  );

  onProgress?.(90, 'Compressing archive...');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const filename = `${baseName}_asset_package.zip`;
  triggerDownload(zipBlob, filename);
  onProgress?.(100, `Exported ${filename}`);
  return { filename, bytes: zipBlob.size };
}
