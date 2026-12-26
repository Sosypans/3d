import { useMemo } from 'react';
import type { CameraViewPreset } from '../types/scene';

interface AxisGizmoProps {
  quaternion: [number, number, number, number];
  onSelectView: (view: CameraViewPreset) => void;
}

interface AxisVec {
  label: string;
  view: CameraViewPreset;
  dir: [number, number, number];
  color: string;
  positive: boolean;
}

const AXES: AxisVec[] = [
  { label: 'X', view: 'right', dir: [1, 0, 0], color: '#e25c5c', positive: true },
  { label: 'Y', view: 'top', dir: [0, 1, 0], color: '#58c07c', positive: true },
  { label: 'Z', view: 'front', dir: [0, 0, 1], color: '#4f9cf9', positive: true },
  { label: '-X', view: 'left', dir: [-1, 0, 0], color: '#8f4444', positive: false },
  { label: '-Y', view: 'bottom', dir: [0, -1, 0], color: '#3b7c52', positive: false },
  { label: '-Z', view: 'back', dir: [0, 0, -1], color: '#3566a3', positive: false },
];

function rotateByInverseQuat(
  v: [number, number, number],
  q: [number, number, number, number],
): [number, number, number] {
  // inverse unit quaternion
  const qx = -q[0];
  const qy = -q[1];
  const qz = -q[2];
  const qw = q[3];
  const [vx, vy, vz] = v;

  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;

  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

export function AxisGizmo({ quaternion, onSelectView }: AxisGizmoProps) {
  const projected = useMemo(() => {
    const cx = 46;
    const cy = 46;
    const radius = 30;
    return AXES.map((axis) => {
      const [rx, ry, rz] = rotateByInverseQuat(axis.dir, quaternion);
      return {
        ...axis,
        x: cx + rx * radius,
        y: cy - ry * radius,
        z: rz,
      };
    }).sort((a, b) => a.z - b.z);
  }, [quaternion]);

  return (
    <div
      className="pointer-events-auto select-none rounded-lg border border-studio-border/70 bg-studio-bg/75 p-0.5"
      aria-label="Viewport Orientation Gizmo"
      style={{ width: 96, height: 96 }}
    >
      <svg viewBox="0 0 92 92" className="h-full w-full">
        <circle cx="46" cy="46" r="40" fill="rgba(24,26,30,0.4)" />
        {projected.map((axis) => (
          <g key={axis.label}>
            {axis.positive && (
              <line
                x1="46"
                y1="46"
                x2={axis.x}
                y2={axis.y}
                stroke={axis.color}
                strokeWidth="2"
                strokeLinecap="round"
                opacity={axis.z < -0.2 ? 0.45 : 0.9}
              />
            )}
            <g
              role="button"
              tabIndex={0}
              aria-label={`Switch to ${axis.view} view (${axis.label})`}
              className="cursor-pointer outline-none"
              onClick={() => onSelectView(axis.view)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectView(axis.view);
                }
              }}
            >
              <circle
                cx={axis.x}
                cy={axis.y}
                r={axis.positive ? 9.5 : 6.5}
                fill={axis.positive ? axis.color : '#282d36'}
                stroke={axis.positive ? 'rgba(0,0,0,0.35)' : axis.color}
                strokeWidth="1.2"
                opacity={axis.z < -0.15 ? 0.55 : 1}
              />
              {axis.positive && (
                <text
                  x={axis.x}
                  y={axis.y + 3.5}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="var(--font-mono)"
                >
                  {axis.label}
                </text>
              )}
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}
