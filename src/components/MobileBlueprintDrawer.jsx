import React, { useEffect } from 'react'
import { X, Pencil, Box } from 'lucide-react'
import PartBlueprintInspector from './PartBlueprintInspector'
import { disambiguateCutlistPartName, isAmbiguousCadName } from '../utils/panelClassifier'

/**
 * Tap-to-Inspect 2D Part Blueprint Slide-Up Drawer (`< 1024px`)
 * Lets carpenters tap any part card to immediately inspect orthographic
 * dimensions, edge-banding highlights, area, and material without switching tabs.
 */
export default function MobileBlueprintDrawer({
  isOpen,
  selectedPart,
  unit = 'mm',
  isOcrActiveProject = false,
  onClose,
  onEditPart,
  onOpenIn3D,
}) {
  useEffect(() => {
    if (!isOpen) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen || !selectedPart) return null

  const partLabel = selectedPart.isManuallyEdited
    ? String(selectedPart.part || selectedPart.part_name || 'Panel').trim()
    : selectedPart.panelRole && isAmbiguousCadName(selectedPart.part)
    ? selectedPart.panelRole
    : disambiguateCutlistPartName(selectedPart.part, 0)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`2D Blueprint for ${partLabel}`}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end justify-center"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] flex flex-col rounded-t-2xl bg-white dark:bg-[#14171F] border-t-2 border-[#FACC15] shadow-2xl overflow-hidden text-zinc-900 dark:text-zinc-100 animate-mobile-sheet"
      >
        {/* Drag Handle Pill */}
        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-10 h-1.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
        </div>

        {/* Drawer Header */}
        <div className="px-4 pb-2.5 pt-1 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md bg-[#FACC15] text-zinc-950 font-mono text-xs font-extrabold shrink-0">
              {selectedPart.num || '#'}
            </span>
            <h3 className="text-sm sm:text-base font-extrabold text-zinc-900 dark:text-zinc-100 truncate">
              {partLabel}
            </h3>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close blueprint drawer"
            className="p-2 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Live 2D Part Blueprint Inspector */}
        <div className="flex-1 overflow-y-auto p-3.5 bg-[#F3F4F6] dark:bg-[#0B0D11]">
          <PartBlueprintInspector selectedPart={selectedPart} unit={unit} />
        </div>

        {/* Pinned Bottom Action Row */}
        <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-white dark:bg-[#14171F] border-t border-gray-200 dark:border-zinc-800 flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onEditPart?.(selectedPart)}
            className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] text-zinc-950 text-sm font-extrabold shadow-xs transition-colors"
          >
            <Pencil className="w-4 h-4 stroke-[2.4]" />
            <span>Edit Part</span>
          </button>

          {!isOcrActiveProject && (
            <button
              type="button"
              onClick={() => onOpenIn3D?.(selectedPart)}
              className="flex-1 inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-[#111827] dark:bg-zinc-800 hover:bg-zinc-800 dark:hover:bg-zinc-700 border border-zinc-700 text-[#FACC15] text-sm font-extrabold shadow-xs transition-colors"
            >
              <Box className="w-4 h-4 stroke-[2.3]" />
              <span>Open in 3D</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
