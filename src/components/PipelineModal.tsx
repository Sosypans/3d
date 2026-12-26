import { CheckCircle2, Cpu, Download, Info, X } from 'lucide-react';
import type { PipelineStatus } from '../types/scene';

interface PipelineModalProps {
  open: boolean;
  onClose: () => void;
  pipeline: PipelineStatus | null;
}

export function PipelineModal({ open, onClose, pipeline }: PipelineModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Blender Compatibility Pipeline"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-studio-border-strong bg-studio-panel shadow-2xl">
        <div className="flex items-center justify-between border-b border-studio-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-studio-accent" />
            <h2 className="text-sm font-semibold text-studio-text">
              Blender (.blend) Compatibility Pipeline
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close pipeline info dialog"
            className="rounded-md p-1 text-studio-muted hover:bg-studio-surface hover:text-studio-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs text-studio-muted">
          <div className="rounded-md border border-studio-border bg-studio-bg p-3.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-studio-text">Server Headless Blender</span>
              <span
                className={`font-mono text-[11px] font-medium ${
                  pipeline?.blenderInstalled ? 'text-studio-success' : 'text-studio-warning'
                }`}
              >
                {pipeline?.blenderInstalled ? 'Detected' : 'Not installed on host'}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-studio-muted">
              {pipeline?.blenderInstalled
                ? `Connected to ${pipeline.blenderVersion}. Uploaded .blend files are automatically processed via Blender's official bpy API in background mode to convert Principled BSDF materials, modifiers, UV maps, armatures, and animations into lossless GLB.`
                : 'This container does not include a Blender desktop binary, so .blend uploads are inspected with our built-in binary SDNA parser (versions 1.x–5.x headers, gzip archives, materials, packed textures, legacy meshes, and external dependency detection). For full node-graph baking and zstd-compressed Blender 3.x–5.x scenes, install Blender on the host machine or export with the bundled Python script below.'}
            </p>
          </div>

          <div className="space-y-2">
            <div className="font-semibold text-studio-text">Compatibility Matrix</div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <MatrixRow title="GLB / glTF 2.0" detail="Full PBR, multi-UV, skins, animations" ok />
              <MatrixRow title="FBX Import & Export" detail="Meshes, UVs, bones, ASCII 7.4 export" ok />
              <MatrixRow title="OBJ + MTL + Textures" detail="Static meshes, normals, UVs, ZIP bundle" ok />
              <MatrixRow title="STL / PLY" detail="CAD meshes, vertex colors, binary export" ok />
              <MatrixRow title=".blend Legacy (2.x)" detail="SDNA parser + gzip + mesh/mat extraction" ok />
              <MatrixRow
                title=".blend Modern (3.x–5.x)"
                detail={
                  pipeline?.blenderInstalled
                    ? 'Full headless bpy conversion'
                    : 'Header/metadata inspection (needs Blender)'
                }
                ok={Boolean(pipeline?.blenderInstalled)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-studio-border bg-studio-bg px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-[11px] text-studio-text">
              <Info className="h-3.5 w-3.5 text-studio-info" />
              <span>Local Blender CLI script (blender_convert.py)</span>
            </div>
            <a
              href="/api/blend/script"
              download="blender_convert.py"
              className="flex h-7 items-center gap-1.5 rounded bg-studio-surface px-2.5 text-[11px] font-medium text-studio-text transition-colors hover:bg-studio-elevated"
            >
              <Download className="h-3 w-3" />
              Download Script
            </a>
          </div>

          <div className="rounded-md bg-studio-bg px-3 py-2 font-mono text-[10px] text-studio-subtle">
            blender --background model.blend --python blender_convert.py -- --output model.glb
          </div>
        </div>

        <div className="flex justify-end border-t border-studio-border bg-studio-bg px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md bg-studio-accent px-4 text-xs font-semibold text-white hover:bg-studio-accent-hover"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function MatrixRow({ title, detail, ok }: { title: string; detail: string; ok: boolean }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-studio-border bg-studio-bg p-2">
      <CheckCircle2
        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${ok ? 'text-studio-success' : 'text-studio-warning'}`}
      />
      <div className="min-w-0">
        <div className="font-medium text-studio-text">{title}</div>
        <div className="text-[10px] text-studio-subtle">{detail}</div>
      </div>
    </div>
  );
}
