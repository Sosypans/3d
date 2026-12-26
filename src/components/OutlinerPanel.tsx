import { useEffect, useMemo, useState } from 'react';
import {
  Bone,
  Box,
  Camera,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Folder,
  Lightbulb,
  Palette,
  Pencil,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { MaterialSlotInfo, SceneNodeInfo, SceneNodeKind } from '../types/scene';

interface OutlinerPanelProps {
  nodes: SceneNodeInfo[];
  materials: MaterialSlotInfo[];
  selectedId: string | null;
  selectedMaterialId: string | null;
  onSelectNode: (id: string) => void;
  onSelectMaterial: (id: string) => void;
  onToggleVisibility: (id: string) => void;
  onIsolate: (id: string) => void;
  onRenameNode: (id: string, name: string) => void;
  onCloseMobile?: () => void;
}

function NodeIcon({ kind }: { kind: SceneNodeKind }) {
  if (kind === 'skinnedMesh') return <Sparkles className="h-3.5 w-3.5 shrink-0 text-studio-accent" />;
  if (kind === 'mesh') return <Box className="h-3.5 w-3.5 shrink-0 text-studio-info" />;
  if (kind === 'armature') return <Bone className="h-3.5 w-3.5 shrink-0 text-studio-warning" />;
  if (kind === 'bone') return <Bone className="h-3 w-3 shrink-0 text-studio-muted" />;
  if (kind === 'camera') return <Camera className="h-3.5 w-3.5 shrink-0 text-studio-success" />;
  if (kind === 'light') return <Lightbulb className="h-3.5 w-3.5 shrink-0 text-amber-300" />;
  return <Folder className="h-3.5 w-3.5 shrink-0 text-studio-muted" />;
}

export function OutlinerPanel({
  nodes,
  materials,
  selectedId,
  selectedMaterialId,
  onSelectNode,
  onSelectMaterial,
  onToggleVisibility,
  onIsolate,
  onRenameNode,
  onCloseMobile,
}: OutlinerPanelProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [showMaterials, setShowMaterials] = useState(true);

  const nodeMap = useMemo(() => {
    const m = new Map<string, SceneNodeInfo>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  const rootNodes = useMemo(() => nodes.filter((n) => !n.parentId), [nodes]);
  const rootKey = useMemo(() => rootNodes.map((n) => n.id).join('|'), [rootNodes]);

  // Collapse deep bone branches by default when a new hierarchy loads so names stay readable
  useEffect(() => {
    if (nodes.length <= 24) {
      setCollapsed(new Set());
      return;
    }
    const initial = new Set<string>();
    const map = new Map<string, SceneNodeInfo>();
    nodes.forEach((n) => map.set(n.id, n));
    const walk = (id: string, depth: number) => {
      const node = map.get(id);
      if (!node) return;
      if (node.kind === 'bone' && node.children.length > 0 && depth >= 4) {
        initial.add(id);
      }
      node.children.forEach((cid) => walk(cid, depth + 1));
    };
    rootNodes.forEach((r) => walk(r.id, 0));
    setCollapsed(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rootKey]);
  const lowerQuery = query.trim().toLowerCase();

  const matchesFilter = useMemo(() => {
    if (!lowerQuery) return null;
    const set = new Set<string>();
    const addAncestors = (id: string | null) => {
      let cur = id;
      while (cur) {
        set.add(cur);
        cur = nodeMap.get(cur)?.parentId ?? null;
      }
    };
    nodes.forEach((n) => {
      if (n.name.toLowerCase().includes(lowerQuery) || n.kind.toLowerCase().includes(lowerQuery)) {
        addAncestors(n.id);
      }
    });
    return set;
  }, [lowerQuery, nodeMap, nodes]);

  const toggleExpand = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const startRename = (node: SceneNodeInfo) => {
    setEditingId(node.id);
    setDraftName(node.name);
  };

  const commitRename = () => {
    if (editingId && draftName.trim()) {
      onRenameNode(editingId, draftName.trim());
    }
    setEditingId(null);
  };

  const renderTree = (id: string, depth: number) => {
    const node = nodeMap.get(id);
    if (!node) return null;
    if (matchesFilter && !matchesFilter.has(id)) return null;

    const hasChildren = node.children.length > 0;
    const isOpen = lowerQuery ? true : !collapsed.has(id);
    const isSelected = selectedId === id;

    return (
      <div key={id}>
        <div
          className={`group flex h-6.5 items-center gap-1 pr-1.5 text-[11.5px] transition-colors ${
            isSelected
              ? 'bg-studio-accent-dim text-studio-text'
              : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
          }`}
          style={{ paddingLeft: 4 + depth * 8 }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleExpand(id);
              }}
              aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-studio-elevated"
            >
              {isOpen ? (
                <ChevronDown className="h-3 w-3 opacity-75" />
              ) : (
                <ChevronRight className="h-3 w-3 opacity-75" />
              )}
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => onSelectNode(id)}
            onDoubleClick={() => startRename(node)}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left"
          >
            <NodeIcon kind={node.kind} />
            {editingId === id ? (
              <input
                type="text"
                autoFocus
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  if (e.key === 'Escape') setEditingId(null);
                }}
                onClick={(e) => e.stopPropagation()}
                className="w-full rounded bg-studio-bg px-1 py-0.5 text-xs text-studio-text outline-none ring-1 ring-studio-accent"
              />
            ) : (
              <span className={`truncate ${!node.visible ? 'opacity-45 line-through' : ''}`}>
                {node.name}
              </span>
            )}
          </button>

          <div className="flex shrink-0 items-center gap-0.5 opacity-60 group-hover:opacity-100">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                startRename(node);
              }}
              aria-label={`Rename ${node.name}`}
              title="Rename"
              className="hidden h-5 w-5 items-center justify-center rounded hover:bg-studio-elevated group-hover:flex"
            >
              <Pencil className="h-2.5 w-2.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onIsolate(id);
              }}
              aria-label={`Isolate ${node.name}`}
              title="Isolate"
              className="hidden h-5 w-5 items-center justify-center rounded hover:bg-studio-elevated group-hover:flex"
            >
              <Crosshair className="h-2.5 w-2.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleVisibility(id);
              }}
              aria-label={node.visible ? `Hide ${node.name}` : `Show ${node.name}`}
              title={node.visible ? 'Hide' : 'Show'}
              className="flex h-5 w-5 items-center justify-center rounded hover:bg-studio-elevated"
            >
              {node.visible ? (
                <Eye className="h-3 w-3" />
              ) : (
                <EyeOff className="h-3 w-3 text-studio-subtle" />
              )}
            </button>
          </div>
        </div>
        {hasChildren && isOpen && node.children.map((cid) => renderTree(cid, depth + 1))}
      </div>
    );
  };

  return (
    <aside
      aria-label="Scene Hierarchy Outliner"
      className="flex h-full w-[268px] shrink-0 flex-col border-r border-studio-border bg-studio-panel select-none"
    >
      <div className="flex h-9 items-center justify-between border-b border-studio-border px-3">
        <span className="text-xs font-semibold text-studio-text">Scene Hierarchy</span>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-studio-subtle tabular-nums">
            {nodes.length}
          </span>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close scene hierarchy"
              className="rounded p-0.5 text-studio-muted hover:bg-studio-surface hover:text-studio-text lg:hidden"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Filter Input */}
      <div className="border-b border-studio-border p-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-studio-subtle" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter objects, bones..."
            aria-label="Filter scene hierarchy"
            className="h-7 w-full rounded-md border border-studio-border bg-studio-bg pl-7 pr-6 text-xs text-studio-text placeholder:text-studio-subtle focus:border-studio-accent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear hierarchy filter"
              className="absolute right-1.5 text-studio-subtle hover:text-studio-text"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Hierarchy Tree */}
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rootNodes.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-studio-subtle">
            No objects in scene. Import a model or pick a sample.
          </div>
        ) : (
          rootNodes.map((n) => renderTree(n.id, 0))
        )}

        {/* Materials section */}
        <div className="mt-2 border-t border-studio-border pt-1">
          <button
            type="button"
            onClick={() => setShowMaterials((v) => !v)}
            className="flex h-7 w-full items-center justify-between px-3 text-[11px] font-semibold text-studio-muted hover:text-studio-text"
          >
            <span className="flex items-center gap-1.5">
              {showMaterials ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
              Materials
            </span>
            <span className="font-mono text-[10px] text-studio-subtle tabular-nums">
              {materials.length}
            </span>
          </button>
          {showMaterials &&
            materials
              .filter((m) => !lowerQuery || m.name.toLowerCase().includes(lowerQuery))
              .map((mat) => (
                <button
                  key={mat.id}
                  type="button"
                  onClick={() => onSelectMaterial(mat.id)}
                  className={`flex h-7 w-full items-center gap-2 px-4 text-left text-xs transition-colors ${
                    selectedMaterialId === mat.id
                      ? 'bg-studio-accent-dim text-studio-text'
                      : 'text-studio-muted hover:bg-studio-surface hover:text-studio-text'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-sm border border-white/15"
                    style={{ backgroundColor: mat.color }}
                  />
                  <Palette className="h-3 w-3 shrink-0 opacity-60" />
                  <span className="truncate">{mat.name}</span>
                </button>
              ))}
        </div>
      </div>
    </aside>
  );
}
