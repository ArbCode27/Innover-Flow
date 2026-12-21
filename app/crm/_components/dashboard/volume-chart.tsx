"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { CRM_SURFACES } from "../../_lib/crm-theme";

interface VolumePoint {
  date: string;
  received: number;
  resolved: number;
}

const WIDTH = 640;
const HEIGHT = 220;
const PAD_X = 16;
const PAD_Y = 18;

const buildPath = (values: number[], max: number) => {
  if (!values.length) return { line: "", area: "" };
  const innerW = WIDTH - PAD_X * 2;
  const innerH = HEIGHT - PAD_Y * 2;
  const coords = values.map((value, index) => {
    const x =
      values.length === 1
        ? WIDTH / 2
        : PAD_X + (index / (values.length - 1)) * innerW;
    const y = PAD_Y + innerH - (value / max) * innerH;
    return { x, y };
  });
  const line = coords
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");
  const area = `${line} L ${coords[coords.length - 1].x} ${HEIGHT - PAD_Y} L ${coords[0].x} ${HEIGHT - PAD_Y} Z`;
  return { line, area, coords };
};

export const VolumeChart = ({ points }: { points: VolumePoint[] }) => {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const max = Math.max(
    1,
    ...points.flatMap((point) => [point.received, point.resolved]),
  );
  const received = useMemo(
    () => buildPath(points.map((point) => point.received), max),
    [max, points],
  );
  const resolved = useMemo(
    () => buildPath(points.map((point) => point.resolved), max),
    [max, points],
  );
  const active = activeIndex !== null ? points[activeIndex] : null;
  const activeCoord = activeIndex !== null ? received.coords?.[activeIndex] : null;

  if (!points.length) {
    return (
      <div className="flex h-52 items-center justify-center text-xs text-muted-foreground">
        Sin actividad registrada en este rango
      </div>
    );
  }

  const handleMove = (event: MouseEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    const index = Math.round(ratio * (points.length - 1));
    setActiveIndex(Math.max(0, Math.min(points.length - 1, index)));
  };

  return (
    <div className="relative transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-52 w-full overflow-visible"
        role="img"
        aria-label="Volumen diario de conversaciones recibidas y resueltas"
        onMouseMove={handleMove}
        onMouseLeave={() => setActiveIndex(null)}>
        <defs>
          <linearGradient id="crm-received-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.28" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="crm-resolved-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((tick) => (
          <line
            key={tick}
            x1={PAD_X}
            x2={WIDTH - PAD_X}
            y1={PAD_Y + (HEIGHT - PAD_Y * 2) * tick}
            y2={PAD_Y + (HEIGHT - PAD_Y * 2) * tick}
            className="stroke-black/5 dark:stroke-white/10"
          />
        ))}
        <path d={received.area} className="text-crm-accent" fill="url(#crm-received-fill)" />
        <path d={resolved.area} fill="url(#crm-resolved-fill)" />
        <path
          d={received.line}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          className="text-crm-accent"
        />
        <path
          d={resolved.line}
          fill="none"
          stroke="#10b981"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        {activeCoord ? (
          <>
            <line
              x1={activeCoord.x}
              x2={activeCoord.x}
              y1={PAD_Y}
              y2={HEIGHT - PAD_Y}
              className="stroke-crm-accent/40"
            />
            <circle cx={activeCoord.x} cy={activeCoord.y} r="4.5" className="fill-crm-accent" />
          </>
        ) : null}
      </svg>
      {active ? (
        <div
          className={`pointer-events-none absolute right-3 top-3 rounded-xl border px-3 py-2 text-xs shadow-md transition-opacity duration-200 ${CRM_SURFACES.border} bg-[var(--crm-dialog)]`}>
          <p className={`font-medium ${CRM_SURFACES.textPrimary}`}>{active.date}</p>
          <p className={CRM_SURFACES.textMuted}>Recibidas: {active.received}</p>
          <p className={CRM_SURFACES.textMuted}>Resueltas: {active.resolved}</p>
        </div>
      ) : null}
      <div className="mt-3 flex items-center gap-4 text-xs">
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-crm-accent" />
          Recibidas
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-emerald-500" />
          Resueltas
        </span>
      </div>
    </div>
  );
};
