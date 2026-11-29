import React, { useEffect, useState } from 'react'
import {
  HelpCircle,
  X,
  Upload,
  Check,
  Box,
  Ruler,
  Layers,
  Maximize2,
  RotateCcw,
  Sun,
  Moon,
  Camera,
  FolderUp,
  ListChecks,
  Pencil,
} from 'lucide-react'
import RomeLogo from './RomeLogo'
import useIsMobile from '../hooks/useIsMobile'

const WALKTHROUGH_STEPS = [
  {
    id: 1,
    title: 'Upload or Scan',
    renderDescription: () => (
      <>
        Drop a <code className="font-mono text-xs">.dae</code> /{' '}
        <code className="font-mono text-xs">.obj</code> 3D file, or upload a paper
        cutlist photo for OCR scan.
      </>
    ),
  },
  {
    id: 2,
    title: 'Select Projects',
    renderDescription: () => (
      <>
        Check jobs in <strong className="font-bold">PROJECTS</strong> and click{' '}
        <strong className="font-bold">Consolidate Jobs</strong> to merge duplicate parts.
      </>
    ),
  },
  {
    id: 3,
    title: 'Sort & Set Units',
    renderDescription: () => (
      <>
        Pick your unit (<code className="font-mono text-xs">mm</code>–
        <code className="font-mono text-xs">ft</code>), click headers to sort (e.g.{' '}
        <strong className="font-bold">W ↓</strong>), or select a row.
      </>
    ),
  },
  {
    id: 4,
    title: 'Verify 3D & 2D',
    renderDescription: () => (
      <>
        Orbit or explode the 3D cabinet and check dimensions &amp; edgebanding in 2D.
      </>
    ),
  },
  {
    id: 5,
    title: 'Export Cut Sheet',
    renderDescription: () => (
      <>
        Click <strong className="font-bold">Export ▾</strong> to download a print-ready A4{' '}
        <strong className="font-bold">Excel (.xlsx)</strong> or{' '}
        <strong className="font-bold">PDF</strong>.
      </>
    ),
  },
]

const MOBILE_WALKTHROUGH_STEPS = [
  {
    id: 1,
    title: 'Upload CAD or Snap Photo',
    renderDescription: () => (
      <>
        Open <strong className="font-bold">Jobs &amp; Upload</strong> to upload a{' '}
        <code className="font-mono text-xs">.dae</code>/
        <code className="font-mono text-xs">.obj</code> file or tap{' '}
        <strong className="font-bold">Take Photo</strong> to scan a paper cutlist.
      </>
    ),
  },
  {
    id: 2,
    title: 'Select & Merge Jobs',
    renderDescription: () => (
      <>
        Pick projects below the uploader and tap{' '}
        <strong className="font-bold">Consolidate Jobs</strong> to combine matching parts.
      </>
    ),
  },
  {
    id: 3,
    title: 'Edit & Check Off Cuts',
    renderDescription: () => (
      <>
        Switch to <strong className="font-bold">Cut List</strong> to sort, set units, tap
        the pencil to edit a row, and check off boards as you cut them.
      </>
    ),
  },
  {
    id: 4,
    title: 'Inspect 3D & 2D Together',
    renderDescription: () => (
      <>
        Open the <strong className="font-bold">Inspect</strong> tab to view the stacked{' '}
        <strong className="font-bold">3D Preview</strong> and{' '}
        <strong className="font-bold">2D Blueprint</strong> side-by-side vertically—tap the{' '}
        <strong className="font-bold">Fullscreen</strong> icon on the 3D widget for full-screen
        orbiting, or tap any part card for a quick 2D drawer.
      </>
    ),
  },
  {
    id: 5,
    title: 'Export Cut Sheet',
    renderDescription: () => (
      <>
        Tap <strong className="font-bold">Export ▾</strong> in the Cut List toolbar to
        download your <strong className="font-bold">Excel (.xlsx)</strong> or{' '}
        <strong className="font-bold">PDF</strong> cut sheet.
      </>
    ),
  },
]

const MINI_CUTLIST_ROWS = [
  { num: '#1', part: 'Side Panel', qty: 2, l: 750, w: 500, h: 18, mat: '18mm Ply' },
  { num: '#2', part: 'Base Shelf', qty: 2, l: 564, w: 480, h: 18, mat: '18mm Ply', selected: true },
  { num: '#3', part: 'Door Slab', qty: 2, l: 746, w: 296, h: 18, mat: '18mm MDF' },
  { num: '#4', part: 'Top Rail', qty: 2, l: 564, w: 100, h: 18, mat: '18mm Ply' },
  { num: '#5', part: 'Back Panel', qty: 1, l: 750, w: 564, h: 6, mat: '6mm Ply' },
  { num: '#6', part: 'Toe Kick', qty: 1, l: 564, w: 100, h: 18, mat: '18mm Ply' },
  { num: '#7', part: 'Drawer Front', qty: 3, l: 596, w: 180, h: 18, mat: '18mm MDF' },
]

function CalloutBadge({
  step,
  activeStep,
  onHover,
  onLeave,
  onClick,
  className = '',
  label,
}) {
  const isActive = activeStep === step
  return (
    <button
      type="button"
      aria-label={`Step ${step}: ${label}`}
      onMouseEnter={() => onHover(step)}
      onMouseLeave={onLeave}
      onClick={(e) => {
        e.stopPropagation()
        onClick(step)
      }}
      className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#FACC15] text-zinc-950 font-black text-sm sm:text-base border-2 border-zinc-950 shadow-lg flex items-center justify-center cursor-pointer transition-all duration-150 focus:outline-none ${
        isActive
          ? 'scale-[1.15] ring-4 ring-[#FACC15]/45 z-30'
          : 'hover:scale-110 z-20'
      } ${className}`}
    >
      {step}
    </button>
  )
}

function ZoneSpotlight({ active }) {
  if (!active) return null
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -inset-0.5 rounded-xl border-2 border-dashed border-[#FACC15] bg-[#FACC15]/10 z-10 transition-opacity"
    />
  )
}

export default function HelpGuideModal({ isOpen, onClose }) {
  const isMobile = useIsMobile()
  const [hoveredStep, setHoveredStep] = useState(null)
  const [pinnedStep, setPinnedStep] = useState(null)

  const activeStep = hoveredStep ?? pinnedStep

  useEffect(() => {
    if (!isOpen) {
      setHoveredStep(null)
      setPinnedStep(null)
      return
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  if (!isOpen) return null

  const handleTogglePin = (step) => {
    setPinnedStep((prev) => (prev === step ? null : step))
  }

  if (isMobile) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-guide-modal-title"
        onClick={onClose}
        className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white dark:bg-[#14171F] border-2 border-[#FACC15] rounded-2xl shadow-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden text-zinc-900 dark:text-zinc-100"
        >
          {/* Matte-Black Header */}
          <div className="bg-[#18181B] px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#FACC15] text-zinc-950 flex items-center justify-center shrink-0">
                <HelpCircle className="w-4 h-4 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <h2
                  id="help-guide-modal-title"
                  className="text-sm font-extrabold tracking-wide text-white uppercase truncate"
                >
                  MOBILE SHOP-FLOOR GUIDE
                </h2>
                <p className="text-[10.5px] text-zinc-400 truncate">
                  Tap any badge 1–5 or step below to spotlight
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Help Guide"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Scrollable Mobile Phone UI Snapshot + 5-Step Vertical Legend */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {/* Compact Mobile Phone UI Snapshot */}
            <div className="mx-auto max-w-[360px] rounded-[22px] border-[3px] border-zinc-800 dark:border-zinc-700 bg-[#F3F4F6] dark:bg-[#0B0D11] overflow-hidden shadow-lg select-none">
              {/* Miniature Mobile Top Bar */}
              <div className="bg-[#18181B] text-zinc-100 border-b border-zinc-800 px-2.5 h-8 flex items-center justify-between text-[9.5px]">
                <div className="flex items-center gap-1.5">
                  <RomeLogo variant="badge" className="w-3.5 h-3.5" />
                  <span className="font-extrabold text-white">ROME</span>
                  <span className="bg-[#FACC15] text-zinc-950 px-1 py-0.5 rounded text-[8px] font-black leading-none">
                    CABINETS
                  </span>
                  <span className="text-zinc-400 ml-0.5">Home</span>
                  <span className="text-[#FACC15] font-bold">Help</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="inline-flex items-center gap-0.5 bg-zinc-900 border border-zinc-700 rounded-full px-1 py-0.5">
                    <Sun className="w-2.5 h-2.5 text-[#FACC15]" />
                    <Moon className="w-2.5 h-2.5 text-zinc-400" />
                  </span>
                </div>
              </div>

              {/* Miniature Mobile Screen Content (Zones 1–5) */}
              <div className="p-2.5 space-y-2">
                {/* Row A: Zone 1 (Upload / Camera) + Zone 2 (Projects & Consolidate) */}
                <div className="grid grid-cols-2 gap-2">
                  {/* ZONE 1: Upload / Camera Scan */}
                  <div
                    onClick={() => handleTogglePin(1)}
                    className="relative bg-white dark:bg-[#14171F] rounded-xl border border-gray-200 dark:border-zinc-800 p-2 space-y-1.5 cursor-pointer"
                  >
                    <ZoneSpotlight active={activeStep === 1} />
                    <div className="grid grid-cols-2 gap-0.5 bg-[#111827] p-0.5 rounded text-[8px] font-extrabold text-center">
                      <span className="text-zinc-400 py-0.5">3D CAD</span>
                      <span className="bg-[#FACC15] text-zinc-950 rounded py-0.5">OCR</span>
                    </div>
                    <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-md py-2 px-1 flex flex-col items-center text-center">
                      <Upload className="w-3.5 h-3.5 text-zinc-400 mb-0.5" />
                      <span className="text-[8.5px] font-bold text-zinc-700 dark:text-zinc-200 leading-tight">
                        CAD or Photo
                      </span>
                    </div>
                    <div className="py-1 px-1.5 rounded-md bg-[#FACC15] text-zinc-950 text-[8.5px] font-black flex items-center justify-center gap-1">
                      <Camera className="w-2.5 h-2.5" />
                      <span>Take Photo</span>
                    </div>
                    <CalloutBadge
                      step={1}
                      label="Upload CAD or Snap Photo"
                      activeStep={activeStep}
                      onHover={setHoveredStep}
                      onLeave={() => setHoveredStep(null)}
                      onClick={handleTogglePin}
                      className="w-7 h-7 sm:w-8 sm:h-8 text-xs absolute -top-2 -left-2"
                    />
                  </div>

                  {/* ZONE 2: Projects & Consolidate */}
                  <div
                    onClick={() => handleTogglePin(2)}
                    className="relative bg-white dark:bg-[#14171F] rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden flex flex-col justify-between cursor-pointer"
                  >
                    <ZoneSpotlight active={activeStep === 2} />
                    <div>
                      <div className="bg-[#111827] px-2 py-1 flex items-center justify-between">
                        <span className="text-[8.5px] font-black text-[#FACC15] uppercase">
                          PROJECTS
                        </span>
                        <span className="text-[8px] font-mono text-zinc-400">2/3</span>
                      </div>
                      <div className="p-1.5 space-y-1">
                        {['Job 1 (Kitchen)', 'Job 2 (Wardrobe)'].map((lbl) => (
                          <div
                            key={lbl}
                            className="flex items-center gap-1 px-1.5 py-1 rounded border-l-2 border-l-[#FACC15] bg-yellow-50/70 dark:bg-zinc-800/80 text-[8.5px] font-bold truncate"
                          >
                            <span className="w-2.5 h-2.5 rounded-[2px] bg-[#FACC15] text-zinc-950 flex items-center justify-center shrink-0">
                              <Check className="w-2 h-2 stroke-[3]" />
                            </span>
                            <span className="truncate">{lbl}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="p-1.5 pt-0">
                      <div className="py-1 rounded-md bg-[#111827] text-[#FACC15] text-[8.5px] font-extrabold text-center">
                        Consolidate Jobs
                      </div>
                    </div>
                    <CalloutBadge
                      step={2}
                      label="Select & Merge Jobs"
                      activeStep={activeStep}
                      onHover={setHoveredStep}
                      onLeave={() => setHoveredStep(null)}
                      onClick={handleTogglePin}
                      className="w-7 h-7 sm:w-8 sm:h-8 text-xs absolute -top-2 -right-2"
                    />
                  </div>
                </div>

                {/* Row B: Zone 3 (Cut List Cards + Cut Checkbox + Pencil) & Zone 5 (Export ▾) */}
                <div
                  onClick={() => handleTogglePin(3)}
                  className="relative bg-white dark:bg-[#14171F] rounded-xl border border-gray-200 dark:border-zinc-800 p-2 space-y-1.5 cursor-pointer"
                >
                  <ZoneSpotlight active={activeStep === 3} />

                  {/* Mini Cut List Toolbar with Zone 5 Export button */}
                  <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-gray-100 dark:border-zinc-800">
                    <div className="flex items-center gap-1 text-[8.5px] font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-extrabold">
                        1/6 cut
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-bold text-zinc-700 dark:text-zinc-300">
                        W ↓
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 font-extrabold text-zinc-900 dark:text-[#FACC15]">
                        mm
                      </span>
                    </div>

                    {/* ZONE 5: Export ▾ Button */}
                    <div
                      onClick={(e) => {
                        e.stopPropagation()
                        handleTogglePin(5)
                      }}
                      className="relative"
                    >
                      {activeStep === 5 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-1 rounded-lg border-2 border-dashed border-[#FACC15] bg-[#FACC15]/15 z-10"
                        />
                      )}
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FACC15] text-zinc-950 text-[9px] font-black">
                        Export ▾
                      </span>
                      <CalloutBadge
                        step={5}
                        label="Export Cut Sheet"
                        activeStep={activeStep}
                        onHover={setHoveredStep}
                        onLeave={() => setHoveredStep(null)}
                        onClick={handleTogglePin}
                        className="w-7 h-7 sm:w-8 sm:h-8 text-xs absolute -top-3 -right-3"
                      />
                    </div>
                  </div>

                  {/* Mini Part Card 1 (Active) */}
                  <div className="rounded-lg border-l-[3px] border-l-[#FACC15] border border-zinc-200 dark:border-zinc-800 bg-yellow-50/50 dark:bg-zinc-900/80 p-1.5 flex items-center gap-2">
                    <span className="w-4 h-4 rounded border border-zinc-400 bg-white dark:bg-zinc-950 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1 text-[9px]">
                        <span className="font-extrabold truncate">#1 Side Panel</span>
                        <span className="font-mono font-extrabold text-[#FACC15] bg-[#111827] px-1 rounded text-[8px]">
                          ×2
                        </span>
                      </div>
                      <div className="font-mono text-[8.5px] text-zinc-500 dark:text-zinc-400">
                        750 × 500 × 18 mm
                      </div>
                    </div>
                    <span className="p-1 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                      <Pencil className="w-2.5 h-2.5" />
                    </span>
                  </div>

                  {/* Mini Part Card 2 (Checked as CUT) */}
                  <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/80 dark:bg-zinc-900/40 opacity-70 p-1.5 flex items-center gap-2">
                    <span className="w-4 h-4 rounded bg-emerald-500 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    <div className="min-w-0 flex-1 flex items-center justify-between gap-1 text-[9px]">
                      <span className="font-bold line-through text-zinc-500 truncate">
                        #2 Base Shelf
                      </span>
                      <span className="px-1 rounded bg-emerald-500 text-white font-mono text-[7.5px] font-black">
                        CUT
                      </span>
                    </div>
                  </div>

                  <CalloutBadge
                    step={3}
                    label="Edit & Check Off Cuts"
                    activeStep={activeStep}
                    onHover={setHoveredStep}
                    onLeave={() => setHoveredStep(null)}
                    onClick={handleTogglePin}
                    className="w-7 h-7 sm:w-8 sm:h-8 text-xs absolute top-1/2 -left-2 -translate-y-1/2"
                  />
                </div>

                {/* Row C: Zone 4 (Stacked 3D Preview + 2D Blueprint inside Inspect Tab) */}
                <div
                  onClick={() => handleTogglePin(4)}
                  className="relative bg-white dark:bg-[#14171F] rounded-xl border border-zinc-200 dark:border-zinc-800 p-2 space-y-1.5 cursor-pointer"
                >
                  <ZoneSpotlight active={activeStep === 4} />
                  {/* Mini Stacked 3D Preview Strip */}
                  <div className="bg-[#111827] rounded-lg border border-zinc-800 px-2 py-1.5 text-zinc-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Box className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                      <span className="text-[9px] font-extrabold text-[#FACC15] truncate">
                        3D Preview
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-[8px] font-bold text-zinc-200 shrink-0">
                      <Maximize2 className="w-2.5 h-2.5 text-[#FACC15]" />
                      <span>Fullscreen</span>
                    </span>
                  </div>
                  {/* Mini Stacked 2D Blueprint Strip */}
                  <div className="bg-zinc-50 dark:bg-[#0B0D11] rounded-lg border border-zinc-200 dark:border-zinc-800 px-2 py-1.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Ruler className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                      <span className="text-[9px] font-extrabold text-zinc-800 dark:text-zinc-100 truncate">
                        2D Part Blueprint
                      </span>
                    </div>
                    <span className="font-mono text-[8px] text-zinc-500 dark:text-zinc-400 shrink-0">
                      750 × 500 × 18 mm
                    </span>
                  </div>
                  <CalloutBadge
                    step={4}
                    label="Inspect 3D & 2D Together"
                    activeStep={activeStep}
                    onHover={setHoveredStep}
                    onLeave={() => setHoveredStep(null)}
                    onClick={handleTogglePin}
                    className="w-7 h-7 sm:w-8 sm:h-8 text-xs absolute -bottom-2 -right-2"
                  />
                </div>
              </div>

              {/* Miniature 3-Tab Bottom Navigation Bar */}
              <div className="bg-[#18181B] border-t border-zinc-800 grid grid-cols-3 text-[8.5px] font-bold">
                <div
                  className={`py-1.5 flex flex-col items-center gap-0.5 border-t-2 ${
                    activeStep === 1 || activeStep === 2
                      ? 'border-[#FACC15] text-[#FACC15]'
                      : 'border-transparent text-zinc-400'
                  }`}
                >
                  <FolderUp className="w-3 h-3" />
                  <span>Jobs &amp; Upload</span>
                </div>
                <div
                  className={`py-1.5 flex flex-col items-center gap-0.5 border-t-2 ${
                    activeStep === 3 || activeStep === 5 || !activeStep
                      ? 'border-[#FACC15] text-[#FACC15]'
                      : 'border-transparent text-zinc-400'
                  }`}
                >
                  <ListChecks className="w-3 h-3" />
                  <span>Cut List</span>
                </div>
                <div
                  className={`py-1.5 flex flex-col items-center gap-0.5 border-t-2 ${
                    activeStep === 4
                      ? 'border-[#FACC15] text-[#FACC15]'
                      : 'border-transparent text-zinc-400'
                  }`}
                >
                  <Box className="w-3 h-3" />
                  <span>Inspect</span>
                </div>
              </div>
            </div>

            {/* Vertical 5-Step Mobile Legend with Two-Way Tap Highlighting */}
            <div className="space-y-2">
              {MOBILE_WALKTHROUGH_STEPS.map((step) => {
                const isActive = activeStep === step.id
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => handleTogglePin(step.id)}
                    className={`w-full text-left rounded-xl border p-3 transition-all cursor-pointer focus:outline-none ${
                      isActive
                        ? 'border-[#FACC15] bg-yellow-50/90 dark:bg-[#FACC15]/10 shadow-xs'
                        : 'border-gray-200 dark:border-zinc-800 bg-gray-50/70 dark:bg-[#0B0D11] hover:border-[#FACC15]/60'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`mt-0.5 w-6 h-6 rounded-full bg-[#FACC15] text-zinc-950 font-black text-xs border border-zinc-950 flex items-center justify-center shrink-0 transition-transform ${
                          isActive ? 'scale-110' : ''
                        }`}
                      >
                        {step.id}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-extrabold text-zinc-900 dark:text-zinc-100 leading-tight">
                          {step.title}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                          {step.renderDescription()}
                        </p>
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Pinned Got It Footer */}
          <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-zinc-50 dark:bg-[#18181B] border-t border-gray-200 dark:border-zinc-800 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-zinc-950 text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4 stroke-[2.6]" />
              <span>Got it</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-guide-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-zinc-900 border-2 border-[#FACC15] rounded-2xl shadow-2xl max-w-[1340px] w-full max-h-[94vh] flex flex-col overflow-hidden text-zinc-900 dark:text-zinc-100"
      >
        {/* Matte-Black Modal Header Bar */}
        <div className="bg-[#18181B] px-6 py-3.5 border-b border-zinc-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#FACC15] text-zinc-950 flex items-center justify-center shrink-0 shadow-xs">
              <HelpCircle className="w-5 h-5 stroke-[2.5]" />
            </div>
            <h2
              id="help-guide-modal-title"
              className="text-base sm:text-xl font-extrabold tracking-wide text-white uppercase truncate"
            >
              HOW TO MAKE A CUTTING LIST
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Help Guide"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Single-Glance Body: Annotated Snapshot + 5-Step Legend Strip */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col justify-between">
          {/* ==============================================================
              ANNOTATED MINIATURE SNAPSHOT OF THE ROME CABINETS DASHBOARD
             ============================================================== */}
          <div className="relative rounded-xl border border-zinc-300 dark:border-zinc-700 overflow-hidden bg-[#F3F4F6] dark:bg-zinc-950 shadow-inner select-none">
            {/* Miniature Single-Tier Top Navigation Bar */}
            <div className="bg-[#18181B] text-zinc-100 border-b border-zinc-800 px-4 h-9 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2.5">
                <div className="flex items-center gap-1.5">
                  <RomeLogo variant="badge" className="w-4 h-4" />
                  <span className="font-extrabold tracking-tight text-white">ROME</span>
                  <span className="bg-[#FACC15] text-zinc-950 px-1.5 py-0.5 rounded text-[9.5px] font-black leading-none">
                    CABINETS
                  </span>
                </div>
                <span className="h-3.5 w-px bg-zinc-700" />
                <span className="text-zinc-300 font-medium">Home</span>
                <span className="text-[#FACC15] font-semibold flex items-center gap-1">
                  <HelpCircle className="w-3 h-3" />
                  Help
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 text-[10px] text-emerald-400 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Online
                </span>
                <div className="flex items-center bg-zinc-950 border border-zinc-700 rounded-full p-0.5 text-[10px]">
                  <span className="bg-[#FACC15] text-zinc-950 font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                    <Sun className="w-2.5 h-2.5" />
                    Light
                  </span>
                  <span className="text-zinc-400 px-2 py-0.5 flex items-center gap-1">
                    <Moon className="w-2.5 h-2.5" />
                    Dark
                  </span>
                </div>
              </div>
            </div>

            {/* Miniature 3-Column Dashboard Workspace (~22% | ~48% | ~30%) */}
            <div className="grid grid-cols-1 md:grid-cols-[22fr_48fr_30fr] gap-3 p-3.5">
              {/* --------------------------------------------------------
                  LEFT COLUMN: Zone 1 (Upload Card) + Zone 2 (PROJECTS)
                 -------------------------------------------------------- */}
              <div className="flex flex-col gap-3 min-w-0">
                {/* ZONE 1: Upload Card */}
                <div
                  onMouseEnter={() => setHoveredStep(1)}
                  onMouseLeave={() => setHoveredStep(null)}
                  onClick={() => handleTogglePin(1)}
                  className="relative bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 p-3 flex flex-col gap-2 cursor-pointer"
                >
                  <ZoneSpotlight active={activeStep === 1} />

                  {/* 3D CAD | OCR Scan pill toggle */}
                  <div className="grid grid-cols-2 gap-1 bg-[#111827] dark:bg-[#0B0D11] p-1 rounded-lg text-[10.5px] font-extrabold">
                    <div className="bg-[#FACC15] text-zinc-950 rounded-md py-1 text-center">
                      3D CAD
                    </div>
                    <div className="text-zinc-400 py-1 text-center">OCR Scan</div>
                  </div>

                  {/* Dashed Dropzone */}
                  <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-lg py-5 px-2.5 flex flex-col items-center justify-center text-center bg-zinc-50/70 dark:bg-zinc-950/60">
                    <Upload className="w-5 h-5 text-zinc-400 mb-1.5" />
                    <span className="text-[11px] font-bold text-zinc-700 dark:text-zinc-200 leading-tight">
                      Drop .dae, .obj, or photo
                    </span>
                    <span className="text-[9.5px] text-zinc-400 mt-0.5">
                      SketchUp · Paper Cutlist
                    </span>
                  </div>

                  {/* Badge 1 centered on Top-Left Upload Card */}
                  <CalloutBadge
                    step={1}
                    label="Upload or Scan"
                    activeStep={activeStep}
                    onHover={setHoveredStep}
                    onLeave={() => setHoveredStep(null)}
                    onClick={handleTogglePin}
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                  />
                </div>

                {/* ZONE 2: PROJECTS Sidebar */}
                <div
                  onMouseEnter={() => setHoveredStep(2)}
                  onMouseLeave={() => setHoveredStep(null)}
                  onClick={() => handleTogglePin(2)}
                  className="relative bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 overflow-hidden flex-1 flex flex-col justify-between cursor-pointer"
                >
                  <ZoneSpotlight active={activeStep === 2} />

                  <div>
                    {/* Dark PROJECTS header */}
                    <div className="bg-[#111827] px-3 py-1.5 flex items-center justify-between">
                      <span className="text-[10.5px] font-black tracking-wider text-[#FACC15] uppercase">
                        PROJECTS
                      </span>
                      <span className="text-[9.5px] font-mono text-zinc-400">2 active</span>
                    </div>

                    {/* 3 Stacked Project Rows */}
                    <div className="p-2 space-y-1.5">
                      {[
                        { label: 'Job 1 (Kitchen Base)', badge: '3D CAD', checked: true },
                        { label: 'Job 2 (Upper Wall)', badge: '3D CAD', checked: true },
                        { label: 'Job 3 (Reception)', badge: 'OCR', checked: false },
                      ].map((job) => (
                        <div
                          key={job.label}
                          className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-md border text-[10.5px] ${
                            job.checked
                              ? 'border-l-[3px] border-l-[#FACC15] border-zinc-200 dark:border-zinc-700 bg-amber-50/40 dark:bg-zinc-800/70'
                              : 'border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/40 opacity-75'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`w-3.5 h-3.5 rounded-[3px] flex items-center justify-center shrink-0 ${
                                job.checked
                                  ? 'bg-[#FACC15] text-zinc-950'
                                  : 'border border-zinc-400 dark:border-zinc-600'
                              }`}
                            >
                              {job.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                            </span>
                            <span className="font-bold text-zinc-800 dark:text-zinc-200 truncate">
                              {job.label}
                            </span>
                          </div>
                          <span className="text-[8.5px] font-bold px-1.5 py-0.5 rounded bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                            {job.badge}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Consolidate Jobs button */}
                  <div className="p-2 pt-0">
                    <div className="w-full py-1.5 rounded-lg bg-[#111827] dark:bg-zinc-800 text-white text-[10.5px] font-bold text-center border border-zinc-700">
                      Consolidate Jobs
                    </div>
                  </div>

                  {/* Badge 2 centered on Bottom-Left PROJECTS Card */}
                  <CalloutBadge
                    step={2}
                    label="Select Projects"
                    activeStep={activeStep}
                    onHover={setHoveredStep}
                    onLeave={() => setHoveredStep(null)}
                    onClick={handleTogglePin}
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                  />
                </div>
              </div>

              {/* --------------------------------------------------------
                  CENTER COLUMN: Zone 3 (Cutting List) + Zone 5 (Export ▾)
                 -------------------------------------------------------- */}
              <div
                onMouseEnter={() => setHoveredStep(3)}
                onMouseLeave={() => setHoveredStep(null)}
                onClick={() => handleTogglePin(3)}
                className="relative bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 p-3 flex flex-col cursor-pointer min-w-0"
              >
                <ZoneSpotlight active={activeStep === 3} />

                {/* Cutting List Header + Unit Selector + Export Button (Zone 5) */}
                <div className="flex items-center justify-between gap-2 pb-2 mb-1.5 border-b border-gray-200 dark:border-zinc-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 rounded bg-[#111827] text-[#FACC15] flex items-center justify-center shrink-0">
                      <Layers className="w-3 h-3" />
                    </span>
                    <span className="text-xs font-extrabold text-zinc-900 dark:text-zinc-100 truncate">
                      Cutting List
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400 hidden sm:inline">
                      7 rows · 13 pcs
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {/* Mini Unit Selector */}
                    <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-[10.5px] font-mono font-extrabold text-zinc-800 dark:text-[#FACC15]">
                      mm ▾
                    </span>

                    {/* ZONE 5: Yellow Export ▾ Button */}
                    <div
                      onMouseEnter={(e) => {
                        e.stopPropagation()
                        setHoveredStep(5)
                      }}
                      onMouseLeave={(e) => {
                        e.stopPropagation()
                        setHoveredStep(3)
                      }}
                      onClick={(e) => {
                        e.stopPropagation()
                        handleTogglePin(5)
                      }}
                      className="relative"
                    >
                      {activeStep === 5 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute -inset-1.5 rounded-lg border-2 border-dashed border-[#FACC15] bg-[#FACC15]/15 z-10"
                        />
                      )}
                      <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-[#FACC15] text-zinc-950 text-[10.5px] font-black shadow-xs">
                        Export ▾
                      </span>

                      {/* Badge 5 anchored directly on the yellow Export ▾ button */}
                      <CalloutBadge
                        step={5}
                        label="Export Cut Sheet"
                        activeStep={activeStep}
                        onHover={setHoveredStep}
                        onLeave={() => setHoveredStep(null)}
                        onClick={handleTogglePin}
                        className="absolute -top-3 -right-3"
                      />
                    </div>
                  </div>
                </div>

                {/* Miniature Cutting List Table */}
                <div className="flex-1 overflow-hidden">
                  <div className="grid grid-cols-[30px_1.5fr_34px_48px_48px_36px_1fr] gap-1.5 px-2 py-1.5 bg-zinc-100 dark:bg-zinc-950 rounded-t-md text-[9.5px] font-extrabold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    <span>#</span>
                    <span>Part</span>
                    <span className="text-center">Qty</span>
                    <span className="text-right">L</span>
                    <span className="text-right text-zinc-900 dark:text-[#FACC15]">W ↓</span>
                    <span className="text-right">H</span>
                    <span className="pl-1">Material</span>
                  </div>

                  <div className="divide-y divide-gray-100 dark:divide-zinc-800/80">
                    {MINI_CUTLIST_ROWS.map((row) => (
                      <div
                        key={row.num}
                        className={`grid grid-cols-[30px_1.5fr_34px_48px_48px_36px_1fr] gap-1.5 px-2 py-2 text-[11px] items-center ${
                          row.selected
                            ? 'bg-[#FACC15]/25 dark:bg-[#FACC15]/15 font-bold text-zinc-950 dark:text-white'
                            : 'text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <span className="font-mono text-zinc-500 dark:text-zinc-400">
                          {row.num}
                        </span>
                        <span className="truncate font-semibold">{row.part}</span>
                        <span className="text-center font-mono">{row.qty}</span>
                        <span className="text-right font-mono">{row.l}</span>
                        <span className="text-right font-mono font-bold">{row.w}</span>
                        <span className="text-right font-mono">{row.h}</span>
                        <span className="truncate pl-1 text-zinc-500 dark:text-zinc-400">
                          {row.mat}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Badge 3 centered on the Cutting List Table */}
                <CalloutBadge
                  step={3}
                  label="Sort & Set Units"
                  activeStep={activeStep}
                  onHover={setHoveredStep}
                  onLeave={() => setHoveredStep(null)}
                  onClick={handleTogglePin}
                  className="absolute top-[56%] left-1/2 -translate-x-1/2 -translate-y-1/2"
                />
              </div>

              {/* --------------------------------------------------------
                  RIGHT COLUMN: Zone 4 (3D Preview + 2D Part Blueprint)
                 -------------------------------------------------------- */}
              <div
                onMouseEnter={() => setHoveredStep(4)}
                onMouseLeave={() => setHoveredStep(null)}
                onClick={() => handleTogglePin(4)}
                className="relative flex flex-col gap-3 min-w-0 cursor-pointer"
              >
                <ZoneSpotlight active={activeStep === 4} />

                {/* Top Card: Mini 3D Preview */}
                <div className="bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 p-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded bg-[#111827] text-[#FACC15] flex items-center justify-center">
                        <Box className="w-3 h-3" />
                      </span>
                      <span className="text-xs font-extrabold text-zinc-900 dark:text-zinc-100">
                        3D Preview
                      </span>
                    </div>
                    <span className="text-[9.5px] font-mono font-extrabold bg-[#FACC15] text-zinc-950 px-2 py-0.5 rounded">
                      #2 Base Shelf
                    </span>
                  </div>

                  {/* Dark WebGL Viewport + Isometric Cabinet Wireframe SVG */}
                  <div className="relative rounded-lg bg-[#111827] border border-zinc-800 h-[150px] flex flex-col justify-between overflow-hidden p-2">
                    <svg
                      viewBox="0 0 220 120"
                      className="w-full h-[112px]"
                      aria-hidden="true"
                    >
                      {/* Subtle floor grid */}
                      <path
                        d="M20 96 L110 114 L200 96 M45 86 L110 99 L175 86"
                        stroke="#1F2937"
                        strokeWidth="1"
                        fill="none"
                      />
                      {/* Cabinet Back Face */}
                      <polygon
                        points="72,22 152,36 152,92 72,78"
                        fill="#1E293B"
                        fillOpacity="0.65"
                        stroke="#64748B"
                        strokeWidth="1.2"
                      />
                      {/* Left Side Panel */}
                      <polygon
                        points="52,32 72,22 72,78 52,88"
                        fill="#334155"
                        fillOpacity="0.7"
                        stroke="#94A3B8"
                        strokeWidth="1.3"
                      />
                      {/* Bottom Panel */}
                      <polygon
                        points="52,88 72,78 152,92 132,102"
                        fill="#1E293B"
                        fillOpacity="0.75"
                        stroke="#94A3B8"
                        strokeWidth="1.3"
                      />
                      {/* Highlighted Selected Shelf (#2 Base Shelf) in #FACC15 */}
                      <polygon
                        points="54,62 74,52 150,66 130,76"
                        fill="#FACC15"
                        fillOpacity="0.88"
                        stroke="#FEF08A"
                        strokeWidth="1.5"
                      />
                      {/* Top Panel */}
                      <polygon
                        points="52,32 72,22 152,36 132,46"
                        fill="#475569"
                        fillOpacity="0.55"
                        stroke="#CBD5E1"
                        strokeWidth="1.3"
                      />
                      {/* Right Side Panel (semi-transparent wireframe front) */}
                      <polygon
                        points="132,46 152,36 152,92 132,102"
                        fill="#334155"
                        fillOpacity="0.35"
                        stroke="#CBD5E1"
                        strokeWidth="1.3"
                      />
                      {/* Front vertical edges */}
                      <line
                        x1="52"
                        y1="32"
                        x2="52"
                        y2="88"
                        stroke="#E2E8F0"
                        strokeWidth="1.3"
                      />
                      <line
                        x1="132"
                        y1="46"
                        x2="132"
                        y2="102"
                        stroke="#E2E8F0"
                        strokeWidth="1.3"
                      />
                    </svg>

                    {/* Tiny bottom toolbar pills */}
                    <div className="flex items-center justify-center gap-1.5 text-[9px] font-bold text-zinc-200">
                      <span className="px-2 py-0.5 rounded bg-zinc-800/90 border border-zinc-700">
                        Explode
                      </span>
                      <span className="px-2 py-0.5 rounded bg-zinc-800/90 border border-zinc-700">
                        Focus
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800/90 border border-zinc-700 inline-flex items-center">
                        <RotateCcw className="w-2.5 h-2.5" />
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-zinc-800/90 border border-zinc-700 inline-flex items-center">
                        <Maximize2 className="w-2.5 h-2.5" />
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bottom Card: Mini 2D Part Blueprint */}
                <div className="bg-white dark:bg-zinc-900 rounded-xl border border-gray-200 dark:border-zinc-800 p-2.5 flex-1 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded bg-[#111827] text-[#FACC15] flex items-center justify-center">
                        <Ruler className="w-3 h-3" />
                      </span>
                      <span className="text-xs font-extrabold text-zinc-900 dark:text-zinc-100">
                        2D Blueprint
                      </span>
                    </div>
                    <span className="text-[9.5px] font-mono text-zinc-500 dark:text-zinc-400">
                      564 × 480 × 18
                    </span>
                  </div>

                  {/* Blueprint Grid Canvas */}
                  <div
                    className="relative flex-1 min-h-[104px] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0E131F] overflow-hidden flex items-center justify-center"
                    style={{
                      backgroundImage:
                        'linear-gradient(to right, rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.14) 1px, transparent 1px)',
                      backgroundSize: '12px 12px',
                    }}
                  >
                    <svg viewBox="0 0 200 76" className="w-full h-[98px]" aria-hidden="true">
                      {/* Top Length dimension line */}
                      <line x1="42" y1="12" x2="152" y2="12" stroke="#94A3B8" strokeWidth="1" />
                      <line x1="42" y1="8" x2="42" y2="16" stroke="#94A3B8" strokeWidth="1" />
                      <line x1="152" y1="8" x2="152" y2="16" stroke="#94A3B8" strokeWidth="1" />
                      <text
                        x="97"
                        y="10"
                        textAnchor="middle"
                        fill="#64748B"
                        fontSize="7.5"
                        fontFamily="monospace"
                        fontWeight="700"
                      >
                        L: 564 mm
                      </text>

                      {/* Orthographic Panel Rectangle */}
                      <rect
                        x="42"
                        y="20"
                        width="110"
                        height="44"
                        rx="1.5"
                        fill="rgba(250, 204, 21, 0.14)"
                        stroke="#64748B"
                        strokeWidth="1.2"
                      />
                      {/* Highlighted Yellow Edgeband on Top Edge */}
                      <line
                        x1="42"
                        y1="20"
                        x2="152"
                        y2="20"
                        stroke="#EAB308"
                        strokeWidth="3.5"
                      />
                      <text
                        x="97"
                        y="45"
                        textAnchor="middle"
                        fill="#94A3B8"
                        fontSize="7"
                        fontFamily="monospace"
                        fontWeight="700"
                      >
                        EDGE 1x · 18mm
                      </text>

                      {/* Right Width dimension line */}
                      <line x1="162" y1="20" x2="162" y2="64" stroke="#94A3B8" strokeWidth="1" />
                      <line x1="158" y1="20" x2="166" y2="20" stroke="#94A3B8" strokeWidth="1" />
                      <line x1="158" y1="64" x2="166" y2="64" stroke="#94A3B8" strokeWidth="1" />
                      <text
                        x="181"
                        y="44"
                        textAnchor="middle"
                        fill="#64748B"
                        fontSize="7"
                        fontFamily="monospace"
                        fontWeight="700"
                      >
                        W:480
                      </text>
                    </svg>
                  </div>
                </div>

                {/* Badge 4 centered on the Right Column (3D Preview + 2D Blueprint) */}
                <CalloutBadge
                  step={4}
                  label="Verify 3D & 2D"
                  activeStep={activeStep}
                  onHover={setHoveredStep}
                  onLeave={() => setHoveredStep(null)}
                  onClick={handleTogglePin}
                  className="absolute top-[54%] left-1/2 -translate-x-1/2 -translate-y-1/2"
                />
              </div>
            </div>
          </div>

          {/* ==============================================================
              COMPACT 1–5 STEP LEGEND STRIP (DIRECTLY BELOW SNAPSHOT)
             ============================================================== */}
          <div className="grid grid-cols-1 sm:grid-cols-5 gap-3 mt-4">
            {WALKTHROUGH_STEPS.map((step) => {
              const isActive = activeStep === step.id
              return (
                <button
                  key={step.id}
                  type="button"
                  onMouseEnter={() => setHoveredStep(step.id)}
                  onMouseLeave={() => setHoveredStep(null)}
                  onClick={() => handleTogglePin(step.id)}
                  className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer focus:outline-none ${
                    isActive
                      ? 'border-[#FACC15] bg-yellow-50/80 dark:bg-[#FACC15]/10 shadow-xs'
                      : 'border-gray-200 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-950/60 hover:border-[#FACC15]/70'
                  }`}
                >
                  <div className="flex items-center gap-2.5 mb-1.5">
                    <span
                      className={`w-6 h-6 rounded-full bg-[#FACC15] text-zinc-950 font-black text-xs border border-zinc-950 flex items-center justify-center shrink-0 transition-transform ${
                        isActive ? 'scale-110' : ''
                      }`}
                    >
                      {step.id}
                    </span>
                    <span className="text-sm font-extrabold text-zinc-900 dark:text-zinc-100 leading-tight">
                      {step.title}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                    {step.renderDescription()}
                  </p>
                </button>
              )
            })}
          </div>
        </div>

        {/* Clean Footer Bar */}
        <div className="px-6 py-3 bg-zinc-50 dark:bg-[#18181B] border-t border-gray-200 dark:border-zinc-800 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 px-6 py-2 rounded-lg bg-[#FACC15] hover:bg-yellow-400 text-zinc-950 text-sm font-extrabold shadow-xs transition-colors cursor-pointer"
          >
            <Check className="w-4 h-4 stroke-[2.6]" />
            <span>Got it</span>
          </button>
        </div>
      </div>
    </div>
  )
}
