import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ArrowLeft,
  ArrowUpRight,
  Circle,
  Download,
  Highlighter,
  MessageSquare,
  MousePointer2,
  Pen,
  Redo2,
  Save,
  Square,
  Stamp,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
  CheckCircle2,
  Clock,
  Loader2,
} from 'lucide-react';
import type {
  AnnotationTool,
  PdfAnnotation,
  PdfDocumentItem,
  StampLabel,
} from '../types/annotation';
import { PdfPageCanvas } from './PdfPageCanvas';
import { exportAnnotatedPdfBytes } from '../services/pdfExport';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

interface PdfAnnotatorViewProps {
  docItem: PdfDocumentItem;
  pdfBytes: Uint8Array;
  initialAnnotations: PdfAnnotation[];
  authorName: string;
  onBack: () => void;
  onSave: (annotations: PdfAnnotation[], flattenedPdf: Uint8Array) => Promise<void>;
}

const COLORS = [
  { name: 'Kuning', hex: '#facc15' },
  { name: 'Hijau', hex: '#22c55e' },
  { name: 'Biru', hex: '#38bdf8' },
  { name: 'Merah', hex: '#f43f5e' },
  { name: 'Ungu', hex: '#a855f7' },
  { name: 'Oranye', hex: '#fb923c' },
  { name: 'Hitam', hex: '#0f172a' },
];

const STAMPS: StampLabel[] = [
  'APPROVED',
  'REVIEWED',
  'REVISI',
  'PENTING',
  'CONFIDENTIAL',
];

const TOOL_LABELS: Record<PdfAnnotation['type'], string> = {
  highlight: 'Highlight',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  pen: 'Freehand Pen',
  rect: 'Kotak',
  circle: 'Lingkaran',
  arrow: 'Panah',
  text: 'Teks',
  note: 'Sticky Note',
  stamp: 'Stempel',
};

export const PdfAnnotatorView: React.FC<PdfAnnotatorViewProps> = ({
  docItem,
  pdfBytes,
  initialAnnotations,
  authorName,
  onBack,
  onSave,
}) => {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [scale, setScale] = useState(1.25);
  const [activeTool, setActiveTool] = useState<AnnotationTool>('highlight');
  const [activeColor, setActiveColor] = useState<string>('#facc15');
  const [strokeWidth, setStrokeWidth] = useState<number>(2.5);
  const [activeStamp, setActiveStamp] = useState<StampLabel>('APPROVED');

  const [annotations, setAnnotations] = useState<PdfAnnotation[]>(initialAnnotations);
  const [history, setHistory] = useState<PdfAnnotation[][]>([initialAnnotations]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    (async () => {
      try {
        // Clone bytes because pdf.js transfers/detaches ArrayBuffer
        const copy = new Uint8Array(pdfBytes);
        const loadingTask = pdfjsLib.getDocument({ data: copy });
        const doc = await loadingTask.promise;
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
      } catch (err) {
        if (!cancelled) {
          setLoadError((err as Error).message || 'Gagal memuat file PDF');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pdfBytes]);

  const commitHistory = useCallback(
    (next: PdfAnnotation[]) => {
      setAnnotations(next);
      setHistory((prev) => [...prev.slice(0, historyIdx + 1), next]);
      setHistoryIdx((prev) => prev + 1);
      setIsDirty(true);
    },
    [historyIdx]
  );

  const handleAddAnnotation = useCallback(
    (ann: PdfAnnotation) => {
      commitHistory([...annotations, ann]);
    },
    [annotations, commitHistory]
  );

  const handleUpdateAnnotation = useCallback(
    (id: string, patch: Partial<PdfAnnotation>) => {
      const next = annotations.map((a) =>
        a.id === id ? { ...a, ...patch, updatedAt: new Date().toISOString() } : a
      );
      commitHistory(next);
    },
    [annotations, commitHistory]
  );

  const handleDeleteAnnotation = useCallback(
    (id: string) => {
      const next = annotations.filter((a) => a.id !== id);
      commitHistory(next);
      if (selectedId === id) setSelectedId(null);
    },
    [annotations, commitHistory, selectedId]
  );

  const handleUndo = useCallback(() => {
    if (historyIdx <= 0) return;
    const prevIdx = historyIdx - 1;
    setHistoryIdx(prevIdx);
    setAnnotations(history[prevIdx]);
    setIsDirty(true);
  }, [history, historyIdx]);

  const handleRedo = useCallback(() => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setAnnotations(history[nextIdx]);
    setIsDirty(true);
  }, [history, historyIdx]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        e.preventDefault();
        handleDeleteAnnotation(selectedId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, handleDeleteAnnotation, selectedId]);

  const handleSaveClick = async () => {
    setIsSaving(true);
    setSaveToast(null);
    try {
      const flattened = await exportAnnotatedPdfBytes(pdfBytes, annotations);
      await onSave(annotations, flattened);
      setIsDirty(false);
      setSaveToast('Tersimpan ke GitHub & status diperbarui!');
      setTimeout(() => setSaveToast(null), 3500);
    } catch (err) {
      setSaveToast(`Gagal menyimpan: ${(err as Error).message}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadExport = async () => {
    try {
      const flattened = await exportAnnotatedPdfBytes(pdfBytes, annotations);
      const blob = new Blob([flattened.buffer as ArrayBuffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = docItem.name.replace(/\.pdf$/i, '') + '_annotated.pdf';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert('Gagal export PDF: ' + (err as Error).message);
    }
  };

  const jumpToAnnotation = (ann: PdfAnnotation) => {
    setSelectedId(ann.id);
    const el = pageRefs.current[ann.page];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const selectedAnn = annotations.find((a) => a.id === selectedId) || null;
  const computedStatus = annotations.length > 0 ? 'sudah_anotate' : 'baru_masuk';

  const tools: { id: AnnotationTool; label: string; icon: React.ReactNode }[] = [
    { id: 'select', label: 'Pilih', icon: <MousePointer2 className="w-4 h-4" /> },
    { id: 'highlight', label: 'Highlight', icon: <Highlighter className="w-4 h-4" /> },
    { id: 'underline', label: 'Underline', icon: <Underline className="w-4 h-4" /> },
    { id: 'strikethrough', label: 'Coret', icon: <Strikethrough className="w-4 h-4" /> },
    { id: 'pen', label: 'Pena', icon: <Pen className="w-4 h-4" /> },
    { id: 'rect', label: 'Kotak', icon: <Square className="w-4 h-4" /> },
    { id: 'circle', label: 'Lingkaran', icon: <Circle className="w-4 h-4" /> },
    { id: 'arrow', label: 'Panah', icon: <ArrowUpRight className="w-4 h-4" /> },
    { id: 'text', label: 'Teks', icon: <Type className="w-4 h-4" /> },
    { id: 'note', label: 'Note', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'stamp', label: 'Stempel', icon: <Stamp className="w-4 h-4" /> },
  ];

  return (
    <div className="flex flex-col h-screen bg-slate-950 text-slate-100">
      {/* Top Header */}
      <header className="flex items-center justify-between px-4 py-2.5 bg-slate-900 border-b border-slate-800 gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onBack}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            Daftar PDF
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold truncate max-w-[240px] sm:max-w-xs">
                {docItem.name}
              </h1>
              {computedStatus === 'sudah_anotate' ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  <CheckCircle2 className="w-3 h-3" />
                  Sudah Anotate ({annotations.length})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  <Clock className="w-3 h-3" />
                  Baru Masuk
                </span>
              )}
              {isDirty && (
                <span className="text-[11px] text-indigo-400 font-medium">
                  • Belum disimpan
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {saveToast && (
            <span className="text-xs px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
              {saveToast}
            </span>
          )}
          <button
            onClick={handleDownloadExport}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 border border-slate-700 transition"
            title="Unduh PDF dengan anotasi tertanam"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>
          <button
            onClick={handleSaveClick}
            disabled={isSaving}
            className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-xs font-semibold text-white shadow-lg shadow-indigo-600/20 transition"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            Simpan ke GitHub
          </button>
        </div>
      </header>

      {/* Annotation Toolbar */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900/80 border-b border-slate-800/80 gap-3 overflow-x-auto">
        <div className="flex items-center gap-1">
          {tools.map((t) => {
            const active = activeTool === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTool(t.id)}
                title={t.label}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {t.icon}
                <span className="hidden xl:inline">{t.label}</span>
              </button>
            );
          })}

          {activeTool === 'stamp' && (
            <select
              value={activeStamp}
              onChange={(e) => setActiveStamp(e.target.value as StampLabel)}
              className="ml-1 bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-100 outline-none"
            >
              {STAMPS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Colors, Stroke & Undo/Zoom */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5 bg-slate-800/70 px-2 py-1 rounded-lg border border-slate-700/60">
            {COLORS.map((c) => (
              <button
                key={c.hex}
                onClick={() => setActiveColor(c.hex)}
                title={c.name}
                className={`w-4 h-4 rounded-full transition-transform ${
                  activeColor === c.hex
                    ? 'scale-125 ring-2 ring-white ring-offset-1 ring-offset-slate-900'
                    : 'hover:scale-110'
                }`}
                style={{ backgroundColor: c.hex }}
              />
            ))}
          </div>

          <select
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            title="Ketebalan Garis"
            className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200 outline-none"
          >
            <option value={1.5}>Tipis (1.5px)</option>
            <option value={2.5}>Sedang (2.5px)</option>
            <option value={4}>Tebal (4px)</option>
            <option value={6}>Ekstra (6px)</option>
          </select>

          <div className="flex items-center gap-1 border-l border-slate-800 pl-2">
            <button
              onClick={handleUndo}
              disabled={historyIdx <= 0}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-lg hover:bg-slate-800 disabled:opacity-30 text-slate-300"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              onClick={handleRedo}
              disabled={historyIdx >= history.length - 1}
              title="Redo (Ctrl+Y)"
              className="p-1.5 rounded-lg hover:bg-slate-800 disabled:opacity-30 text-slate-300"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1 border-l border-slate-800 pl-2">
            <button
              onClick={() => setScale((s) => Math.max(0.6, +(s - 0.15).toFixed(2)))}
              title="Perkecil"
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono w-11 text-center text-slate-300">
              {Math.round(scale * 100)}%
            </span>
            <button
              onClick={() => setScale((s) => Math.min(2.5, +(s + 0.15).toFixed(2)))}
              title="Perbesar"
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Workspace: PDF Canvas + Right Sidebar */}
      <div className="flex flex-1 min-h-0">
        {/* PDF Pages Scroll Area */}
        <main className="flex-1 overflow-y-auto bg-slate-950/90 px-4 py-4">
          {loadError ? (
            <div className="max-w-md mx-auto mt-16 p-6 rounded-xl bg-rose-950/40 border border-rose-500/30 text-center">
              <p className="text-sm font-medium text-rose-300">{loadError}</p>
            </div>
          ) : !pdfDoc ? (
            <div className="flex flex-col items-center justify-center h-64 text-slate-400 gap-2">
              <Loader2 className="w-7 h-7 animate-spin text-indigo-400" />
              <p className="text-sm">Merender dokumen PDF...</p>
            </div>
          ) : (
            Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
              <div
                key={pageNum}
                ref={(el) => {
                  pageRefs.current[pageNum] = el;
                }}
              >
                <PdfPageCanvas
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={scale}
                  activeTool={activeTool}
                  activeColor={activeColor}
                  strokeWidth={strokeWidth}
                  activeStamp={activeStamp}
                  authorName={authorName}
                  annotations={annotations.filter((a) => a.page === pageNum)}
                  selectedAnnotationId={selectedId}
                  onSelectAnnotation={setSelectedId}
                  onAddAnnotation={handleAddAnnotation}
                />
              </div>
            ))
          )}
        </main>

        {/* Right Comments & Annotations Inspector */}
        <aside className="w-80 bg-slate-900 border-l border-slate-800 flex flex-col shrink-0">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Daftar Anotasi ({annotations.length})
            </h2>
            <span className="text-[11px] text-slate-500">{numPages} Halaman</span>
          </div>

          {/* Selected Annotation Editor */}
          {selectedAnn && (
            <div className="p-3.5 bg-indigo-950/25 border-b border-indigo-500/30 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-indigo-300">
                  Edit {TOOL_LABELS[selectedAnn.type]} (Hal. {selectedAnn.page})
                </span>
                <button
                  onClick={() => handleDeleteAnnotation(selectedAnn.id)}
                  className="p-1 rounded hover:bg-rose-500/20 text-rose-400"
                  title="Hapus Anotasi"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {selectedAnn.type === 'text' ? (
                <textarea
                  rows={3}
                  value={selectedAnn.text || ''}
                  onChange={(e) =>
                    handleUpdateAnnotation(selectedAnn.id, { text: e.target.value })
                  }
                  placeholder="Isi teks..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-100 outline-none focus:border-indigo-400"
                />
              ) : (
                <textarea
                  rows={3}
                  value={
                    selectedAnn.type === 'note'
                      ? selectedAnn.text || ''
                      : selectedAnn.comment || ''
                  }
                  onChange={(e) =>
                    handleUpdateAnnotation(
                      selectedAnn.id,
                      selectedAnn.type === 'note'
                        ? { text: e.target.value }
                        : { comment: e.target.value }
                    )
                  }
                  placeholder="Tambahkan catatan / komentar riset..."
                  className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-100 outline-none focus:border-indigo-400"
                />
              )}

              <div className="flex items-center gap-1.5 pt-1">
                <span className="text-[11px] text-slate-400 mr-1">Warna:</span>
                {COLORS.map((c) => (
                  <button
                    key={c.hex}
                    onClick={() =>
                      handleUpdateAnnotation(selectedAnn.id, { color: c.hex })
                    }
                    className={`w-3.5 h-3.5 rounded-full ${
                      selectedAnn.color === c.hex ? 'ring-2 ring-white' : ''
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>
          )}

          {/* List of all annotations */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {annotations.length === 0 ? (
              <div className="text-center py-12 px-4">
                <MessageSquare className="w-8 h-8 text-slate-700 mx-auto mb-2" />
                <p className="text-xs text-slate-400">
                  Belum ada anotasi. Pilih alat di toolbar atas lalu tandai bagian pada PDF.
                </p>
              </div>
            ) : (
              annotations.map((ann) => {
                const isSel = ann.id === selectedId;
                const previewText =
                  ann.text || ann.comment || ann.stampLabel || '(Tanpa catatan)';
                return (
                  <div
                    key={ann.id}
                    onClick={() => jumpToAnnotation(ann)}
                    className={`p-2.5 rounded-lg border cursor-pointer transition ${
                      isSel
                        ? 'bg-indigo-950/40 border-indigo-500/60'
                        : 'bg-slate-800/50 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: ann.color }}
                        />
                        <span className="text-xs font-medium text-slate-200">
                          {TOOL_LABELS[ann.type]}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        Hal. {ann.page}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 line-clamp-2">
                      {previewText}
                    </p>
                    <div className="flex items-center justify-between mt-1.5 text-[10px] text-slate-500">
                      <span>{ann.author}</span>
                      <span>
                        {new Date(ann.updatedAt).toLocaleTimeString('id-ID', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
