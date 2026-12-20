import { useCallback, useRef, useState } from "react";

interface SliderProps {
  min: number;
  max: number;
  step?: number;
  value: number;
  onChange: (value: number) => void;
  label?: string;
  desc?: string;
  suffix?: string;
}

export default function Slider({
  min,
  max,
  step = 1,
  value,
  onChange,
  label,
  desc,
  suffix = "",
}: SliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const pct = ((value - min) / (max - min)) * 100;

  const updateFromClient = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      let p = (clientX - rect.left) / rect.width;
      p = Math.max(0, Math.min(1, p));
      const snapped = Math.round((min + p * (max - min)) / step) * step;
      const clamped = Math.min(max, Math.max(min, snapped));
      onChange(Math.round(clamped * 100) / 100);
    },
    [min, max, step, onChange],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClient(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    updateFromClient(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const clamp = (next: number) => {
    const rounded = Math.round(next / step) * step;
    onChange(Math.round(Math.max(min, Math.min(max, rounded)) * 100) / 100);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      clamp(value + step);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      clamp(value - step);
    } else if (e.key === "Home") {
      e.preventDefault();
      clamp(min);
    } else if (e.key === "End") {
      e.preventDefault();
      clamp(max);
    }
  };

  return (
    <div className="flex items-center justify-between gap-6 px-4 py-2.5">
      {(label || desc) && (
        <div className="min-w-0 flex-1">
          {label && <p className="text-[12.5px] font-medium leading-snug text-primary">{label}</p>}
          {desc && <p className="mt-0.5 text-[11.5px] leading-snug text-tertiary">{desc}</p>}
        </div>
      )}
      <div className="flex shrink-0 items-center gap-3">
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-valuemin={min}
          aria-valuemax={max}
          aria-valuenow={value}
          aria-label={label}
          onKeyDown={handleKeyDown}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          className="relative flex h-6 w-32 cursor-pointer touch-none select-none items-center"
        >
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-active">
            <div
              className="h-full rounded-full"
              style={{
                width: `${pct}%`,
                backgroundColor: "var(--accent)",
              }}
            />
          </div>
          <div
            className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full border bg-white"
            style={{
              left: `calc(${pct}% - 7px)`,
              borderColor: dragging ? "var(--accent)" : "var(--border-strong)",
            }}
          />
        </div>
        <span className="w-12 text-right text-[12px] tabular-nums text-secondary">
          {value}
          {suffix}
        </span>
      </div>
    </div>
  );
}
