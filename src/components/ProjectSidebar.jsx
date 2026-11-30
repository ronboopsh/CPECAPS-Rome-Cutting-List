import React, { useState, useEffect } from 'react'
import {
  CheckSquare,
  Square,
  GitMerge,
  Ungroup,
  FolderKanban,
  Trash2,
  X,
  RotateCcw,
} from 'lucide-react'

/**
 * Workshop Project Controls Sidebar (`src/components/ProjectSidebar.jsx`)
 * Positioned in the Left Column directly beneath `<UploadCard />` (Desktop)
 * and stacked inside `Jobs & Upload` (Mobile/Tablet).
 *
 * Features:
 *  - High-contrast matte charcoal header (#111827) with safety-yellow `PROJECTS` badge
 *  - Vertical stack of selectable project cards with 3px `#FACC15` active bar,
 *    source badge (`3D CAD`, `OCR`, or `Preset`), monospace part/piece counts,
 *    and inline two-step deletion for ALL projects (presets and user-created)
 *  - Clean `0/0 ACTIVE` empty workspace state with `Restore Demo Presets` recovery
 *  - Multi-project selection toggles and `Consolidate Jobs` (requires 2+ active jobs)
 */
export default function ProjectSidebar({
  projects = {},
  selectedJobs = [],
  activeProjectId,
  onToggleJob,
  onDeleteProject,
  onRestorePresets,
  isConsolidated,
  canUnmerge = false,
  aggregationStats,
  onConsolidateJobs,
  onUnmergePanels,
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)

  const projectList = Array.isArray(projects)
    ? projects
    : Object.values(projects || {})

  const canConsolidate = selectedJobs.length >= 2

  // Auto-reset pending inline delete confirmation after 3.5 seconds if untouched
  useEffect(() => {
    if (!confirmDeleteId) return undefined
    const timer = setTimeout(() => {
      setConfirmDeleteId(null)
    }, 3500)
    return () => clearTimeout(timer)
  }, [confirmDeleteId])

  // Clear pending confirmation if the project was removed externally
  useEffect(() => {
    if (confirmDeleteId && !projectList.some((p) => p.id === confirmDeleteId)) {
      setConfirmDeleteId(null)
    }
  }, [confirmDeleteId, projectList])

  const getProjectBadge = (job) => {
    if (job.sourceType === 'csv') {
      return {
        label: 'CSV',
        className:
          'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700/70',
      }
    }
    if (job.sourceType === 'ocr' || job.id?.toLowerCase().includes('ocr')) {
      return {
        label: 'OCR',
        className:
          'bg-zinc-900 dark:bg-zinc-950 text-[#FACC15] border-zinc-700 dark:border-zinc-700',
      }
    }
    if (job.modelFile || job.modelUrl || job.sourceType === 'cad') {
      return {
        label: '3D CAD',
        className:
          'bg-[#FACC15]/20 text-zinc-900 dark:text-[#FACC15] border-[#EAB308]/60',
      }
    }
    return {
      label: 'Preset',
      className:
        'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-700',
    }
  }

  return (
    <div className="bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-sm overflow-hidden flex-1 flex flex-col justify-between transition-colors">
      {/* Top Section: Header + Project List + Action Controls */}
      <div className="flex flex-col flex-1 min-h-0">
        {/* Matte Charcoal Industrial Header Bar */}
        <div className="bg-[#111827] dark:bg-[#0B0D11] px-3.5 py-2.5 border-b border-zinc-800 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderKanban className="w-3.5 h-3.5 text-[#FACC15] stroke-[2.3]" />
            <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-[#FACC15]">
              PROJECTS
            </span>
          </div>
          <span className="font-mono text-[10.5px] font-bold tabular-nums text-zinc-300 bg-zinc-800/90 border border-zinc-700 px-1.5 py-0.5 rounded">
            {selectedJobs.length}/{projectList.length} ACTIVE
          </span>
        </div>

        {/* Selectable Vertical Project Cards (or Empty Workspace State) */}
        <div className="p-3 space-y-1.5 overflow-y-auto flex-1 min-h-0">
          {projectList.length === 0 ? (
            <div className="h-full min-h-[140px] rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50/80 dark:bg-zinc-950/60 p-4 flex flex-col items-center justify-center text-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center">
                <FolderKanban className="w-4 h-4 text-zinc-400 dark:text-[#FACC15]/70" />
              </div>
              <p className="text-[11.5px] font-semibold leading-relaxed text-zinc-600 dark:text-zinc-400 max-w-[230px]">
                No projects in workspace — upload a 3D CAD / OCR file above to start a new job.
              </p>
              {onRestorePresets && (
                <button
                  type="button"
                  onClick={onRestorePresets}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-800 hover:bg-yellow-50 dark:hover:bg-[#FACC15]/15 hover:text-zinc-950 dark:hover:text-[#FACC15] border border-zinc-300 dark:border-zinc-700 hover:border-[#EAB308] transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3 stroke-[2.3]" />
                  <span>Restore Demo Presets</span>
                </button>
              )}
            </div>
          ) : (
            projectList.map((job) => {
              const isSelected = selectedJobs.includes(job.id)
              const isFocused3d = activeProjectId === job.id
              const isConfirmingDelete = confirmDeleteId === job.id
              const jobParts = Array.isArray(job.parts) ? job.parts : []
              const partRowsCount = jobParts.length
              const totalPieces = jobParts.reduce(
                (sum, p) => sum + (Number(p.qty) || 1),
                0
              )
              const badge = getProjectBadge(job)

              return (
                <div
                  key={job.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => onToggleJob?.(job.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onToggleJob?.(job.id)
                    }
                  }}
                  className={`w-full text-left rounded-xl px-2.5 py-2 border transition-all flex items-center gap-2 group cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#FACC15]/70 ${
                    isConfirmingDelete
                      ? 'border-l-[3px] border-l-red-500 border-t-red-300 border-r-red-300 border-b-red-300 dark:border-t-red-500/50 dark:border-r-red-500/50 dark:border-b-red-500/50 bg-red-50/70 dark:bg-red-950/25 shadow-2xs'
                      : isSelected
                      ? 'border-l-[3px] border-l-[#FACC15] border-t-[#FACC15]/50 border-r-[#FACC15]/50 border-b-[#FACC15]/50 bg-yellow-50/75 dark:bg-[#FACC15]/10 shadow-2xs'
                      : 'border-l-[3px] border-l-transparent border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60 hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50'
                  }`}
                >
                  <span
                    className={`shrink-0 transition-colors ${
                      isSelected
                        ? 'text-zinc-950 dark:text-[#FACC15]'
                        : 'text-zinc-400 dark:text-zinc-500 group-hover:text-zinc-600 dark:group-hover:text-zinc-300'
                    }`}
                  >
                    {isSelected ? (
                      <CheckSquare className="w-4 h-4 stroke-[2.4]" />
                    ) : (
                      <Square className="w-4 h-4 stroke-[2]" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`text-[12px] font-bold truncate ${
                          isSelected
                            ? 'text-zinc-950 dark:text-zinc-50'
                            : 'text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        {job.shortLabel || job.id}
                      </span>
                      {isFocused3d && (
                        <span
                          title="Active in 3D Viewport"
                          className="shrink-0 w-1.5 h-1.5 rounded-full bg-[#FACC15] ring-2 ring-[#FACC15]/30"
                        />
                      )}
                    </div>

                    <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center px-1.5 py-[1px] rounded text-[9.5px] font-extrabold uppercase tracking-wider border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="font-mono text-[10.5px] tabular-nums text-zinc-500 dark:text-zinc-400">
                        {partRowsCount} rows · {totalPieces} pcs
                      </span>
                    </div>
                  </div>

                  {/* Always-Reachable Inline Two-Step Delete Action (Presets & User Projects) */}
                  {onDeleteProject && (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isConfirmingDelete ? (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setConfirmDeleteId(null)
                              onDeleteProject(job.id)
                            }}
                            aria-label={`Confirm delete ${job.shortLabel || job.id}`}
                            className="px-2 min-h-[32px] lg:min-h-[26px] rounded-lg bg-red-600 hover:bg-red-700 active:bg-red-800 text-white text-[10.5px] font-extrabold tracking-tight shadow-2xs transition-colors cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setConfirmDeleteId(null)
                            }}
                            title="Cancel delete"
                            aria-label={`Cancel delete ${job.shortLabel || job.id}`}
                            className="min-w-[32px] min-h-[32px] lg:min-w-[26px] lg:min-h-[26px] rounded-lg bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-700 dark:text-zinc-300 flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5 stroke-[2.5]" />
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setConfirmDeleteId(job.id)
                          }}
                          title={`Delete ${job.shortLabel || job.id}`}
                          aria-label={`Delete ${job.shortLabel || job.id}`}
                          className="min-w-[36px] min-h-[36px] lg:min-w-[28px] lg:min-h-[28px] flex items-center justify-center rounded-lg text-zinc-400 dark:text-zinc-500 hover:text-red-500 dark:hover:text-red-400 hover:bg-red-500/10 active:bg-red-500/20 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4 lg:w-3.5 lg:h-3.5 stroke-[2.2]" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        {/* Multi-Project Consolidation & Unmerge Controls */}
        <div className="px-3 pb-3 pt-2 border-t border-gray-100 dark:border-zinc-800/90 flex flex-col gap-2">
          <button
            type="button"
            disabled={!canUnmerge}
            onClick={onUnmergePanels}
            className={`w-full py-2 px-2.5 rounded-xl text-[11.5px] font-extrabold flex items-center justify-center gap-1.5 border transition-all ${
              canUnmerge
                ? 'bg-zinc-100 hover:bg-zinc-200 text-zinc-900 border-zinc-300 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:text-zinc-100 dark:border-zinc-700 cursor-pointer'
                : 'bg-zinc-100 text-zinc-900 border-zinc-300 dark:bg-zinc-800 dark:text-zinc-100 dark:border-zinc-700 opacity-50 cursor-not-allowed'
            }`}
          >
            <Ungroup className="w-3.5 h-3.5 stroke-[2.3]" />
            <span>Unmerge Panels</span>
          </button>

          <button
            type="button"
            disabled={!canConsolidate}
            title={
              canConsolidate
                ? 'Consolidate duplicate parts across selected jobs'
                : 'Select 2 or more jobs to consolidate'
            }
            onClick={onConsolidateJobs}
            className={`w-full py-2 px-2.5 rounded-xl text-[11.5px] font-extrabold flex items-center justify-center gap-1.5 border transition-all ${
              !canConsolidate
                ? 'bg-[#111827] dark:bg-zinc-950 text-[#FACC15] border-zinc-800 dark:border-zinc-700 opacity-50 cursor-not-allowed'
                : isConsolidated
                ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308] shadow-xs cursor-pointer'
                : 'bg-[#111827] dark:bg-zinc-950 hover:bg-[#FACC15] text-[#FACC15] hover:text-zinc-950 border-zinc-800 dark:border-zinc-700 hover:border-[#EAB308] cursor-pointer'
            }`}
          >
            <GitMerge className="w-3.5 h-3.5 stroke-[2.3]" />
            <span>Consolidate Jobs</span>
          </button>

          {/* Compact Consolidation Status Indicator */}
          {isConsolidated && (
            <div className="pt-0.5">
              <div className="text-[10px] font-mono font-bold text-amber-800 dark:text-[#FACC15] bg-yellow-50 dark:bg-[#FACC15]/10 border border-yellow-200 dark:border-[#FACC15]/30 rounded-lg px-2 py-1">
                Merged {aggregationStats?.duplicateRowsEliminated ?? 0} duplicate rows
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
