import { useEffect, useState } from 'react';
import { Archive, Download, X } from 'lucide-react';
import { sanitizeFilename } from '../core/uvMath';
import type { ExportFormat, ExportOptions, ModelStats } from '../types/scene';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  defaultFilename: string;
  stats: ModelStats;
  hasSelection: boolean;
  onExport: (options: ExportOptions) => Promise<void>;
}

const FORMATS: Array<{
  id: ExportFormat;
  label: string;
  ext: string;
  notes: string;
  features: string;
}> = [
  {
    id: 'glb',
    label: 'GLB (Binary glTF)',
    ext: '.glb',
    notes: 'Best all-in-one PBR web & Blender format.',
    features: 'Geometry · PBR · Embedded Textures · Skeleton · Animations',
  },
  {
    id: 'gltf',
    label: 'glTF 2.0 (JSON)',
    ext: '.gltf',
    notes: 'Human-readable glTF scene with embedded assets.',
    features: 'Geometry · PBR · Textures · Skeleton · Animations',
  },
  {
    id: 'fbx',
    label: 'Autodesk FBX',
    ext: '.fbx',
    notes: 'FBX 7.4 ASCII for Blender, Maya, Unity & Unreal.',
    features: 'Geometry · Normals · UVs · Materials · Bone Hierarchy',
  },
  {
    id: 'obj',
    label: 'Wavefront OBJ + MTL',
    ext: '.obj',
    notes: 'Widely compatible static mesh + material archive.',
    features: 'Geometry · Normals · UVs · MTL + Textures (ZIP)',
  },
  {
    id: 'stl',
    label: 'STL (3D Printing)',
    ext: '.stl',
    notes: 'Watertight triangle mesh for CAD and slicing.',
    features: 'Geometry Only (Binary or ASCII)',
  },
  {
    id: 'package',
    label: 'Full Asset Package',
    ext: '.zip',
    notes: 'GLB + FBX + OBJ/MTL + textures + JSON manifest.',
    features: 'Complete Production Delivery Bundle',
  },
];

export function ExportModal({
  open,
  onClose,
  defaultFilename,
  stats,
  hasSelection,
  onExport,
}: ExportModalProps) {
  const [format, setFormat] = useState<ExportFormat>('glb');
  const [filename, setFilename] = useState(() => sanitizeFilename(defaultFilename));
  const [embedTextures, setEmbedTextures] = useState(true);
  const [includeSkeleton, setIncludeSkeleton] = useState(true);
  const [includeAnimations, setIncludeAnimations] = useState(true);
  const [maxTextureSize, setMaxTextureSize] = useState<0 | 512 | 1024 | 2048>(0);
  const [textureQuality, setTextureQuality] = useState(0.92);
  const [binaryStl, setBinaryStl] = useState(true);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setFilename(sanitizeFilename(defaultFilename));
      setError(null);
    }
  }, [open, defaultFilename]);

  if (!open) return null;

  const activeFormat = FORMATS.find((f) => f.id === format)!;

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onExport({
        format,
        filename: filename || sanitizeFilename(defaultFilename),
        embedTextures,
        includeSkeleton,
        includeAnimations,
        applyCurrentPose: true,
        maxTextureSize,
        textureQuality,
        binaryStl,
        selectedOnly: hasSelection && selectedOnly,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Export and Convert 3D Model"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-xl border border-studio-border-strong bg-studio-panel shadow-2xl">
        <div className="flex items-center justify-between border-b border-studio-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-studio-text">Export & Convert Model</h2>
            <p className="text-[11px] text-studio-subtle">
              Preserves UVs, PBR material slots, textures, armatures, and animations wherever supported.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export dialog"
            className="rounded-md p-1 text-studio-muted hover:bg-studio-surface hover:text-studio-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-5 p-5 md:grid-cols-5">
          {/* Format List */}
          <div className="space-y-1.5 md:col-span-2">
            <div className="text-[11px] font-medium text-studio-muted">Target Format</div>
            {FORMATS.map((f) => {
              const active = format === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFormat(f.id)}
                  className={`flex w-full items-center justify-between rounded-md border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-studio-accent bg-studio-accent-dim text-studio-text'
                      : 'border-studio-border bg-studio-bg text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                  }`}
                >
                  <span className="flex items-center gap-2 text-xs font-medium">
                    {f.id === 'package' && <Archive className="h-3.5 w-3.5 text-studio-accent" />}
                    {f.label}
                  </span>
                  <span className="font-mono text-[10px] text-studio-subtle">{f.ext}</span>
                </button>
              );
            })}
          </div>

          {/* Options */}
          <div className="space-y-4 md:col-span-3">
            <div className="rounded-md border border-studio-border bg-studio-bg p-3">
              <div className="text-xs font-semibold text-studio-text">{activeFormat.label}</div>
              <div className="mt-0.5 text-[11px] text-studio-muted">{activeFormat.notes}</div>
              <div className="mt-1.5 text-[10px] text-studio-subtle">{activeFormat.features}</div>
            </div>

            <div className="space-y-1">
              <label htmlFor="export-filename" className="text-[11px] font-medium text-studio-muted">
                Output Filename
              </label>
              <input
                id="export-filename"
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="h-8 w-full rounded-md border border-studio-border bg-studio-bg px-2.5 font-mono text-xs text-studio-text focus:border-studio-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="export-tex-res" className="text-[11px] font-medium text-studio-muted">
                  Texture Resolution
                </label>
                <select
                  id="export-tex-res"
                  value={maxTextureSize}
                  onChange={(e) => setMaxTextureSize(Number(e.target.value) as 0 | 512 | 1024 | 2048)}
                  className="h-8 w-full rounded-md border border-studio-border bg-studio-bg px-2 text-xs text-studio-text focus:border-studio-accent focus:outline-none"
                >
                  <option value={0}>Original Size</option>
                  <option value={2048}>Max 2048 px</option>
                  <option value={1024}>Max 1024 px</option>
                  <option value={512}>Max 512 px</option>
                </select>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-studio-muted">
                  <span>Quality</span>
                  <span className="font-mono tabular-nums">{Math.round(textureQuality * 100)}%</span>
                </div>
                <div className="flex h-8 items-center">
                  <input
                    type="range"
                    min={0.5}
                    max={1}
                    step={0.02}
                    value={textureQuality}
                    onChange={(e) => setTextureQuality(Number(e.target.value))}
                    className="studio-slider"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs text-studio-muted">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={embedTextures}
                  disabled={format === 'stl'}
                  onChange={(e) => setEmbedTextures(e.target.checked)}
                  className="accent-studio-accent"
                />
                Bundle textures
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeSkeleton}
                  disabled={stats.bones === 0 || format === 'obj' || format === 'stl'}
                  onChange={(e) => setIncludeSkeleton(e.target.checked)}
                  className="accent-studio-accent"
                />
                Include skeleton
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeAnimations}
                  disabled={stats.animations === 0 || (format !== 'glb' && format !== 'gltf' && format !== 'package')}
                  onChange={(e) => setIncludeAnimations(e.target.checked)}
                  className="accent-studio-accent"
                />
                Include animations
              </label>
              {format === 'stl' ? (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={binaryStl}
                    onChange={(e) => setBinaryStl(e.target.checked)}
                    className="accent-studio-accent"
                  />
                  Binary STL
                </label>
              ) : (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedOnly}
                    disabled={!hasSelection}
                    onChange={(e) => setSelectedOnly(e.target.checked)}
                    className="accent-studio-accent"
                  />
                  Selected object only
                </label>
              )}
            </div>

            {error && (
              <div className="rounded-md border border-studio-danger/40 bg-studio-danger/10 px-3 py-2 text-xs text-studio-danger">
                {error}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-studio-border bg-studio-bg px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-studio-border px-3.5 text-xs font-medium text-studio-muted hover:bg-studio-surface hover:text-studio-text"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className="flex h-8 items-center gap-1.5 rounded-md bg-studio-accent px-4 text-xs font-semibold text-white transition-colors hover:bg-studio-accent-hover disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{busy ? 'Exporting...' : `Download ${activeFormat.ext.toUpperCase()}`}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
