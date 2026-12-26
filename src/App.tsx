import { useCallback, useEffect, useRef, useState } from 'react';
import { UploadCloud, AlertCircle, X } from 'lucide-react';
import { AxisGizmo } from './components/AxisGizmo';
import { ExportModal } from './components/ExportModal';
import { InspectorPanel, type InspectorTab } from './components/InspectorPanel';
import { MissingAssetsModal } from './components/MissingAssetsModal';
import { OutlinerPanel } from './components/OutlinerPanel';
import { PipelineModal } from './components/PipelineModal';
import { StatusBar } from './components/StatusBar';
import { TopToolbar } from './components/TopToolbar';
import { runExport } from './engine/exportEngine';
import { importModelFiles, loadTextureFromFile } from './engine/modelLoader';
import { buildSampleModel } from './engine/sampleModels';
import { ViewportController, type SceneSnapshot } from './engine/ViewportController';
import { matchTextureFile } from './core/uvMath';
import type {
  BlendCompatibilityReport,
  CameraViewPreset,
  ExportOptions,
  HistoryCommand,
  ModelStats,
  PipelineStatus,
  RecentProject,
  SelectedTransform,
  TextureChannelKey,
  ViewportOptions,
} from './types/scene';

const INITIAL_OPTIONS: ViewportOptions = {
  showGrid: true,
  showFloor: true,
  showShadows: true,
  showLighting: true,
  showSkeleton: false,
  showBackground: true,
  backgroundColor: '#1f232b',
  exposure: 1.08,
  lightingPreset: 'studio',
  shadingMode: 'rendered',
  cameraMode: 'perspective',
  transformMode: 'select',
  poseMode: false,
};

const EMPTY_STATS: ModelStats = {
  vertices: 0,
  edges: 0,
  faces: 0,
  triangles: 0,
  objects: 0,
  meshes: 0,
  materials: 0,
  textures: 0,
  bones: 0,
  armatures: 0,
  animations: 0,
  uvChannels: [],
};

const RECENT_STORAGE_KEY = 'blendcraft_recent_projects_v1';

function loadRecentProjects(): RecentProject[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<ViewportController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [options, setOptions] = useState<ViewportOptions>(INITIAL_OPTIONS);
  const [snapshot, setSnapshot] = useState<SceneSnapshot>({
    nodes: [],
    materials: [],
    armatures: [],
    bones: [],
    animations: [],
    stats: EMPTY_STATS,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTransform, setSelectedTransform] = useState<SelectedTransform | null>(null);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(null);
  const [selectedBoneId, setSelectedBoneId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('material');

  // Panel visibility (auto-collapsed on narrow mobile viewports)
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );

  // Auto-collapse side drawers when viewport shrinks below desktop breakpoint
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (!e.matches) {
        setLeftOpen(false);
        setRightOpen(false);
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Modals & status
  const [exportOpen, setExportOpen] = useState(false);
  const [missingOpen, setMissingOpen] = useState(false);
  const [pipelineOpen, setPipelineOpen] = useState(false);
  const [pipeline, setPipeline] = useState<PipelineStatus | null>(null);
  const [activeFileName, setActiveFileName] = useState('atlas_rigged_mech.blend');
  const [activeSampleId, setActiveSampleId] = useState<string | null>('atlas-mech');
  const [report, setReport] = useState<BlendCompatibilityReport | null>(null);
  const [missingPaths, setMissingPaths] = useState<string[]>([]);
  const [progress, setProgress] = useState<{ pct: number; label: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [camQuat, setCamQuat] = useState<[number, number, number, number]>([0, 0, 0, 1]);
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>(loadRecentProjects);

  // Animation state
  const [activeClipIndex, setActiveClipIndex] = useState(0);
  const [animPlaying, setAnimPlaying] = useState(false);
  const [animTime, setAnimTime] = useState(0);
  const [animDuration, setAnimDuration] = useState(0);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [animLoop, setAnimLoop] = useState(true);

  // Undo/Redo history
  const historyRef = useRef<{ past: HistoryCommand[]; future: HistoryCommand[] }>({
    past: [],
    future: [],
  });
  const pendingRecentRef = useRef<{ name: string; format: string; sampleId?: string } | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const canUndo = historyVersion >= 0 && historyRef.current.past.length > 0;
  const canRedo = historyVersion >= 0 && historyRef.current.future.length > 0;

  const pushHistory = useCallback((cmd: HistoryCommand) => {
    historyRef.current.past.push(cmd);
    if (historyRef.current.past.length > 50) historyRef.current.past.shift();
    historyRef.current.future = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const flashStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((cur) => (cur === msg ? null : cur));
    }, 3200);
  }, []);

  const recordRecent = useCallback(
    (name: string, format: string, stats: ModelStats, sampleId?: string) => {
      const entry: RecentProject = {
        id: `${name}-${Date.now()}`,
        name,
        format,
        vertices: stats.vertices,
        faces: stats.faces,
        materials: stats.materials,
        bones: stats.bones,
        openedAt: new Date().toISOString(),
        sampleId,
      };
      setRecentProjects((prev) => {
        const filtered = prev.filter((p) => p.name !== name);
        const next = [entry, ...filtered].slice(0, 8);
        try {
          localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [],
  );

  // Load pipeline status from backend
  useEffect(() => {
    fetch('/api/pipeline/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setPipeline(data);
      })
      .catch(() => {
        // non-blocking
      });
  }, []);

  // Mount Three.js ViewportController once
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const controller = new ViewportController(mount, INITIAL_OPTIONS, {
      onSceneChanged: (snap) => {
        setSnapshot(snap);
        setSelectedMaterialId((cur) =>
          cur && snap.materials.some((m) => m.id === cur)
            ? cur
            : (snap.materials[0]?.id ?? null),
        );
        if (pendingRecentRef.current && snap.nodes.length > 0) {
          const pending = pendingRecentRef.current;
          pendingRecentRef.current = null;
          recordRecent(pending.name, pending.format, snap.stats, pending.sampleId);
        }
      },
      onSelectionChanged: (id, transform) => {
        setSelectedId(id);
        setSelectedTransform(transform);
      },
      onBoneSelected: (boneId) => {
        setSelectedBoneId(boneId);
      },
      onTransformCommit: (objectId, prev, next) => {
        pushHistory({
          label: 'Transform Object',
          undo: () => controller.applyRawTransform(objectId, prev),
          redo: () => controller.applyRawTransform(objectId, next),
        });
      },
      onAnimationTime: (time, duration, playing) => {
        setAnimTime(time);
        setAnimDuration(duration);
        setAnimPlaying(playing);
      },
      onCameraQuaternion: (q) => setCamQuat(q),
      onContextLost: (lost) => setContextLost(lost),
    });
    controllerRef.current = controller;

    // Load default Atlas Rigged Mech sample on launch
    const sample = buildSampleModel('atlas-mech');
    controller.loadModel(sample.root, sample.animations);
    setReport(sample.report);
    setActiveFileName(sample.report.filename);
    setActiveSampleId(sample.id);
    setActiveClipIndex(0);
    setMissingPaths([]);
    setCamQuat(controller.getCameraQuaternion());

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [pushHistory, recordRecent]);

  const updateOptions = useCallback((patch: Partial<ViewportOptions>) => {
    setOptions((prev) => {
      const next = { ...prev, ...patch };
      controllerRef.current?.applyOptions(patch);
      return next;
    });
  }, []);

  const handleLoadSample = useCallback(
    (id: string) => {
      const controller = controllerRef.current;
      if (!controller) return;
      setErrorBanner(null);
      const sample = buildSampleModel(id);
      pendingRecentRef.current = { name: sample.name, format: 'sample', sampleId: id };
      controller.loadModel(sample.root, sample.animations);
      if (sample.report.armatureCount === 0) {
        setOptions((prev) => ({ ...prev, poseMode: false, showSkeleton: false }));
        controller.applyOptions({ poseMode: false, showSkeleton: false });
      }
      setReport(sample.report);
      setActiveFileName(sample.report.filename);
      setActiveSampleId(sample.id);
      setMissingPaths([]);
      setActiveClipIndex(0);
      setAnimPlaying(false);
      historyRef.current = { past: [], future: [] };
      setHistoryVersion((v) => v + 1);
      flashStatus(`Loaded ${sample.name}`);
    },
    [flashStatus],
  );

  const handleImportFiles = useCallback(
    async (files: File[]) => {
      const controller = controllerRef.current;
      if (!controller || files.length === 0) return;
      setErrorBanner(null);
      setProgress({ pct: 10, label: 'Scanning files...' });
      try {
        const loaded = await importModelFiles(
          files,
          (pct, label) => {
            setProgress({ pct, label });
          },
          { blenderInstalled: Boolean(pipeline?.blenderInstalled) },
        );
        pendingRecentRef.current = {
          name: loaded.name,
          format: loaded.report.sourceFormat,
        };
        controller.loadModel(loaded.root, loaded.animations);
        if (loaded.report.armatureCount === 0) {
          setOptions((prev) => ({ ...prev, poseMode: false, showSkeleton: false }));
          controller.applyOptions({ poseMode: false, showSkeleton: false });
        }
        setActiveFileName(loaded.name);
        setActiveSampleId(null);
        setReport(loaded.report);
        setMissingPaths(loaded.report.missingTextures);
        setActiveClipIndex(0);
        setAnimPlaying(false);
        historyRef.current = { past: [], future: [] };
        setHistoryVersion((v) => v + 1);
        if (loaded.report.missingTextures.length > 0) {
          setMissingOpen(true);
        } else if (loaded.report.warnings.length > 0) {
          setInspectorTab('scene');
          setRightOpen(true);
        }
        flashStatus(`Imported ${loaded.name}`);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to import model files.');
      } finally {
        window.setTimeout(() => setProgress(null), 500);
      }
    },
    [flashStatus, pipeline?.blenderInstalled],
  );

  const handleRelinkMissing = useCallback(
    async (files: File[]) => {
      const controller = controllerRef.current;
      if (!controller) return;
      const names = files.map((f) => f.name);
      let resolvedCount = 0;

      for (const mat of snapshot.materials) {
        for (const tex of mat.textures) {
          if (tex.assigned && tex.source !== 'missing') continue;
          const match = matchTextureFile(tex.name, names);
          const file = files.find((f) => f.name === match);
          if (file) {
            try {
              const t = await loadTextureFromFile(file, tex.colorSpace === 'sRGB');
              controller.replaceMaterialTexture(mat.id, tex.channel, t);
              resolvedCount++;
            } catch {
              // ignore individual unreadable texture
            }
          }
        }
      }

      // Remove matched paths from missing list
      setMissingPaths((prev) => prev.filter((p) => !matchTextureFile(p, names)));
      if (files.length > 0) {
        flashStatus(
          resolvedCount > 0
            ? `Relinked ${resolvedCount} texture(s)`
            : 'Matched available filenames against missing references',
        );
      }
    },
    [flashStatus, snapshot.materials],
  );

  const handleUndo = useCallback(() => {
    const cmd = historyRef.current.past.pop();
    if (!cmd) return;
    cmd.undo();
    historyRef.current.future.push(cmd);
    setHistoryVersion((v) => v + 1);
    flashStatus(`Undid: ${cmd.label}`);
  }, [flashStatus]);

  const handleRedo = useCallback(() => {
    const cmd = historyRef.current.future.pop();
    if (!cmd) return;
    cmd.redo();
    historyRef.current.past.push(cmd);
    setHistoryVersion((v) => v + 1);
    flashStatus(`Redid: ${cmd.label}`);
  }, [flashStatus]);

  const handleExport = useCallback(
    async (exportOpts: ExportOptions) => {
      const controller = controllerRef.current;
      const root = controller?.getRootObject();
      if (!controller || !root) {
        throw new Error('No model loaded to export.');
      }
      setProgress({ pct: 10, label: `Preparing ${exportOpts.format.toUpperCase()}...` });
      try {
        const result = await runExport(
          root,
          controller.getSelectedObject(),
          controller.getAnimationClips(),
          exportOpts,
          report,
          (pct, label) => setProgress({ pct, label }),
        );
        flashStatus(`Exported ${result.filename}`);
      } finally {
        window.setTimeout(() => setProgress(null), 600);
      }
    },
    [flashStatus, report],
  );

  const handleReplaceTexture = useCallback(
    async (matId: string, channel: TextureChannelKey, file: File) => {
      const controller = controllerRef.current;
      if (!controller) return;
      try {
        const isColor = channel === 'map' || channel === 'emissiveMap';
        const tex = await loadTextureFromFile(file, isColor);
        controller.replaceMaterialTexture(matId, channel, tex);
        flashStatus(`Updated texture: ${file.name}`);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load texture image.');
      }
    },
    [flashStatus],
  );

  const handleCameraPreset = useCallback((preset: CameraViewPreset) => {
    controllerRef.current?.setCameraPreset(preset);
  }, []);

  // Keyboard shortcuts (Blender-style)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'q') updateOptions({ transformMode: 'select' });
      else if (key === 'g') updateOptions({ transformMode: 'translate' });
      else if (key === 'r') updateOptions({ transformMode: 'rotate' });
      else if (key === 's' && !e.ctrlKey && !e.metaKey) updateOptions({ transformMode: 'scale' });
      else if (key === 'f') controllerRef.current?.focusSelected();
      else if (key === 'home') controllerRef.current?.setCameraPreset('perspective');
      else if (key === '1') controllerRef.current?.setCameraPreset(e.ctrlKey ? 'back' : 'front');
      else if (key === '3') controllerRef.current?.setCameraPreset(e.ctrlKey ? 'left' : 'right');
      else if (key === '7') controllerRef.current?.setCameraPreset(e.ctrlKey ? 'bottom' : 'top');
      else if (key === '5') {
        setOptions((prev) => {
          const nextMode = prev.cameraMode === 'perspective' ? 'orthographic' : 'perspective';
          controllerRef.current?.applyOptions({ cameraMode: nextMode });
          return { ...prev, cameraMode: nextMode };
        });
      } else if (key === 'h' && selectedId) {
        controllerRef.current?.toggleVisibility(selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRedo, handleUndo, selectedId, updateOptions]);

  // Drag-and-drop importing
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      void handleImportFiles(files);
    }
  };

  return (
    <div
      className="flex h-screen w-screen flex-col overflow-hidden bg-studio-bg text-studio-text"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".blend,.glb,.gltf,.fbx,.obj,.mtl,.stl,.ply,.png,.jpg,.jpeg,.webp,.tga,.tif,.tiff,.bmp"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) void handleImportFiles(files);
          e.target.value = '';
        }}
      />

      {/* Top Toolbar */}
      <TopToolbar
        options={options}
        onUpdateOptions={updateOptions}
        onCameraPreset={handleCameraPreset}
        onFocusSelected={() => controllerRef.current?.focusSelected()}
        onResetCamera={() => controllerRef.current?.setCameraPreset('perspective')}
        onOpenImport={() => fileInputRef.current?.click()}
        onLoadSample={handleLoadSample}
        activeSampleId={activeSampleId}
        onOpenExport={() => setExportOpen(true)}
        onOpenPipeline={() => setPipelineOpen(true)}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        pipeline={pipeline}
        missingCount={missingPaths.length}
        onOpenMissing={() => setMissingOpen(true)}
      />

      {/* Main Workspace: Outliner | 3D Viewport | Inspector */}
      <main className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Left Outliner Panel */}
        {leftOpen && (
          <div className="absolute inset-y-0 left-0 z-20 lg:static lg:z-auto">
            <OutlinerPanel
              nodes={snapshot.nodes}
              materials={snapshot.materials}
              selectedId={selectedId}
              selectedMaterialId={selectedMaterialId}
              onSelectNode={(id) => {
                controllerRef.current?.selectObject(id);
                const node = snapshot.nodes.find((n) => n.id === id);
                if (node?.kind === 'bone') {
                  setInspectorTab('rig');
                } else {
                  setInspectorTab('object');
                }
              }}
              onSelectMaterial={(id) => {
                setSelectedMaterialId(id);
                setInspectorTab('material');
                setRightOpen(true);
              }}
              onToggleVisibility={(id) => controllerRef.current?.toggleVisibility(id)}
              onIsolate={(id) => controllerRef.current?.isolateObject(id)}
              onRenameNode={(id, name) => controllerRef.current?.renameObject(id, name)}
              onCloseMobile={() => setLeftOpen(false)}
            />
          </div>
        )}

        {/* Central 3D Viewport */}
        <section
          aria-label="3D Viewport"
          className="relative min-w-0 flex-1 overflow-hidden bg-studio-bg"
        >
          {/* Isolated WebGL mount container */}
          <div
            ref={canvasMountRef}
            data-testid="viewport-canvas"
            className="h-full w-full"
          />

          {/* Interactive Axis Orientation Gizmo */}
          <div className="pointer-events-none absolute right-3 top-3 z-10">
            <AxisGizmo quaternion={camQuat} onSelectView={handleCameraPreset} />
          </div>

          {/* Subtle Viewport Controls Hint */}
          <div className="pointer-events-none absolute bottom-3 left-3 z-10 hidden rounded-md bg-studio-bg/75 px-2.5 py-1 text-[11px] text-studio-muted sm:block">
            Drag Orbit · Scroll Zoom · Right-Drag Pan · Q/G/R/S Tools · F Focus
          </div>

          {/* Error Banner */}
          {errorBanner && (
            <div className="absolute left-1/2 top-3 z-30 flex max-w-md -translate-x-1/2 items-center gap-2 rounded-lg border border-studio-danger/40 bg-studio-panel px-3 py-2 text-xs text-studio-danger shadow-xl">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="flex-1">{errorBanner}</span>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                aria-label="Dismiss error"
                className="rounded p-0.5 hover:bg-studio-surface"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* WebGL Context Lost Notice */}
          {contextLost && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-studio-bg/95 p-6 text-center">
              <div className="max-w-sm space-y-2 rounded-lg border border-studio-border-strong bg-studio-panel p-5">
                <h2 className="text-sm font-semibold text-studio-text">WebGL Context Lost</h2>
                <p className="text-xs text-studio-muted">
                  The graphics context was interrupted. Waiting for automatic restoration or refresh the page to continue inspecting.
                </p>
              </div>
            </div>
          )}

          {/* Drag-and-Drop Overlay */}
          {dragActive && (
            <div
              className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-studio-accent bg-studio-bg/90 text-center"
            >
              <UploadCloud className="mb-2 h-10 w-10 text-studio-accent" />
              <div className="text-sm font-semibold text-studio-text">
                Drop 3D model or texture files
              </div>
              <div className="mt-1 text-xs text-studio-muted">
                Supports .blend, .glb, .gltf, .fbx, .obj (+ .mtl), .stl, .ply, and PNG/JPG/TGA/TIFF textures
              </div>
            </div>
          )}
        </section>

        {/* Right Inspector Panel */}
        {rightOpen && (
          <div className="absolute inset-y-0 right-0 z-20 lg:static lg:z-auto">
            <InspectorPanel
              tab={inspectorTab}
              onChangeTab={setInspectorTab}
              selectedTransform={selectedTransform}
              onUpdateTransform={(id, patch) => controllerRef.current?.setObjectTransform(id, patch)}
              materials={snapshot.materials}
              selectedMaterialId={selectedMaterialId}
              onSelectMaterial={setSelectedMaterialId}
              onUpdateMaterial={(matId, patch) =>
                controllerRef.current?.updateMaterial(matId, patch)
              }
              onToggleTexture={(matId, ch, enabled) =>
                controllerRef.current?.toggleMaterialTexture(matId, ch, enabled)
              }
              onReplaceTexture={(matId, ch, file) => void handleReplaceTexture(matId, ch, file)}
              getUvExtracts={(matId) =>
                controllerRef.current?.getUvDataForMaterial(matId) ?? []
              }
              armatures={snapshot.armatures}
              bones={snapshot.bones}
              selectedBoneId={selectedBoneId}
              onSelectBone={(boneId) => controllerRef.current?.selectBone(boneId)}
              onResetBone={(boneId) => controllerRef.current?.resetBonePose(boneId)}
              onResetAllBones={() => controllerRef.current?.resetAllBones()}
              animations={snapshot.animations}
              activeClipIndex={activeClipIndex}
              animPlaying={animPlaying}
              animTime={animTime}
              animDuration={animDuration}
              animSpeed={animSpeed}
              animLoop={animLoop}
              onSelectAnimation={(index) => {
                setActiveClipIndex(index);
                controllerRef.current?.selectAnimation(index);
              }}
              onTogglePlay={() => controllerRef.current?.setAnimationPlaying(!animPlaying)}
              onScrubAnimation={(time) => controllerRef.current?.scrubAnimation(time)}
              onAnimationConfig={(speed, loop) => {
                setAnimSpeed(speed);
                setAnimLoop(loop);
                controllerRef.current?.setAnimationConfig(speed, loop);
              }}
              options={options}
              onUpdateOptions={updateOptions}
              stats={snapshot.stats}
              report={report}
              missingCount={missingPaths.length}
              onOpenMissing={() => setMissingOpen(true)}
              recentProjects={recentProjects}
              onLoadSample={handleLoadSample}
              onCloseMobile={() => setRightOpen(false)}
            />
          </div>
        )}
      </main>

      {/* Bottom Status Bar */}
      <StatusBar
        stats={snapshot.stats}
        activeFileName={activeFileName}
        progress={progress}
        statusMessage={statusMessage}
        pipeline={pipeline}
        poseMode={options.poseMode}
      />

      {/* Modals */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        defaultFilename={activeFileName}
        stats={snapshot.stats}
        hasSelection={Boolean(selectedId)}
        onExport={handleExport}
      />
      <MissingAssetsModal
        open={missingOpen}
        onClose={() => setMissingOpen(false)}
        missingPaths={missingPaths}
        onRelinkFiles={(files) => void handleRelinkMissing(files)}
      />
      <PipelineModal
        open={pipelineOpen}
        onClose={() => setPipelineOpen(false)}
        pipeline={pipeline}
      />
    </div>
  );
}
