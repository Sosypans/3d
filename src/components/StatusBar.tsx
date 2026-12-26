import { formatCount } from '../core/uvMath';
import type { ModelStats, PipelineStatus } from '../types/scene';

interface StatusBarProps {
  stats: ModelStats;
  activeFileName: string;
  progress: { pct: number; label: string } | null;
  statusMessage: string | null;
  pipeline: PipelineStatus | null;
  poseMode: boolean;
}

export function StatusBar({
  stats,
  activeFileName,
  progress,
  statusMessage,
  pipeline,
  poseMode,
}: StatusBarProps) {
  return (
    <footer className="flex h-7 w-full shrink-0 items-center justify-between gap-4 border-t border-studio-border bg-studio-bg px-3 text-[11px] text-studio-muted select-none">
      {/* Left: Model topology readouts */}
      <div className="flex min-w-0 items-center gap-2.5 overflow-hidden whitespace-nowrap font-mono tabular-nums">
        <span className="truncate font-sans text-studio-text">{activeFileName || 'Empty Scene'}</span>
        <span aria-hidden="true" className="text-studio-subtle">·</span>
        <span>Verts {formatCount(stats.vertices)}</span>
        <span aria-hidden="true" className="hidden text-studio-subtle sm:inline">·</span>
        <span className="hidden sm:inline">Edges {formatCount(stats.edges)}</span>
        <span aria-hidden="true" className="hidden text-studio-subtle md:inline">·</span>
        <span className="hidden md:inline">Faces {formatCount(stats.faces)}</span>
        <span aria-hidden="true" className="hidden text-studio-subtle lg:inline">·</span>
        <span className="hidden lg:inline">Objects {stats.objects}</span>
        <span aria-hidden="true" className="hidden text-studio-subtle lg:inline">·</span>
        <span className="hidden lg:inline">Mats {stats.materials}</span>
        {stats.bones > 0 && (
          <>
            <span aria-hidden="true" className="hidden text-studio-subtle xl:inline">·</span>
            <span className="hidden xl:inline">Bones {stats.bones}</span>
          </>
        )}
      </div>

      {/* Right: Progress or active status */}
      <div className="flex shrink-0 items-center gap-3 whitespace-nowrap">
        {progress ? (
          <div className="flex items-center gap-2">
            <span className="max-w-[200px] truncate text-studio-text">{progress.label}</span>
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-studio-surface">
              <div
                className="h-full bg-studio-accent transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(0, progress.pct))}%` }}
              />
            </div>
          </div>
        ) : statusMessage ? (
          <span className="max-w-[280px] truncate text-studio-text">{statusMessage}</span>
        ) : (
          <span className="hidden text-studio-subtle sm:inline">
            {poseMode ? 'Pose Mode' : 'Object Mode'}
            {' · '}
            {pipeline?.blenderInstalled ? 'Blender Headless Ready' : 'Binary .blend Parser Active'}
          </span>
        )}
      </div>
    </footer>
  );
}
