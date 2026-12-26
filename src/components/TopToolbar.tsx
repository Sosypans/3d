import { useState, useRef, useEffect } from 'react';
import {
  Box,
  Bone,
  Camera,
  ChevronDown,
  Cpu,
  Download,
  Focus,
  FolderOpen,
  Grid3x3,
  Layers,
  Maximize2,
  MousePointer2,
  Move,
  PanelLeft,
  PanelRight,
  Redo2,
  Rotate3d,
  RotateCcw,
  Scaling,
  Sun,
  Undo2,
} from 'lucide-react';
import { SAMPLE_MODELS_META } from '../engine/sampleModels';
import type {
  CameraViewPreset,
  PipelineStatus,
  ShadingMode,
  TransformMode,
  ViewportOptions,
} from '../types/scene';

interface TopToolbarProps {
  options: ViewportOptions;
  onUpdateOptions: (patch: Partial<ViewportOptions>) => void;
  onCameraPreset: (preset: CameraViewPreset) => void;
  onFocusSelected: () => void;
  onResetCamera: () => void;
  onOpenImport: () => void;
  onLoadSample: (id: string) => void;
  activeSampleId: string | null;
  onOpenExport: () => void;
  onOpenPipeline: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  leftOpen: boolean;
  rightOpen: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  pipeline: PipelineStatus | null;
  missingCount: number;
  onOpenMissing: () => void;
}

const TRANSFORM_TOOLS: Array<{ id: TransformMode; label: string; key: string; icon: typeof Move }> = [
  { id: 'select', label: 'Select', key: 'Q', icon: MousePointer2 },
  { id: 'translate', label: 'Move', key: 'G', icon: Move },
  { id: 'rotate', label: 'Rotate', key: 'R', icon: Rotate3d },
  { id: 'scale', label: 'Scale', key: 'S', icon: Scaling },
];

const SHADING_MODES: Array<{ id: ShadingMode; label: string; short: string }> = [
  { id: 'wireframe', label: 'Wireframe', short: 'Wire' },
  { id: 'solid', label: 'Solid Clay', short: 'Solid' },
  { id: 'material', label: 'Material Preview', short: 'Material' },
  { id: 'rendered', label: 'Rendered PBR', short: 'Rendered' },
];

const CAMERA_PRESETS: Array<{ id: CameraViewPreset; label: string; shortcut: string }> = [
  { id: 'perspective', label: 'Perspective', shortcut: '0' },
  { id: 'front', label: 'Front (+Z)', shortcut: '1' },
  { id: 'back', label: 'Back (-Z)', shortcut: 'Ctrl+1' },
  { id: 'right', label: 'Right (+X)', shortcut: '3' },
  { id: 'left', label: 'Left (-X)', shortcut: 'Ctrl+3' },
  { id: 'top', label: 'Top (+Y)', shortcut: '7' },
  { id: 'bottom', label: 'Bottom (-Y)', shortcut: 'Ctrl+7' },
  { id: 'iso', label: 'Isometric', shortcut: '5' },
];

export function TopToolbar({
  options,
  onUpdateOptions,
  onCameraPreset,
  onFocusSelected,
  onResetCamera,
  onOpenImport,
  onLoadSample,
  activeSampleId,
  onOpenExport,
  onOpenPipeline,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  leftOpen,
  rightOpen,
  onToggleLeft,
  onToggleRight,
  pipeline,
  missingCount,
  onOpenMissing,
}: TopToolbarProps) {
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const sampleRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (sampleRef.current && !sampleRef.current.contains(e.target as Node)) setSamplesOpen(false);
      if (viewRef.current && !viewRef.current.contains(e.target as Node)) setViewMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, []);

  return (
    <header className="relative z-30 flex h-12 w-full shrink-0 items-center justify-between gap-2 border-b border-studio-border bg-studio-panel px-2.5 text-xs select-none">
      {/* Left Zone: Brand + Panel toggle + Import / Samples */}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleLeft}
          aria-label={leftOpen ? 'Hide scene hierarchy panel' : 'Show scene hierarchy panel'}
          title="Toggle Outliner"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors ${
            leftOpen
              ? 'border-studio-border-strong bg-studio-elevated text-studio-text'
              : 'border-transparent text-studio-muted hover:bg-studio-surface hover:text-studio-text'
          }`}
        >
          <PanelLeft className="h-4 w-4" />
        </button>

        <div className="flex shrink-0 items-center gap-1.5 pr-2">
          <div className="flex h-6 w-6 items-center justify-center rounded bg-studio-accent text-white">
            <Box className="h-3.5 w-3.5 stroke-[2.2]" />
          </div>
          <span className="hidden text-sm font-semibold tracking-tight text-studio-text whitespace-nowrap sm:inline">
            BlendCraft
          </span>
        </div>

        <div className="h-5 w-px bg-studio-border" />

        <button
          type="button"
          onClick={onOpenImport}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-studio-border-strong bg-studio-surface px-2.5 font-medium text-studio-text transition-colors hover:bg-studio-elevated whitespace-nowrap"
        >
          <FolderOpen className="h-3.5 w-3.5 text-studio-accent" />
          <span>Import</span>
        </button>

        <div className="relative hidden md:block" ref={sampleRef}>
          <button
            type="button"
            onClick={() => setSamplesOpen((v) => !v)}
            aria-expanded={samplesOpen}
            className="flex h-8 shrink-0 items-center gap-1 rounded-md px-2 text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text whitespace-nowrap"
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Samples</span>
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>
          {samplesOpen && (
            <div className="absolute left-0 top-10 z-50 w-72 rounded-lg border border-studio-border-strong bg-studio-panel p-1.5 shadow-2xl">
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-studio-subtle">
                Built-in Showcase Assets
              </div>
              {SAMPLE_MODELS_META.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => {
                    onLoadSample(sample.id);
                    setSamplesOpen(false);
                  }}
                  className={`flex w-full flex-col items-start rounded-md px-2.5 py-2 text-left transition-colors ${
                    activeSampleId === sample.id
                      ? 'bg-studio-accent-dim text-studio-text'
                      : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                  }`}
                >
                  <span className="text-xs font-medium text-studio-text">{sample.name}</span>
                  <span className="mt-0.5 text-[11px] text-studio-subtle">{sample.subtitle}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Undo / Redo */}
        <div className="hidden items-center gap-0.5 pl-1 lg:flex">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label="Undo last action"
            title="Undo (Ctrl+Z)"
            className="flex h-7 w-7 items-center justify-center rounded text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label="Redo last action"
            title="Redo (Ctrl+Shift+Z)"
            className="flex h-7 w-7 items-center justify-center rounded text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Center Zone: Transform & Shading Modes */}
      <div className="hidden items-center gap-2 xl:flex">
        {/* Transform Tools */}
        <div className="flex items-center gap-0.5 rounded-md border border-studio-border bg-studio-bg p-0.5">
          {TRANSFORM_TOOLS.map((tool) => {
            const Icon = tool.icon;
            const active = options.transformMode === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                onClick={() => onUpdateOptions({ transformMode: tool.id })}
                aria-label={`${tool.label} tool (${tool.key})`}
                aria-pressed={active}
                title={`${tool.label} (${tool.key})`}
                className={`flex h-7 items-center gap-1 rounded px-2 font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-studio-accent text-white'
                    : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="text-[11px]">{tool.label}</span>
              </button>
            );
          })}
        </div>

        {/* Shading Modes */}
        <div className="flex items-center gap-0.5 rounded-md border border-studio-border bg-studio-bg p-0.5">
          {SHADING_MODES.map((m) => {
            const active = options.shadingMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onUpdateOptions({ shadingMode: m.id })}
                aria-label={`Shading mode: ${m.label}`}
                aria-pressed={active}
                title={m.label}
                className={`h-7 rounded px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-studio-elevated text-studio-text'
                    : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                }`}
              >
                {m.short}
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Zone: Quick Toggles, Camera Views, Pipeline, Export */}
      <div className="flex shrink-0 items-center gap-1">
        <div className="hidden items-center gap-0.5 md:flex">
          <button
            type="button"
            onClick={() => onUpdateOptions({ showGrid: !options.showGrid })}
            aria-label="Toggle ground grid"
            aria-pressed={options.showGrid}
            title="Toggle Grid"
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
              options.showGrid ? 'bg-studio-surface text-studio-text' : 'text-studio-subtle hover:text-studio-text'
            }`}
          >
            <Grid3x3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onUpdateOptions({ showShadows: !options.showShadows })}
            aria-label="Toggle shadows"
            aria-pressed={options.showShadows}
            title="Toggle Shadows"
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
              options.showShadows ? 'bg-studio-surface text-studio-text' : 'text-studio-subtle hover:text-studio-text'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onUpdateOptions({ showSkeleton: !options.showSkeleton })}
            aria-label="Toggle skeleton overlay"
            aria-pressed={options.showSkeleton}
            title="Toggle Skeleton"
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
              options.showSkeleton ? 'bg-studio-accent-dim text-studio-accent' : 'text-studio-subtle hover:text-studio-text'
            }`}
          >
            <Bone className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdateOptions({
                cameraMode: options.cameraMode === 'perspective' ? 'orthographic' : 'perspective',
              })
            }
            aria-label={`Switch to ${options.cameraMode === 'perspective' ? 'orthographic' : 'perspective'} camera`}
            title={`Camera: ${options.cameraMode === 'perspective' ? 'Perspective' : 'Orthographic'} (5)`}
            className="h-7 rounded px-2 font-mono text-[11px] text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text whitespace-nowrap"
          >
            {options.cameraMode === 'perspective' ? 'PERSP' : 'ORTHO'}
          </button>
        </div>

        {/* View dropdown */}
        <div className="relative hidden sm:block" ref={viewRef}>
          <button
            type="button"
            onClick={() => setViewMenuOpen((v) => !v)}
            aria-expanded={viewMenuOpen}
            className="flex h-8 items-center gap-1 rounded-md px-2 text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text whitespace-nowrap"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>View</span>
            <ChevronDown className="h-3 w-3 opacity-70" />
          </button>
          {viewMenuOpen && (
            <div className="absolute right-0 top-10 z-50 w-48 rounded-lg border border-studio-border-strong bg-studio-panel p-1.5 shadow-2xl">
              {CAMERA_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onCameraPreset(p.id);
                    setViewMenuOpen(false);
                  }}
                  className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-studio-text hover:bg-studio-surface"
                >
                  <span>{p.label}</span>
                  <span className="font-mono text-[10px] text-studio-subtle">{p.shortcut}</span>
                </button>
              ))}
              <div className="my-1 h-px bg-studio-border" />
              <button
                type="button"
                onClick={() => {
                  onFocusSelected();
                  setViewMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-studio-text hover:bg-studio-surface"
              >
                <span className="flex items-center gap-1.5">
                  <Focus className="h-3 w-3" /> Focus Selected
                </span>
                <span className="font-mono text-[10px] text-studio-subtle">F</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetCamera();
                  setViewMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-xs text-studio-text hover:bg-studio-surface"
              >
                <span className="flex items-center gap-1.5">
                  <RotateCcw className="h-3 w-3" /> Reset Camera
                </span>
                <span className="font-mono text-[10px] text-studio-subtle">Home</span>
              </button>
              <div className="my-1 h-px bg-studio-border" />
              <div className="px-2.5 py-1 text-[10px] font-medium text-studio-subtle">Shading</div>
              <div className="grid grid-cols-2 gap-1 px-1 pb-1">
                {SHADING_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      onUpdateOptions({ shadingMode: m.id });
                      setViewMenuOpen(false);
                    }}
                    className={`rounded px-2 py-1 text-[11px] ${
                      options.shadingMode === m.id
                        ? 'bg-studio-elevated text-studio-text'
                        : 'text-studio-muted hover:bg-studio-surface'
                    }`}
                  >
                    {m.short}
                  </button>
                ))}
              </div>
              <div className="my-1 h-px bg-studio-border" />
              <button
                type="button"
                onClick={() => {
                  onUpdateOptions({ showFloor: !options.showFloor });
                  setViewMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs text-studio-text hover:bg-studio-surface"
              >
                <span>Studio Floor</span>
                <span className="font-mono text-[10px] text-studio-muted">
                  {options.showFloor ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateOptions({ showBackground: !options.showBackground });
                  setViewMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs text-studio-text hover:bg-studio-surface"
              >
                <span>Viewport Background</span>
                <span className="font-mono text-[10px] text-studio-muted">
                  {options.showBackground ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdateOptions({ showLighting: !options.showLighting });
                  setViewMenuOpen(false);
                }}
                className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs text-studio-text hover:bg-studio-surface"
              >
                <span>Scene Lights</span>
                <span className="font-mono text-[10px] text-studio-muted">
                  {options.showLighting ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onFocusSelected}
          aria-label="Focus camera on selected object"
          title="Focus Selected (F)"
          className="hidden h-7 w-7 items-center justify-center rounded text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text lg:flex"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>

        {missingCount > 0 && (
          <button
            type="button"
            onClick={onOpenMissing}
            className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-studio-warning/40 bg-studio-warning/10 px-2 text-[11px] font-medium text-studio-warning hover:bg-studio-warning/20 whitespace-nowrap"
          >
            <span>{missingCount} Missing</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenPipeline}
          aria-label="Open Blender compatibility pipeline info"
          title={
            pipeline?.blenderInstalled
              ? `Blender connected: ${pipeline.blenderVersion}`
              : 'Blender Pipeline & Script'
          }
          className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-studio-border px-2 text-[11px] text-studio-muted transition-colors hover:bg-studio-surface hover:text-studio-text sm:flex whitespace-nowrap"
        >
          <Cpu className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">.blend</span>
        </button>

        <button
          type="button"
          onClick={onOpenExport}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-studio-accent px-3 font-semibold text-white transition-colors hover:bg-studio-accent-hover whitespace-nowrap"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export</span>
        </button>

        <button
          type="button"
          onClick={onToggleRight}
          aria-label={rightOpen ? 'Hide inspector panel' : 'Show inspector panel'}
          title="Toggle Inspector"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors ${
            rightOpen
              ? 'border-studio-border-strong bg-studio-elevated text-studio-text'
              : 'border-transparent text-studio-muted hover:bg-studio-surface hover:text-studio-text'
          }`}
        >
          <PanelRight className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
