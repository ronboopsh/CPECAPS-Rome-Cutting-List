import React, { useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Check,
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Plus,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Trash2,
  Image as ImageIcon,
} from 'lucide-react';
import useIsMobile from '../hooks/useIsMobile';

export const DEFAULT_OCR_EXTRACTED_ROWS = [
  {
    id: 'ocr-1',
    part_name: 'Base Cabinet Side',
    part: 'Base Cabinet Side',
    quantity: 2,
    qty: 2,
    length: 750,
    l: 750,
    width: 500,
    w: 500,
    thickness: 18,
    h: 18,
    corner: 'Edge 1x',
    material: '18mm Marine Plywood',
    source_jobs: ['OCR Scan'],
    confidence: 0.94,
  },
  {
    id: 'ocr-2',
    part_name: 'Adjustable Shelf',
    part: 'Adjustable Shelf',
    quantity: 3,
    qty: 3,
    length: 564,
    l: 564,
    width: 480,
    w: 480,
    thickness: 18,
    h: 18,
    corner: 'Edge 1x',
    material: '18mm Marine Plywood',
    source_jobs: ['OCR Scan'],
    confidence: 0.72,
  },
  {
    id: 'ocr-3',
    part_name: 'Cabinet Door Slab',
    part: 'Cabinet Door Slab',
    quantity: 2,
    qty: 2,
    length: 746,
    l: 746,
    width: 296,
    w: 296,
    thickness: 18,
    h: 18,
    corner: 'Edge 2x',
    material: 'MDF',
    source_jobs: ['OCR Scan'],
    confidence: 0.76,
  },
  {
    id: 'ocr-4',
    part_name: 'Top Stretcher Rail',
    part: 'Top Stretcher Rail',
    quantity: 2,
    qty: 2,
    length: 564,
    l: 564,
    width: 100,
    w: 100,
    thickness: 18,
    h: 18,
    corner: 'None',
    material: '18mm Marine Plywood',
    source_jobs: ['OCR Scan'],
    confidence: 0.96,
  },
];

const EDGEBAND_OPTIONS = [
  'None',
  'Edge 1x',
  'Edge 2x',
  'Edge 4x',
  '1L',
  '2L',
  'all sides',
];

const CONFIDENCE_FIELDS = [
  'part_name',
  'quantity',
  'length',
  'width',
  'thickness',
  'material',
];

function cleanProjectNameFromFile(name = '') {
  const cleaned = String(name || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return cleaned || 'OCR Cutlist';
}

function normalizeIncomingOcrRow(p, idx) {
  const baseConf = typeof p?.confidence === 'number' ? p.confidence : 1.0;
  return {
    ...p,
    id: p?.id || `ocr-row-${Date.now()}-${idx}`,
    part_name: String(p?.part_name ?? p?.part ?? 'Panel'),
    quantity: Number(p?.quantity ?? p?.qty) || 1,
    length: Number(p?.length ?? p?.l) || 0,
    width: Number(p?.width ?? p?.w) || 0,
    thickness: Number(p?.thickness ?? p?.h) || 18,
    corner: String(p?.corner ?? p?.corner_cut ?? 'None') || 'None',
    material: String(p?.material || '18mm Marine Plywood'),
    confidence: baseConf,
  };
}

export default function OcrReviewModal({
  isOpen,
  onClose,
  ocrData,
  onCommit,
  onCommitParts,
  fileName = '',
  imagePreviewUrl,
  initialRows = DEFAULT_OCR_EXTRACTED_ROWS,
}) {
  // All React hooks must run unconditionally above any early return
  const isMobile = useIsMobile();
  const [parts, setParts] = useState([]);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [mobilePhotoMode, setMobilePhotoMode] = useState('normal'); // 'normal' | 'expanded' | 'collapsed'
  const panStartRef = useRef({ clientX: 0, clientY: 0, startX: 0, startY: 0 });
  const [projectName, setProjectName] = useState(() =>
    String(ocrData?.project_title || '').trim() || cleanProjectNameFromFile(fileName)
  );

  useEffect(() => {
    if (!isOpen) return;
    const rawRows = Array.isArray(ocrData?.parts)
      ? ocrData.parts
      : Array.isArray(initialRows)
      ? initialRows
      : [];
    setParts(rawRows.map((row, idx) => normalizeIncomingOcrRow(row, idx)));
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setIsPanning(false);
    setMobilePhotoMode('normal');
    const detectedTitle = String(ocrData?.project_title || '').trim();
    setProjectName(detectedTitle || cleanProjectNameFromFile(fileName));
  }, [isOpen, ocrData, initialRows, fileName]);

  useEffect(() => {
    if (!isPanning) return;
    const handleMouseMove = (e) => {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setPanOffset({
        x: panStartRef.current.startX + dx,
        y: panStartRef.current.startY + dy,
      });
    };
    const handleMouseUp = () => setIsPanning(false);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isPanning]);

  const handlePanMouseDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: panOffset.x,
      startY: panOffset.y,
    };
    setIsPanning(true);
  };

  const handlePanTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    panStartRef.current = {
      clientX: touch.clientX,
      clientY: touch.clientY,
      startX: panOffset.x,
      startY: panOffset.y,
    };
    setIsPanning(true);
  };

  const handlePanTouchMove = (e) => {
    if (!isPanning || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - panStartRef.current.clientX;
    const dy = touch.clientY - panStartRef.current.clientY;
    setPanOffset({
      x: panStartRef.current.startX + dx,
      y: panStartRef.current.startY + dy,
    });
  };

  const handlePreviewWheel = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.2 : -0.2;
    setZoomLevel((prev) => {
      const next = Math.min(4.0, Math.max(0.5, Number((prev + delta).toFixed(2))));
      return next;
    });
  };

  const handleResetView = () => {
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
  };

  if (!isOpen) return null;

  const imageUrl = ocrData?.imageUrl || imagePreviewUrl || '';

  const isFieldLowConf = (part, field) => {
    const c = part?.[`${field}_confidence`] ?? part?.confidence;
    return typeof c === 'number' && c < 0.8;
  };

  const hasAnyLowConf = parts.some((p) =>
    CONFIDENCE_FIELDS.some((field) => isFieldLowConf(p, field))
  );

  const handleCellChange = (index, field, value) => {
    setParts((prev) => {
      const updated = [...prev];
      const existing = updated[index] || {};
      const nextRow = {
        ...existing,
        [field]: ['quantity', 'length', 'width', 'thickness'].includes(field)
          ? parseFloat(value) || 0
          : value,
        [`${field}_confidence`]: 1.0,
      };
      const fieldConfs = CONFIDENCE_FIELDS.map((f) => {
        const fc = nextRow[`${f}_confidence`];
        if (typeof fc === 'number') return fc;
        return typeof existing.confidence === 'number' ? existing.confidence : 1.0;
      });
      nextRow.confidence = Math.min(...fieldConfs);
      updated[index] = nextRow;
      return updated;
    });
  };

  const handleAddRow = () => {
    setParts((prev) => [
      ...prev,
      {
        id: `ocr-manual-${Date.now()}-${prev.length + 1}`,
        part_name: `Panel #${prev.length + 1}`,
        quantity: 1,
        length: 600,
        width: 400,
        thickness: 18,
        corner: 'None',
        material: '18mm Marine Plywood',
        confidence: 1.0,
        part_name_confidence: 1.0,
        quantity_confidence: 1.0,
        length_confidence: 1.0,
        width_confidence: 1.0,
        thickness_confidence: 1.0,
        material_confidence: 1.0,
      },
    ]);
  };

  const handleRemoveRow = (index) => {
    setParts((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveAndCommit = () => {
    if (parts.length === 0) return;
    const normalized = parts.map((p) => ({
      ...p,
      part: p.part_name || p.part || 'Panel',
      part_name: p.part_name || p.part || 'Panel',
      qty: Number(p.quantity ?? p.qty) || 1,
      quantity: Number(p.quantity ?? p.qty) || 1,
      l: Number(p.length ?? p.l) || 0,
      length: Number(p.length ?? p.l) || 0,
      w: Number(p.width ?? p.w) || 0,
      width: Number(p.width ?? p.w) || 0,
      h: Number(p.thickness ?? p.h) || 18,
      thickness: Number(p.thickness ?? p.h) || 18,
      corner: p.corner || 'None',
      material: p.material || '18mm Marine Plywood',
    }));
    const trimmedName = projectName.trim();
    if (typeof onCommitParts === 'function') {
      onCommitParts(normalized, trimmedName);
    } else if (typeof onCommit === 'function') {
      onCommit(normalized, trimmedName);
    }
    onClose();
  };

  const flaggedCellsCount = parts.reduce(
    (sum, p) =>
      sum + CONFIDENCE_FIELDS.reduce((cSum, field) => (isFieldLowConf(p, field) ? cSum + 1 : cSum), 0),
    0
  );

  const cellInputClass = (part, field, extra = '') =>
    `${extra} px-1.5 py-1 rounded border text-xs focus:outline-none focus:border-[#FACC15] ${
      isFieldLowConf(part, field)
        ? 'bg-amber-100 text-gray-900 border-amber-400 font-semibold'
        : 'bg-gray-950 text-gray-100 border-gray-700'
    }`;

  const mobileCardInputClass = (part, field, extra = '') =>
    `${extra} px-2.5 py-2 rounded-lg border text-base select-text focus:outline-none focus:ring-2 focus:ring-[#FACC15]/40 focus:border-[#FACC15] transition-colors ${
      isFieldLowConf(part, field)
        ? 'bg-amber-100 text-zinc-900 border-amber-400 font-semibold'
        : 'bg-white dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100 border-zinc-300 dark:border-zinc-700'
    }`;

  // ==========================================================================
  // MOBILE & TABLET FULL-SCREEN COLLAPSIBLE PHOTO + STACKED ROW CARDS (< 1024px)
  // ==========================================================================
  if (isMobile) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="OCR Cutlist Review"
        className="fixed inset-0 z-[100] flex flex-col bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100"
      >
        {/* Top Bar: OCR Badge + Editable Project Name + Close X */}
        <div className="bg-[#18181B] border-b border-zinc-800 px-3 py-2.5 flex items-center gap-2 shrink-0">
          <span className="px-2 py-1 bg-[#FACC15] text-zinc-950 font-black text-xs rounded shrink-0">
            OCR
          </span>
          <input
            type="text"
            aria-label="Project Name"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="Project Name"
            className="flex-1 min-w-0 bg-zinc-900 text-white text-base font-bold px-2.5 py-1.5 rounded-lg border border-zinc-700 focus:outline-none focus:border-[#FACC15] select-text"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close OCR review"
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Collapsible Top Photo Pane (~35% default, ~65% expanded, or slim bar when collapsed) */}
        {mobilePhotoMode === 'collapsed' ? (
          <div className="bg-[#111827] border-b border-zinc-800 px-3 py-2 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0 text-xs text-zinc-300">
              <ImageIcon className="w-4 h-4 text-[#FACC15] shrink-0" />
              <span className="truncate font-semibold">
                {fileName || 'Scanned Cutlist Photo'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobilePhotoMode('normal')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FACC15] text-zinc-950 text-xs font-extrabold shrink-0"
            >
              <ChevronDown className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Show Photo</span>
            </button>
          </div>
        ) : (
          <div
            className={`bg-[#0B0F17] border-b border-zinc-800 flex flex-col shrink-0 transition-all duration-200 ${
              mobilePhotoMode === 'expanded' ? 'h-[62dvh]' : 'h-[34dvh] min-h-[168px]'
            }`}
          >
            {/* Photo Controls Strip */}
            <div className="px-3 py-1.5 bg-zinc-900 border-b border-zinc-800 flex items-center justify-between gap-2 text-xs shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.max(prev - 0.25, 0.5))}
                  className="p-1.5 rounded-md bg-zinc-800 text-zinc-200 hover:text-[#FACC15]"
                  aria-label="Zoom out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="font-mono text-[11px] font-bold text-zinc-300 min-w-[38px] text-center">
                  {Math.round(zoomLevel * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.min(prev + 0.25, 4.0))}
                  className="p-1.5 rounded-md bg-zinc-800 text-zinc-200 hover:text-[#FACC15]"
                  aria-label="Zoom in"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  className="p-1.5 rounded-md bg-zinc-800 text-zinc-200 hover:text-[#FACC15]"
                  aria-label="Reset zoom"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setMobilePhotoMode((prev) => (prev === 'expanded' ? 'normal' : 'expanded'))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-[#FACC15] text-[11px] font-extrabold"
                >
                  {mobilePhotoMode === 'expanded' ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Shrink</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span>Expand Photo</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setMobilePhotoMode('collapsed')}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-300 text-[11px] font-bold"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Collapse Photo</span>
                </button>
              </div>
            </div>

            {/* Zoomable / Touch-Pannable Scanned Image Canvas */}
            <div
              onMouseDown={imageUrl ? handlePanMouseDown : undefined}
              onTouchStart={imageUrl ? handlePanTouchStart : undefined}
              onTouchMove={imageUrl ? handlePanTouchMove : undefined}
              onTouchEnd={() => setIsPanning(false)}
              className="flex-1 overflow-hidden p-2.5 flex items-center justify-center select-none touch-none"
            >
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt="Scanned Cutlist"
                  draggable={false}
                  style={{
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel})`,
                    transformOrigin: 'center center',
                  }}
                  className={`${
                    isPanning ? '' : 'transition-transform duration-150'
                  } max-w-full max-h-full shadow-md rounded border border-zinc-700 pointer-events-none`}
                />
              ) : (
                <div className="text-center text-zinc-400 text-xs px-4">
                  Sample OCR review mode — no source photo uploaded. Tap any highlighted yellow cell below to verify.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Flagged Cells Summary Strip */}
        <div className="px-3 py-2 bg-zinc-100 dark:bg-[#14171F] border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="font-mono font-bold text-zinc-700 dark:text-zinc-300">
            {parts.length} {parts.length === 1 ? 'Row' : 'Rows'} Detected
          </span>

          {flaggedCellsCount > 0 ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-300 border border-amber-400/70 font-bold text-[11px]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{flaggedCellsCount} flagged &lt;80%</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 font-bold text-[11px]">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>All cells verified</span>
            </span>
          )}
        </div>

        {/* Scrollable Bottom Stacked Row Cards */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#F3F4F6] dark:bg-[#0B0D11]">
          {ocrData?.warning && parts.length === 0 && (
            <div className="p-3 bg-amber-500/15 border border-amber-500/40 rounded-xl flex items-center gap-2 text-amber-800 dark:text-amber-300 text-xs font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{ocrData.warning}</span>
            </div>
          )}

          {parts.length === 0 ? (
            <div className="py-10 px-4 text-center text-zinc-500 dark:text-zinc-400 text-xs bg-white dark:bg-[#14171F] rounded-xl border border-gray-200 dark:border-zinc-800">
              No cutlist rows detected. Tap <strong className="text-zinc-900 dark:text-[#FACC15]">+ Add Row</strong> below to transcribe entries.
            </div>
          ) : (
            parts.map((part, idx) => {
              const hasCustomCorner =
                part.corner && !EDGEBAND_OPTIONS.includes(part.corner);
              const rowHasFlag = CONFIDENCE_FIELDS.some((f) => isFieldLowConf(part, f));
              return (
                <div
                  key={part.id || idx}
                  className={`rounded-xl border p-3 space-y-2.5 bg-white dark:bg-[#14171F] shadow-2xs ${
                    rowHasFlag
                      ? 'border-l-4 border-l-amber-400 border-t-amber-300/70 border-r-amber-300/70 border-b-amber-300/70 dark:border-t-amber-500/40 dark:border-r-amber-500/40 dark:border-b-amber-500/40'
                      : 'border-gray-200 dark:border-zinc-800'
                  }`}
                >
                  {/* Card Row 1: #Num + Part Name + Delete */}
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 font-mono text-xs font-extrabold text-zinc-600 dark:text-[#FACC15] shrink-0">
                      #{idx + 1}
                    </span>
                    <input
                      type="text"
                      aria-label={`Row ${idx + 1} part name`}
                      value={part.part_name}
                      onChange={(e) => handleCellChange(idx, 'part_name', e.target.value)}
                      placeholder="Part Name"
                      className={mobileCardInputClass(part, 'part_name', 'flex-1 min-w-0 font-semibold')}
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveRow(idx)}
                      aria-label={`Delete row ${idx + 1}`}
                      className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center bg-zinc-100 dark:bg-zinc-800 text-zinc-500 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Card Row 2: QTY, L, W, Thk */}
                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        QTY
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min="1"
                        value={part.quantity}
                        onChange={(e) => handleCellChange(idx, 'quantity', e.target.value)}
                        className={mobileCardInputClass(part, 'quantity', 'w-full font-mono text-center tabular-nums')}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        L (mm)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={part.length}
                        onChange={(e) => handleCellChange(idx, 'length', e.target.value)}
                        className={mobileCardInputClass(part, 'length', 'w-full font-mono text-center tabular-nums')}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        W (mm)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.5"
                        value={part.width}
                        onChange={(e) => handleCellChange(idx, 'width', e.target.value)}
                        className={mobileCardInputClass(part, 'width', 'w-full font-mono text-center tabular-nums')}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        H (mm)
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="1"
                        value={part.thickness}
                        onChange={(e) => handleCellChange(idx, 'thickness', e.target.value)}
                        className={mobileCardInputClass(part, 'thickness', 'w-full font-mono text-center tabular-nums')}
                      />
                    </div>
                  </div>

                  {/* Card Row 3: Corner / Edgeband + Material */}
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        Corner
                      </label>
                      <select
                        value={part.corner || 'None'}
                        onChange={(e) => handleCellChange(idx, 'corner', e.target.value)}
                        className="w-full px-2 py-2 rounded-lg border text-base bg-white dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100 border-zinc-300 dark:border-zinc-700 focus:outline-none focus:border-[#FACC15]"
                      >
                        {hasCustomCorner && (
                          <option value={part.corner}>{part.corner}</option>
                        )}
                        {EDGEBAND_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-0.5">
                        Material
                      </label>
                      <input
                        type="text"
                        value={part.material}
                        onChange={(e) => handleCellChange(idx, 'material', e.target.value)}
                        className={mobileCardInputClass(part, 'material', 'w-full')}
                      />
                    </div>
                  </div>
                </div>
              );
            })
          )}

          {/* + Add Row Button */}
          <button
            type="button"
            onClick={handleAddRow}
            className="w-full py-3 rounded-xl bg-white dark:bg-[#14171F] hover:bg-zinc-50 dark:hover:bg-zinc-900 border-2 border-dashed border-zinc-300 dark:border-zinc-700 hover:border-[#FACC15] text-sm font-extrabold text-zinc-800 dark:text-[#FACC15] flex items-center justify-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Add Row</span>
          </button>
        </div>

        {/* Sticky Full-Width Yellow Commit Footer */}
        <div className="px-3.5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white dark:bg-[#18181B] border-t border-gray-200 dark:border-zinc-800 shrink-0">
          <button
            type="button"
            disabled={parts.length === 0}
            onClick={handleSaveAndCommit}
            className={`w-full py-3.5 px-4 rounded-xl text-sm font-extrabold flex items-center justify-center gap-2 transition-colors shadow-sm ${
              parts.length === 0
                ? 'bg-zinc-300 dark:bg-zinc-800 text-zinc-500 cursor-not-allowed'
                : 'bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] text-zinc-950'
            }`}
          >
            <Check className="w-4 h-4 stroke-[2.6]" />
            <span>Verify &amp; Commit to Working Cutlist</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
      <div className="flex flex-col w-full max-w-7xl h-[90vh] bg-[#111827] border-2 border-[#FACC15] rounded-lg shadow-2xl overflow-hidden text-gray-100">
        
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-[#18181B] border-b border-gray-800">
          <div className="flex items-center space-x-3">
            <span className="p-2 bg-[#FACC15] text-[#111827] font-bold rounded">OCR</span>
            <div>
              <h2 className="text-lg font-bold tracking-wide text-white uppercase">
                Paper Cutlist Verification &amp; Review
              </h2>
              <p className="text-xs text-gray-400">
                Values highlighted in yellow have &lt; 80% OCR confidence.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-gray-900 border border-gray-700 rounded-lg px-2.5 py-1.5">
              <label
                htmlFor="ocr-project-name-input"
                className="text-[11px] font-bold uppercase tracking-wider text-gray-400 whitespace-nowrap"
              >
                Project Name
              </label>
              <input
                id="ocr-project-name-input"
                type="text"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="OCR Cutlist"
                className="w-56 sm:w-64 bg-gray-950 text-gray-100 text-xs font-semibold px-2.5 py-1 rounded border border-gray-700 focus:outline-none focus:border-[#FACC15]"
              />
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded text-gray-400 hover:text-white hover:bg-gray-800 transition"
            >
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>

        {/* Modal Body: Side-by-Side Split */}
        <div className="flex flex-1 overflow-hidden">
          
          {/* Left Panel: Scanned Document Viewer */}
          <div className="w-5/12 border-r border-gray-800 flex flex-col bg-[#0B0F17]">
            <div className="flex items-center justify-between px-4 py-2 bg-gray-900 border-b border-gray-800 text-xs text-gray-400">
              <span className="truncate">
                Source Document Preview{fileName ? ` — ${fileName}` : ''}
              </span>
              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.max(prev - 0.25, 0.5))}
                  className="p-1 hover:text-[#FACC15] transition"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <span className="font-mono">{Math.round(zoomLevel * 100)}%</span>
                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.min(prev + 0.25, 4.0))}
                  className="p-1 hover:text-[#FACC15] transition"
                  title="Zoom In"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  className="p-1 hover:text-[#FACC15] transition"
                  title="Reset Zoom & Pan"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              onMouseDown={imageUrl ? handlePanMouseDown : undefined}
              onTouchStart={imageUrl ? handlePanTouchStart : undefined}
              onTouchMove={imageUrl ? handlePanTouchMove : undefined}
              onTouchEnd={() => setIsPanning(false)}
              onWheel={imageUrl ? handlePreviewWheel : undefined}
              className={`flex-1 overflow-hidden p-4 flex items-center justify-center select-none ${
                imageUrl ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
              }`}
            >
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt="Scanned Cutlist"
                  draggable={false}
                  style={{
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoomLevel})`,
                    transformOrigin: 'center center',
                  }}
                  className={`${
                    isPanning ? '' : 'transition-transform duration-150'
                  } max-w-full max-h-full shadow-md rounded border border-gray-700 pointer-events-none`}
                />
              ) : (
                <div className="text-center text-gray-500 text-sm">
                  No image preview available for this scan.
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Editable Interactive Grid */}
          <div className="w-7/12 flex flex-col bg-[#111827]">
            <div className="px-4 py-2 bg-gray-900 border-b border-gray-800 flex justify-between items-center text-xs">
              <span className="font-medium text-gray-300">Extracted Part Specifications</span>
              <span className="text-[#FACC15] font-mono">
                {parts.length} {parts.length === 1 ? 'Row' : 'Rows'} Detected
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {ocrData?.warning && parts.length === 0 && (
                <div className="mb-3 p-3 bg-amber-500/10 border border-amber-500/40 rounded flex items-center space-x-2 text-amber-300 text-xs">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>{ocrData.warning}</span>
                </div>
              )}

              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-[#18181B] text-gray-300 uppercase tracking-wider border-b border-gray-700">
                    <th className="py-2 px-2">Part Name</th>
                    <th className="py-2 px-1 text-center">Qty</th>
                    <th className="py-2 px-1 text-center">L (mm)</th>
                    <th className="py-2 px-1 text-center">W (mm)</th>
                    <th className="py-2 px-1 text-center">Thk</th>
                    <th className="py-2 px-1 text-center">Edgeband</th>
                    <th className="py-2 px-2">Material</th>
                    <th className="py-2 px-1 text-center">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800">
                  {parts.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-gray-400 text-xs">
                        No cutlist rows detected. Click <span className="text-[#FACC15] font-bold">+ Add Row</span> below to transcribe entries from the preview.
                      </td>
                    </tr>
                  ) : (
                    parts.map((part, idx) => {
                      const hasCustomCorner =
                        part.corner && !EDGEBAND_OPTIONS.includes(part.corner);
                      return (
                        <tr key={part.id || idx} className="hover:bg-gray-800/50">
                          {/* Part Name */}
                          <td className="p-1">
                            <input
                              type="text"
                              value={part.part_name}
                              onChange={(e) => handleCellChange(idx, 'part_name', e.target.value)}
                              className={cellInputClass(part, 'part_name', 'w-full')}
                            />
                          </td>
                          {/* Quantity */}
                          <td className="p-1">
                            <input
                              type="number"
                              min="1"
                              value={part.quantity}
                              onChange={(e) => handleCellChange(idx, 'quantity', e.target.value)}
                              className={cellInputClass(part, 'quantity', 'w-12 text-center')}
                            />
                          </td>
                          {/* Length */}
                          <td className="p-1">
                            <input
                              type="number"
                              step="0.5"
                              value={part.length}
                              onChange={(e) => handleCellChange(idx, 'length', e.target.value)}
                              className={cellInputClass(part, 'length', 'w-16 text-center')}
                            />
                          </td>
                          {/* Width */}
                          <td className="p-1">
                            <input
                              type="number"
                              step="0.5"
                              value={part.width}
                              onChange={(e) => handleCellChange(idx, 'width', e.target.value)}
                              className={cellInputClass(part, 'width', 'w-16 text-center')}
                            />
                          </td>
                          {/* Thickness */}
                          <td className="p-1">
                            <input
                              type="number"
                              step="1"
                              value={part.thickness}
                              onChange={(e) => handleCellChange(idx, 'thickness', e.target.value)}
                              className={cellInputClass(part, 'thickness', 'w-12 text-center')}
                            />
                          </td>
                          {/* Edgeband / Corner */}
                          <td className="p-1">
                            <select
                              value={part.corner || 'None'}
                              onChange={(e) => handleCellChange(idx, 'corner', e.target.value)}
                              className="w-24 px-1 py-1 bg-gray-950 border border-gray-700 rounded text-gray-100 text-xs focus:outline-none focus:border-[#FACC15]"
                            >
                              {hasCustomCorner && (
                                <option value={part.corner}>{part.corner}</option>
                              )}
                              {EDGEBAND_OPTIONS.map((opt) => (
                                <option key={opt} value={opt}>
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </td>
                          {/* Material */}
                          <td className="p-1">
                            <input
                              type="text"
                              value={part.material}
                              onChange={(e) => handleCellChange(idx, 'material', e.target.value)}
                              className={cellInputClass(part, 'material', 'w-full')}
                            />
                          </td>
                          {/* Remove Row Action */}
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(idx)}
                              className="text-gray-500 hover:text-red-400 p-1 transition"
                              title="Delete row"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>

              <div className="mt-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-gray-900 hover:bg-gray-800 border border-gray-700 hover:border-[#FACC15] text-xs font-bold text-[#FACC15] transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Row</span>
                </button>
              </div>

              {hasAnyLowConf && (
                <div className="mt-4 p-3 bg-amber-500/10 border border-amber-500/40 rounded flex items-center space-x-2 text-amber-300 text-xs">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                  <span>Some detected values have low confidence. Review highlighted fields carefully before committing.</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end px-6 py-4 bg-[#18181B] border-t border-gray-800">
          <div className="flex items-center space-x-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded text-sm text-gray-300 hover:bg-gray-800 border border-gray-700 transition"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={parts.length === 0}
              onClick={handleSaveAndCommit}
              className={`px-5 py-2 rounded text-sm font-bold flex items-center space-x-2 transition shadow ${
                parts.length === 0
                  ? 'bg-gray-700 text-gray-400 cursor-not-allowed'
                  : 'bg-[#FACC15] hover:bg-yellow-400 text-[#111827]'
              }`}
            >
              <Check className="w-4 h-4" />
              <span>Verify &amp; Commit to Working Cutlist</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}
