import { useState, useRef } from 'react';
import {
  AlertTriangle,
  Bone,
  Box,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import { formatCount } from '../core/uvMath';
import type { UvMeshExtract } from '../engine/ViewportController';
import type {
  AnimationClipInfo,
  ArmatureInfo,
  BlendCompatibilityReport,
  BoneInfo,
  LightingPreset,
  MaterialSlotInfo,
  ModelStats,
  RecentProject,
  SelectedTransform,
  TextureChannelKey,
  ViewportOptions,
} from '../types/scene';
import { UvPreviewCanvas } from './UvPreviewCanvas';

export type InspectorTab = 'object' | 'material' | 'rig' | 'scene';

interface InspectorPanelProps {
  tab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  selectedTransform: SelectedTransform | null;
  onUpdateTransform: (
    id: string,
    patch: {
      position?: [number, number, number];
      rotationDeg?: [number, number, number];
      scale?: [number, number, number];
      castShadow?: boolean;
      receiveShadow?: boolean;
      visible?: boolean;
    },
  ) => void;
  materials: MaterialSlotInfo[];
  selectedMaterialId: string | null;
  onSelectMaterial: (id: string) => void;
  onUpdateMaterial: (matId: string, patch: Record<string, unknown>) => void;
  onToggleTexture: (matId: string, channel: TextureChannelKey, enabled: boolean) => void;
  onReplaceTexture: (matId: string, channel: TextureChannelKey, file: File) => void;
  getUvExtracts: (matId: string) => UvMeshExtract[];
  armatures: ArmatureInfo[];
  bones: BoneInfo[];
  selectedBoneId: string | null;
  onSelectBone: (boneId: string) => void;
  onResetBone: (boneId: string) => void;
  onResetAllBones: () => void;
  animations: AnimationClipInfo[];
  activeClipIndex: number;
  animPlaying: boolean;
  animTime: number;
  animDuration: number;
  animSpeed: number;
  animLoop: boolean;
  onSelectAnimation: (index: number) => void;
  onTogglePlay: () => void;
  onScrubAnimation: (time: number) => void;
  onAnimationConfig: (speed: number, loop: boolean) => void;
  options: ViewportOptions;
  onUpdateOptions: (patch: Partial<ViewportOptions>) => void;
  stats: ModelStats;
  report: BlendCompatibilityReport | null;
  missingCount: number;
  onOpenMissing: () => void;
  recentProjects: RecentProject[];
  onLoadSample: (id: string) => void;
  onCloseMobile?: () => void;
}

const LIGHTING_PRESETS: Array<{ id: LightingPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'warm', label: 'Warm' },
  { id: 'cool', label: 'Cool' },
  { id: 'dramatic', label: 'Dramatic' },
  { id: 'neutral', label: 'Neutral' },
];

export function InspectorPanel(props: InspectorPanelProps) {
  const {
    tab,
    onChangeTab,
    selectedTransform,
    onUpdateTransform,
    materials,
    selectedMaterialId,
    onSelectMaterial,
    onUpdateMaterial,
    onToggleTexture,
    onReplaceTexture,
    getUvExtracts,
    armatures,
    bones,
    selectedBoneId,
    onSelectBone,
    onResetBone,
    onResetAllBones,
    animations,
    activeClipIndex,
    animPlaying,
    animTime,
    animDuration,
    animSpeed,
    animLoop,
    onSelectAnimation,
    onTogglePlay,
    onScrubAnimation,
    onAnimationConfig,
    options,
    onUpdateOptions,
    stats,
    report,
    missingCount,
    onOpenMissing,
    recentProjects,
    onLoadSample,
    onCloseMobile,
  } = props;

  const [uvTexChannel, setUvTexChannel] = useState<TextureChannelKey>('map');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingReplaceRef = useRef<{ matId: string; channel: TextureChannelKey } | null>(null);

  const activeMat =
    materials.find((m) => m.id === selectedMaterialId) ?? materials[0] ?? null;
  const selectedBone =
    bones.find((b) => b.id === selectedBoneId) ?? bones[0] ?? null;

  const triggerTextureUpload = (matId: string, channel: TextureChannelKey) => {
    pendingReplaceRef.current = { matId, channel };
    fileInputRef.current?.click();
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: typeof Box }> = [
    { id: 'object', label: 'Object', icon: Box },
    { id: 'material', label: 'Material', icon: Palette },
    { id: 'rig', label: 'Rig', icon: Bone },
    { id: 'scene', label: 'Scene', icon: Sliders },
  ];

  const renderVec3Editor = (
    label: string,
    values: [number, number, number],
    step: number,
    onChange: (next: [number, number, number]) => void,
    unit = '',
  ) => (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-studio-muted">
        <span>{label}</span>
        {unit && <span className="font-mono text-[10px] text-studio-subtle">{unit}</span>}
      </div>
      <div className="grid grid-cols-3 gap-1">
        {(['X', 'Y', 'Z'] as const).map((axis, idx) => (
          <label
            key={axis}
            className="flex items-center overflow-hidden rounded border border-studio-border bg-studio-bg focus-within:border-studio-accent"
          >
            <span
              className={`px-1.5 font-mono text-[10px] font-semibold ${
                idx === 0 ? 'text-red-400' : idx === 1 ? 'text-emerald-400' : 'text-sky-400'
              }`}
            >
              {axis}
            </span>
            <input
              type="number"
              step={step}
              value={values[idx]}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (!Number.isFinite(n)) return;
                const copy: [number, number, number] = [...values];
                copy[idx] = n;
                onChange(copy);
              }}
              className="w-full bg-transparent py-1 pr-1 font-mono text-[11px] text-studio-text tabular-nums outline-none"
            />
          </label>
        ))}
      </div>
    </div>
  );

  return (
    <aside
      aria-label="Properties and Material Inspector"
      className="flex h-full w-76 shrink-0 flex-col border-l border-studio-border bg-studio-panel select-none"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.tga,.tif,.tiff"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          const pending = pendingReplaceRef.current;
          if (f && pending) {
            onReplaceTexture(pending.matId, pending.channel, f);
          }
          e.target.value = '';
        }}
      />

      {/* Tab Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-studio-border px-1.5">
        <div className="flex flex-1 items-center gap-0.5" role="tablist" aria-label="Inspector Tabs">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeTab(t.id)}
                className={`flex h-7 flex-1 items-center justify-center gap-1 rounded px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-studio-elevated text-studio-text'
                    : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                }`}
              >
                <Icon className="h-3 w-3" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close inspector panel"
            className="ml-1 rounded p-0.5 text-studio-muted hover:bg-studio-surface hover:text-studio-text lg:hidden"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Tab Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
        {/* OBJECT TAB */}
        {tab === 'object' && (
          <div className="space-y-4">
            {!selectedTransform ? (
              <div className="rounded-md border border-studio-border bg-studio-bg p-4 text-center text-xs text-studio-subtle">
                Click any object in the 3D viewport or Scene Hierarchy to inspect and edit its transform.
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-semibold text-studio-text">
                      {selectedTransform.name}
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateTransform(selectedTransform.id, {
                          position: [0, 0, 0],
                          rotationDeg: [0, 0, 0],
                          scale: [1, 1, 1],
                        })
                      }
                      title="Reset Transform"
                      className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-studio-muted hover:bg-studio-surface hover:text-studio-text"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  </div>
                  <div className="text-[11px] text-studio-subtle">
                    {selectedTransform.kind}
                    {selectedTransform.vertices > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono tabular-nums">
                          {formatCount(selectedTransform.vertices)} verts
                        </span>
                      </>
                    )}
                    {selectedTransform.triangles > 0 && (
                      <>
                        {' · '}
                        <span className="font-mono tabular-nums">
                          {formatCount(selectedTransform.triangles)} tris
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-3 border-t border-studio-border pt-3">
                  {renderVec3Editor(
                    'Position',
                    selectedTransform.position,
                    0.05,
                    (position) => onUpdateTransform(selectedTransform.id, { position }),
                    'm',
                  )}
                  {renderVec3Editor(
                    'Rotation',
                    selectedTransform.rotationDeg,
                    1,
                    (rotationDeg) => onUpdateTransform(selectedTransform.id, { rotationDeg }),
                    'deg',
                  )}
                  {renderVec3Editor(
                    'Scale',
                    selectedTransform.scale,
                    0.05,
                    (scale) => onUpdateTransform(selectedTransform.id, { scale }),
                  )}
                </div>

                {selectedTransform.dimensions.some((d) => d > 0) && (
                  <div className="space-y-1.5 border-t border-studio-border pt-3">
                    <div className="text-[11px] font-medium text-studio-muted">Bounding Size</div>
                    <div className="grid grid-cols-3 gap-1 font-mono text-[11px] text-studio-text tabular-nums">
                      <div className="rounded bg-studio-bg px-2 py-1">
                        X {selectedTransform.dimensions[0]}
                      </div>
                      <div className="rounded bg-studio-bg px-2 py-1">
                        Y {selectedTransform.dimensions[1]}
                      </div>
                      <div className="rounded bg-studio-bg px-2 py-1">
                        Z {selectedTransform.dimensions[2]}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-2 border-t border-studio-border pt-3">
                  <div className="text-[11px] font-medium text-studio-muted">Visibility & Shadows</div>
                  <div className="flex flex-col gap-1.5">
                    <label className="flex cursor-pointer items-center justify-between text-xs text-studio-muted hover:text-studio-text">
                      <span>Visible</span>
                      <input
                        type="checkbox"
                        checked={selectedTransform.visible}
                        onChange={(e) =>
                          onUpdateTransform(selectedTransform.id, { visible: e.target.checked })
                        }
                        className="accent-studio-accent"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between text-xs text-studio-muted hover:text-studio-text">
                      <span>Cast Shadow</span>
                      <input
                        type="checkbox"
                        checked={selectedTransform.castShadow}
                        onChange={(e) =>
                          onUpdateTransform(selectedTransform.id, { castShadow: e.target.checked })
                        }
                        className="accent-studio-accent"
                      />
                    </label>
                    <label className="flex cursor-pointer items-center justify-between text-xs text-studio-muted hover:text-studio-text">
                      <span>Receive Shadow</span>
                      <input
                        type="checkbox"
                        checked={selectedTransform.receiveShadow}
                        onChange={(e) =>
                          onUpdateTransform(selectedTransform.id, {
                            receiveShadow: e.target.checked,
                          })
                        }
                        className="accent-studio-accent"
                      />
                    </label>
                  </div>
                </div>

                {selectedTransform.uvChannels.length > 0 && (
                  <div className="space-y-1 border-t border-studio-border pt-3">
                    <div className="text-[11px] font-medium text-studio-muted">UV Channels</div>
                    <div className="font-mono text-[11px] text-studio-text">
                      {selectedTransform.uvChannels.join(' · ')}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* MATERIAL TAB */}
        {tab === 'material' && (
          <div className="space-y-3">
            {missingCount > 0 && (
              <button
                type="button"
                onClick={onOpenMissing}
                className="flex w-full items-center justify-between rounded-md border border-studio-warning/40 bg-studio-warning/10 px-2.5 py-1.5 text-left text-[11px] text-studio-warning hover:bg-studio-warning/20"
              >
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {missingCount} missing external texture(s)
                </span>
                <span className="font-semibold underline">Locate</span>
              </button>
            )}

            {materials.length === 0 ? (
              <div className="rounded-md border border-studio-border bg-studio-bg p-4 text-center text-xs text-studio-subtle">
                No materials detected in the active scene.
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <label htmlFor="mat-slot-select" className="text-[11px] font-medium text-studio-muted">
                    Material Slot ({materials.length})
                  </label>
                  <select
                    id="mat-slot-select"
                    value={activeMat?.id ?? ''}
                    onChange={(e) => onSelectMaterial(e.target.value)}
                    className="h-7.5 w-full rounded-md border border-studio-border bg-studio-bg px-2 text-xs text-studio-text focus:border-studio-accent focus:outline-none"
                  >
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.assignedMeshes.length})
                      </option>
                    ))}
                  </select>
                </div>

                {activeMat && (
                  <>
                    <div className="space-y-2 border-t border-studio-border pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-studio-muted">Base</span>
                          <input
                            type="color"
                            aria-label="Base color"
                            value={activeMat.color}
                            onChange={(e) =>
                              onUpdateMaterial(activeMat.id, { color: e.target.value })
                            }
                            className="h-5 w-7 cursor-pointer rounded border border-studio-border bg-transparent p-0"
                          />
                          <span className="font-mono text-[10px] text-studio-subtle">
                            {activeMat.color.toUpperCase()}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-studio-muted">Emissive</span>
                          <input
                            type="color"
                            aria-label="Emissive color"
                            value={activeMat.emissive}
                            onChange={(e) =>
                              onUpdateMaterial(activeMat.id, { emissive: e.target.value })
                            }
                            className="h-5 w-7 cursor-pointer rounded border border-studio-border bg-transparent p-0"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-2.5 gap-y-2">
                        <SliderRow
                          label="Roughness"
                          value={activeMat.roughness}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => onUpdateMaterial(activeMat.id, { roughness: v })}
                        />
                        <SliderRow
                          label="Metallic"
                          value={activeMat.metalness}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => onUpdateMaterial(activeMat.id, { metalness: v })}
                        />
                        <SliderRow
                          label="Opacity"
                          value={activeMat.opacity}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => onUpdateMaterial(activeMat.id, { opacity: v })}
                        />
                        <SliderRow
                          label="Normal"
                          value={activeMat.normalScale}
                          min={0}
                          max={3}
                          step={0.05}
                          onChange={(v) => onUpdateMaterial(activeMat.id, { normalScale: v })}
                        />
                        <SliderRow
                          label="Glow"
                          value={activeMat.emissiveIntensity}
                          min={0}
                          max={3}
                          step={0.05}
                          onChange={(v) =>
                            onUpdateMaterial(activeMat.id, { emissiveIntensity: v })
                          }
                        />
                        {activeMat.type === 'MeshPhysical' && (
                          <SliderRow
                            label="Clearcoat"
                            value={activeMat.clearcoat}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => onUpdateMaterial(activeMat.id, { clearcoat: v })}
                          />
                        )}
                      </div>

                      <div className="flex items-center justify-between pt-0.5 text-[11px] text-studio-muted">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={activeMat.doubleSided}
                            onChange={(e) =>
                              onUpdateMaterial(activeMat.id, { doubleSided: e.target.checked })
                            }
                            className="accent-studio-accent"
                          />
                          Double Sided
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={activeMat.wireframe}
                            onChange={(e) =>
                              onUpdateMaterial(activeMat.id, { wireframe: e.target.checked })
                            }
                            className="accent-studio-accent"
                          />
                          Wireframe
                        </label>
                      </div>
                    </div>

                    {/* Texture Maps Inspector */}
                    <div className="space-y-1.5 border-t border-studio-border pt-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-studio-text">
                          Texture Maps
                        </span>
                        <span className="font-mono text-[10px] text-studio-subtle tabular-nums">
                          {activeMat.textures.filter((t) => t.assigned).length}/{activeMat.textures.length}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {activeMat.textures.map((tex) => (
                          <div
                            key={tex.channel}
                            className={`flex items-center gap-2 rounded border px-1.5 py-1 transition-colors ${
                              uvTexChannel === tex.channel
                                ? 'border-studio-accent/60 bg-studio-bg'
                                : 'border-studio-border bg-studio-bg/60'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setUvTexChannel(tex.channel)}
                              title={`Preview ${tex.label} in UV viewer`}
                              className="h-7 w-7 shrink-0 overflow-hidden rounded border border-studio-border bg-studio-surface"
                            >
                              {tex.previewUrl ? (
                                <img
                                  src={tex.previewUrl}
                                  alt={tex.name}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-[9px] text-studio-subtle">
                                  None
                                </div>
                              )}
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[11px] font-medium text-studio-text">
                                {tex.label}
                              </div>
                              <div className="truncate font-mono text-[10px] text-studio-subtle tabular-nums">
                                {tex.assigned
                                  ? `${tex.width}×${tex.height} · ${tex.colorSpace}`
                                  : 'Unassigned'}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-0.5">
                              {tex.assigned && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onToggleTexture(activeMat.id, tex.channel, !tex.enabled)
                                  }
                                  aria-label={`${tex.enabled ? 'Disable' : 'Enable'} ${tex.label} map`}
                                  title={tex.enabled ? 'Disable map' : 'Enable map'}
                                  className="flex h-6 w-6 items-center justify-center rounded text-studio-muted hover:bg-studio-surface hover:text-studio-text"
                                >
                                  {tex.enabled ? (
                                    <Eye className="h-3 w-3" />
                                  ) : (
                                    <EyeOff className="h-3 w-3 opacity-50" />
                                  )}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => triggerTextureUpload(activeMat.id, tex.channel)}
                                aria-label={`Replace ${tex.label} texture`}
                                title="Load / Replace image"
                                className="flex h-6 w-6 items-center justify-center rounded text-studio-muted hover:bg-studio-surface hover:text-studio-text"
                              >
                                <Upload className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Interactive UV Map Preview */}
                    <div className="border-t border-studio-border pt-3">
                      <UvPreviewCanvas
                        extracts={getUvExtracts(activeMat.id)}
                        textureUrl={
                          activeMat.textures.find((t) => t.channel === uvTexChannel)?.previewUrl ??
                          activeMat.textures.find((t) => t.channel === 'map')?.previewUrl ??
                          null
                        }
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* RIG & POSE TAB */}
        {tab === 'rig' && (
          <div className="space-y-4">
            {bones.length === 0 ? (
              <div className="rounded-md border border-studio-border bg-studio-bg p-4 text-center text-xs text-studio-subtle">
                This model has no armature or skeleton bones. Load the Atlas Rigged Mech sample or import a rigged .glb, .fbx, or .blend model.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs font-semibold text-studio-text">
                      {armatures[0]?.name || 'Armature'}
                    </div>
                    <div className="text-[11px] text-studio-subtle tabular-nums">
                      {armatures.length} rig · {bones.length} bones
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onResetAllBones}
                    className="flex items-center gap-1 rounded border border-studio-border bg-studio-surface px-2 py-1 text-[11px] font-medium text-studio-text hover:bg-studio-elevated"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Rest Pose
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateOptions({
                        poseMode: !options.poseMode,
                        showSkeleton: !options.poseMode ? true : options.showSkeleton,
                        transformMode: !options.poseMode ? 'rotate' : options.transformMode,
                      })
                    }
                    aria-pressed={options.poseMode}
                    className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      options.poseMode
                        ? 'border-studio-accent bg-studio-accent text-white'
                        : 'border-studio-border bg-studio-surface text-studio-muted hover:text-studio-text'
                    }`}
                  >
                    {options.poseMode ? 'Pose Mode: ON' : 'Enter Pose Mode'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateOptions({ showSkeleton: !options.showSkeleton })}
                    aria-pressed={options.showSkeleton}
                    className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      options.showSkeleton
                        ? 'border-studio-border-strong bg-studio-elevated text-studio-text'
                        : 'border-studio-border bg-studio-surface text-studio-muted hover:text-studio-text'
                    }`}
                  >
                    {options.showSkeleton ? 'Skeleton: Shown' : 'Show Skeleton'}
                  </button>
                </div>

                {/* Selected Bone Transform Controls */}
                {selectedBone && (
                  <div className="space-y-2.5 border-t border-studio-border pt-3">
                    <div className="flex items-center justify-between">
                      <span className="truncate font-semibold text-studio-text">
                        Bone: {selectedBone.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => onResetBone(selectedBone.id)}
                        className="text-[10px] text-studio-muted hover:text-studio-accent"
                      >
                        Reset Bone
                      </button>
                    </div>
                    {renderVec3Editor(
                      'Bone Rotation',
                      selectedBone.rotationDeg,
                      2,
                      (rotationDeg) => onUpdateTransform(selectedBone.id, { rotationDeg }),
                      'deg',
                    )}
                    {renderVec3Editor(
                      'Bone Position',
                      selectedBone.position,
                      0.02,
                      (position) => onUpdateTransform(selectedBone.id, { position }),
                      'm',
                    )}
                  </div>
                )}

                {/* Bone Hierarchy List */}
                <div className="space-y-1 border-t border-studio-border pt-3">
                  <div className="text-[11px] font-semibold text-studio-muted">Bone Hierarchy</div>
                  <div className="max-h-44 overflow-y-auto rounded-md border border-studio-border bg-studio-bg py-1">
                    {bones.map((bone) => (
                      <button
                        key={bone.id}
                        type="button"
                        onClick={() => onSelectBone(bone.id)}
                        className={`flex h-6 w-full items-center gap-1.5 pr-2 text-left text-[11px] transition-colors ${
                          selectedBone?.id === bone.id
                            ? 'bg-studio-accent-dim text-studio-text'
                            : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                        }`}
                        style={{ paddingLeft: 8 + bone.depth * 10 }}
                      >
                        <Bone className="h-3 w-3 shrink-0 opacity-70" />
                        <span className="truncate">{bone.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            {/* Animation Playback */}
            <div className="space-y-2.5 border-t border-studio-border pt-3">
              <div className="text-[11px] font-semibold text-studio-text">
                Animations ({animations.length})
              </div>
              {animations.length === 0 ? (
                <div className="text-[11px] text-studio-subtle">
                  No keyframe animation clips embedded in this asset.
                </div>
              ) : (
                <>
                  <select
                    aria-label="Animation clip"
                    value={activeClipIndex >= 0 ? activeClipIndex : 0}
                    onChange={(e) => onSelectAnimation(Number(e.target.value))}
                    className="h-8 w-full rounded-md border border-studio-border bg-studio-bg px-2 text-xs text-studio-text focus:border-studio-accent focus:outline-none"
                  >
                    {animations.map((a) => (
                      <option key={a.index} value={a.index}>
                        {a.name} ({a.duration}s)
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onTogglePlay}
                      className="flex h-8 w-20 shrink-0 items-center justify-center gap-1 rounded-md bg-studio-accent font-medium text-white hover:bg-studio-accent-hover"
                    >
                      {animPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      <span>{animPlaying ? 'Pause' : 'Play'}</span>
                    </button>
                    <input
                      type="range"
                      aria-label="Animation timeline"
                      className="studio-slider flex-1"
                      min={0}
                      max={Math.max(0.01, animDuration)}
                      step={0.01}
                      value={animTime}
                      onChange={(e) => onScrubAnimation(Number(e.target.value))}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-studio-muted">
                    <span className="font-mono tabular-nums">
                      {animTime.toFixed(2)}s / {animDuration.toFixed(2)}s
                    </span>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Playback speed"
                        value={animSpeed}
                        onChange={(e) => onAnimationConfig(Number(e.target.value), animLoop)}
                        className="rounded border border-studio-border bg-studio-bg px-1.5 py-0.5 font-mono text-[10px] text-studio-text"
                      >
                        <option value={0.25}>0.25×</option>
                        <option value={0.5}>0.5×</option>
                        <option value={1}>1.0×</option>
                        <option value={2}>2.0×</option>
                      </select>
                      <label className="flex cursor-pointer items-center gap-1">
                        <input
                          type="checkbox"
                          checked={animLoop}
                          onChange={(e) => onAnimationConfig(animSpeed, e.target.checked)}
                          className="accent-studio-accent"
                        />
                        Loop
                      </label>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* SCENE & BLEND INFO TAB */}
        {tab === 'scene' && (
          <div className="space-y-4">
            {/* Lighting & Environment */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold text-studio-text">Lighting & Viewport</div>
              <div className="grid grid-cols-3 gap-1">
                {LIGHTING_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onUpdateOptions({ lightingPreset: p.id })}
                    className={`rounded border px-2 py-1 text-[11px] transition-colors ${
                      options.lightingPreset === p.id
                        ? 'border-studio-accent bg-studio-accent-dim text-studio-text'
                        : 'border-studio-border bg-studio-bg text-studio-muted hover:text-studio-text'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Exposure"
                value={options.exposure}
                min={0.4}
                max={2.2}
                step={0.05}
                onChange={(exposure) => onUpdateOptions({ exposure })}
              />
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-studio-muted">Background Color</span>
                <input
                  type="color"
                  aria-label="Viewport background color"
                  value={options.backgroundColor}
                  onChange={(e) => onUpdateOptions({ backgroundColor: e.target.value })}
                  className="h-6 w-8 cursor-pointer rounded border border-studio-border bg-transparent p-0"
                />
              </div>
            </div>

            {/* Compatibility Report */}
            {report && (
              <div className="space-y-2 border-t border-studio-border pt-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-studio-text">
                    Compatibility Report
                  </span>
                  <span className="font-mono text-[10px] text-studio-subtle">
                    {report.blenderVersion || report.sourceFormat.toUpperCase()}
                  </span>
                </div>
                <div className="rounded-md border border-studio-border bg-studio-bg p-2.5 text-[11px] text-studio-muted">
                  <div className="font-medium text-studio-text">{report.filename}</div>
                  <div className="mt-0.5 text-[10px] text-studio-subtle">
                    Pipeline: {report.pipelineUsed}
                    {report.pointerSize ? ` · ${report.pointerSize * 8}-bit ${report.endianness}` : ''}
                    {report.compression && report.compression !== 'none' ? ` · ${report.compression}` : ''}
                  </div>
                  {report.warnings.length > 0 && (
                    <div className="mt-2 space-y-1 text-studio-warning">
                      {report.warnings.map((w, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {report.notes.length > 0 && (
                    <div className="mt-2 space-y-1 text-studio-muted">
                      {report.notes.map((n, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-studio-success" />
                          <span>{n}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Model Statistics */}
            <div className="space-y-1.5 border-t border-studio-border pt-3">
              <div className="text-[11px] font-semibold text-studio-text">Scene Statistics</div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border border-studio-border bg-studio-bg p-2.5 font-mono text-[11px] tabular-nums">
                <StatRow label="Vertices" value={formatCount(stats.vertices)} />
                <StatRow label="Edges" value={formatCount(stats.edges)} />
                <StatRow label="Faces" value={formatCount(stats.faces)} />
                <StatRow label="Objects" value={String(stats.objects)} />
                <StatRow label="Meshes" value={String(stats.meshes)} />
                <StatRow label="Materials" value={String(stats.materials)} />
                <StatRow label="Textures" value={String(stats.textures)} />
                <StatRow label="Bones" value={String(stats.bones)} />
                <StatRow label="UV Maps" value={stats.uvChannels.length ? stats.uvChannels.join(',') : '0'} />
                <StatRow label="Anims" value={String(stats.animations)} />
              </dl>
            </div>

            {/* Recent Projects */}
            {recentProjects.length > 0 && (
              <div className="space-y-1.5 border-t border-studio-border pt-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-studio-text">
                  <Clock className="h-3 w-3 text-studio-subtle" />
                  Recent Projects
                </div>
                <div className="space-y-1">
                  {recentProjects.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!item.sampleId}
                      onClick={() => item.sampleId && onLoadSample(item.sampleId)}
                      className="flex w-full items-center justify-between rounded border border-studio-border bg-studio-bg px-2.5 py-1.5 text-left text-[11px] transition-colors hover:bg-studio-surface disabled:cursor-default disabled:opacity-75"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-studio-text">{item.name}</div>
                        <div className="font-mono text-[10px] text-studio-subtle tabular-nums">
                          {item.format.toUpperCase()} · {formatCount(item.vertices)} verts
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-studio-muted">{label}</span>
        <span className="font-mono text-[10px] text-studio-text tabular-nums">
          {value.toFixed(2)}
        </span>
      </div>
      <input
        type="range"
        aria-label={label}
        className="studio-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="font-sans text-studio-subtle">{label}</dt>
      <dd className="text-studio-text">{value}</dd>
    </div>
  );
}
