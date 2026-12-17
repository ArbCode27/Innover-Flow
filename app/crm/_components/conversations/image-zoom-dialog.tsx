"use client";

import { ExternalLink, Minus, Plus, RotateCcw, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface ImageZoomDialogProps {
  open: boolean;
  src: string;
  alt: string;
  caption?: string;
  onOpenChange: (open: boolean) => void;
}

interface ViewState {
  scale: number;
  x: number;
  y: number;
}

interface Point {
  x: number;
  y: number;
}

type Gesture =
  | {
      type: "pan";
      pointerId: number;
      originX: number;
      originY: number;
      x: number;
      y: number;
      scale: number;
    }
  | {
      type: "pinch";
      distance: number;
      scale: number;
      x: number;
      y: number;
      midX: number;
      midY: number;
    };

const MIN_SCALE = 1;
const MAX_SCALE = 5;

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const distanceBetween = (first: Point, second: Point) =>
  Math.hypot(first.x - second.x, first.y - second.y);

const clampPan = (
  x: number,
  y: number,
  scale: number,
  image: HTMLImageElement | null,
) => {
  if (!image || scale <= 1) return { x: 0, y: 0 };

  const width = image.clientWidth;
  const height = image.clientHeight;
  if (width <= 0 || height <= 0) return { x, y };

  const maxX = ((scale - 1) * width) / 2;
  const maxY = ((scale - 1) * height) / 2;

  return {
    x: clamp(x, -maxX, maxX),
    y: clamp(y, -maxY, maxY),
  };
};

const controlClassName =
  "inline-flex size-10 items-center justify-center rounded-full text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:pointer-events-none disabled:opacity-35";

export const ImageZoomDialog = ({
  open,
  src,
  alt,
  caption,
  onOpenChange,
}: ImageZoomDialogProps) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const viewRef = useRef<ViewState>({ scale: 1, x: 0, y: 0 });
  const pointersRef = useRef(new Map<number, Point>());
  const gestureRef = useRef<Gesture | null>(null);
  const movedRef = useRef(false);
  const [view, setView] = useState<ViewState>({ scale: 1, x: 0, y: 0 });
  const [hasError, setHasError] = useState(false);

  viewRef.current = view;

  const applyScale = useCallback(
    (nextScale: number, anchor?: { clientX: number; clientY: number }) => {
      setView((current) => {
        const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
        if (scale <= 1) return { scale: 1, x: 0, y: 0 };

        let x = current.x;
        let y = current.y;
        const viewport = viewportRef.current;

        if (anchor && viewport && current.scale > 0) {
          const rect = viewport.getBoundingClientRect();
          const offsetX = anchor.clientX - (rect.left + rect.width / 2);
          const offsetY = anchor.clientY - (rect.top + rect.height / 2);
          const ratio = scale / current.scale;
          x = offsetX - (offsetX - current.x) * ratio;
          y = offsetY - (offsetY - current.y) * ratio;
        } else if (current.scale > 0) {
          const ratio = scale / current.scale;
          x *= ratio;
          y *= ratio;
        }

        const pan = clampPan(x, y, scale, imageRef.current);
        return { scale, x: pan.x, y: pan.y };
      });
    },
    [],
  );

  useEffect(() => {
    if (!open) return;

    setView({ scale: 1, x: 0, y: 0 });
    setHasError(false);
    pointersRef.current.clear();
    gestureRef.current = null;
    movedRef.current = false;
  }, [open, src]);

  useEffect(() => {
    if (!open) return;

    const node = viewportRef.current;
    if (!node) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const nextScale = viewRef.current.scale * (event.deltaY < 0 ? 1.12 : 1 / 1.12);
      applyScale(nextScale, { clientX: event.clientX, clientY: event.clientY });
    };

    node.addEventListener("wheel", handleWheel, { passive: false });
    return () => node.removeEventListener("wheel", handleWheel);
  }, [applyScale, open]);

  const handleReset = () => {
    setView({ scale: 1, x: 0, y: 0 });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      applyScale(viewRef.current.scale * 1.25);
      return;
    }

    if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      applyScale(viewRef.current.scale / 1.25);
      return;
    }

    if (event.key === "0") {
      event.preventDefault();
      handleReset();
    }
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;

    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const points = [...pointersRef.current.values()];

    if (points.length >= 2) {
      const [first, second] = points;
      if (!first || !second) return;
      const current = viewRef.current;
      gestureRef.current = {
        type: "pinch",
        distance: Math.max(1, distanceBetween(first, second)),
        scale: current.scale,
        x: current.x,
        y: current.y,
        midX: (first.x + second.x) / 2,
        midY: (first.y + second.y) / 2,
      };
      return;
    }

    movedRef.current = false;
    if (viewRef.current.scale <= 1) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = {
      type: "pan",
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      x: viewRef.current.x,
      y: viewRef.current.y,
      scale: viewRef.current.scale,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(event.pointerId)) return;

    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = gestureRef.current;
    if (!gesture) return;

    if (gesture.type === "pan") {
      const deltaX = event.clientX - gesture.originX;
      const deltaY = event.clientY - gesture.originY;
      if (Math.hypot(deltaX, deltaY) > 3) movedRef.current = true;

      const pan = clampPan(
        gesture.x + deltaX,
        gesture.y + deltaY,
        gesture.scale,
        imageRef.current,
      );
      setView({ scale: gesture.scale, x: pan.x, y: pan.y });
      return;
    }

    const points = [...pointersRef.current.values()];
    const [first, second] = points;
    if (!first || !second) return;

    movedRef.current = true;
    const distance = Math.max(1, distanceBetween(first, second));
    const midX = (first.x + second.x) / 2;
    const midY = (first.y + second.y) / 2;
    const scale = clamp(gesture.scale * (distance / gesture.distance), MIN_SCALE, MAX_SCALE);
    const ratio = gesture.scale > 0 ? scale / gesture.scale : 1;
    const pan = clampPan(
      gesture.x * ratio + (midX - gesture.midX),
      gesture.y * ratio + (midY - gesture.midY),
      scale,
      imageRef.current,
    );
    setView({ scale, x: pan.x, y: pan.y });
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    if (!gesture) return;

    if (gesture.type === "pan" && gesture.pointerId === event.pointerId) {
      gestureRef.current = null;
    }

    if (gesture.type === "pinch" && pointersRef.current.size < 2) {
      gestureRef.current = null;
    }
  };

  const handleViewportClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }

    if (event.target === event.currentTarget && viewRef.current.scale <= 1) {
      onOpenChange(false);
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (viewRef.current.scale > 1) {
      handleReset();
      return;
    }

    applyScale(2.5, { clientX: event.clientX, clientY: event.clientY });
  };

  const zoomLabel = `${Math.round(view.scale * 100)}%`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onKeyDown={handleKeyDown}
        className="inset-0 top-0 left-0 flex h-[100dvh] w-screen max-w-none translate-x-0 translate-y-0 gap-0 rounded-none border-0 bg-black/95 p-0 shadow-none sm:max-w-none">
        <DialogTitle className="sr-only">Imagen ampliada</DialogTitle>
        <DialogDescription className="sr-only">
          Usa la rueda del mouse, doble clic, pellizco o los botones para acercar y alejar.
          Escape cierra la imagen.
        </DialogDescription>

        <div
          ref={viewportRef}
          className={cn(
            "absolute inset-0 flex items-center justify-center touch-none",
            view.scale > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in",
          )}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onClick={handleViewportClick}
          onDoubleClick={handleDoubleClick}>
          {hasError ? (
            <p className="px-6 text-center text-sm text-white">No se pudo cargar la imagen.</p>
          ) : (
            <img
              ref={imageRef}
              src={src}
              alt={alt}
              draggable={false}
              onError={() => setHasError(true)}
              onDragStart={(event) => event.preventDefault()}
              className="max-h-[calc(100dvh-8.5rem)] max-w-[calc(100vw-2rem)] select-none object-contain"
              style={{
                transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
              }}
            />
          )}
        </div>

        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-3 p-3">
          <div className="pointer-events-none min-w-0">
            {caption ? (
              <p className="max-w-[70vw] truncate rounded-full bg-black/55 px-3 py-1.5 text-sm text-white">
                {caption}
              </p>
            ) : null}
          </div>
          <div className="pointer-events-auto flex items-center gap-1">
            <a
              href={src}
              target="_blank"
              rel="noopener noreferrer"
              className={controlClassName}
              aria-label="Abrir imagen en una pestaña nueva">
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
            <button
              type="button"
              className={controlClassName}
              onClick={() => onOpenChange(false)}
              aria-label="Cerrar imagen">
              <X className="size-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-black/70 p-1 shadow-lg">
            <button
              type="button"
              className={controlClassName}
              onClick={() => applyScale(view.scale / 1.25)}
              disabled={view.scale <= MIN_SCALE}
              aria-label="Alejar">
              <Minus className="size-4" aria-hidden="true" />
            </button>
            <span className="min-w-14 text-center text-xs font-medium tabular-nums text-white" aria-hidden="true">
              {zoomLabel}
            </span>
            <button
              type="button"
              className={controlClassName}
              onClick={() => applyScale(view.scale * 1.25)}
              disabled={view.scale >= MAX_SCALE}
              aria-label="Acercar">
              <Plus className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              className={controlClassName}
              onClick={handleReset}
              disabled={view.scale <= MIN_SCALE && view.x === 0 && view.y === 0}
              aria-label="Restablecer zoom">
              <RotateCcw className="size-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
