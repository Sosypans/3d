export interface FbxMeshData {
  name: string;
  vertices: number[]; // flat xyz in local/world space
  normals: number[]; // flat xyz per vertex
  uvs: number[]; // flat uv per vertex
  indices: number[]; // triangle indices
  materialIndex: number;
  position?: [number, number, number];
  rotationDeg?: [number, number, number];
  scale?: [number, number, number];
}

export interface FbxMaterialData {
  name: string;
  color: [number, number, number]; // 0-1 RGB
  roughness: number;
  metalness: number;
  opacity: number;
  textureFilename?: string;
  normalTextureFilename?: string;
}

export interface FbxBoneData {
  name: string;
  parentIndex: number;
  position: [number, number, number];
  rotationDeg: [number, number, number];
}

export interface FbxSceneData {
  sceneName: string;
  meshes: FbxMeshData[];
  materials: FbxMaterialData[];
  bones: FbxBoneData[];
}

function esc(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, '_');
}

function fmtArr(values: number[], precision = 5): string {
  return values.map((v) => (Number.isFinite(v) ? v.toFixed(precision) : '0')).join(',');
}

/**
 * Generates a standards-compliant Autodesk FBX 7.4 ASCII file preserving
 * geometry, normals, UVs, multi-material assignments, PBR/Phong base colors,
 * linked texture filenames, and bone hierarchy nodes.
 */
export function buildFbxAscii(data: FbxSceneData): string {
  let nextId = 100000;
  const allocId = () => {
    nextId += 1;
    return nextId;
  };

  const meshIds = data.meshes.map(() => ({ geomId: allocId(), modelId: allocId() }));
  const matIds = data.materials.map(() => allocId());
  const texIds = data.materials.map((m) => (m.textureFilename ? allocId() : 0));
  const boneIds = data.bones.map(() => ({ nodeId: allocId(), attrId: allocId() }));

  const lines: string[] = [];
  lines.push('; FBX 7.4.0 project file');
  lines.push('; Exported by BlendCraft Studio');
  lines.push('');
  lines.push('FBXHeaderExtension:  {');
  lines.push('\tFBXHeaderVersion: 1003');
  lines.push('\tFBXVersion: 7400');
  lines.push('\tCreator: "BlendCraft Studio Exporter"');
  lines.push('}');
  lines.push('');
  lines.push('GlobalSettings:  {');
  lines.push('\tVersion: 1000');
  lines.push('\tProperties70:  {');
  lines.push('\t\tP: "UpAxis", "int", "Integer", "",1');
  lines.push('\t\tP: "UpAxisSign", "int", "Integer", "",1');
  lines.push('\t\tP: "FrontAxis", "int", "Integer", "",2');
  lines.push('\t\tP: "FrontAxisSign", "int", "Integer", "",1');
  lines.push('\t\tP: "CoordAxis", "int", "Integer", "",0');
  lines.push('\t\tP: "CoordAxisSign", "int", "Integer", "",1');
  lines.push('\t\tP: "UnitScaleFactor", "double", "Number", "",1');
  lines.push('\t}');
  lines.push('}');
  lines.push('');

  // Definitions
  const totalModels = data.meshes.length + data.bones.length;
  lines.push('Definitions:  {');
  lines.push('\tVersion: 100');
  lines.push(`\tCount: ${totalModels + data.meshes.length + data.materials.length + texIds.filter(Boolean).length + data.bones.length + 1}`);
  lines.push('\tObjectType: "GlobalSettings" { Count: 1 }');
  if (totalModels > 0) lines.push(`\tObjectType: "Model" { Count: ${totalModels} }`);
  if (data.meshes.length > 0) lines.push(`\tObjectType: "Geometry" { Count: ${data.meshes.length} }`);
  if (data.materials.length > 0) lines.push(`\tObjectType: "Material" { Count: ${data.materials.length} }`);
  if (texIds.some(Boolean)) lines.push(`\tObjectType: "Texture" { Count: ${texIds.filter(Boolean).length} }`);
  if (data.bones.length > 0) lines.push(`\tObjectType: "NodeAttribute" { Count: ${data.bones.length} }`);
  lines.push('}');
  lines.push('');

  // Objects
  lines.push('Objects:  {');

  // Geometries
  data.meshes.forEach((mesh, idx) => {
    const { geomId } = meshIds[idx];
    const polyIndices: number[] = [];
    const triCount = Math.floor(mesh.indices.length / 3);
    for (let i = 0; i < triCount; i++) {
      const a = mesh.indices[i * 3];
      const b = mesh.indices[i * 3 + 1];
      const c = mesh.indices[i * 3 + 2];
      // FBX marks last index of a polygon as bitwise complement (~c = -(c + 1))
      polyIndices.push(a, b, -c - 1);
    }

    lines.push(`\tGeometry: ${geomId}, "Geometry::${esc(mesh.name)}", "Mesh" {`);
    lines.push(`\t\tVertices: *${mesh.vertices.length} {`);
    lines.push(`\t\t\ta: ${fmtArr(mesh.vertices, 5)}`);
    lines.push('\t\t}');
    lines.push(`\t\tPolygonVertexIndex: *${polyIndices.length} {`);
    lines.push(`\t\t\ta: ${polyIndices.join(',')}`);
    lines.push('\t\t}');
    lines.push('\t\tGeometryVersion: 124');

    if (mesh.normals.length === mesh.vertices.length && mesh.normals.length > 0) {
      lines.push('\t\tLayerElementNormal: 0 {');
      lines.push('\t\t\tVersion: 101');
      lines.push('\t\t\tName: ""');
      lines.push('\t\t\tMappingInformationType: "ByVertice"');
      lines.push('\t\t\tReferenceInformationType: "Direct"');
      lines.push(`\t\t\tNormals: *${mesh.normals.length} {`);
      lines.push(`\t\t\t\ta: ${fmtArr(mesh.normals, 5)}`);
      lines.push('\t\t\t}');
      lines.push('\t\t}');
    }

    if (mesh.uvs.length >= 2) {
      const uvIndices = mesh.indices.slice(0, triCount * 3);
      lines.push('\t\tLayerElementUV: 0 {');
      lines.push('\t\t\tVersion: 101');
      lines.push('\t\t\tName: "UVMap"');
      lines.push('\t\t\tMappingInformationType: "ByPolygonVertex"');
      lines.push('\t\t\tReferenceInformationType: "IndexToDirect"');
      lines.push(`\t\t\tUV: *${mesh.uvs.length} {`);
      lines.push(`\t\t\t\ta: ${fmtArr(mesh.uvs, 5)}`);
      lines.push('\t\t\t}');
      lines.push(`\t\t\tUVIndex: *${uvIndices.length} {`);
      lines.push(`\t\t\t\ta: ${uvIndices.join(',')}`);
      lines.push('\t\t\t}');
      lines.push('\t\t}');
    }

    lines.push('\t\tLayerElementMaterial: 0 {');
    lines.push('\t\t\tVersion: 101');
    lines.push('\t\t\tName: ""');
    lines.push('\t\t\tMappingInformationType: "AllSame"');
    lines.push('\t\t\tReferenceInformationType: "IndexToDirect"');
    lines.push('\t\t\tMaterials: *1 {');
    lines.push('\t\t\t\ta: 0');
    lines.push('\t\t\t}');
    lines.push('\t\t}');

    lines.push('\t\tLayer: 0 {');
    lines.push('\t\t\tVersion: 100');
    if (mesh.normals.length > 0) {
      lines.push('\t\t\tLayerElement:  { Type: "LayerElementNormal", TypedIndex: 0 }');
    }
    if (mesh.uvs.length >= 2) {
      lines.push('\t\t\tLayerElement:  { Type: "LayerElementUV", TypedIndex: 0 }');
    }
    lines.push('\t\t\tLayerElement:  { Type: "LayerElementMaterial", TypedIndex: 0 }');
    lines.push('\t\t}');
    lines.push('\t}');
  });

  // Models (Meshes)
  data.meshes.forEach((mesh, idx) => {
    const { modelId } = meshIds[idx];
    const pos = mesh.position ?? [0, 0, 0];
    const rot = mesh.rotationDeg ?? [0, 0, 0];
    const scl = mesh.scale ?? [1, 1, 1];
    lines.push(`\tModel: ${modelId}, "Model::${esc(mesh.name)}", "Mesh" {`);
    lines.push('\t\tVersion: 232');
    lines.push('\t\tProperties70:  {');
    lines.push(`\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${fmtArr(pos, 5)}`);
    lines.push(`\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",${fmtArr(rot, 4)}`);
    lines.push(`\t\t\tP: "Lcl Scaling", "Lcl Scaling", "", "A",${fmtArr(scl, 5)}`);
    lines.push('\t\t}');
    lines.push('\t\tShading: T');
    lines.push('\t\tCulling: "CullingOff"');
    lines.push('\t}');
  });

  // Skeleton bones
  data.bones.forEach((bone, idx) => {
    const { nodeId, attrId } = boneIds[idx];
    lines.push(`\tNodeAttribute: ${attrId}, "NodeAttribute::${esc(bone.name)}", "LimbNode" {`);
    lines.push('\t\tTypeFlags: "Skeleton"');
    lines.push('\t}');
    lines.push(`\tModel: ${nodeId}, "Model::${esc(bone.name)}", "LimbNode" {`);
    lines.push('\t\tVersion: 232');
    lines.push('\t\tProperties70:  {');
    lines.push(`\t\t\tP: "Lcl Translation", "Lcl Translation", "", "A",${fmtArr(bone.position, 5)}`);
    lines.push(`\t\t\tP: "Lcl Rotation", "Lcl Rotation", "", "A",${fmtArr(bone.rotationDeg, 4)}`);
    lines.push('\t\t}');
    lines.push('\t\tShading: Y');
    lines.push('\t\tCulling: "CullingOff"');
    lines.push('\t}');
  });

  // Materials
  data.materials.forEach((mat, idx) => {
    const matId = matIds[idx];
    const shininess = Math.max(1, Math.round((1 - mat.roughness) * 100));
    lines.push(`\tMaterial: ${matId}, "Material::${esc(mat.name)}", "" {`);
    lines.push('\t\tVersion: 102');
    lines.push('\t\tShadingModel: "phong"');
    lines.push('\t\tMultiLayer: 0');
    lines.push('\t\tProperties70:  {');
    lines.push(`\t\t\tP: "DiffuseColor", "Color", "", "A",${fmtArr(mat.color, 4)}`);
    lines.push(`\t\t\tP: "SpecularFactor", "Number", "", "A",${(0.2 + mat.metalness * 0.8).toFixed(3)}`);
    lines.push(`\t\t\tP: "Shininess", "Number", "", "A",${shininess}`);
    lines.push(`\t\t\tP: "TransparencyFactor", "Number", "", "A",${(1 - mat.opacity).toFixed(3)}`);
    lines.push('\t\t}');
    lines.push('\t}');
  });

  // Textures
  data.materials.forEach((mat, idx) => {
    const texId = texIds[idx];
    if (!texId || !mat.textureFilename) return;
    lines.push(`\tTexture: ${texId}, "Texture::${esc(mat.name)}_Diffuse", "" {`);
    lines.push('\t\tType: "TextureVideoClip"');
    lines.push('\t\tVersion: 202');
    lines.push(`\t\tTextureName: "Texture::${esc(mat.name)}_Diffuse"`);
    lines.push(`\t\tFileName: "${mat.textureFilename}"`);
    lines.push(`\t\tRelativeFilename: "${mat.textureFilename}"`);
    lines.push('\t}');
  });

  lines.push('}');
  lines.push('');

  // Connections
  lines.push('Connections:  {');
  data.meshes.forEach((mesh, idx) => {
    const { geomId, modelId } = meshIds[idx];
    lines.push(`\tC: "OO",${modelId},0`);
    lines.push(`\tC: "OO",${geomId},${modelId}`);
    if (matIds[mesh.materialIndex] !== undefined) {
      lines.push(`\tC: "OO",${matIds[mesh.materialIndex]},${modelId}`);
    }
  });
  data.materials.forEach((_, idx) => {
    const texId = texIds[idx];
    if (texId) {
      lines.push(`\tC: "OP",${texId},${matIds[idx]}, "DiffuseColor"`);
    }
  });
  data.bones.forEach((bone, idx) => {
    const { nodeId, attrId } = boneIds[idx];
    const parentId =
      bone.parentIndex >= 0 && boneIds[bone.parentIndex]
        ? boneIds[bone.parentIndex].nodeId
        : 0;
    lines.push(`\tC: "OO",${nodeId},${parentId}`);
    lines.push(`\tC: "OO",${attrId},${nodeId}`);
  });
  lines.push('}');
  lines.push('');

  return lines.join('\n');
}
