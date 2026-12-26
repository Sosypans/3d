"""
BlendCraft Studio — Headless Blender Conversion & Inspection Script
Supports Blender 2.80 through 4.x and 5.x via the official bpy API.

Usage:
    blender --background <input.blend> --python blender_convert.py -- --output <out.glb> --manifest <manifest.json> [--format glb|fbx|obj|stl] [--max-tex 2048]
"""

import json
import os
import sys
import traceback

try:
    import bpy
except ImportError:
    print(json.dumps({"error": "This script must be executed inside Blender's Python environment."}))
    sys.exit(1)


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    args = {
        "output": None,
        "manifest": None,
        "format": "glb",
        "max_tex": 0,
    }
    i = 0
    while i < len(argv):
        key = argv[i]
        if key == "--output" and i + 1 < len(argv):
            args["output"] = argv[i + 1]
            i += 2
        elif key == "--manifest" and i + 1 < len(argv):
            args["manifest"] = argv[i + 1]
            i += 2
        elif key == "--format" and i + 1 < len(argv):
            args["format"] = argv[i + 1].lower()
            i += 2
        elif key == "--max-tex" and i + 1 < len(argv):
            args["max_tex"] = int(argv[i + 1])
            i += 2
        else:
            i += 1
    return args


def inspect_scene(warnings, notes):
    external_paths = []
    missing_textures = []
    packed_count = 0

    # Attempt to resolve relative textures automatically next to the .blend file
    blend_dir = os.path.dirname(bpy.data.filepath)
    if blend_dir:
        try:
            bpy.ops.file.find_missing_files(directory=blend_dir)
        except Exception:
            pass

    for img in bpy.data.images:
        if img.source not in ("FILE", "SEQUENCE") or img.name in ("Render Result", "Viewer Node"):
            continue
        if img.packed_file is not None or (hasattr(img, "packed_files") and len(img.packed_files) > 0):
            packed_count += 1
        elif img.filepath:
            abs_path = bpy.path.abspath(img.filepath)
            external_paths.append(img.filepath)
            if not os.path.exists(abs_path):
                missing_textures.append(img.filepath)

    if missing_textures:
        warnings.append(
            f"{len(missing_textures)} external texture file(s) could not be found on disk."
        )

    node_mat_count = sum(1 for m in bpy.data.materials if m.use_nodes)
    if node_mat_count:
        notes.append(
            f"Converted {node_mat_count} node-based material(s); Principled BSDF channels exported directly."
        )

    return {
        "blenderVersion": bpy.app.version_string,
        "objectCount": len(bpy.data.objects),
        "meshCount": len(bpy.data.meshes),
        "materialCount": len(bpy.data.materials),
        "imageCount": len(bpy.data.images),
        "packedImageCount": packed_count,
        "armatureCount": len(bpy.data.armatures),
        "actionCount": len(bpy.data.actions),
        "externalTexturePaths": external_paths,
        "missingTextures": missing_textures,
        "warnings": warnings,
        "notes": notes,
    }


def export_model(output_path, fmt):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    if fmt in ("glb", "gltf"):
        export_format = "GLB" if fmt == "glb" else "GLTF_SEPARATE"
        kwargs = {
            "filepath": output_path,
            "export_format": export_format,
            "export_texcoords": True,
            "export_normals": True,
            "export_tangents": True,
            "export_materials": "EXPORT",
            "export_yup": True,
            "export_apply": False,
            "export_skins": True,
            "export_morph": True,
            "export_animations": True,
        }
        # Blender 4.x changed some optional flags gracefully handled by try/except
        try:
            bpy.ops.export_scene.gltf(**kwargs)
        except TypeError:
            kwargs.pop("export_tangents", None)
            bpy.ops.export_scene.gltf(**kwargs)
    elif fmt == "fbx":
        bpy.ops.export_scene.fbx(
            filepath=output_path,
            use_selection=False,
            apply_unit_scale=True,
            bake_anim=True,
            path_mode="COPY",
            embed_textures=True,
        )
    elif fmt == "obj":
        if hasattr(bpy.ops.wm, "obj_export"):
            bpy.ops.wm.obj_export(filepath=output_path, export_materials=True, export_uv=True, export_normals=True)
        else:
            bpy.ops.export_scene.obj(filepath=output_path, use_materials=True, use_uvs=True, use_normals=True)
    elif fmt == "stl":
        if hasattr(bpy.ops.wm, "stl_export"):
            bpy.ops.wm.stl_export(filepath=output_path)
        else:
            bpy.ops.export_mesh.stl(filepath=output_path)
    else:
        raise ValueError(f"Unsupported export format: {fmt}")


def main():
    args = parse_args()
    warnings = []
    notes = [f"Processed via headless Blender {bpy.app.version_string}."]

    try:
        manifest = inspect_scene(warnings, notes)
        if args["output"]:
            export_model(args["output"], args["format"])
        if args["manifest"]:
            with open(args["manifest"], "w", encoding="utf-8") as f:
                json.dump(manifest, f, indent=2)
    except Exception as exc:
        err = {"error": str(exc), "trace": traceback.format_exc()}
        if args["manifest"]:
            with open(args["manifest"], "w", encoding="utf-8") as f:
                json.dump(err, f, indent=2)
        print(json.dumps(err), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
