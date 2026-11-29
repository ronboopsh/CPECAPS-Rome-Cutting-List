import React, { useEffect, useMemo, useState } from 'react'
import { X, Check, AlertCircle } from 'lucide-react'
import {
  normalizeUnitCode,
  convertMmToUnitInput,
} from '../utils/exporter'
import { disambiguateCutlistPartName, isAmbiguousCadName } from '../utils/panelClassifier'

const CORNER_CHIPS = [
  'None',
  'Edge 1x',
  'Edge 2x',
  'Edge 4x',
  '1L',
  '2L',
  'All sides',
  'Custom',
]

const DEFAULT_MATERIALS = [
  '18mm Marine Plywood',
  '18mm MDF',
  '12mm MDF',
  '18mm Plywood',
  '6mm Plywood',
  'Solid Wood / Custom',
]

/**
 * Slide-Up Bottom Sheet Row Editor (`< 1024px`)
 * Uses `text-base` (16px) inputs so iOS Safari never auto-zooms when focusing
 * numeric fields, with a scrollable body and pinned Save/Cancel footer.
 */
export default function MobilePartEditorSheet({
  part,
  unit = 'mm',
  availableMaterials = [],
  onClose,
  onSave,
}) {
  const activeUnit = normalizeUnitCode(unit)
  const [draft, setDraft] = useState(null)
  const [errors, setErrors] = useState({})

  useEffect(() => {
    if (!part) {
      setDraft(null)
      setErrors({})
      return
    }
    const displayName = part.isManuallyEdited
      ? String(part.part || part.part_name || '').trim()
      : part.panelRole && isAmbiguousCadName(part.part)
      ? part.panelRole
      : disambiguateCutlistPartName(part.part, 0)

    setDraft({
      part: displayName,
      qty: String(Math.max(1, Math.round(Number(part.qty) || 1))),
      l: convertMmToUnitInput(Number(part.l) || 0, activeUnit),
      w: convertMmToUnitInput(Number(part.w) || 0, activeUnit),
      h: convertMmToUnitInput(Number(part.h) || 0, activeUnit),
      corner: String(part.corner || (part.isOrnament ? 'Custom' : 'None')),
      material: String(
        part.material || (part.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')
      ),
    })
    setErrors({})
  }, [part, activeUnit])

  useEffect(() => {
    if (!part) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [part, onClose])

  const materialChips = useMemo(() => {
    const seen = new Set()
    const merged = []
    const add = (val) => {
      const clean = String(val ?? '').trim()
      if (!clean) return
      const key = clean.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        merged.push(clean)
      }
    }
    DEFAULT_MATERIALS.forEach(add)
    availableMaterials.forEach(add)
    return merged
  }, [availableMaterials])

  if (!part || !draft) return null

  const updateField = (field, value) => {
    setDraft((prev) => (prev ? { ...prev, [field]: value } : prev))
    setErrors((prev) => {
      if (!prev[field]) return prev
      const next = { ...prev }
      delete next[field]
      return next
    })
  }

  const handleSubmit = (e) => {
    e?.preventDefault?.()
    const nextErrors = {}

    const cleanPart = String(draft.part ?? '').trim()
    if (!cleanPart) {
      nextErrors.part = 'Enter a part name'
    }

    const qtyStr = String(draft.qty ?? '').trim()
    const qtyNum = Number(qtyStr)
    if (!qtyStr || !/^\d+$/.test(qtyStr) || !Number.isInteger(qtyNum) || qtyNum < 1) {
      nextErrors.qty = 'Whole number ≥ 1'
    }

    const parseDim = (val, key, label) => {
      const s = String(val ?? '').trim()
      const num = Number(s)
      if (!s || !Number.isFinite(num) || num <= 0) {
        nextErrors[key] = `${label} must be > 0`
        return null
      }
      return num
    }

    const lNum = parseDim(draft.l, 'l', 'L')
    const wNum = parseDim(draft.w, 'w', 'W')
    const hNum = parseDim(draft.h, 'h', 'H')

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    onSave?.(part.id, {
      part: cleanPart,
      qty: qtyNum,
      l: lNum,
      w: wNum,
      h: hNum,
      corner: String(draft.corner ?? '').trim() || 'None',
      material: String(draft.material ?? '').trim() || '18mm Marine Plywood',
      unit: activeUnit,
    })
    onClose?.()
  }

  const inputClass = (field) =>
    `w-full px-3 py-2.5 text-base rounded-xl border bg-white dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100 select-text focus:outline-none transition-colors ${
      errors[field]
        ? 'border-red-500 ring-1 ring-red-500 focus:border-red-500 focus:ring-red-500'
        : 'border-zinc-300 dark:border-zinc-700 focus:border-[#FACC15] focus:ring-2 focus:ring-[#FACC15]/40'
    }`

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Edit part ${part.num || ''}`}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end justify-center"
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-t-2xl bg-white dark:bg-[#14171F] border-t-2 border-[#FACC15] shadow-2xl overflow-hidden text-zinc-900 dark:text-zinc-100 animate-mobile-sheet"
      >
        {/* Drag Handle Pill */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
        </div>

        {/* Sheet Header */}
        <div className="px-4 pb-2.5 pt-1 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-[#FACC15] text-zinc-950 font-mono text-xs font-extrabold shrink-0">
              {part.num || '#'}
            </span>
            <h3 className="text-sm sm:text-base font-extrabold text-zinc-900 dark:text-zinc-100 truncate">
              Edit Part Specifications
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close part editor"
            className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* 1. Part Name + 2. QTY */}
          <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
            <div>
              <label
                htmlFor="mobile-edit-part-name"
                className="block text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1"
              >
                Part Name
              </label>
              <input
                id="mobile-edit-part-name"
                type="text"
                value={draft.part}
                onChange={(e) => updateField('part', e.target.value)}
                placeholder="e.g. Side Panel"
                className={`${inputClass('part')} font-semibold`}
              />
              {errors.part && (
                <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{errors.part}</span>
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="mobile-edit-qty"
                className="block text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1"
              >
                QTY
              </label>
              <input
                id="mobile-edit-qty"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={draft.qty}
                onChange={(e) => updateField('qty', e.target.value)}
                className={`${inputClass('qty')} font-mono font-bold text-center tabular-nums`}
              />
              {errors.qty && (
                <p className="mt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                  {errors.qty}
                </p>
              )}
            </div>
          </div>

          {/* 3. L, W, H in Active Measurement Unit */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Dimensions
              </span>
              <span className="text-[11px] font-mono font-bold text-zinc-900 dark:text-[#FACC15] bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 px-2 py-0.5 rounded">
                Unit: {activeUnit}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              {[
                { key: 'l', label: `L (${activeUnit})` },
                { key: 'w', label: `W (${activeUnit})` },
                { key: 'h', label: `H (${activeUnit})` },
              ].map((dim) => (
                <div key={dim.key}>
                  <label
                    htmlFor={`mobile-edit-${dim.key}`}
                    className="block text-[10.5px] font-mono font-bold text-zinc-500 dark:text-zinc-400 mb-1"
                  >
                    {dim.label}
                  </label>
                  <input
                    id={`mobile-edit-${dim.key}`}
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="any"
                    value={draft[dim.key]}
                    onChange={(e) => updateField(dim.key, e.target.value)}
                    className={`${inputClass(dim.key)} font-mono font-bold tabular-nums`}
                  />
                  {errors[dim.key] && (
                    <p className="mt-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {errors[dim.key]}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* 4. Corner / Edgeband + Quick-Tap Workshop Chips */}
          <div>
            <label
              htmlFor="mobile-edit-corner"
              className="block text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1"
            >
              Corner / Edgeband
            </label>
            <input
              id="mobile-edit-corner"
              type="text"
              value={draft.corner}
              onChange={(e) => updateField('corner', e.target.value)}
              placeholder="e.g. Edge 1x, 1L, 2W, All sides"
              className={inputClass('corner')}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {CORNER_CHIPS.map((preset) => {
                const isSelected =
                  String(draft.corner || '').trim().toLowerCase() === preset.toLowerCase()
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateField('corner', preset)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                      isSelected
                        ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308]'
                        : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-[#FACC15]'
                    }`}
                  >
                    {preset}
                  </button>
                )
              })}
            </div>
          </div>

          {/* 5. Material + Quick-Tap Material Chips & Datalist */}
          <div>
            <label
              htmlFor="mobile-edit-material"
              className="block text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1"
            >
              Material
            </label>
            <input
              id="mobile-edit-material"
              type="text"
              list="mobile-editor-material-list"
              value={draft.material}
              onChange={(e) => updateField('material', e.target.value)}
              placeholder="e.g. 18mm Marine Plywood"
              className={inputClass('material')}
            />
            <datalist id="mobile-editor-material-list">
              {materialChips.map((mat) => (
                <option key={mat} value={mat} />
              ))}
            </datalist>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {materialChips.slice(0, 8).map((mat) => {
                const isSelected =
                  String(draft.material || '').trim().toLowerCase() === mat.toLowerCase()
                return (
                  <button
                    key={mat}
                    type="button"
                    onClick={() => updateField('material', mat)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                      isSelected
                        ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308]'
                        : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:border-[#FACC15]'
                    }`}
                  >
                    {mat}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Pinned Save / Cancel Footer */}
        <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-zinc-50 dark:bg-[#0B0D11] border-t border-gray-200 dark:border-zinc-800 flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-3 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 text-sm font-bold hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] text-zinc-950 text-sm font-bold shadow-xs transition-colors"
          >
            <Check className="w-4 h-4 stroke-[2.6]" />
            <span>Save Changes</span>
          </button>
        </div>
      </form>
    </div>
  )
}
