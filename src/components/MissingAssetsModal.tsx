import { useRef } from 'react';
import { AlertTriangle, CheckCircle2, FolderSearch, X } from 'lucide-react';
import { extractBasename } from '../core/uvMath';

interface MissingAssetsModalProps {
  open: boolean;
  onClose: () => void;
  missingPaths: string[];
  onRelinkFiles: (files: File[]) => void;
}

export function MissingAssetsModal({
  open,
  onClose,
  missingPaths,
  onRelinkFiles,
}: MissingAssetsModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Locate Missing Textures"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-studio-border-strong bg-studio-panel shadow-2xl">
        <div className="flex items-center justify-between border-b border-studio-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-studio-warning" />
            <h2 className="text-sm font-semibold text-studio-text">Missing Texture Dependencies</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close missing textures dialog"
            className="rounded-md p-1 text-studio-muted hover:bg-studio-surface hover:text-studio-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          <p className="text-studio-muted">
            Select the missing image files (PNG, JPG, TGA, TIFF, WebP) from local storage to automatically match and relink them to your materials.
          </p>

          <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border border-studio-border bg-studio-bg p-2">
            {missingPaths.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-studio-success">
                <CheckCircle2 className="h-4 w-4" />
                <span>All referenced textures are resolved.</span>
              </div>
            ) : (
              missingPaths.map((p) => (
                <div
                  key={p}
                  className="flex items-center justify-between rounded bg-studio-panel px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-studio-text">
                      {extractBasename(p)}
                    </div>
                    <div className="truncate font-mono text-[10px] text-studio-subtle">{p}</div>
                  </div>
                  <span className="ml-2 shrink-0 text-[10px] font-medium text-studio-warning">
                    Missing
                  </span>
                </div>
              ))
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,.tga,.tif,.tiff"
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              if (files.length > 0) onRelinkFiles(files);
              e.target.value = '';
            }}
          />

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-studio-border px-3.5 text-xs text-studio-muted hover:bg-studio-surface hover:text-studio-text"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="flex h-8 items-center gap-1.5 rounded-md bg-studio-accent px-4 text-xs font-semibold text-white hover:bg-studio-accent-hover"
            >
              <FolderSearch className="h-3.5 w-3.5" />
              Browse & Relink Textures
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
