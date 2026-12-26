import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFbxAscii } from './fbxExporter';
import { computeUvBounds, estimateUniqueEdges, matchTextureFile, sanitizeFilename } from './uvMath';

test('buildFbxAscii produces valid FBX 7.4 ASCII with geometry, UVs, materials, and bones', () => {
  const fbx = buildFbxAscii({
    sceneName: 'TestScene',
    meshes: [
      {
        name: 'TriMesh',
        vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0],
        normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
        uvs: [0, 0, 1, 0, 0, 1],
        indices: [0, 1, 2],
        materialIndex: 0,
      },
    ],
    materials: [
      {
        name: 'Metal',
        color: [0.8, 0.5, 0.2],
        roughness: 0.3,
        metalness: 0.9,
        opacity: 1,
        textureFilename: 'metal_albedo.png',
      },
    ],
    bones: [
      { name: 'Root', parentIndex: -1, position: [0, 0, 0], rotationDeg: [0, 0, 0] },
      { name: 'Spine', parentIndex: 0, position: [0, 1, 0], rotationDeg: [10, 0, 0] },
    ],
  });

  assert.ok(fbx.includes('FBXVersion: 7400'));
  assert.ok(fbx.includes('Geometry::TriMesh'));
  assert.ok(fbx.includes('LayerElementUV: 0'));
  assert.ok(fbx.includes('Material::Metal'));
  assert.ok(fbx.includes('FileName: "metal_albedo.png"'));
  assert.ok(fbx.includes('LimbNode'));
  assert.ok(fbx.includes('0,1,-3')); // FBX bitwise-complement polygon terminator
});

test('uvMath helpers compute bounds, unique edges, filename sanitization, and texture matches', () => {
  const bounds = computeUvBounds([0, 0, 1, 0, 0.5, 1.2], [0, 1, 2]);
  assert.equal(bounds.outOfUnitSquare, true);
  assert.equal(bounds.triangleCount, 1);

  assert.equal(estimateUniqueEdges([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], [0, 1, 2, 0, 2, 3], 4, 2), 5);
  assert.equal(sanitizeFilename('My Robot (v2).blend'), 'My_Robot_v2');
  assert.equal(
    matchTextureFile('//textures/Hull_Albedo.PNG', ['other.jpg', 'hull_albedo.png']),
    'hull_albedo.png',
  );
});
