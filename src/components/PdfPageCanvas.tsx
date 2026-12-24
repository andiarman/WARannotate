import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  AnnotationTool,
  PdfAnnotation,
  Point,
  StampLabel,
} from '../types/annotation';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  activeTool: AnnotationTool;
  activeColor: string;
  strokeWidth: number;
  activeStamp: StampLabel;
  authorName: string;
  annotations: PdfAnnotation[];
  selectedAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onAddAnnotation: (ann: PdfAnnotation) => void;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function makeId(): string {
  return `ann_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  pdfDoc,
  pageNumber,
  scale,
  activeTool,
  activeColor,
  strokeWidth,
  activeStamp,
  authorName,
  annotations,
  selectedAnnotationId,
  onSelectAnnotation,
  onAddAnnotation,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<SVGSVGElement | null>(null);
  const [viewportSize, setViewportSize] = useState<{ width: number; height: number }>({
    width: 600,
    height: 850,
  });

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPt, setStartPt] = useState<Point | null>(null);
  const [currentPt, setCurrentPt] = useState<Point | null>(null);
  const [penPoints, setPenPoints] = useState<Point[]>([]);

  // Inline text input state
  const [pendingTextPos, setPendingTextPos] = useState<Point | null>(null);
  const [pendingTextValue, setPendingTextValue] = useState('');

  // Render PDF page onto canvas
  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const dpr = window.devicePixelRatio || 1;
        const canvas = canvasRef.current;
        if (!canvas) return;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        setViewportSize({ width: viewport.width, height: viewport.height });

        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        }) as unknown as { cancel: () => void; promise: Promise<void> };

        await renderTask.promise;
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.error('Error rendering page', pageNumber, err);
        }
      }
    })();

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  const getNormalizedPoint = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: clamp01((e.clientX - rect.left) / rect.width),
      y: clamp01((e.clientY - rect.top) / rect.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;

    if (activeTool === 'select') {
      // Clicking background deselects
      if (e.target === overlayRef.current) {
        onSelectAnnotation(null);
      }
      return;
    }

    const pt = getNormalizedPoint(e);
    const now = new Date().toISOString();

    if (activeTool === 'note') {
      const id = makeId();
      onAddAnnotation({
        id,
        page: pageNumber,
        type: 'note',
        color: activeColor,
        x: pt.x,
        y: pt.y,
        width: 0.03,
        height: 0.03,
        text: '',
        comment: '',
        author: authorName || 'Reviewer',
        createdAt: now,
        updatedAt: now,
      });
      onSelectAnnotation(id);
      return;
    }

    if (activeTool === 'stamp') {
      const id = makeId();
      onAddAnnotation({
        id,
        page: pageNumber,
        type: 'stamp',
        color: activeColor,
        x: pt.x,
        y: pt.y,
        width: 0.18,
        height: 0.04,
        stampLabel: activeStamp,
        author: authorName || 'Reviewer',
        createdAt: now,
        updatedAt: now,
      });
      onSelectAnnotation(id);
      return;
    }

    if (activeTool === 'text') {
      setPendingTextPos(pt);
      setPendingTextValue('');
      return;
    }

    overlayRef.current?.setPointerCapture(e.pointerId);
    setIsDrawing(true);
    setStartPt(pt);
    setCurrentPt(pt);
    if (activeTool === 'pen') {
      setPenPoints([pt]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing) return;
    const pt = getNormalizedPoint(e);
    setCurrentPt(pt);
    if (activeTool === 'pen') {
      setPenPoints((prev) => [...prev, pt]);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing || !startPt || !currentPt) return;
    try {
      overlayRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setIsDrawing(false);

    const now = new Date().toISOString();

    if (activeTool === 'pen') {
      if (penPoints.length >= 2) {
        const xs = penPoints.map((p) => p.x);
        const ys = penPoints.map((p) => p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);
        const id = makeId();
        onAddAnnotation({
          id,
          page: pageNumber,
          type: 'pen',
          color: activeColor,
          strokeWidth,
          opacity: 0.9,
          x: minX,
          y: minY,
          width: Math.max(0.005, maxX - minX),
          height: Math.max(0.005, maxY - minY),
          points: penPoints,
          author: authorName || 'Reviewer',
          createdAt: now,
          updatedAt: now,
        });
        onSelectAnnotation(id);
      }
      setPenPoints([]);
      setStartPt(null);
      setCurrentPt(null);
      return;
    }

    if (activeTool === 'arrow') {
      const dist = Math.hypot(currentPt.x - startPt.x, currentPt.y - startPt.y);
      if (dist > 0.01) {
        const id = makeId();
        onAddAnnotation({
          id,
          page: pageNumber,
          type: 'arrow',
          color: activeColor,
          strokeWidth,
          x: startPt.x,
          y: startPt.y,
          x2: currentPt.x,
          y2: currentPt.y,
          width: Math.abs(currentPt.x - startPt.x),
          height: Math.abs(currentPt.y - startPt.y),
          author: authorName || 'Reviewer',
          createdAt: now,
          updatedAt: now,
        });
        onSelectAnnotation(id);
      }
      setStartPt(null);
      setCurrentPt(null);
      return;
    }

    // Box-based tools: highlight, underline, strikethrough, rect, circle
    const x = Math.min(startPt.x, currentPt.x);
    const y = Math.min(startPt.y, currentPt.y);
    const width = Math.abs(currentPt.x - startPt.x);
    const height = Math.abs(currentPt.y - startPt.y);

    if (width > 0.008 && height > 0.005) {
      const id = makeId();
      onAddAnnotation({
        id,
        page: pageNumber,
        type: activeTool as PdfAnnotation['type'],
        color: activeColor,
        strokeWidth,
        opacity: activeTool === 'highlight' ? 0.35 : 0.95,
        x,
        y,
        width,
        height,
        author: authorName || 'Reviewer',
        createdAt: now,
        updatedAt: now,
      });
      onSelectAnnotation(id);
    }

    setStartPt(null);
    setCurrentPt(null);
  };

  const commitPendingText = () => {
    if (pendingTextPos && pendingTextValue.trim()) {
      const now = new Date().toISOString();
      const id = makeId();
      onAddAnnotation({
        id,
        page: pageNumber,
        type: 'text',
        color: activeColor,
        x: pendingTextPos.x,
        y: pendingTextPos.y,
        width: 0.25,
        height: 0.05,
        text: pendingTextValue.trim(),
        fontSize: 14,
        author: authorName || 'Reviewer',
        createdAt: now,
        updatedAt: now,
      });
      onSelectAnnotation(id);
    }
    setPendingTextPos(null);
    setPendingTextValue('');
  };

  const renderAnnotation = (ann: PdfAnnotation, isDraft = false) => {
    const isSelected = !isDraft && ann.id === selectedAnnotationId;
    const w = viewportSize.width;
    const h = viewportSize.height;
    const px = ann.x * w;
    const py = ann.y * h;
    const pw = ann.width * w;
    const ph = ann.height * h;

    const commonProps = {
      onClick: (e: React.MouseEvent) => {
        if (isDraft) return;
        e.stopPropagation();
        onSelectAnnotation(ann.id);
      },
      style: { cursor: activeTool === 'select' ? 'pointer' : undefined },
    };

    const selectionOutline = isSelected ? (
      <rect
        x={px - 3}
        y={py - 3}
        width={Math.max(18, pw) + 6}
        height={Math.max(18, ph) + 6}
        fill="none"
        stroke="#6366f1"
        strokeWidth={1.5}
        strokeDasharray="4 3"
        rx={4}
      />
    ) : null;

    switch (ann.type) {
      case 'highlight':
        return (
          <g key={ann.id} {...commonProps}>
            <rect
              x={px}
              y={py}
              width={pw}
              height={ph}
              fill={ann.color}
              fillOpacity={ann.opacity ?? 0.35}
              rx={2}
            />
            {selectionOutline}
          </g>
        );
      case 'underline':
        return (
          <g key={ann.id} {...commonProps}>
            <rect x={px} y={py} width={pw} height={ph} fill="transparent" />
            <line
              x1={px}
              y1={py + ph}
              x2={px + pw}
              y2={py + ph}
              stroke={ann.color}
              strokeWidth={Math.max(2, (ann.strokeWidth || 2) * scale * 0.8)}
            />
            {selectionOutline}
          </g>
        );
      case 'strikethrough':
        return (
          <g key={ann.id} {...commonProps}>
            <rect x={px} y={py} width={pw} height={ph} fill="transparent" />
            <line
              x1={px}
              y1={py + ph / 2}
              x2={px + pw}
              y2={py + ph / 2}
              stroke={ann.color}
              strokeWidth={Math.max(2, (ann.strokeWidth || 2) * scale * 0.8)}
            />
            {selectionOutline}
          </g>
        );
      case 'rect':
        return (
          <g key={ann.id} {...commonProps}>
            <rect
              x={px}
              y={py}
              width={pw}
              height={ph}
              fill="transparent"
              stroke={ann.color}
              strokeWidth={(ann.strokeWidth || 2) * scale}
              rx={2}
            />
            {selectionOutline}
          </g>
        );
      case 'circle':
        return (
          <g key={ann.id} {...commonProps}>
            <ellipse
              cx={px + pw / 2}
              cy={py + ph / 2}
              rx={Math.max(2, pw / 2)}
              ry={Math.max(2, ph / 2)}
              fill="transparent"
              stroke={ann.color}
              strokeWidth={(ann.strokeWidth || 2) * scale}
            />
            {selectionOutline}
          </g>
        );
      case 'arrow': {
        const sx = ann.x * w;
        const sy = ann.y * h;
        const ex = (ann.x2 ?? ann.x + ann.width) * w;
        const ey = (ann.y2 ?? ann.y + ann.height) * h;
        const angle = Math.atan2(ey - sy, ex - sx);
        const headLen = 12 * scale;
        const p1x = ex - headLen * Math.cos(angle - Math.PI / 6);
        const p1y = ey - headLen * Math.sin(angle - Math.PI / 6);
        const p2x = ex - headLen * Math.cos(angle + Math.PI / 6);
        const p2y = ey - headLen * Math.sin(angle + Math.PI / 6);
        return (
          <g key={ann.id} {...commonProps}>
            <line
              x1={sx}
              y1={sy}
              x2={ex}
              y2={ey}
              stroke={ann.color}
              strokeWidth={(ann.strokeWidth || 2.5) * scale}
              strokeLinecap="round"
            />
            <polygon
              points={`${ex},${ey} ${p1x},${p1y} ${p2x},${p2y}`}
              fill={ann.color}
            />
          </g>
        );
      }
      case 'pen': {
        const pts = ann.points || [];
        if (pts.length < 2) return null;
        const d = pts
          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * w} ${p.y * h}`)
          .join(' ');
        return (
          <g key={ann.id} {...commonProps}>
            <path
              d={d}
              fill="none"
              stroke={ann.color}
              strokeWidth={(ann.strokeWidth || 2.5) * scale}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeOpacity={ann.opacity ?? 0.9}
            />
            {selectionOutline}
          </g>
        );
      }
      case 'text': {
        const fontSize = (ann.fontSize || 14) * scale;
        return (
          <g key={ann.id} {...commonProps}>
            <text
              x={px}
              y={py + fontSize}
              fill={ann.color}
              fontSize={fontSize}
              fontWeight={600}
              fontFamily="Inter, sans-serif"
            >
              {(ann.text || '').split('\n').map((line, i) => (
                <tspan key={i} x={px} dy={i === 0 ? 0 : fontSize * 1.25}>
                  {line}
                </tspan>
              ))}
            </text>
            {isSelected && (
              <rect
                x={px - 4}
                y={py - 2}
                width={Math.max(60, (ann.text?.length || 5) * fontSize * 0.6)}
                height={fontSize * 1.5}
                fill="none"
                stroke="#6366f1"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            )}
          </g>
        );
      }
      case 'stamp': {
        const label = ann.stampLabel || 'APPROVED';
        const sw = Math.max(96, label.length * 10 + 22) * scale;
        const sh = 28 * scale;
        return (
          <g key={ann.id} {...commonProps}>
            <rect
              x={px}
              y={py}
              width={sw}
              height={sh}
              fill={ann.color}
              fillOpacity={0.14}
              stroke={ann.color}
              strokeWidth={2 * scale}
              rx={4 * scale}
            />
            <text
              x={px + sw / 2}
              y={py + sh / 2 + 4 * scale}
              textAnchor="middle"
              fill={ann.color}
              fontSize={12 * scale}
              fontWeight={800}
              letterSpacing={1.2}
            >
              {label}
            </text>
            {isSelected && (
              <rect
                x={px - 3}
                y={py - 3}
                width={sw + 6}
                height={sh + 6}
                fill="none"
                stroke="#6366f1"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            )}
          </g>
        );
      }
      case 'note': {
        const r = 12 * scale;
        return (
          <g key={ann.id} {...commonProps}>
            <circle
              cx={px + r}
              cy={py + r}
              r={r}
              fill={ann.color}
              stroke="#0f172a"
              strokeWidth={1.5 * scale}
            />
            <text
              x={px + r}
              y={py + r + 4 * scale}
              textAnchor="middle"
              fill="#0f172a"
              fontSize={11 * scale}
              fontWeight={800}
            >
              N
            </text>
            {isSelected && (
              <circle
                cx={px + r}
                cy={py + r}
                r={r + 4}
                fill="none"
                stroke="#6366f1"
                strokeWidth={2}
                strokeDasharray="3 2"
              />
            )}
          </g>
        );
      }
      default:
        return null;
    }
  };

  // Build draft preview while user is dragging
  let draftAnn: PdfAnnotation | null = null;
  if (isDrawing && startPt && currentPt) {
    const now = '';
    if (activeTool === 'pen' && penPoints.length >= 2) {
      draftAnn = {
        id: 'draft',
        page: pageNumber,
        type: 'pen',
        color: activeColor,
        strokeWidth,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        points: penPoints,
        author: '',
        createdAt: now,
        updatedAt: now,
      };
    } else if (activeTool === 'arrow') {
      draftAnn = {
        id: 'draft',
        page: pageNumber,
        type: 'arrow',
        color: activeColor,
        strokeWidth,
        x: startPt.x,
        y: startPt.y,
        x2: currentPt.x,
        y2: currentPt.y,
        width: Math.abs(currentPt.x - startPt.x),
        height: Math.abs(currentPt.y - startPt.y),
        author: '',
        createdAt: now,
        updatedAt: now,
      };
    } else if (activeTool !== 'select' && activeTool !== 'text' && activeTool !== 'note' && activeTool !== 'stamp') {
      draftAnn = {
        id: 'draft',
        page: pageNumber,
        type: activeTool,
        color: activeColor,
        strokeWidth,
        opacity: activeTool === 'highlight' ? 0.35 : 0.95,
        x: Math.min(startPt.x, currentPt.x),
        y: Math.min(startPt.y, currentPt.y),
        width: Math.abs(currentPt.x - startPt.x),
        height: Math.abs(currentPt.y - startPt.y),
        author: '',
        createdAt: now,
        updatedAt: now,
      };
    }
  }

  const cursorClass =
    activeTool === 'select'
      ? 'cursor-default'
      : activeTool === 'text'
      ? 'cursor-text'
      : 'cursor-crosshair';

  return (
    <div
      className="relative mx-auto my-5 shadow-2xl shadow-black/50 ring-1 ring-slate-700/60 bg-white rounded-sm overflow-hidden select-none"
      style={{ width: viewportSize.width, height: viewportSize.height }}
    >
      <canvas ref={canvasRef} className="block" />

      <svg
        ref={overlayRef}
        width={viewportSize.width}
        height={viewportSize.height}
        className={`absolute inset-0 z-20 touch-none ${cursorClass}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
      >
        {annotations.map((ann) => renderAnnotation(ann, false))}
        {draftAnn && renderAnnotation(draftAnn, true)}
      </svg>

      {/* Inline floating text box input */}
      {pendingTextPos && (
        <div
          className="absolute z-30 bg-slate-900/95 border border-indigo-500 rounded-lg p-2 shadow-xl"
          style={{
            left: `${pendingTextPos.x * 100}%`,
            top: `${pendingTextPos.y * 100}%`,
            minWidth: 210,
          }}
        >
          <textarea
            autoFocus
            rows={2}
            value={pendingTextValue}
            onChange={(e) => setPendingTextValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                commitPendingText();
              } else if (e.key === 'Escape') {
                setPendingTextPos(null);
              }
            }}
            placeholder="Ketik teks anotasi..."
            className="w-full bg-slate-800 text-slate-100 text-xs rounded p-1.5 outline-none border border-slate-700 focus:border-indigo-400"
          />
          <div className="flex justify-end gap-1.5 mt-1.5">
            <button
              type="button"
              onClick={() => setPendingTextPos(null)}
              className="px-2 py-0.5 text-[11px] rounded bg-slate-700 text-slate-300 hover:bg-slate-600"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={commitPendingText}
              className="px-2 py-0.5 text-[11px] rounded bg-indigo-600 text-white hover:bg-indigo-500"
            >
              Tambah
            </button>
          </div>
        </div>
      )}

      {/* Page number badge */}
      <div className="absolute bottom-2 right-2 z-20 px-2 py-0.5 rounded bg-slate-900/75 text-[11px] font-medium text-slate-300 pointer-events-none">
        Hal. {pageNumber}
      </div>
    </div>
  );
};
