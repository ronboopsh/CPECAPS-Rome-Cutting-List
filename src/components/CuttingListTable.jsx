import React, { useState, useMemo, useEffect, useRef } from 'react'
import {
  Printer,
  FileDown,
  Layers,
  Download,
  ChevronDown,
  Pencil,
  Trash2,
  Check,
  X,
  RotateCcw,
} from 'lucide-react'
import {
  MEASUREMENT_UNITS,
  normalizeUnitCode,
  convertUnitToMm,
  convertMmToUnitInput,
} from '../utils/exporter'
import { disambiguateCutlistPartName, isAmbiguousCadName } from '../utils/panelClassifier'

const SORTABLE_COLUMNS = [
  { key: 'num', label: '#', type: 'numeric', className: 'py-2.5 pl-2.5 pr-1.5 w-10' },
  { key: 'part', label: 'PART & SOURCE JOBS', type: 'alpha', className: 'py-2.5 px-2' },
  { key: 'qty', label: 'QTY', type: 'numeric', className: 'py-2.5 px-1.5 w-14 text-center' },
  { key: 'l', label: 'L', type: 'numeric', className: 'py-2.5 px-1.5 w-14 text-right' },
  { key: 'w', label: 'W', type: 'numeric', className: 'py-2.5 px-1.5 w-14 text-right' },
  { key: 'h', label: 'H', type: 'numeric', className: 'py-2.5 px-1.5 w-12 text-right' },
  { key: 'corner', label: 'CORNER', type: 'alpha', className: 'py-2.5 px-1.5 w-20' },
  { key: 'material', label: 'MATERIAL', type: 'alpha', className: 'py-2.5 px-2' },
]

const CORNER_PRESETS = [
  'None',
  'Edge 1x',
  'Edge 2x',
  'Edge 4x',
  '1L',
  '2L',
  '1W',
  '2W',
  'All sides',
  'Notch',
  'Chamfer',
  'Custom',
]

const DEFAULT_MATERIAL_PRESETS = [
  '18mm Marine Plywood',
  '18mm MDF',
  '12mm MDF',
  '18mm Plywood',
  '6mm Plywood',
  'Solid Wood / Custom',
]

const MOBILE_SORT_OPTIONS = [
  { value: 'num:asc', label: '# ↑' },
  { value: 'num:desc', label: '# ↓' },
  { value: 'w:desc', label: 'W ↓' },
  { value: 'w:asc', label: 'W ↑' },
  { value: 'l:desc', label: 'L ↓' },
  { value: 'l:asc', label: 'L ↑' },
  { value: 'part:asc', label: 'Part A–Z' },
  { value: 'qty:desc', label: 'Qty ↓' },
  { value: 'material:asc', label: 'Material A–Z' },
]

const BASE_INPUT_CLASS =
  'px-1.5 py-1 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-[#FACC15] focus:ring-1 focus:ring-[#FACC15] select-text transition-colors'

const INVALID_INPUT_CLASS =
  'border-red-500 dark:border-red-500 ring-1 ring-red-500 focus:border-red-500 focus:ring-red-500'

// Persists across mobile tab unmounts so ready pulse & chosen sort order survive tab switches
let lastObservedPartsCount = 0
let lastSortConfig = { key: 'w', direction: 'desc' }

/**
 * Master Interactive Cutting List Table (`src/components/CuttingListTable.jsx`)
 * Owner: Rene De Jesus
 * Expanded Center Column workspace table with full vertical height, clean top
 * toolbar, monospace numeric dimensions, column sorting, inline per-row editing,
 * and two-way 3D/2D sync.
 */
export default function CuttingListTable({
  parts,
  totalPiecesCount,
  activeProjectLabel,
  selectedJobsCount = 1,
  isConsolidated = false,
  isRipSorted = false,
  unit,
  onSetUnit,
  selectedId,
  formatDim,
  onRowClick,
  onSelectPart,
  onUpdatePart,
  onDeletePart,
  onExportCsv,
  onExportPdf,
  isMobile = false,
  cutPartIds = {},
  onToggleCutPart,
  onResetCutProgress,
  onMobileInspectPart,
  onMobileEditPart,
  onGoToJobs,
}) {
  const activeUnit = normalizeUnitCode(unit)
  const partsCount = Array.isArray(parts) ? parts.length : 0
  const hasParts = partsCount > 0
  const totalPieces = useMemo(
    () =>
      Array.isArray(parts)
        ? parts.reduce((sum, p) => sum + (Number(p?.qty) || 1), 0)
        : 0,
    [parts]
  )

  // Default to Width descending ('w' ↓) to support table-saw rip-cut workflow
  const [sortConfig, setSortConfig] = useState(() => lastSortConfig)
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false)
  const [justUnlockedExport, setJustUnlockedExport] = useState(
    () => lastObservedPartsCount === 0 && partsCount > 0
  )
  const exportMenuRef = useRef(null)
  const prevCountRef = useRef(lastObservedPartsCount)

  // Local inline row edit state (keyed strictly by unique `part.id`, never visual index)
  const [editingRowId, setEditingRowId] = useState(null)
  const [draftRow, setDraftRow] = useState(null)
  const [validationError, setValidationError] = useState({})
  const prevUnitRef = useRef(activeUnit)
  const pendingFocusFieldRef = useRef(null)
  const inputRefs = useRef({})

  useEffect(() => {
    if (!isExportMenuOpen) return
    const handleOutsideClick = (e) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setIsExportMenuOpen(false)
      }
    }
    const handleEscape = (e) => {
      if (e.key === 'Escape') setIsExportMenuOpen(false)
    }
    document.addEventListener('mousedown', handleOutsideClick)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [isExportMenuOpen])

  // Close export popover automatically if list becomes empty
  useEffect(() => {
    if (!hasParts && isExportMenuOpen) {
      setIsExportMenuOpen(false)
    }
  }, [hasParts, isExportMenuOpen])

  // Trigger a one-shot 1.5s ready-state pulse when parts transition from 0 -> >0
  useEffect(() => {
    const prevCount = prevCountRef.current
    prevCountRef.current = partsCount
    lastObservedPartsCount = partsCount

    if (prevCount === 0 && partsCount > 0) {
      setJustUnlockedExport(true)
      const timerId = setTimeout(() => {
        setJustUnlockedExport(false)
      }, 1600)
      return () => clearTimeout(timerId)
    }
    if (partsCount === 0) {
      setJustUnlockedExport(false)
    }
    return undefined
  }, [partsCount])

  // Persist chosen sort order across mobile tab switches
  useEffect(() => {
    lastSortConfig = sortConfig
  }, [sortConfig])

  // Preserve exact Material -> H -> Width ↓ rip sequence when Rip Sort is activated
  useEffect(() => {
    if (isRipSorted) {
      setSortConfig({ key: null, direction: 'desc' })
    }
  }, [isRipSorted])

  // Exit edit mode cleanly if the row being edited is removed or projects change
  useEffect(() => {
    if (editingRowId !== null && !parts.some((p) => p.id === editingRowId)) {
      setEditingRowId(null)
      setDraftRow(null)
      setValidationError({})
    }
  }, [parts, editingRowId])

  // Convert active draft L/W/H seamlessly when user switches unit mid-edit
  useEffect(() => {
    const prevUnit = prevUnitRef.current
    if (prevUnit === activeUnit) return
    prevUnitRef.current = activeUnit

    if (editingRowId === null) return
    setDraftRow((prevDraft) => {
      if (!prevDraft) return prevDraft
      const convertDraftField = (rawVal) => {
        const trimmed = String(rawVal ?? '').trim()
        if (!trimmed) return rawVal
        const parsed = Number(trimmed)
        if (!Number.isFinite(parsed) || parsed <= 0) return rawVal
        const mmVal = convertUnitToMm(parsed, prevUnit)
        return convertMmToUnitInput(mmVal, activeUnit)
      }
      return {
        ...prevDraft,
        l: convertDraftField(prevDraft.l),
        w: convertDraftField(prevDraft.w),
        h: convertDraftField(prevDraft.h),
      }
    })
  }, [activeUnit, editingRowId])

  // Focus the clicked/double-clicked field right after entering edit mode
  useEffect(() => {
    if (editingRowId === null || !pendingFocusFieldRef.current) return
    const targetField = pendingFocusFieldRef.current
    pendingFocusFieldRef.current = null
    const rafId = requestAnimationFrame(() => {
      const el = inputRefs.current[targetField]
      if (el) {
        el.focus()
        if (typeof el.select === 'function') {
          el.select()
        }
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [editingRowId])

  // Combine default workshop sheet materials with any materials currently in the active list
  const materialOptions = useMemo(() => {
    const seen = new Set()
    const merged = []
    const addMaterial = (val) => {
      const clean = String(val ?? '').trim()
      if (!clean) return
      const key = clean.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        merged.push(clean)
      }
    }
    DEFAULT_MATERIAL_PRESETS.forEach(addMaterial)
    if (Array.isArray(parts)) {
      parts.forEach((p) => addMaterial(p?.material))
    }
    return merged
  }, [parts])

  const enterEditMode = (e, row, displayPartName, focusField = 'part') => {
    e?.stopPropagation?.()
    if (!row) return

    // Keep 3D Preview and 2D Part Blueprint locked on the part being edited
    if (typeof onSelectPart === 'function') {
      onSelectPart(row.id, row)
    } else if (row.id !== selectedId) {
      onRowClick?.(row.id, row)
    }

    prevUnitRef.current = activeUnit
    pendingFocusFieldRef.current = focusField
    setEditingRowId(row.id)
    setDraftRow({
      part: displayPartName,
      qty: String(Math.max(1, Math.round(Number(row.qty) || 1))),
      l: convertMmToUnitInput(Number(row.l) || 0, activeUnit),
      w: convertMmToUnitInput(Number(row.w) || 0, activeUnit),
      h: convertMmToUnitInput(Number(row.h) || 0, activeUnit),
      corner: String(row.corner || (row.isOrnament ? 'Custom' : 'None')),
      material: String(
        row.material || (row.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')
      ),
    })
    setValidationError({})
  }

  const handleDraftChange = (field, value) => {
    setDraftRow((prev) => (prev ? { ...prev, [field]: value } : prev))
    setValidationError((prev) => {
      if (!prev[field]) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  const handleCancelEdit = (e) => {
    e?.stopPropagation?.()
    setEditingRowId(null)
    setDraftRow(null)
    setValidationError({})
  }

  const handleSaveEdit = (e) => {
    e?.stopPropagation?.()
    if (editingRowId === null || !draftRow) return

    const errors = {}
    const cleanPart = String(draftRow.part ?? '').trim()
    if (!cleanPart) {
      errors.part = 'Part name is required'
    }

    const qtyStr = String(draftRow.qty ?? '').trim()
    const qtyNum = Number(qtyStr)
    if (!qtyStr || !/^\d+$/.test(qtyStr) || !Number.isInteger(qtyNum) || qtyNum < 1) {
      errors.qty = 'Qty must be an integer >= 1'
    }

    const parsePositiveDim = (rawStr, key, label) => {
      const s = String(rawStr ?? '').trim()
      const num = Number(s)
      if (!s || !Number.isFinite(num) || num <= 0) {
        errors[key] = `${label} must be > 0`
        return null
      }
      return num
    }

    const lNum = parsePositiveDim(draftRow.l, 'l', 'L')
    const wNum = parsePositiveDim(draftRow.w, 'w', 'W')
    const hNum = parsePositiveDim(draftRow.h, 'h', 'H')

    if (Object.keys(errors).length > 0) {
      setValidationError(errors)
      const firstInvalidKey = ['part', 'qty', 'l', 'w', 'h'].find((k) => errors[k])
      if (firstInvalidKey && inputRefs.current[firstInvalidKey]) {
        inputRefs.current[firstInvalidKey].focus()
      }
      return
    }

    const cleanCorner = String(draftRow.corner ?? '').trim() || 'None'
    const cleanMaterial = String(draftRow.material ?? '').trim() || '18mm Marine Plywood'

    onUpdatePart?.(editingRowId, {
      part: cleanPart,
      qty: qtyNum,
      l: lNum,
      w: wNum,
      h: hNum,
      corner: cleanCorner,
      material: cleanMaterial,
      unit: activeUnit,
    })

    setEditingRowId(null)
    setDraftRow(null)
    setValidationError({})
  }

  const handleEditKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      handleSaveEdit(e)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      handleCancelEdit(e)
    }
  }

  const handleHeaderSort = (columnKey) => {
    setSortConfig((prev) => {
      if (prev.key === columnKey) {
        return {
          key: columnKey,
          direction: prev.direction === 'asc' ? 'desc' : 'asc',
        }
      }
      const defaultDir =
        columnKey === 'l' || columnKey === 'w' || columnKey === 'h' || columnKey === 'qty'
          ? 'desc'
          : 'asc'
      return { key: columnKey, direction: defaultDir }
    })
  }

  const sortedParts = useMemo(() => {
    if (!Array.isArray(parts) || parts.length === 0) return []
    const indexed = parts.map((row, originalIdx) => {
      const displayPartName = row.isManuallyEdited
        ? String(row.part || row.part_name || 'Panel').trim()
        : row.panelRole && isAmbiguousCadName(row.part)
        ? row.panelRole
        : disambiguateCutlistPartName(row.part, originalIdx)
      const parsedNum =
        parseInt(String(row.num ?? '').replace(/[^0-9]/g, ''), 10) || originalIdx + 1
      const cornerLabel = String(
        row.corner || (row.isOrnament ? 'Custom' : 'None')
      ).trim()
      const materialLabel = String(
        row.material || (row.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')
      ).trim()
      return {
        row,
        originalIdx,
        displayPartName,
        parsedNum,
        cornerLabel,
        materialLabel,
      }
    })

    const { key, direction } = sortConfig
    if (!key) return indexed

    const dirMultiplier = direction === 'asc' ? 1 : -1

    indexed.sort((a, b) => {
      let cmp = 0
      switch (key) {
        case 'num':
          cmp = a.parsedNum - b.parsedNum
          break
        case 'qty':
          cmp = (Number(a.row.qty) || 1) - (Number(b.row.qty) || 1)
          break
        case 'l':
          cmp = (Number(a.row.l) || 0) - (Number(b.row.l) || 0)
          if (cmp === 0) cmp = (Number(a.row.w) || 0) - (Number(b.row.w) || 0)
          break
        case 'w':
          cmp = (Number(a.row.w) || 0) - (Number(b.row.w) || 0)
          if (cmp === 0) cmp = (Number(a.row.l) || 0) - (Number(b.row.l) || 0)
          break
        case 'h':
          cmp = (Number(a.row.h) || 0) - (Number(b.row.h) || 0)
          break
        case 'part':
          cmp = a.displayPartName.localeCompare(b.displayPartName, undefined, {
            sensitivity: 'base',
            numeric: true,
          })
          break
        case 'corner':
          cmp = a.cornerLabel.localeCompare(b.cornerLabel, undefined, {
            sensitivity: 'base',
            numeric: true,
          })
          break
        case 'material':
          cmp = a.materialLabel.localeCompare(b.materialLabel, undefined, {
            sensitivity: 'base',
            numeric: true,
          })
          break
        default:
          cmp = 0
      }

      if (cmp !== 0) return cmp * dirMultiplier
      return a.originalIdx - b.originalIdx
    })

    return indexed
  }, [parts, sortConfig])

  const isZeroJobsSelected = selectedJobsCount === 0
  const contextTitle = isZeroJobsSelected
    ? '0 Active Jobs'
    : isConsolidated
    ? `Consolidated (${selectedJobsCount} ${selectedJobsCount === 1 ? 'Job' : 'Jobs'})`
    : selectedJobsCount > 1
    ? `${selectedJobsCount} Active Jobs`
    : activeProjectLabel || 'Cutting List'

  // Count how many active rows are currently marked as cut (mobile shop-floor checklist)
  const activeCutCount = useMemo(() => {
    if (!Array.isArray(parts) || parts.length === 0) return 0
    return parts.reduce((acc, p) => (cutPartIds?.[p.id] ? acc + 1 : acc), 0)
  }, [parts, cutPartIds])

  const mobileSortValue = sortConfig.key
    ? `${sortConfig.key}:${sortConfig.direction}`
    : 'w:desc'

  const handleMobileSortChange = (val) => {
    const [key, direction] = String(val || 'w:desc').split(':')
    setSortConfig({ key, direction: direction === 'asc' ? 'asc' : 'desc' })
  }

  const renderExportDropdown = () => (
    <div ref={exportMenuRef} className="relative flex items-center shrink-0">
      <button
        type="button"
        disabled={!hasParts}
        title={
          hasParts
            ? 'Export Cutting List (Excel .xlsx / PDF .pdf)'
            : 'Select a project or upload a cutlist to export'
        }
        onClick={() => {
          if (!hasParts) return
          setIsExportMenuOpen((prev) => !prev)
        }}
        aria-haspopup="menu"
        aria-expanded={hasParts && isExportMenuOpen}
        className={`inline-flex items-center gap-1.5 text-xs min-h-[38px] lg:min-h-[34px] px-3 py-1.5 rounded-lg transition-all shrink-0 ${
          hasParts
            ? `bg-[#FACC15] hover:bg-[#EAB308] text-zinc-950 font-extrabold border-2 border-zinc-950 shadow-[0_2px_0_#18181B] active:translate-y-[1px] active:shadow-none dark:bg-[#FACC15] dark:hover:bg-[#EAB308] dark:text-zinc-950 dark:border-yellow-200/70 dark:shadow-[0_2px_10px_rgba(250,204,21,0.35)] dark:active:translate-y-[1px] cursor-pointer ${
                justUnlockedExport ? 'export-ready-pulse' : ''
              }`
            : 'bg-zinc-100 dark:bg-zinc-800/70 text-zinc-400 dark:text-zinc-500 font-bold border border-zinc-300 dark:border-zinc-700 shadow-none cursor-not-allowed opacity-75'
        }`}
      >
        <Download className="w-3.5 h-3.5 stroke-[2.5] shrink-0" />
        <span className="whitespace-nowrap">
          Export<span className="hidden min-[380px]:inline"> PDF/XLS</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 stroke-[2.5] shrink-0 transition-transform ${
            hasParts && isExportMenuOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {hasParts && isExportMenuOpen && (
        <div
          role="menu"
          aria-label="Export Cutting List"
          className="absolute right-0 top-full mt-1.5 w-48 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 shadow-xl py-1 z-50"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setIsExportMenuOpen(false)
              onExportCsv?.(sortedParts.map((entry) => entry.row))
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left text-xs font-bold text-zinc-800 dark:text-zinc-100 hover:bg-yellow-50 dark:hover:bg-[#FACC15]/15 hover:text-zinc-950 dark:hover:text-[#FACC15] transition-colors cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
            <span>Excel (.xlsx)</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setIsExportMenuOpen(false)
              onExportPdf?.(sortedParts.map((entry) => entry.row))
            }}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left text-xs font-bold text-zinc-800 dark:text-zinc-100 hover:bg-yellow-50 dark:hover:bg-[#FACC15]/15 hover:text-zinc-950 dark:hover:text-[#FACC15] transition-colors cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
            <span>PDF (.pdf)</span>
          </button>
        </div>
      )}
    </div>
  )

  // ==========================================================================
  // ADAPTIVE MOBILE & TABLET CARD-BASED CUTTING LIST (`< 1024px`)
  // ==========================================================================
  if (isMobile) {
    return (
      <div className="flex flex-col flex-1 min-h-0">
        {/* Compact Sticky Mobile Toolbar */}
        <div className="sticky top-0 z-20 bg-white/95 dark:bg-[#14171F]/95 backdrop-blur-xs border-b border-gray-200 dark:border-zinc-800 px-3 py-2.5 space-y-2 shadow-2xs transition-colors">
          {/* Row 1: Project / Consolidated Badge + Mark-as-Cut Progress Pill */}
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold border truncate max-w-[190px] sm:max-w-[260px] ${
                  isZeroJobsSelected
                    ? 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                    : isConsolidated
                    ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308]'
                    : 'bg-[#111827] dark:bg-zinc-800 text-[#FACC15] border-zinc-700'
                }`}
              >
                {contextTitle}
              </span>
              {isRipSorted && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-extrabold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/40 shrink-0">
                  RIP W ↓
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] font-extrabold tabular-nums border ${
                  activeCutCount > 0 && activeCutCount === parts.length
                    ? 'bg-emerald-500 text-white border-emerald-600'
                    : activeCutCount > 0
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700'
                }`}
              >
                {activeCutCount} / {parts.length} cut
              </span>

              {activeCutCount > 0 && onResetCutProgress && (
                <button
                  type="button"
                  onClick={onResetCutProgress}
                  title="Reset cut progress"
                  aria-label="Reset cut progress"
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold text-zinc-600 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-700 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Sort Select + Unit Select + Export Dropdown */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <select
                aria-label="Sort cutting list"
                value={mobileSortValue}
                onChange={(e) => handleMobileSortChange(e.target.value)}
                className="flex-1 min-w-0 max-w-[138px] whitespace-nowrap px-2 py-1.5 min-h-[38px] text-xs font-bold text-zinc-800 dark:text-zinc-100 bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 focus:border-[#FACC15] rounded-lg focus:outline-none cursor-pointer"
              >
                {MOBILE_SORT_OPTIONS.map((opt) => (
                  <option
                    key={opt.value}
                    value={opt.value}
                    className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    Sort: {opt.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Cutting List measurement unit"
                value={activeUnit}
                onChange={(e) => onSetUnit?.(e.target.value)}
                className="px-2 py-1.5 min-h-[38px] text-xs font-mono font-extrabold text-zinc-900 dark:text-[#FACC15] bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 focus:border-[#EAB308] rounded-lg focus:outline-none cursor-pointer shrink-0"
              >
                {MEASUREMENT_UNITS.map((u) => (
                  <option
                    key={u.value}
                    value={u.value}
                    className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    {u.value}
                  </option>
                ))}
              </select>

              <span className="hidden sm:inline font-mono text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums shrink-0">
                {totalPieces} pcs
              </span>
            </div>

            {/* High-Contrast Tactile Export Dropdown */}
            {renderExportDropdown()}
          </div>
        </div>

        {/* Vertical Part Cards */}
        <div className="p-3 space-y-2.5">
          {sortedParts.length === 0 ? (
            <div className="bg-white dark:bg-[#14171F] rounded-2xl border border-gray-200 dark:border-zinc-800 py-14 px-5 text-center shadow-xs">
              <div className="mx-auto max-w-xs flex flex-col items-center gap-2.5">
                <div className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center">
                  <Layers className="w-5 h-5 text-zinc-400 dark:text-[#FACC15]/70" />
                </div>
                <p className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                  {isZeroJobsSelected
                    ? 'No projects selected'
                    : 'No parts loaded in the active Cutting List'}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                  {isZeroJobsSelected ? (
                    <>
                      Open the <strong className="text-zinc-800 dark:text-zinc-200">Jobs &amp; Upload</strong> tab to select a project or upload a CAD/OCR file.
                    </>
                  ) : (
                    <>
                      Open the <strong className="text-zinc-800 dark:text-zinc-200">Jobs &amp; Upload</strong> tab to select a project or scan a cutlist.
                    </>
                  )}
                </p>
                {isZeroJobsSelected && onGoToJobs && (
                  <button
                    type="button"
                    onClick={onGoToJobs}
                    className="mt-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-[#FACC15] hover:bg-[#EAB308] text-zinc-950 border-2 border-zinc-950 shadow-[0_2px_0_#18181B] active:translate-y-[1px] active:shadow-none dark:border-yellow-200/70 dark:shadow-[0_2px_10px_rgba(250,204,21,0.3)] transition-all cursor-pointer"
                  >
                    Go to Jobs &amp; Upload
                  </button>
                )}
              </div>
            </div>
          ) : (
            sortedParts.map(({ row, displayPartName, cornerLabel, materialLabel }) => {
              const isSelected = row.id === selectedId
              const isCut = Boolean(cutPartIds?.[row.id])
              const qtyVal = Number(row.qty) || 1
              const sourceJobs =
                Array.isArray(row.source_jobs) && row.source_jobs.length > 0
                  ? row.source_jobs
                  : ['Job #1']
              const isMultiJob =
                Boolean(row.consolidated) ||
                sourceJobs.length > 1 ||
                (Array.isArray(row.mergedItems) && row.mergedItems.length > 1)

              return (
                <div
                  key={row.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (typeof onSelectPart === 'function') {
                      onSelectPart(row.id, row)
                    } else {
                      onRowClick?.(row.id, row)
                    }
                    onMobileInspectPart?.(row.id, row)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      if (typeof onSelectPart === 'function') {
                        onSelectPart(row.id, row)
                      } else {
                        onRowClick?.(row.id, row)
                      }
                      onMobileInspectPart?.(row.id, row)
                    }
                  }}
                  className={`rounded-xl border p-3.5 transition-all cursor-pointer shadow-2xs ${
                    isCut
                      ? isSelected
                        ? 'opacity-60 bg-zinc-100/80 dark:bg-zinc-900/50 border-l-4 border-l-[#FACC15] border-t-zinc-200 border-r-zinc-200 border-b-zinc-200 dark:border-t-zinc-800 dark:border-r-zinc-800 dark:border-b-zinc-800'
                        : 'opacity-60 bg-zinc-100/80 dark:bg-zinc-900/50 border-zinc-200 dark:border-zinc-800'
                      : isSelected
                      ? 'bg-yellow-50/90 dark:bg-[#FACC15]/10 border-l-4 border-l-[#FACC15] border-t-[#FACC15]/60 border-r-[#FACC15]/60 border-b-[#FACC15]/60'
                      : 'bg-white dark:bg-[#14171F] border-gray-200 dark:border-zinc-800 active:scale-[0.995]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Left Thumb-Friendly Mark-as-Cut Checkbox */}
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isCut}
                      aria-label={`Mark ${displayPartName} as cut`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onToggleCutPart?.(row.id)
                      }}
                      className={`mt-0.5 w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                        isCut
                          ? 'bg-emerald-500 border-emerald-500 text-white'
                          : 'bg-white dark:bg-[#0B0D11] border-zinc-300 dark:border-zinc-600 hover:border-[#FACC15]'
                      }`}
                    >
                      {isCut && <Check className="w-4 h-4 stroke-[3]" />}
                    </button>

                    <div className="min-w-0 flex-1 space-y-2">
                      {/* Card Top Row: #Num + Part Name + Pills */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center justify-center font-mono text-[11px] font-extrabold px-1.5 py-0.5 rounded ${
                            isSelected
                              ? 'bg-[#FACC15] text-zinc-950'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                          }`}
                        >
                          {row.num}
                        </span>

                        <span
                          className={`text-sm font-extrabold text-zinc-900 dark:text-zinc-100 leading-snug ${
                            isCut ? 'line-through text-zinc-500 dark:text-zinc-400' : ''
                          }`}
                        >
                          {displayPartName}
                        </span>

                        {isCut && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-mono font-extrabold uppercase tracking-wider bg-emerald-500 text-white">
                            CUT
                          </span>
                        )}

                        {row.isOrnament && (
                          <span className="bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-500/50 text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded">
                            ORNAMENT
                          </span>
                        )}

                        {isMultiJob && (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-extrabold bg-[#FACC15] text-zinc-950 border border-[#EAB308]">
                            MERGED ×{qtyVal}
                          </span>
                        )}

                        {sourceJobs.map((jobTag) => (
                          <span
                            key={jobTag}
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                              jobTag === 'OCR Scan'
                                ? 'bg-[#111827] dark:bg-zinc-950 text-[#FACC15] border border-zinc-700'
                                : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700'
                            }`}
                          >
                            {jobTag}
                          </span>
                        ))}
                      </div>

                      {/* Card Middle Metrics Strip: L × W × H + QTY Pill */}
                      <div className="flex items-center justify-between gap-2 bg-zinc-50 dark:bg-[#0B0D11] border border-zinc-200/80 dark:border-zinc-800 rounded-lg px-2.5 py-2">
                        <div className="font-mono text-[13.5px] font-extrabold text-zinc-900 dark:text-zinc-100 tabular-nums truncate">
                          <span>{formatDim(row.l)}</span>
                          <span className="text-zinc-400 dark:text-zinc-500 mx-1">×</span>
                          <span className="text-zinc-950 dark:text-[#FACC15]">
                            {formatDim(row.w)}
                          </span>
                          <span className="text-zinc-400 dark:text-zinc-500 mx-1">×</span>
                          <span>{formatDim(row.h)}</span>
                          <span className="ml-1 text-[11px] font-bold text-zinc-500 dark:text-zinc-400">
                            {activeUnit}
                          </span>
                        </div>

                        <span
                          className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md font-mono text-xs font-extrabold tabular-nums shrink-0 ${
                            isMultiJob
                              ? 'bg-[#FACC15] text-zinc-950'
                              : 'bg-[#111827] dark:bg-zinc-800 text-[#FACC15] border border-zinc-700'
                          }`}
                        >
                          QTY ×{qtyVal}
                        </span>
                      </div>

                      {/* Card Bottom Metadata & Actions */}
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[11px]">
                          <span className="font-semibold text-zinc-700 dark:text-zinc-300 truncate max-w-[165px]">
                            {materialLabel}
                          </span>
                          <span className="text-zinc-300 dark:text-zinc-700">·</span>
                          <span
                            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                              cornerLabel === 'None'
                                ? 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                                : 'bg-yellow-50 dark:bg-[#FACC15]/15 text-amber-900 dark:text-[#FACC15] border-amber-300/70 dark:border-[#FACC15]/40'
                            }`}
                          >
                            {cornerLabel}
                          </span>
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              onMobileEditPart?.(row)
                            }}
                            title="Edit part"
                            aria-label={`Edit ${displayPartName}`}
                            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:bg-[#FACC15] hover:text-zinc-950 border border-zinc-200 dark:border-zinc-700 transition-colors"
                          >
                            <Pencil className="w-4 h-4 stroke-[2.2]" />
                          </button>

                          {onDeletePart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onDeletePart(e, row)
                              }}
                              title="Delete part"
                              aria-label={`Delete ${displayPartName}`}
                              className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-red-500/20 hover:text-red-600 dark:hover:text-red-400 border border-zinc-200 dark:border-zinc-700 transition-colors"
                            >
                              <Trash2 className="w-4 h-4 stroke-[2.2]" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="bg-white dark:bg-[#14171F] rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-sm p-4 h-full flex flex-col flex-1 min-h-0 transition-colors">
      {/* Single Compact Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-2 border-b border-gray-100 dark:border-zinc-800 px-1">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <h2 className="text-[15.5px] font-extrabold text-zinc-900 dark:text-zinc-100 tracking-tight">
            Cutting List
          </h2>

          {/* Active Project / Consolidated Mode Badge */}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-extrabold border ${
              isZeroJobsSelected
                ? 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                : isConsolidated
                ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308]'
                : 'bg-[#111827] dark:bg-zinc-800 text-[#FACC15] border-zinc-700'
            }`}
          >
            {contextTitle}
          </span>

          {isRipSorted && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-extrabold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/40">
              RIP W ↓
            </span>
          )}

          {/* Monospace Summary + Interactive Unit Dropdown */}
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 tabular-nums">
            <span>
              {parts.length} {parts.length === 1 ? 'row' : 'rows'} · {totalPiecesCount} pcs
            </span>
            <span className="text-zinc-300 dark:text-zinc-700">|</span>
            <select
              aria-label="Cutting List measurement unit"
              value={activeUnit}
              onChange={(e) => onSetUnit?.(e.target.value)}
              className="px-1.5 py-0.5 text-[11.5px] font-mono font-extrabold text-zinc-900 dark:text-[#FACC15] bg-zinc-100 dark:bg-zinc-800 hover:bg-[#FACC15]/40 dark:hover:bg-zinc-700 border border-zinc-300 dark:border-zinc-700 focus:border-[#EAB308] rounded-md focus:outline-none cursor-pointer transition-colors"
            >
              {MEASUREMENT_UNITS.map((u) => (
                <option
                  key={u.value}
                  value={u.value}
                  className="bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  {u.value}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Right Toolbar Action: High-Contrast Tactile Export Dropdown (PDF / Excel) */}
        {renderExportDropdown()}
      </div>

      {/* Workshop Preset Datalists for Inline Corner & Material Inputs */}
      <datalist id="cutlist-corner-presets">
        {CORNER_PRESETS.map((preset) => (
          <option key={preset} value={preset} />
        ))}
      </datalist>
      <datalist id="cutlist-material-presets">
        {materialOptions.map((mat) => (
          <option key={mat} value={mat} />
        ))}
      </datalist>

      {/* Expanded Master Table */}
      <div className="overflow-x-auto overflow-y-auto flex-1 min-h-0">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b-2 border-zinc-200 dark:border-zinc-800 text-[11px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              {SORTABLE_COLUMNS.map((col) => {
                const isActiveSort = sortConfig.key === col.key
                const arrowSymbol = sortConfig.direction === 'asc' ? '↑' : '↓'
                const isRightAligned = col.className.includes('text-right')
                const isCenterAligned = col.className.includes('text-center')
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={
                      isActiveSort
                        ? sortConfig.direction === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                    onClick={() => handleHeaderSort(col.key)}
                    className={`${col.className} cursor-pointer select-none rounded-t-md transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/80 hover:text-zinc-900 dark:hover:text-[#FACC15] ${
                      isActiveSort ? 'text-zinc-900 dark:text-[#FACC15]' : ''
                    }`}
                  >
                    <span
                      className={`inline-flex items-center gap-1 ${
                        isRightAligned
                          ? 'justify-end'
                          : isCenterAligned
                          ? 'justify-center'
                          : 'justify-start'
                      }`}
                    >
                      <span>{col.label}</span>
                      {isActiveSort && (
                        <span className="text-zinc-900 dark:text-[#FACC15] font-extrabold">
                          {arrowSymbol}
                        </span>
                      )}
                    </span>
                  </th>
                )
              })}
              <th
                scope="col"
                className="py-2.5 pl-1.5 pr-2.5 w-16 text-center select-none"
              >
                ACTIONS
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800/90 text-[13px]">
            {sortedParts.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-16 px-6 text-center">
                  <div className="mx-auto max-w-sm flex flex-col items-center gap-2.5">
                    <div className="w-11 h-11 rounded-xl bg-zinc-100 dark:bg-zinc-800/90 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center">
                      <Layers className="w-5 h-5 text-zinc-400 dark:text-[#FACC15]/70" />
                    </div>
                    <p className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                      {isZeroJobsSelected
                        ? 'No projects selected'
                        : 'No parts loaded in the active Cutting List'}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
                      {isZeroJobsSelected
                        ? 'Check one or more jobs in the Projects sidebar or upload a CAD/OCR file to populate the Cutting List.'
                        : 'Select a project in the left sidebar or upload a 3D CAD / OCR sheet to generate the cutting list.'}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              sortedParts.map(({ row, displayPartName }) => {
                const isEditing = editingRowId === row.id && draftRow !== null
                const isSelected = row.id === selectedId
                const qtyVal = Number(row.qty) || 1
                const sourceJobs =
                  Array.isArray(row.source_jobs) && row.source_jobs.length > 0
                    ? row.source_jobs
                    : ['Job #1']
                const isMultiJob =
                  Boolean(row.consolidated) ||
                  sourceJobs.length > 1 ||
                  (Array.isArray(row.mergedItems) && row.mergedItems.length > 1)

                const rowClassName = isEditing
                  ? 'bg-yellow-400/10 dark:bg-yellow-400/10 border-l-4 border-[#FACC15] transition-colors'
                  : isSelected
                  ? 'group cursor-pointer bg-yellow-50/90 dark:bg-[#FACC15]/15 hover:bg-yellow-100/80 dark:hover:bg-[#FACC15]/20 border-l-4 border-l-[#FACC15] transition-colors'
                  : 'group cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-800/60 border-l-4 border-l-transparent transition-colors'

                return (
                  <tr
                    key={row.id}
                    onClick={() => {
                      if (isEditing) return
                      onRowClick?.(row.id, row)
                    }}
                    className={rowClassName}
                  >
                    {/* # Badge */}
                    <td className="py-2.5 pl-3 pr-2 font-mono font-medium align-middle">
                      <span
                        className={`inline-flex items-center justify-center text-xs font-bold px-1.5 py-0.5 rounded ${
                          isSelected || isEditing
                            ? 'text-zinc-950 bg-[#FACC15]'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      >
                        {row.num}
                      </span>
                    </td>

                    {/* PART + CONSOLIDATED SOURCE JOB BADGES */}
                    <td
                      className="py-2 px-2.5 font-semibold text-zinc-900 dark:text-zinc-100 align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'part')
                      }}
                    >
                      {isEditing ? (
                        <div
                          className="flex flex-col gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            ref={(el) => {
                              inputRefs.current.part = el
                            }}
                            type="text"
                            aria-label="Part name"
                            value={draftRow.part}
                            onChange={(e) => handleDraftChange('part', e.target.value)}
                            onKeyDown={handleEditKeyDown}
                            onClick={(e) => e.stopPropagation()}
                            placeholder="Part name"
                            className={`w-full min-w-[120px] font-semibold ${BASE_INPUT_CLASS} ${
                              validationError.part ? INVALID_INPUT_CLASS : ''
                            }`}
                          />
                          <div className="flex flex-wrap items-center gap-1">
                            {row.isOrnament && (
                              <span className="bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-500/50 text-[9.5px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded">
                                ORNAMENT
                              </span>
                            )}
                            {row.autoAdjusted && (
                              <span
                                title={
                                  row.adjustmentNote ||
                                  'Automatically resized to clear 3D panel intersection'
                                }
                                className="inline-flex items-center bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/45 text-[9.5px] font-extrabold uppercase tracking-wider px-1.5 py-0.2 rounded"
                              >
                                AUTO-ADJUSTED
                              </span>
                            )}
                            {isMultiJob && (
                              <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-[#FACC15] text-zinc-950 border border-[#EAB308]">
                                MERGED ×{Math.max(1, parseInt(draftRow.qty, 10) || qtyVal)}
                              </span>
                            )}
                            {sourceJobs.map((jobTag) => (
                              <span
                                key={jobTag}
                                className={`inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-bold ${
                                  jobTag === 'OCR Scan'
                                    ? 'bg-[#111827] dark:bg-zinc-950 text-[#FACC15] border border-zinc-700'
                                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700'
                                }`}
                              >
                                {jobTag}
                              </span>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span>{displayPartName}</span>
                          {row.isOrnament && (
                            <span className="bg-amber-400/20 text-amber-800 dark:text-amber-300 border border-amber-500/50 text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded">
                              ORNAMENT
                            </span>
                          )}
                          {row.autoAdjusted && (
                            <span
                              title={
                                row.adjustmentNote ||
                                'Automatically resized to clear 3D panel intersection'
                              }
                              className="inline-flex items-center bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/45 text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded cursor-help"
                            >
                              AUTO-ADJUSTED
                            </span>
                          )}
                          {isMultiJob && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-[#FACC15] text-zinc-950 border border-[#EAB308]">
                              MERGED ×{qtyVal}
                            </span>
                          )}
                          {sourceJobs.map((jobTag) => (
                            <span
                              key={jobTag}
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                jobTag === 'OCR Scan'
                                  ? 'bg-[#111827] dark:bg-zinc-950 text-[#FACC15] border border-zinc-700'
                                  : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-300 dark:border-zinc-700'
                              }`}
                            >
                              {jobTag}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>

                    {/* QTY */}
                    <td
                      className="py-2 px-2 text-center font-mono tabular-nums align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'qty')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.qty = el
                          }}
                          type="number"
                          min="1"
                          step="1"
                          aria-label="Quantity"
                          value={draftRow.qty}
                          onChange={(e) => handleDraftChange('qty', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className={`w-14 text-center font-mono font-bold tabular-nums ${BASE_INPUT_CLASS} ${
                            validationError.qty ? INVALID_INPUT_CLASS : ''
                          }`}
                        />
                      ) : (
                        <span
                          className={`inline-flex items-center justify-center px-2 py-0.5 rounded text-xs font-extrabold ${
                            isMultiJob
                              ? 'bg-[#111827] dark:bg-zinc-950 text-[#FACC15]'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          ×{qtyVal}
                        </span>
                      )}
                    </td>

                    {/* L */}
                    <td
                      className="py-2 px-2 text-right font-mono text-zinc-700 dark:text-zinc-300 tabular-nums align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'l')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.l = el
                          }}
                          type="number"
                          min="0.01"
                          step="any"
                          aria-label={`Length (${activeUnit})`}
                          placeholder={activeUnit}
                          value={draftRow.l}
                          onChange={(e) => handleDraftChange('l', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className={`w-[72px] text-right font-mono tabular-nums ${BASE_INPUT_CLASS} ${
                            validationError.l ? INVALID_INPUT_CLASS : ''
                          }`}
                        />
                      ) : (
                        formatDim(row.l)
                      )}
                    </td>

                    {/* W */}
                    <td
                      className="py-2 px-2 text-right font-mono text-zinc-900 dark:text-zinc-100 font-bold tabular-nums align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'w')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.w = el
                          }}
                          type="number"
                          min="0.01"
                          step="any"
                          aria-label={`Width (${activeUnit})`}
                          placeholder={activeUnit}
                          value={draftRow.w}
                          onChange={(e) => handleDraftChange('w', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className={`w-[72px] text-right font-mono font-bold tabular-nums ${BASE_INPUT_CLASS} ${
                            validationError.w ? INVALID_INPUT_CLASS : ''
                          }`}
                        />
                      ) : (
                        <span
                          className={
                            isRipSorted
                              ? 'bg-yellow-100/90 dark:bg-[#FACC15]/20 text-zinc-950 dark:text-[#FACC15] px-1.5 py-0.5 rounded border border-[#EAB308]'
                              : ''
                          }
                        >
                          {formatDim(row.w)}
                        </span>
                      )}
                    </td>

                    {/* H */}
                    <td
                      className="py-2 px-2 text-right font-mono text-zinc-700 dark:text-zinc-300 tabular-nums align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'h')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.h = el
                          }}
                          type="number"
                          min="0.01"
                          step="any"
                          aria-label={`Thickness (${activeUnit})`}
                          placeholder={activeUnit}
                          value={draftRow.h}
                          onChange={(e) => handleDraftChange('h', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          className={`w-14 text-right font-mono tabular-nums ${BASE_INPUT_CLASS} ${
                            validationError.h ? INVALID_INPUT_CLASS : ''
                          }`}
                        />
                      ) : (
                        formatDim(row.h)
                      )}
                    </td>

                    {/* CORNER */}
                    <td
                      className="py-2 px-2.5 text-zinc-600 dark:text-zinc-400 align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'corner')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.corner = el
                          }}
                          type="text"
                          list="cutlist-corner-presets"
                          aria-label="Corner or edgeband specification"
                          value={draftRow.corner}
                          onChange={(e) => handleDraftChange('corner', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          placeholder="e.g. 1L, 2W"
                          className={`w-full min-w-[88px] ${BASE_INPUT_CLASS}`}
                        />
                      ) : (
                        <span
                          className={
                            row.corner === 'None'
                              ? 'text-zinc-500 dark:text-zinc-500'
                              : 'text-zinc-800 dark:text-zinc-200 font-medium'
                          }
                        >
                          {row.corner || (row.isOrnament ? 'Custom' : 'None')}
                        </span>
                      )}
                    </td>

                    {/* MATERIAL */}
                    <td
                      className="py-2 px-2.5 text-zinc-800 dark:text-zinc-200 font-medium align-middle"
                      onDoubleClick={(e) => {
                        if (!isEditing) enterEditMode(e, row, displayPartName, 'material')
                      }}
                    >
                      {isEditing ? (
                        <input
                          ref={(el) => {
                            inputRefs.current.material = el
                          }}
                          type="text"
                          list="cutlist-material-presets"
                          aria-label="Sheet material"
                          value={draftRow.material}
                          onChange={(e) => handleDraftChange('material', e.target.value)}
                          onKeyDown={handleEditKeyDown}
                          onClick={(e) => e.stopPropagation()}
                          placeholder="Material"
                          className={`w-full min-w-[115px] ${BASE_INPUT_CLASS}`}
                        />
                      ) : (
                        row.material ||
                        (row.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')
                      )}
                    </td>

                    {/* ACTIONS */}
                    <td
                      className="py-2 pl-2 pr-3 text-center align-middle"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isEditing ? (
                        <div className="inline-flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={handleSaveEdit}
                            title="Save changes (Enter)"
                            aria-label="Save changes"
                            className="p-1.5 rounded-md bg-[#FACC15] text-black hover:bg-[#EAB308] active:bg-[#CA8A04] shadow-2xs transition-colors"
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelEdit}
                            title="Cancel (Esc)"
                            aria-label="Cancel edit"
                            className="p-1.5 rounded-md text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                          >
                            <X className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => enterEditMode(e, row, displayPartName, 'part')}
                            title="Edit row (or double-click cell)"
                            aria-label={`Edit ${displayPartName}`}
                            className="p-1.5 rounded-md text-zinc-500 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-black hover:bg-[#FACC15] transition-colors"
                          >
                            <Pencil className="w-3.5 h-3.5 stroke-[2.2]" />
                          </button>
                          {onDeletePart && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                onDeletePart(e, row)
                              }}
                              title="Delete row"
                              aria-label={`Delete ${displayPartName}`}
                              className="p-1.5 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5 stroke-[2.2]" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
