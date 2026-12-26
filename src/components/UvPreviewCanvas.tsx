import { useEffect, useRef, useState } from 'react';
import { computeUvBounds } from '../core/uvMath';
import type { UvMeshExtract } from '../engine/ViewportController';

interface UvPreviewCanvasProps {
  extracts: UvMeshExtract[];
  textureUrl: string | null;
}

export function UvPreviewCanvas({ extracts, textureUrl }: UvPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const allChannels = Array.from(
    new Set(extracts.flatMap((e) => e.channels)),
  );
  const [channel, setChannel] = useState<string>(allChannels[0] ?? 'uv');

  useEffect(() => {
    if (!allChannels.includes(channel) && allChannels.length > 0) {
      setChannel(allChannels[0]);
    }
  }, [allChannels, channel]);

  const activeChannel = allChannels.includes(channel) ? channel : (allChannels[0] ?? 'uv');
  const firstExtract = extracts.find((e) => e.uvData[activeChannel]);
  const bounds = firstExtract
    ? computeUvBounds(firstExtract.uvData[activeChannel], firstExtract.indices)
    : null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 240;
    const draw = (bgImage: HTMLImageElement | null) => {
      ctx.clearRect(0, 0, size, size);
      // Dark checkerboard backdrop
      const cell = 12;
      for (let y = 0; y < size; y += cell) {
        for (let x = 0; x < size; x += cell) {
          ctx.fillStyle = ((x / cell + y / cell) % 2 === 0) ? '#1b1e24' : '#242830';
          ctx.fillRect(x, y, cell, cell);
        }
      }

      if (bgImage) {
        ctx.globalAlpha = 0.72;
        ctx.drawImage(bgImage, 0, 0, size, size);
        ctx.globalAlpha = 1;
      }

      // Subtle UV unit square grid
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 4; i++) {
        const p = (size / 4) * i;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, size);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, p);
        ctx.lineTo(size, p);
        ctx.stroke();
      }

      // Draw actual UV triangles
      ctx.strokeStyle = 'rgba(230, 126, 34, 0.85)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      for (const ext of extracts) {
        const uv = ext.uvData[activeChannel];
        if (!uv) continue;
        const idx = ext.indices;
        const triLimit = 2500;
        if (idx) {
          const count = Math.min(idx.length, triLimit * 3);
          for (let i = 0; i + 2 < count; i += 3) {
            const a = idx[i] * 2;
            const b = idx[i + 1] * 2;
            const c = idx[i + 2] * 2;
            const ax = uv[a] * size;
            const ay = (1 - uv[a + 1]) * size;
            const bx = uv[b] * size;
            const by = (1 - uv[b + 1]) * size;
            const cx = uv[c] * size;
            const cy = (1 - uv[c + 1]) * size;
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.lineTo(cx, cy);
            ctx.lineTo(ax, ay);
          }
        } else {
          const count = Math.min(uv.length, triLimit * 6);
          for (let i = 0; i + 5 < count; i += 6) {
            const ax = uv[i] * size;
            const ay = (1 - uv[i + 1]) * size;
            const bx = uv[i + 2] * size;
            const by = (1 - uv[i + 3]) * size;
            const cx = uv[i + 4] * size;
            const cy = (1 - uv[i + 5]) * size;
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.lineTo(cx, cy);
            ctx.lineTo(ax, ay);
          }
        }
      }
      ctx.stroke();
    };

    if (textureUrl) {
      const img = new Image();
      img.onload = () => draw(img);
      img.onerror = () => draw(null);
      img.src = textureUrl;
    } else {
      draw(null);
    }
  }, [activeChannel, extracts, textureUrl]);

  if (extracts.length === 0) {
    return (
      <div className="rounded-md border border-studio-border bg-studio-bg px-3 py-4 text-center text-[11px] text-studio-subtle">
        No UV coordinates assigned to this material.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-studio-muted">UV Layout</span>
        <div className="flex items-center gap-1">
          {allChannels.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannel(ch)}
              className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors ${
                activeChannel === ch
                  ? 'bg-studio-accent text-white'
                  : 'bg-studio-surface text-studio-muted hover:text-studio-text'
              }`}
            >
              {ch.toUpperCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-md border border-studio-border bg-studio-bg">
        <canvas
          ref={canvasRef}
          width={240}
          height={240}
          aria-label={`UV map preview for channel ${activeChannel}`}
          className="block h-56 w-full object-contain"
        />
      </div>

      {bounds && (
        <div className="flex items-center justify-between font-mono text-[10px] text-studio-subtle tabular-nums">
          <span>
            U [{bounds.minU}..{bounds.maxU}] · V [{bounds.minV}..{bounds.maxV}]
          </span>
          <span className={bounds.outOfUnitSquare ? 'text-studio-warning' : 'text-studio-muted'}>
            {bounds.outOfUnitSquare ? 'Tiled' : '0–1 OK'}
          </span>
        </div>
      )}
    </div>
  );
}
