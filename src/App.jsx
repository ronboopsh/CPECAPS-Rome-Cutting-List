import React, { useState, useRef, useEffect } from 'react'
import {
  Box,
  Minimize2,
  Maximize2,
  FileText,
  FolderUp,
  ListChecks,
  CheckCircle2,
  Pencil,
} from 'lucide-react'
import Header from './components/Header'
import SplashScreen from './components/SplashScreen'
import UploadCard from './components/UploadCard'
import CabinetWireframe from './components/CabinetWireframe'
import CuttingListTable from './components/CuttingListTable'
import ProjectSidebar from './components/ProjectSidebar'
import PartBlueprintInspector from './components/PartBlueprintInspector'
import MobileBlueprintDrawer from './components/MobileBlueprintDrawer'
import MobilePartEditorSheet from './components/MobilePartEditorSheet'
import OcrReviewModal, { DEFAULT_OCR_EXTRACTED_ROWS } from './components/OcrReviewModal'
import HelpGuideModal from './components/HelpGuideModal'
import useIsMobile from './hooks/useIsMobile'
import {
  PROJECT_SCHEDULES,
  getRawSelectedParts,
  aggregateProjectCutlists,
  unmergeConsolidatedParts,
  sortPartsForRipCuts,
} from './utils/aggregator'
import {
  MEASUREMENT_UNITS,
  normalizeUnitCode,
  formatDimensionByUnit,
  convertUnitToMm,
  exportToExcelXlsx,
  exportToPDF,
} from './utils/exporter'
import {
  disambiguateCutlistPartName,
  isAmbiguousCadName,
} from './utils/panelClassifier'
import { uploadOcrImageApi } from './utils/api'

// ============================================================================
// LOGO CONFIGURATION (EASY IMAGE SWAP):
// Drop your own PNG file at `/public/logo.png` (or update `LOGO_IMAGE_PATH`
// below to any image path/URL) and set `PREFER_CUSTOM_LOGO_PNG = true` to
// override the built-in pixel-accurate "ROME MODULAR SYSTEMS" SVG replica.
// ============================================================================
export const LOGO_IMAGE_PATH = '/logo.png'
export const PREFER_CUSTOM_LOGO_PNG = false

const INITIAL_SELECTED_JOBS = []

function clonePresetSchedules() {
  const cloned = {}
  for (const [jobId, proj] of Object.entries(PROJECT_SCHEDULES)) {
    cloned[jobId] = {
      ...proj,
      parts: Array.isArray(proj.parts)
        ? proj.parts.map((p) => ({
            ...p,
            meshUuids: Array.isArray(p.meshUuids) ? [...p.meshUuids] : [],
            source_jobs: Array.isArray(p.source_jobs) ? [...p.source_jobs] : [jobId],
          }))
        : [],
    }
  }
  return cloned
}

function getMaxJobNumber(projectMap) {
  return Math.max(
    0,
    ...Object.keys(projectMap || {}).map(
      (k) => parseInt(String(k).replace(/\D/g, ''), 10) || 0
    )
  )
}

export default function App() {
  // Responsive breakpoint hook: true on `< 1024px` (mobile/tablet), false on desktop
  const isMobile = useIsMobile()

  // Adaptive Mobile & Tablet Navigation + Shop-Floor State
  const [mobileTab, setMobileTab] = useState('jobs') // 'jobs' | 'cutlist' | 'inspect'
  const [cutPartIds, setCutPartIds] = useState({})
  const [mobileBlueprintPartId, setMobileBlueprintPartId] = useState(null)
  const [mobileEditPart, setMobileEditPart] = useState(null)

  // Interactive Carpenter Home / Splash Screen state
  const [showHomeScreen, setShowHomeScreen] = useState(true)
  // Interactive "How It Works" Help Guide overlay modal state
  const [isHelpOpen, setIsHelpOpen] = useState(false)

  // Light / Dark Mode Theme state with localStorage persistence
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('rome_cabinets_theme') || 'light'
    } catch {
      return 'light'
    }
  })

  useEffect(() => {
    const root = document.documentElement
    if (theme === 'dark') {
      root.classList.add('dark')
    } else {
      root.classList.remove('dark')
    }
    try {
      localStorage.setItem('rome_cabinets_theme', theme)
    } catch {
      // ignore storage errors
    }
  }, [theme])

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark'
      return next
    })
  }

  // Measurement unit ('mm', 'cm', 'm', 'in', 'ft') — default 'mm'
  const [unit, setUnit] = useState('mm')

  // Dynamic Projects map — each project holds its own `modelFile`, `modelUrl`, and `presetType`
  const [projects, setProjects] = useState(() => clonePresetSchedules())
  const [activeProjectId, setActiveProjectId] = useState(null)

  // Multi-Project Cutlist Aggregator & Rip Sorter state (starts cleanly at 0 active jobs)
  const [selectedJobs, setSelectedJobs] = useState(INITIAL_SELECTED_JOBS)
  const [isConsolidated, setIsConsolidated] = useState(false)
  const [isRipSorted, setIsRipSorted] = useState(false)
  const [aggregationStats, setAggregationStats] = useState(null)

  // Cutting list state (starts empty until user selects/adds/uploads a project)
  const [parts, setParts] = useState([])
  const [selectedId, setSelectedId] = useState(null)

  // Monotonic job number counter prevents `Job #N` ID collisions after deleting earlier projects
  const nextJobNumberRef = useRef(getMaxJobNumber(PROJECT_SCHEDULES))
  const allocateNextJobNumber = (currentProjects) => {
    const next = Math.max(getMaxJobNumber(currentProjects), nextJobNumberRef.current) + 1
    nextJobNumberRef.current = next
    return next
  }

  // Dual Upload Card state: 'cad' | 'ocr'
  const [uploadMode, setUploadMode] = useState('cad')
  const [isDragging, setIsDragging] = useState(false)
  const [uploadedFile, setUploadedFile] = useState(null)
  const cadInputRef = useRef(null)
  const ocrInputRef = useRef(null)
  const wireframeRef = useRef(null)
  const lastUploadedRef = useRef(null)

  // OCR Human-in-the-Loop Verification Modal state
  const [isOcrModalOpen, setIsOcrModalOpen] = useState(false)
  const [ocrFileName, setOcrFileName] = useState('workshop_cutlist_scan_01.jpg')
  const [ocrPreviewUrl, setOcrPreviewUrl] = useState(null)
  const [ocrData, setOcrData] = useState(null)
  const [isOcrLoading, setIsOcrLoading] = useState(false)
  const [ocrError, setOcrError] = useState(null)

  // 3D Design viewer controls
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [focusTrigger, setFocusTrigger] = useState(0)
  const [resetTrigger, setResetTrigger] = useState(0)
  const [isDesignExpanded, setIsDesignExpanded] = useState(false)
  const [isExploded, setIsExploded] = useState(false)

  // Lock background page scroll while 3D Preview is in edge-to-edge fullscreen mode
  useEffect(() => {
    document.body.style.overflow = isDesignExpanded ? 'hidden' : ''
    return () => {
      document.body.style.overflow = ''
    }
  }, [isDesignExpanded])

  // Status toast for top menu actions
  const [toastMessage, setToastMessage] = useState(null)

  const triggerToast = (msg) => {
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev))
    }, 3000)
  }

  const formatDim = (mmValue) => formatDimensionByUnit(mmValue, unit)

  // ==========================================================================
  // MODULE 1 HANDLERS: MULTI-PROJECT SELECTOR, DELETION, CONSOLIDATE & RIP SORTER
  // ==========================================================================
  const handleToggleJob = (jobId) => {
    if (!projects[jobId]) return
    const exists = selectedJobs.includes(jobId)
    const nextSelected = exists
      ? selectedJobs.filter((id) => id !== jobId)
      : [...selectedJobs, jobId]

    // Allow deselecting down to 0 active jobs cleanly
    if (nextSelected.length === 0) {
      setSelectedJobs([])
      setActiveProjectId(null)
      setParts([])
      setSelectedId(null)
      setIsConsolidated(false)
      setIsRipSorted(false)
      setAggregationStats(null)
      setMobileBlueprintPartId(null)
      setMobileEditPart(null)
      setIsDesignExpanded(false)
      triggerToast('No active projects selected')
      return
    }

    const nextActiveId = nextSelected.includes(jobId)
      ? jobId
      : nextSelected[nextSelected.length - 1]

    setSelectedJobs(nextSelected)
    setActiveProjectId(nextActiveId)

    const rawParts = getRawSelectedParts(nextSelected, projects)
    const hasPreMerged =
      nextSelected.length >= 2 &&
      rawParts.some((p) => Array.isArray(p.mergedItems) && p.mergedItems.length > 1)
    setParts(rawParts)
    setIsConsolidated(nextSelected.length < 2 ? false : hasPreMerged)
    setIsRipSorted(false)
    setAggregationStats(null)

    if (selectedId != null && !rawParts.some((p) => p.id === selectedId)) {
      setSelectedId(null)
    }
    if (
      mobileBlueprintPartId != null &&
      !rawParts.some((p) => p.id === mobileBlueprintPartId)
    ) {
      setMobileBlueprintPartId(null)
    }
    if (mobileEditPart && !rawParts.some((p) => p.id === mobileEditPart.id)) {
      setMobileEditPart(null)
    }

    triggerToast(`Active 3D Project: ${nextActiveId} · Loaded ${rawParts.length} rows`)
  }

  const handleDeleteProject = (jobId) => {
    const deletedJob = projects[jobId]
    if (!deletedJob) return

    // Free any Blob URLs owned by the deleted project
    if (typeof deletedJob.modelUrl === 'string' && deletedJob.modelUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(deletedJob.modelUrl)
      } catch {
        // ignore revoke error
      }
    }
    if (
      typeof deletedJob.ocrImageUrl === 'string' &&
      deletedJob.ocrImageUrl.startsWith('blob:') &&
      deletedJob.ocrImageUrl !== ocrPreviewUrl
    ) {
      try {
        URL.revokeObjectURL(deletedJob.ocrImageUrl)
      } catch {
        // ignore revoke error
      }
    }

    const nextProjects = { ...projects }
    delete nextProjects[jobId]

    const nextSelected = selectedJobs.filter((id) => id !== jobId)
    const nextActiveId =
      activeProjectId === jobId
        ? nextSelected[nextSelected.length - 1] ?? null
        : nextSelected.length === 0
        ? null
        : activeProjectId

    // Collect part IDs belonging to the deleted project to clean shop-floor cut progress
    const deletedPartIds = new Set(
      (Array.isArray(deletedJob.parts) ? deletedJob.parts : []).map((p) => p.id)
    )
    parts.forEach((p) => {
      if (Array.isArray(p.source_jobs) && p.source_jobs.includes(jobId)) {
        deletedPartIds.add(p.id)
      }
    })

    setCutPartIds((prev) => {
      let changed = false
      const next = { ...prev }
      deletedPartIds.forEach((pid) => {
        if (next[pid]) {
          delete next[pid]
          changed = true
        }
      })
      return changed ? next : prev
    })

    const rawNextParts =
      nextSelected.length === 0 ? [] : getRawSelectedParts(nextSelected, nextProjects)

    let nextParts = rawNextParts
    let nextConsolidated = false
    let nextStats = null

    if (isConsolidated && nextSelected.length >= 2 && rawNextParts.length > 0) {
      const aggregated = aggregateProjectCutlists(rawNextParts)
      nextParts = aggregated.parts
      nextConsolidated = true
      nextStats = aggregated.stats
    }

    setProjects(nextProjects)
    setSelectedJobs(nextSelected)
    setActiveProjectId(nextActiveId)
    setParts(nextParts)
    setIsConsolidated(nextConsolidated)
    setAggregationStats(nextStats)
    setIsRipSorted(false)

    if (nextSelected.length === 0 || !nextParts.some((p) => p.id === selectedId)) {
      setSelectedId(null)
    }
    if (
      nextSelected.length === 0 ||
      !nextParts.some((p) => p.id === mobileBlueprintPartId)
    ) {
      setMobileBlueprintPartId(null)
    }
    if (
      nextSelected.length === 0 ||
      (mobileEditPart && !nextParts.some((p) => p.id === mobileEditPart.id))
    ) {
      setMobileEditPart(null)
    }
    if (nextActiveId === null) {
      setIsDesignExpanded(false)
    }

    triggerToast(`Deleted "${deletedJob.shortLabel || jobId}"`)
  }

  const handleRestorePresets = () => {
    const restored = clonePresetSchedules()
    nextJobNumberRef.current = Math.max(
      nextJobNumberRef.current,
      getMaxJobNumber(restored)
    )
    setProjects(restored)
    setSelectedJobs([])
    setActiveProjectId(null)
    setParts([])
    setSelectedId(null)
    setIsConsolidated(false)
    setIsRipSorted(false)
    setAggregationStats(null)
    setMobileBlueprintPartId(null)
    setMobileEditPart(null)
    setIsDesignExpanded(false)
    triggerToast('Restored demo preset projects')
  }

  const handleCreateProject = (customLabel, initialParts = []) => {
    const nextNum = allocateNextJobNumber(projects)
    const jobId = `Job #${nextNum}`
    const cleanLabel = customLabel?.trim() || `Job ${nextNum} (Custom Cabinet)`
    const shortLabel = cleanLabel.toLowerCase().startsWith('job')
      ? cleanLabel
      : `Job ${nextNum} (${cleanLabel})`

    const taggedParts = initialParts.map((p, idx) => ({
      ...p,
      id: p.id || Date.now() + idx,
      num: `#${idx + 1}`,
      source_jobs: [jobId],
    }))

    const newProjectObj = {
      id: jobId,
      shortLabel,
      fullName: `${jobId}: ${cleanLabel}`,
      client: 'Custom Workshop Job',
      presetType: 'kitchen',
      modelFile: null,
      modelUrl: null,
      parts: taggedParts,
    }

    const updatedProjects = {
      ...projects,
      [jobId]: newProjectObj,
    }

    setProjects(updatedProjects)
    setActiveProjectId(jobId)

    const nextSelected = selectedJobs.includes(jobId)
      ? selectedJobs
      : [...selectedJobs, jobId]
    setSelectedJobs(nextSelected)

    const rawParts = getRawSelectedParts(nextSelected, updatedProjects)
    setParts(rawParts)
    setIsConsolidated(false)
    setAggregationStats(null)
    setIsRipSorted(false)
    if (taggedParts.length > 0) {
      setSelectedId(taggedParts[0]?.id || null)
    }

    triggerToast(`Created & selected ${shortLabel}`)
    return jobId
  }

  const handleConsolidateJobs = () => {
    if (selectedJobs.length < 2) {
      triggerToast('Select 2 or more jobs to consolidate')
      return
    }
    const baseList =
      parts.length > 0 ? parts : getRawSelectedParts(selectedJobs, projects)
    if (baseList.length === 0) {
      triggerToast('No parts available to consolidate')
      return
    }
    const { parts: mergedParts, stats } = aggregateProjectCutlists(baseList)
    setParts(mergedParts)
    setIsConsolidated(true)
    setAggregationStats((prev) => ({
      ...(prev || {}),
      ...stats,
    }))
    triggerToast(
      `Consolidated ${stats.totalRawRows} rows into ${stats.totalConsolidatedRows} unique parts (${stats.totalPieces} pcs)`
    )
  }

  const hasMergedRows = parts.some(
    (p) =>
      (Array.isArray(p.mergedItems) && p.mergedItems.length > 1) ||
      (p.consolidated && Array.isArray(p.meshUuids) && p.meshUuids.length > 1) ||
      (Array.isArray(p.source_jobs) && p.source_jobs.length > 1)
  )
  const canUnmerge = Boolean(isConsolidated || hasMergedRows)

  const handleUnmergePanels = () => {
    if (!canUnmerge) return
    const { parts: restoredParts, stats } = unmergeConsolidatedParts(parts)
    setParts(restoredParts)
    setIsConsolidated(false)
    setAggregationStats(null)

    if (
      selectedJobs.length === 1 &&
      projects[selectedJobs[0]]?.partsExtracted
    ) {
      const singleJobId = selectedJobs[0]
      setProjects((prev) => {
        const existing = prev[singleJobId]
        if (!existing) return prev
        return {
          ...prev,
          [singleJobId]: {
            ...existing,
            parts: restoredParts,
          },
        }
      })
    }

    if (selectedId != null && !restoredParts.some((p) => p.id === selectedId)) {
      setSelectedId(null)
    }

    triggerToast(
      stats.unmergedGroupCount > 0
        ? `Unmerged ${stats.unmergedGroupCount} ${
            stats.unmergedGroupCount === 1 ? 'group' : 'groups'
          } into ${stats.restoredRowCount} individual rows (${stats.totalPieces} pcs)`
        : `Exited consolidated view — ${stats.restoredRowCount} individual rows`
    )
  }

  const handleSortForRipCuts = () => {
    const baseList =
      parts.length > 0 ? parts : getRawSelectedParts(selectedJobs, projects)
    const { parts: sortedParts, fenceSetupsCount } = sortPartsForRipCuts(baseList)
    setParts(sortedParts)
    setIsRipSorted(true)
    setAggregationStats((prev) => ({
      ...(prev || {}),
      fenceSetupsCount,
    }))
    triggerToast(
      `Sorted for Table Saw Rip Cuts (W ↓ then L ↓) — ${fenceSetupsCount} fence setups`
    )
  }

  // ==========================================================================
  // MODULE 2 HANDLERS: DUAL UPLOAD & OCR REVIEW MODAL
  // ==========================================================================
  const triggerOcrIntake = async (fileObj = null, customLabel = null) => {
    // Sample button mode (`!fileObj`)
    if (!fileObj) {
      const name = customLabel || 'galvez_shop_sheet_scan.jpg'
      setOcrFileName(name)
      setUploadedFile(name)
      setOcrError(null)
      setOcrPreviewUrl(null)
      setOcrData({
        parts: DEFAULT_OCR_EXTRACTED_ROWS,
        imageUrl: null,
        isSample: true,
      })
      setIsOcrModalOpen(true)
      triggerToast('Opened sample OCR review modal — low-confidence cells highlighted')
      return
    }

    // Real uploaded image mode (`fileObj` is a File)
    setUploadedFile(fileObj.name)
    setOcrFileName(fileObj.name)
    setOcrError(null)

    const objectUrl = URL.createObjectURL(fileObj)
    setOcrPreviewUrl((prevUrl) => {
      if (prevUrl && prevUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(prevUrl)
        } catch {
          // ignore revoke error
        }
      }
      return objectUrl
    })

    setIsOcrLoading(true)
    triggerToast(
      `Scanning ${fileObj.name}... First scan after inactivity can take up to a minute while the cloud server wakes up.`
    )

    try {
      const res = await uploadOcrImageApi(fileObj)
      const extractedParts = Array.isArray(res?.parts) ? res.parts : []
      setOcrData({
        ...res,
        parts: extractedParts,
        imageUrl: res?.imageUrl || objectUrl,
      })
      setIsOcrModalOpen(true)

      if (extractedParts.length > 0) {
        triggerToast(
          `OCR complete (${res?.engine || 'vision'}) — ${extractedParts.length} rows detected (${res?.flagged_cells ?? 0} low-confidence cells)`
        )
      } else {
        triggerToast(
          res?.warning ||
            'OCR read the image but found 0 cutlist rows — you can add rows manually in the review modal.'
        )
      }
    } catch (err) {
      const msg = err?.message || 'Unknown OCR error'
      setOcrError(msg)
      triggerToast(`OCR failed: ${msg}`)
    } finally {
      setIsOcrLoading(false)
    }
  }

  // Parse uploaded CSV cutlist file into structured sections & validated parts
  // Supports RFC-4180 quoted CSVs, UTF-8 BOM, Rome Cabinets Excel shop templates
  // (single-project and multi-project), and standard flat CSV cutlists.
  const parseCsvCutlistText = (csvText) => {
    const parseCsvRows = (rawText) => {
      const text = String(rawText || '').replace(/^\uFEFF/, '')
      const rows = []
      let currentRow = []
      let currentField = ''
      let inQuotes = false

      for (let i = 0; i < text.length; i++) {
        const ch = text[i]
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') {
              currentField += '"'
              i += 1
            } else {
              inQuotes = false
            }
          } else {
            currentField += ch
          }
        } else if (ch === '"' && currentField.trim() === '') {
          currentField = ''
          inQuotes = true
        } else if (ch === ',') {
          currentRow.push(currentField.trim())
          currentField = ''
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i += 1
          currentRow.push(currentField.trim())
          if (currentRow.some((cell) => cell !== '')) {
            rows.push(currentRow)
          }
          currentRow = []
          currentField = ''
        } else if (ch === '\n') {
          currentRow.push(currentField.trim())
          if (currentRow.some((cell) => cell !== '')) {
            rows.push(currentRow)
          }
          currentRow = []
          currentField = ''
        } else {
          currentField += ch
        }
      }

      if (currentField !== '' || currentRow.length > 0) {
        currentRow.push(currentField.trim())
        if (currentRow.some((cell) => cell !== '')) {
          rows.push(currentRow)
        }
      }

      return rows
    }

    const UNIT_MULTIPLIERS = {
      mm: 1,
      cm: 10,
      m: 1000,
      in: 25.4,
      ft: 304.8,
    }

    const HEADER_ALIASES = {
      part: new Set([
        'designation',
        'part',
        'part_name',
        'part name',
        'description',
        'name',
        'item',
      ]),
      qty: new Set(['quantity', 'qty', 'count', 'pcs', 'pieces']),
      l: new Set(['length', 'l', 'len']),
      w: new Set(['width', 'w', 'wid']),
      h: new Set(['thickness', 'thk', 'thick', 'h', 'height']),
      corner: new Set([
        'edgeband',
        'edge band',
        'edge',
        'corner',
        'corner_cut',
        'corner cut',
      ]),
      groove: new Set(['groove', 'groove 18-6-9']),
      material: new Set(['material', 'mat', 'board', 'sheet']),
      project_id: new Set(['project_id', 'project', 'job']),
    }

    const detectHeaderRow = (cells) => {
      const cols = {}
      const unitMults = { l: 1, w: 1, h: 1 }

      cells.forEach((rawCell, idx) => {
        if (!rawCell) return
        const collapsed = rawCell.toLowerCase().replace(/\s+/g, ' ').trim()
        if (!collapsed) return

        const unitMatch = collapsed.match(/\s*\((mm|cm|in|m|ft)\)\s*$/i)
        const mult = unitMatch
          ? UNIT_MULTIPLIERS[unitMatch[1].toLowerCase()] ?? 1
          : 1
        const normalized = collapsed
          .replace(/\s*\((mm|cm|in|m|ft)\)\s*$/i, '')
          .trim()

        if (!normalized) return

        if (cols.part === undefined && HEADER_ALIASES.part.has(normalized)) {
          cols.part = idx
        } else if (cols.qty === undefined && HEADER_ALIASES.qty.has(normalized)) {
          cols.qty = idx
        } else if (cols.l === undefined && HEADER_ALIASES.l.has(normalized)) {
          cols.l = idx
          unitMults.l = mult
        } else if (cols.w === undefined && HEADER_ALIASES.w.has(normalized)) {
          cols.w = idx
          unitMults.w = mult
        } else if (cols.h === undefined && HEADER_ALIASES.h.has(normalized)) {
          cols.h = idx
          unitMults.h = mult
        } else if (cols.corner === undefined && HEADER_ALIASES.corner.has(normalized)) {
          cols.corner = idx
        } else if (
          cols.groove === undefined &&
          (HEADER_ALIASES.groove.has(normalized) || /^groove\b/i.test(normalized))
        ) {
          cols.groove = idx
        } else if (
          cols.material === undefined &&
          HEADER_ALIASES.material.has(normalized)
        ) {
          cols.material = idx
        } else if (
          cols.project_id === undefined &&
          HEADER_ALIASES.project_id.has(normalized)
        ) {
          cols.project_id = idx
        }
      })

      if (cols.part !== undefined && cols.l !== undefined && cols.w !== undefined) {
        return { cols, unitMults }
      }
      return null
    }

    const parseCsvNumber = (val) => {
      if (val === null || val === undefined) return NaN
      const cleaned = String(val).replace(/[^0-9.-]/g, '')
      if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') {
        return NaN
      }
      const num = parseFloat(cleaned)
      return Number.isFinite(num) ? num : NaN
    }

    const toMm = (num, mult) => {
      if (mult === 1) return num
      return Math.round(num * mult * 10) / 10
    }

    const rows = parseCsvRows(csvText)
    if (rows.length < 2) {
      return { sections: [], allParts: [] }
    }

    const sections = []
    let currentSection = null
    let activeHeader = null
    let pendingTitle = ''

    const resolveSectionForHeader = (titleText) => {
      const cleanTitle = String(titleText || '').trim()
      if (cleanTitle) {
        const existing = sections.find(
          (sec) => sec.title && sec.title.toLowerCase() === cleanTitle.toLowerCase()
        )
        if (existing) {
          return existing
        }
        const created = { title: cleanTitle, parts: [] }
        sections.push(created)
        return created
      }
      if (currentSection) {
        return currentSection
      }
      const created = { title: '', parts: [] }
      sections.push(created)
      return created
    }

    for (const row of rows) {
      const headerMatch = detectHeaderRow(row)
      if (headerMatch) {
        activeHeader = headerMatch
        currentSection = resolveSectionForHeader(pendingTitle)
        pendingTitle = ''
        continue
      }

      const nonEmptyCells = row.filter((c) => c !== '')
      if (nonEmptyCells.length === 0) continue

      // Ignore footer/instruction rows (e.g. "FOLLOW GRAIN ALONG (L) LENGTH...")
      if (/^follow\s+grain\b/i.test(nonEmptyCells[0])) {
        continue
      }

      let parsedAsDataRow = false
      if (activeHeader && currentSection) {
        const { cols, unitMults } = activeHeader
        const partName = (row[cols.part] ?? '').trim()
        const rawL = row[cols.l] ?? ''
        const rawW = row[cols.w] ?? ''
        const lNum = parseCsvNumber(rawL)
        const wNum = parseCsvNumber(rawW)

        if (partName && lNum > 0 && wNum > 0) {
          parsedAsDataRow = true
          const rawMaterial =
            cols.material !== undefined ? (row[cols.material] ?? '').trim() : ''

          // Resolve thickness: explicit column takes priority (reject invalid <= 0);
          // otherwise extract from material string (e.g. "36mm 2F highgloss white")
          let hVal = null
          let hasInvalidExplicitH = false
          if (cols.h !== undefined) {
            const rawH = (row[cols.h] ?? '').trim()
            if (rawH !== '') {
              const hNum = parseCsvNumber(rawH)
              if (hNum > 0) {
                hVal = toMm(hNum, unitMults.h)
              } else {
                hasInvalidExplicitH = true
              }
            }
          }

          if (!hasInvalidExplicitH) {
            if (hVal === null) {
              const matThkMatch = rawMaterial.match(/(?:^|\b)(\d+(?:\.\d+)?)\s*mm\b/i)
              const extractedThk = matThkMatch ? parseFloat(matThkMatch[1]) : NaN
              hVal = Number.isFinite(extractedThk) && extractedThk > 0 ? extractedThk : 18
            }

            const rawQty = cols.qty !== undefined ? (row[cols.qty] ?? '').trim() : ''
            const parsedQty = parseCsvNumber(rawQty)
            const qty =
              Number.isFinite(parsedQty) && parsedQty > 0
                ? Math.max(1, Math.round(parsedQty))
                : 1

            const rawCorner =
              cols.corner !== undefined ? (row[cols.corner] ?? '').trim() : ''
            const corner =
              !rawCorner || rawCorner === '-' || rawCorner.toLowerCase() === 'none'
                ? 'None'
                : rawCorner

            const rawGroove =
              cols.groove !== undefined ? (row[cols.groove] ?? '').trim() : ''
            const groove = rawGroove || '-'

            const material = rawMaterial || '18mm Marine Plywood'
            const projectIdCell =
              cols.project_id !== undefined ? (row[cols.project_id] ?? '').trim() : ''

            const lMm = toMm(lNum, unitMults.l)
            const wMm = toMm(wNum, unitMults.w)

            currentSection.parts.push({
              part: partName,
              part_name: partName,
              panelRole: partName,
              qty,
              quantity: qty,
              l: lMm,
              length: lMm,
              w: wMm,
              width: wMm,
              h: hVal,
              thickness: hVal,
              corner,
              corner_cut: corner,
              edgeband: corner,
              groove,
              material,
              source: 'CSV',
              ...(projectIdCell ? { project_id: projectIdCell } : {}),
            })
            pendingTitle = ''
          }
        }
      }

      if (!parsedAsDataRow) {
        // Track most recent non-empty banner row immediately preceding a Header Row
        const firstText = nonEmptyCells[0]
        const isPureNumericOrDash = /^[\d.,\-\s]+$/.test(firstText)
        if (nonEmptyCells.length === 1 && !isPureNumericOrDash) {
          pendingTitle = firstText
        } else if (
          nonEmptyCells.length === 2 &&
          row[0] === '' &&
          !isPureNumericOrDash
        ) {
          pendingTitle = nonEmptyCells.join(', ')
        }
      }
    }

    const nonEmptySections = sections.filter((sec) => sec.parts.length > 0)
    const allParts = nonEmptySections.flatMap((sec) => sec.parts)
    return { sections: nonEmptySections, allParts }
  }

  // Create a dedicated project for the uploaded 3D file (.dae / .obj / .csv) with its own `modelFile` and `modelUrl`
  const registerCadUploadProject = (file) => {
    if (!file) return
    if (lastUploadedRef.current === file) return
    lastUploadedRef.current = file

    const baseName =
      file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'CAD Model'
    const ext = file.name.split('.').pop()?.toLowerCase() || ''

    // Dedicated CSV cutting list import flow (reads & validates before creating any project)
    if (ext === 'csv') {
      const reader = new FileReader()
      reader.onerror = () => {
        lastUploadedRef.current = null
        triggerToast(`Failed to read CSV file "${file.name}"`)
      }
      reader.onload = (ev) => {
        const text = ev.target?.result
        if (typeof text !== 'string') {
          lastUploadedRef.current = null
          triggerToast(`No valid cutting list rows detected in "${file.name}"`)
          return
        }

        const { sections, allParts } = parseCsvCutlistText(text)
        if (sections.length === 0 || allParts.length === 0) {
          lastUploadedRef.current = null
          triggerToast(
            `No valid cutting list rows detected in "${file.name}" — check column headers and numeric L/W values`
          )
          return
        }

        const baseTs = Date.now()
        let globalPartCounter = 0
        const createdProjectsMap = {}
        const createdJobIds = []
        const combinedParts = []
        let singleResolvedTitle = ''

        sections.forEach((section, sIdx) => {
          const nextNum = allocateNextJobNumber(projects)
          const jobId = `Job #${nextNum}`
          const resolvedTitle =
            section.title?.trim() ||
            (sections.length === 1 ? baseName : `${baseName} #${sIdx + 1}`)
          if (sIdx === 0) singleResolvedTitle = resolvedTitle

          const startsWithJob = resolvedTitle.toLowerCase().startsWith('job')
          const shortLabel = startsWithJob
            ? resolvedTitle
            : `Job ${nextNum} (${resolvedTitle})`
          const fullName = startsWithJob
            ? resolvedTitle
            : `${jobId}: ${resolvedTitle}`

          const taggedParts = section.parts.map((p, idx) => {
            const uniqueId = baseTs + globalPartCounter
            globalPartCounter += 1
            return {
              ...p,
              id: uniqueId,
              panelIndex: idx,
              num: `#${idx + 1}`,
              source_jobs: [jobId],
            }
          })

          createdProjectsMap[jobId] = {
            id: jobId,
            shortLabel,
            fullName,
            client: file.name,
            sourceType: 'csv',
            has3dModel: false,
            presetType: null,
            modelFile: null,
            modelUrl: null,
            partsExtracted: true,
            parts: taggedParts,
          }
          createdJobIds.push(jobId)
          combinedParts.push(...taggedParts)
        })

        setProjects((prev) => ({
          ...prev,
          ...createdProjectsMap,
        }))
        setActiveProjectId(createdJobIds[0])
        setSelectedJobs(createdJobIds)
        setParts(combinedParts)
        setSelectedId(combinedParts[0]?.id ?? null)
        setIsConsolidated(false)
        setIsRipSorted(false)
        setAggregationStats(null)
        setIsDesignExpanded(false)
        setUploadedFile(file.name)
        if (isMobile) {
          setMobileTab('cutlist')
        }

        if (createdJobIds.length === 1) {
          const totalPcs = combinedParts.reduce(
            (sum, p) => sum + (Number(p.qty) || 1),
            0
          )
          triggerToast(
            `Imported "${singleResolvedTitle}" — ${combinedParts.length} ${
              combinedParts.length === 1 ? 'row' : 'rows'
            } (${totalPcs} pcs)`
          )
        } else {
          triggerToast(
            `Imported ${createdJobIds.length} projects (${combinedParts.length} rows) from "${file.name}"`
          )
        }
      }
      reader.readAsText(file, 'UTF-8')
      return
    }

    const is3dMesh = ['dae', 'obj'].includes(ext)

    const nextNum = allocateNextJobNumber(projects)
    const jobId = `Job #${nextNum}`
    const shortLabel = `Job ${nextNum} (${baseName})`

    const objectUrl = is3dMesh ? URL.createObjectURL(file) : null

    const initialPartRole = disambiguateCutlistPartName(`${baseName} Panel`, 0)
    const defaultFallbackParts = [
      {
        id: Date.now() + 1,
        panelIndex: 0,
        num: '#1',
        part: initialPartRole,
        panelRole: initialPartRole,
        qty: 1,
        l: 750,
        w: 500,
        h: 18,
        corner: 'Edge 1x',
        material: '18mm Marine Plywood',
        source_jobs: [jobId],
      },
    ]

    const newProjectObj = {
      id: jobId,
      shortLabel,
      fullName: `${jobId}: ${baseName}`,
      client: file.name,
      sourceType: 'cad',
      presetType: 'kitchen',
      modelFile: is3dMesh ? file : null,
      modelUrl: objectUrl,
      partsExtracted: false,
      parts: defaultFallbackParts,
    }

    setProjects((prev) => ({
      ...prev,
      [jobId]: newProjectObj,
    }))
    // Select the newly uploaded project so the 3D viewport and table focus on it immediately
    setActiveProjectId(jobId)
    setSelectedJobs([jobId])
    setParts(defaultFallbackParts)
    setSelectedId(defaultFallbackParts[0].id)
    setIsConsolidated(false)
    setIsRipSorted(false)

    setUploadedFile(file.name)
    if (isMobile) {
      setMobileTab('cutlist')
    }
    triggerToast(`Created & selected ${shortLabel} from "${file.name}"`)

    // Snapshot 3D mesh bytes into an in-memory Blob URL so switching back to this
    // project later never fails even if the original disk file is moved or removed.
    if (is3dMesh && typeof file.arrayBuffer === 'function') {
      file
        .arrayBuffer()
        .then((buf) => {
          const memBlob = new Blob([buf], { type: file.type || 'text/plain' })
          const memUrl = URL.createObjectURL(memBlob)
          setProjects((prev) => {
            const existing = prev[jobId]
            if (!existing) return prev
            return {
              ...prev,
              [jobId]: {
                ...existing,
                modelUrl: memUrl,
              },
            }
          })
          if (objectUrl) {
            try {
              URL.revokeObjectURL(objectUrl)
            } catch {
              // ignore revoke error
            }
          }
        })
        .catch(() => {
          // keep original objectUrl fallback
        })
    }
  }

  const handleModelPartsExtracted = (extractedParts, _label = '') => {
    if (!Array.isArray(extractedParts) || extractedParts.length === 0) return
    const targetJobId = activeProjectId || selectedJobs[selectedJobs.length - 1]
    if (!targetJobId || !projects[targetJobId]) return
    if (projects[targetJobId]?.partsExtracted) {
      // Switching back to an already-imported 3D project: deterministic meshUuid keys keep
      // 3D selection & multi-project cutlist state synchronized without clobbering active rows.
      return
    }
    const tagged = extractedParts.map((p, idx) => {
      const cleanRole =
        p.panelRole && isAmbiguousCadName(p.part)
          ? p.panelRole
          : disambiguateCutlistPartName(p.part, idx)
      return {
        ...p,
        isOrnament: Boolean(p.isOrnament),
        autoAdjusted: Boolean(p.autoAdjusted),
        adjustmentNote: p.adjustmentNote || '',
        originalDimsMm: p.originalDimsMm || null,
        totalTrimMm: p.totalTrimMm || 0,
        meshUuids: Array.isArray(p.meshUuids)
          ? p.meshUuids
          : p.meshUuid
          ? [p.meshUuid]
          : [],
        panelIndex: typeof p.panelIndex === 'number' ? p.panelIndex : idx,
        panelIndices: Array.isArray(p.panelIndices)
          ? p.panelIndices
          : [typeof p.panelIndex === 'number' ? p.panelIndex : idx],
        num: `#${idx + 1}`,
        part: cleanRole,
        panelRole: p.panelRole || cleanRole,
        source_jobs: [targetJobId],
      }
    })

    // Dynamically consolidate identical & near-identical panels and ornaments
    const { parts: consolidatedParts, stats } = aggregateProjectCutlists(tagged, {
      requireStrictCorner: true,
      matchRoleFamily: true,
    })

    setProjects((prev) => {
      const existingJob = prev[targetJobId]
      if (!existingJob) return prev
      return {
        ...prev,
        [targetJobId]: {
          ...existingJob,
          partsExtracted: true,
          parts: consolidatedParts,
        },
      }
    })
    setParts(consolidatedParts)
    setIsConsolidated(stats.duplicateRowsEliminated > 0)
    setAggregationStats(stats)
    setSelectedId(consolidatedParts[0]?.id || null)

    const adjustedRows = consolidatedParts.filter((p) => p.autoAdjusted)
    if (adjustedRows.length > 0) {
      const adjustedPieces = adjustedRows.reduce((sum, p) => sum + (Number(p.qty) || 1), 0)
      triggerToast(
        `Auto-adjusted ${adjustedPieces} intersecting ${adjustedPieces === 1 ? 'panel' : 'panels'} to clear 3D overlaps`
      )
    }
  }

  const handleModelUpload = (file) => {
    if (!file) return
    registerCadUploadProject(file)
  }

  const handleFileReceive = (file) => {
    if (!file) return
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    const isImage =
      ['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(ext) ||
      (file.type && file.type.startsWith('image/'))

    if (uploadMode === 'ocr' || isImage) {
      setUploadMode('ocr')
      triggerOcrIntake(file)
      return
    }

    registerCadUploadProject(file)
  }

  const handleDrop = (e) => {
    e.preventDefault()
    setIsDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileReceive(e.dataTransfer.files[0])
    }
  }

  const handleCommitOcrParts = (verifiedOcrRows, customProjectName = '') => {
    const safeRows = Array.isArray(verifiedOcrRows) ? verifiedOcrRows : []
    if (safeRows.length === 0) return

    const nextNum = allocateNextJobNumber(projects)
    const jobId = `Job #${nextNum}`
    const cleanedFileName = String(ocrFileName || '')
      .replace(/\.[^/.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim()
    const resolvedTitle = (
      String(customProjectName || '').trim() ||
      String(ocrData?.project_title || '').trim() ||
      cleanedFileName ||
      `OCR Scan ${nextNum}`
    ).trim()
    const shortLabel = `Job ${nextNum} (${resolvedTitle})`
    const fullName = `${jobId}: ${resolvedTitle}`

    const baseTs = Date.now()
    const taggedParts = safeRows.map((row, idx) => {
      const partName = String(row.part_name || row.part || `Panel #${idx + 1}`).trim()
      const qtyVal = Number(row.qty ?? row.quantity) || 1
      const lVal = Number(row.l ?? row.length) || 0
      const wVal = Number(row.w ?? row.width) || 0
      const hVal = Number(row.h ?? row.thickness) || 18
      return {
        ...row,
        id: baseTs + idx,
        num: `#${idx + 1}`,
        part: partName,
        part_name: partName,
        qty: qtyVal,
        quantity: qtyVal,
        l: lVal,
        length: lVal,
        w: wVal,
        width: wVal,
        h: hVal,
        thickness: hVal,
        corner: row.corner || 'None',
        material: row.material || '18mm Marine Plywood',
        source: 'OCR',
        source_jobs: [jobId],
      }
    })

    const newOcrProject = {
      id: jobId,
      shortLabel,
      fullName,
      client: ocrFileName || 'OCR Cutlist Scan',
      sourceType: 'ocr',
      has3dModel: false,
      presetType: null,
      modelFile: null,
      modelUrl: null,
      ocrImageUrl: ocrPreviewUrl || ocrData?.imageUrl || null,
      parts: taggedParts,
    }

    setProjects((prev) => ({
      ...prev,
      [jobId]: newOcrProject,
    }))
    setActiveProjectId(jobId)
    setSelectedJobs([jobId])
    setParts(taggedParts)
    setSelectedId(taggedParts[0]?.id || null)
    setIsConsolidated(false)
    setIsRipSorted(false)
    setAggregationStats(null)
    setIsDesignExpanded(false)
    setIsOcrModalOpen(false)
    if (isMobile) {
      setMobileTab('cutlist')
    }
    triggerToast(`Created ${shortLabel} with ${taggedParts.length} verified OCR rows`)
  }

  // Shared export context resolver for both Excel (.xlsx) and PDF (.pdf)
  const resolveExportContext = async (orderedParts) => {
    if (selectedJobs.length === 0 || parts.length === 0) {
      triggerToast('Select at least one project before exporting')
      return null
    }

    const exportRows =
      Array.isArray(orderedParts) && orderedParts.length > 0
        ? orderedParts
        : parts

    if (!exportRows || exportRows.length === 0) {
      triggerToast('Select at least one project before exporting')
      return null
    }

    const activeLabel =
      !isConsolidated && selectedJobs.length === 1
        ? projects[selectedJobs[0]]?.fullName ||
          projects[selectedJobs[0]]?.shortLabel ||
          ''
        : ''
    const safeSlug = activeLabel
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_+|_+$/g, '')
    const baseName = safeSlug
      ? `${safeSlug}_Cutting_List`
      : 'Rome_Cabinets_Cutting_List'

    // Determine unique project IDs present in exportRows (preserving selectedJobs order)
    const rowJobIds = new Set()
    exportRows.forEach((row) => {
      const raw = row?.row || row
      const jid =
        (Array.isArray(raw.source_jobs) && raw.source_jobs[0]) ||
        raw.project_id ||
        activeProjectId
      if (jid) rowJobIds.add(jid)
    })
    const orderedJobIds = []
    selectedJobs.forEach((jid) => {
      if (rowJobIds.has(jid) && !orderedJobIds.includes(jid)) {
        orderedJobIds.push(jid)
      }
    })
    rowJobIds.forEach((jid) => {
      if (!orderedJobIds.includes(jid)) orderedJobIds.push(jid)
    })
    if (orderedJobIds.length === 0 && activeProjectId) {
      orderedJobIds.push(activeProjectId)
    }
    const projectsToCapture = orderedJobIds
      .map((jid) => projects[jid])
      .filter((p) => p && p.sourceType !== 'ocr' && p.has3dModel !== false)

    let projectSnapshots = {}
    if (projectsToCapture.length > 0) {
      try {
        projectSnapshots =
          (await wireframeRef.current?.captureViewsForProjects?.(
            projectsToCapture
          )) || {}
      } catch (captureErr) {
        console.warn('3D snapshot capture skipped:', captureErr)
      }
    }

    return { exportRows, baseName, projectSnapshots }
  }

  // Export handlers (`src/utils/exporter.js`)
  const handleExportCsv = async (orderedParts) => {
    try {
      const ctx = await resolveExportContext(orderedParts)
      if (!ctx) return
      const filename = `${ctx.baseName}.xlsx`
      await exportToExcelXlsx(ctx.exportRows, {
        filename,
        unit,
        projects,
        selectedJobs,
        activeProjectId,
        isConsolidated,
        projectSnapshots: ctx.projectSnapshots,
      })
      triggerToast(`Exported print-ready Excel cutting list (${filename})`)
    } catch (err) {
      console.error('Excel export failed:', err)
      triggerToast('Failed to export Excel cutting list (.xlsx)')
    }
  }

  const handleExportPdf = async (orderedParts) => {
    try {
      const ctx = await resolveExportContext(orderedParts)
      if (!ctx) return
      const filename = `${ctx.baseName}.pdf`
      await exportToPDF(ctx.exportRows, {
        filename,
        unit,
        projects,
        selectedJobs,
        activeProjectId,
        isConsolidated,
        projectSnapshots: ctx.projectSnapshots,
      })
      triggerToast(`Exported print-ready PDF cutting list (${filename})`)
    } catch (err) {
      console.error('PDF export failed:', err)
      triggerToast('Failed to export PDF cutting list (.pdf)')
    }
  }

  // Handle Top Navigation Bar clicks
  const handleNavClick = (label) => {
    if (label === 'Home') {
      setShowHomeScreen(true)
    } else if (label === 'Help') {
      setIsHelpOpen(true)
    }
  }

  const handle3dSelectPart = (partId, partRow, rawHitData) => {
    if (partId == null && !partRow && !rawHitData) {
      setSelectedId(null)
      setMobileBlueprintPartId(null)
      return
    }

    if (partRow && partId != null) {
      setSelectedId(partId)
      triggerToast(`Selected ${partRow.num} (${partRow.part}) from 3D model`)
      return
    }

    // If the Cutting List table is currently empty, populate from the active project and select the matching row
    if (parts.length === 0) {
      const targetJobId = activeProjectId || selectedJobs[0]
      if (!targetJobId || !projects[targetJobId]) return
      const loadedRows = getRawSelectedParts([targetJobId], projects)
      if (loadedRows.length > 0) {
        setParts(loadedRows)
        const hitUuid = rawHitData?.meshUuid || rawHitData?.key || null
        const hitRole = String(
          rawHitData?.panelRole || rawHitData?.partName || ''
        ).toLowerCase()
        const hitCat = String(rawHitData?.category || '').toLowerCase()
        const matched =
          (hitUuid &&
            loadedRows.find(
              (r) => Array.isArray(r.meshUuids) && r.meshUuids.includes(hitUuid)
            )) ||
          loadedRows.find((r) => {
            const rp = String(r.part || '').toLowerCase()
            if (rp === hitRole) return true
            if (hitRole.includes('stretcher') && rp.includes('stretcher')) return true
            if (hitRole.includes('divider') && rp.includes('divider')) return true
            if (hitRole.includes('side') && rp.includes('side') && !hitRole.includes('divider')) return true
            if (hitRole.includes('bottom') && (rp.includes('base') || rp.includes('bottom'))) return true
            if (hitRole.includes('shelf') && rp.includes('shelf') && !hitRole.includes('stretcher')) return true
            if (hitRole.includes('top') && rp.includes('top') && !hitRole.includes('stretcher') && !rp.includes('stretcher')) return true
            if (hitRole.includes('door') && (rp.includes('door') || rp.includes('front'))) return true
            if (hitCat && rp.includes(hitCat)) return true
            return false
          }) ||
          loadedRows[0]
        setSelectedId(matched.id)
        triggerToast(`Selected ${matched.num} (${matched.part}) from 3D model`)
      }
    }
  }

  // Cutting list row actions
  const handleRowClick = (id) => {
    const clickedRow = parts.find((p) => p.id === id)
    if (clickedRow?.source_jobs?.[0] && projects[clickedRow.source_jobs[0]]) {
      setActiveProjectId(clickedRow.source_jobs[0])
    }
    setSelectedId((prev) => (prev === id ? null : id))
  }

  const handleSelectPart = (id) => {
    const targetRow = parts.find((p) => p.id === id)
    if (targetRow?.source_jobs?.[0] && projects[targetRow.source_jobs[0]]) {
      setActiveProjectId(targetRow.source_jobs[0])
    }
    setSelectedId(id)
  }

  const handleUpdatePart = (partId, updatedFields) => {
    if (partId == null || !updatedFields) return
    const activeUnitCode = normalizeUnitCode(updatedFields.unit || unit)
    const targetRow = parts.find((p) => p.id === partId)
    if (!targetRow) return

    const cleanPart = String(updatedFields.part ?? targetRow.part ?? '').trim()
    const cleanQty = Math.max(1, Math.round(Number(updatedFields.qty)))
    const lMm = convertUnitToMm(updatedFields.l, activeUnitCode)
    const wMm = convertUnitToMm(updatedFields.w, activeUnitCode)
    const hMm = convertUnitToMm(updatedFields.h, activeUnitCode)

    if (
      !cleanPart ||
      !Number.isInteger(cleanQty) ||
      cleanQty < 1 ||
      !Number.isFinite(lMm) ||
      lMm <= 0 ||
      !Number.isFinite(wMm) ||
      wMm <= 0 ||
      !Number.isFinite(hMm) ||
      hMm <= 0
    ) {
      return
    }

    const cleanCorner = String(updatedFields.corner ?? '').trim() || 'None'
    const cleanMaterial =
      String(updatedFields.material ?? '').trim() ||
      (targetRow.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')

    const applyUpdate = (item) => ({
      ...item,
      part: cleanPart,
      part_name: cleanPart,
      qty: cleanQty,
      quantity: cleanQty,
      l: lMm,
      length: lMm,
      w: wMm,
      width: wMm,
      h: hMm,
      thickness: hMm,
      corner: cleanCorner,
      corner_cut: cleanCorner,
      edgeband: cleanCorner,
      material: cleanMaterial,
      isManuallyEdited: true,
    })

    setParts((prev) =>
      prev.map((item) => (item.id === partId ? applyUpdate(item) : item))
    )

    // Sync non-consolidated single-job edits back into `projects` so job toggling preserves edits
    const isMergedRow =
      Boolean(targetRow.consolidated) ||
      (Array.isArray(targetRow.mergedItems) && targetRow.mergedItems.length > 1)
    if (!isMergedRow) {
      setProjects((prevProjects) => {
        let changed = false
        const nextProjects = { ...prevProjects }
        for (const [jobId, proj] of Object.entries(prevProjects)) {
          if (!Array.isArray(proj?.parts)) continue
          if (proj.parts.some((p) => p.id === partId)) {
            changed = true
            nextProjects[jobId] = {
              ...proj,
              parts: proj.parts.map((p) => (p.id === partId ? applyUpdate(p) : p)),
            }
          }
        }
        return changed ? nextProjects : prevProjects
      })
    }

    setSelectedId(partId)
    triggerToast(`Updated ${targetRow.num || ''} (${cleanPart})`.trim())
  }

  const deleteRow = (e, item) => {
    e.stopPropagation()
    setParts((prev) => prev.filter((p) => p.id !== item.id))
    if (selectedId === item.id) setSelectedId(null)
    if (mobileBlueprintPartId === item.id) setMobileBlueprintPartId(null)
    if (mobileEditPart?.id === item.id) setMobileEditPart(null)
    setCutPartIds((prev) => {
      if (!prev[item.id]) return prev
      const next = { ...prev }
      delete next[item.id]
      return next
    })
    triggerToast(`Removed ${item.num} ${item.part}`)
  }

  // Mobile shop-floor helpers ("Mark as Cut", Tap-to-Inspect drawer, Open in 3D)
  const handleToggleCutPart = (partId) => {
    setCutPartIds((prev) => {
      const next = { ...prev }
      if (next[partId]) {
        delete next[partId]
      } else {
        next[partId] = true
      }
      return next
    })
  }

  const handleResetCutProgress = () => {
    setCutPartIds({})
    triggerToast('Reset all cut checkmarks')
  }

  const handleMobileInspectPart = (partId) => {
    handleSelectPart(partId)
    setMobileBlueprintPartId(partId)
  }

  const handleMobileOpenIn3D = (part) => {
    if (part?.id != null) {
      handleSelectPart(part.id)
    }
    setMobileBlueprintPartId(null)
    setMobileTab('inspect')
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
    setTimeout(() => {
      setZoom(1)
      setFocusTrigger((c) => c + 1)
    }, 120)
  }

  const handleAddPart = () => {
    const nextNum =
      parts.length > 0
        ? Math.max(...parts.map((p) => parseInt(p.num.replace('#', ''), 10) || 0)) + 1
        : 1
    const newPart = {
      id: Date.now(),
      num: `#${nextNum}`,
      part: 'Side Panel',
      qty: 1,
      l: 750,
      w: 500,
      h: 18,
      corner: 'Edge 1x',
      material: '18mm Marine Plywood',
      source_jobs: [activeProjectId || selectedJobs[0] || 'Job #1'],
    }
    setParts((prev) => [...prev, newPart])
    setSelectedId(newPart.id)
    triggerToast(`Added ${newPart.num} (${newPart.part})`)
  }

  const selectedPartIndex = parts.findIndex((p) => p.id === selectedId)
  const selectedPartObj = selectedPartIndex >= 0 ? parts[selectedPartIndex] : null
  const mobileBlueprintPart =
    mobileBlueprintPartId != null
      ? parts.find((p) => p.id === mobileBlueprintPartId) || null
      : null
  const totalPiecesCount = parts.reduce((acc, p) => acc + (Number(p.qty) || 1), 0)

  // Resolve the currently active project for per-project 3D viewport synchronization
  const activeProject =
    (activeProjectId && projects[activeProjectId]) ||
    (selectedJobs.length > 0 ? projects[selectedJobs[selectedJobs.length - 1]] : null) ||
    null
  const hasActiveProject = Boolean(activeProject)
  const isOcrActiveProject = Boolean(
    activeProject && (activeProject.sourceType === 'ocr' || activeProject.has3dModel === false)
  )
  const isCsvActiveProject = Boolean(
    activeProject && activeProject.sourceType === 'csv'
  )
  const isFullscreen3d = isDesignExpanded && hasActiveProject && !isOcrActiveProject
  const needsBackground3dExtraction =
    isMobile &&
    mobileTab !== 'inspect' &&
    hasActiveProject &&
    !isOcrActiveProject &&
    Boolean(activeProject?.modelUrl || activeProject?.modelFile) &&
    activeProject?.partsExtracted === false

  // Close mobile drawers if switching back to desktop breakpoint
  useEffect(() => {
    if (!isMobile) {
      setMobileBlueprintPartId(null)
      setMobileEditPart(null)
    }
  }, [isMobile])

  return (
    <div className="min-h-screen bg-[#F3F4F6] dark:bg-[#0B0D11] text-zinc-900 dark:text-zinc-100 flex flex-col select-none transition-colors">
      {/* ============================================================
          INTERACTIVE CARPENTER SPLASH / HOME SCREEN (`SplashScreen.jsx`)
         ============================================================ */}
      {showHomeScreen && (
        <SplashScreen
          onEnterWorkshop={() => setShowHomeScreen(false)}
          logoPath={LOGO_IMAGE_PATH}
          preferCustomLogo={PREFER_CUSTOM_LOGO_PNG}
          partsCount={parts.length}
        />
      )}

      {/* ============================================================
          SINGLE-TIER INDUSTRIAL TOP BAR (`Header.jsx`)
         ============================================================ */}
      <Header
        theme={theme}
        onToggleTheme={handleToggleTheme}
        toastMessage={toastMessage}
        onNavClick={handleNavClick}
        onOpenSplash={() => setShowHomeScreen(true)}
        onOpenHelp={() => setIsHelpOpen(true)}
      />

      {/* ============================================================
          ADAPTIVE LAYOUT:
          - Mobile & Tablet (< 1024px): 3-Tab Shop-Floor Shell + Bottom Nav
          - Desktop (>= 1024px): Unchanged 3-Column Workstation
         ============================================================ */}
      {isMobile ? (
        <>
          <div className="w-full flex-1 flex flex-col pb-[calc(60px+env(safe-area-inset-bottom))] min-w-0">
            {/* TAB 1: JOBS & UPLOAD (Active by default — equal-height stacked widgets filling viewport) */}
            {mobileTab === 'jobs' && (
              <div className="p-3 flex-1 flex flex-col gap-3 max-w-2xl w-full mx-auto min-h-[calc(100dvh-108px)]">
                <div className="flex-1 flex flex-col min-h-0">
                  <UploadCard
                    uploadMode={uploadMode}
                    onSetUploadMode={setUploadMode}
                    isDragging={isDragging}
                    onSetIsDragging={setIsDragging}
                    uploadedFile={uploadedFile}
                    cadInputRef={cadInputRef}
                    ocrInputRef={ocrInputRef}
                    onFileReceive={handleFileReceive}
                    onModelUpload={handleModelUpload}
                    onDrop={handleDrop}
                    onTriggerSampleOcr={() =>
                      triggerOcrIntake(null, 'galvez_shop_sheet_scan.jpg')
                    }
                    isOcrLoading={isOcrLoading}
                    ocrError={ocrError}
                  />
                </div>

                <div className="flex-1 flex flex-col min-h-0">
                  <ProjectSidebar
                    projects={projects}
                    selectedJobs={selectedJobs}
                    activeProjectId={activeProjectId}
                    onToggleJob={handleToggleJob}
                    onDeleteProject={handleDeleteProject}
                    onRestorePresets={handleRestorePresets}
                    isConsolidated={isConsolidated}
                    canUnmerge={canUnmerge}
                    aggregationStats={aggregationStats}
                    onConsolidateJobs={handleConsolidateJobs}
                    onUnmergePanels={handleUnmergePanels}
                  />
                </div>
              </div>
            )}

            {/* TAB 2: CUT LIST (Card-Based + Mark as Cut) */}
            {mobileTab === 'cutlist' && (
              <div className="flex-1 flex flex-col min-w-0 max-w-3xl w-full mx-auto">
                <CuttingListTable
                  isMobile
                  parts={parts}
                  totalPiecesCount={totalPiecesCount}
                  activeProjectLabel={activeProject?.shortLabel || activeProject?.id}
                  selectedJobsCount={selectedJobs.length}
                  isConsolidated={isConsolidated}
                  isRipSorted={isRipSorted}
                  unit={unit}
                  onSetUnit={setUnit}
                  selectedId={selectedId}
                  formatDim={formatDim}
                  onRowClick={handleRowClick}
                  onSelectPart={handleSelectPart}
                  onUpdatePart={handleUpdatePart}
                  onDeletePart={deleteRow}
                  onExportCsv={handleExportCsv}
                  onExportPdf={handleExportPdf}
                  cutPartIds={cutPartIds}
                  onToggleCutPart={handleToggleCutPart}
                  onResetCutProgress={handleResetCutProgress}
                  onMobileInspectPart={handleMobileInspectPart}
                  onMobileEditPart={(row) => {
                    handleSelectPart(row.id)
                    setMobileEditPart(row)
                  }}
                  onGoToJobs={() => setMobileTab('jobs')}
                />
              </div>
            )}

            {/* TAB 3: INSPECT (Vertically Stacked 3D Preview + 2D Blueprint Widgets) */}
            {mobileTab === 'inspect' && (
              <div className="px-3 pt-2.5 pb-4 flex-1 flex flex-col gap-3 max-w-3xl w-full mx-auto min-w-0">
                {/* Pinned Compact Part Selector + Unit + Yellow Pencil Edit Bar */}
                <div className="sticky top-0 z-20 -mx-3 px-3 pt-0.5 pb-1.5 bg-[#F3F4F6]/95 dark:bg-[#0B0D11]/95 backdrop-blur-xs">
                  <div className="flex items-center gap-2 bg-white dark:bg-[#14171F] rounded-xl border border-zinc-200 dark:border-zinc-800 px-2.5 py-2 shadow-xs">
                    <select
                      aria-label="Inspect selected part"
                      disabled={parts.length === 0}
                      value={parts.length > 0 ? selectedId ?? '' : ''}
                      onChange={(e) => {
                        const raw = e.target.value
                        if (!raw) {
                          setSelectedId(null)
                          return
                        }
                        const matched = parts.find((p) => String(p.id) === raw)
                        if (matched) handleSelectPart(matched.id)
                      }}
                      className="flex-1 min-w-0 text-xs font-bold bg-zinc-100 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 border border-zinc-300 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 min-h-[36px] focus:outline-none focus:border-[#FACC15] disabled:opacity-55 disabled:cursor-not-allowed"
                    >
                      {parts.length === 0 ? (
                        <option value="">No parts loaded</option>
                      ) : (
                        <>
                          <option value="">
                            All Cabinet Panels ({activeProject?.shortLabel || activeProject?.id || 'Active Job'})
                          </option>
                          {parts.map((p) => (
                            <option key={p.id} value={String(p.id)}>
                              {p.num} {p.part} ({formatDim(p.l)}×{formatDim(p.w)} {normalizeUnitCode(unit)})
                            </option>
                          ))}
                        </>
                      )}
                    </select>

                    <select
                      aria-label="Inspect measurement unit"
                      value={normalizeUnitCode(unit)}
                      onChange={(e) => setUnit(e.target.value)}
                      className="px-2 py-1.5 min-h-[36px] text-xs font-mono font-extrabold text-zinc-900 dark:text-[#FACC15] bg-zinc-100 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 rounded-lg focus:outline-none focus:border-[#EAB308] shrink-0"
                    >
                      {MEASUREMENT_UNITS.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.value}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={!selectedPartObj || parts.length === 0}
                      onClick={() => {
                        if (selectedPartObj) setMobileEditPart(selectedPartObj)
                      }}
                      title={selectedPartObj ? 'Edit selected part' : 'Select a part to edit'}
                      aria-label="Edit selected part"
                      className={`min-w-[36px] min-h-[36px] rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        selectedPartObj && parts.length > 0
                          ? 'bg-[#FACC15] text-zinc-950 hover:bg-[#EAB308] active:bg-[#CA8A04] border-[#EAB308] cursor-pointer'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 border-zinc-200 dark:border-zinc-700 opacity-60 cursor-not-allowed'
                      }`}
                    >
                      <Pencil className="w-3.5 h-3.5 stroke-[2.4]" />
                    </button>
                  </div>
                </div>

                {/* Stacked 3D Preview + 2D Part Blueprint */}
                <div className="flex flex-col gap-3 pb-4 min-w-0">
                  {/* TOP WIDGET: 3D Preview Card (or Slim OCR Notice Banner when OCR project) */}
                  {isOcrActiveProject ? (
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14171F] px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-2xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-6 h-6 rounded-md bg-[#111827] dark:bg-zinc-800 flex items-center justify-center shrink-0">
                          <FileText className="w-3.5 h-3.5 text-[#FACC15] stroke-[2.2]" />
                        </div>
                        <span className="text-xs font-extrabold text-zinc-800 dark:text-zinc-200 truncate">
                          {isCsvActiveProject
                            ? 'CSV Cutting List Project — 2D Blueprint Only (No 3D Mesh)'
                            : 'OCR Scan Project — 2D Blueprint Only (No 3D Mesh)'}
                        </span>
                      </div>
                      {activeProject?.client && (
                        <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 font-mono text-[10px] font-bold text-zinc-600 dark:text-[#FACC15] truncate max-w-[140px] shrink-0">
                          {activeProject.client}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div
                      className={
                        isFullscreen3d
                          ? 'fixed inset-0 z-[70] h-[100dvh] w-screen rounded-none bg-[#111827] flex flex-col'
                          : 'bg-white dark:bg-[#14171F] rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-sm p-3 flex flex-col transition-colors'
                      }
                    >
                      {/* Slim Card Header Bar (Non-Canvas Touch Scroll Handle + Fullscreen Shortcut) */}
                      <div
                        className={
                          isFullscreen3d
                            ? 'flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#18181B] border-b border-zinc-800 shrink-0'
                            : 'flex items-center justify-between gap-2 mb-2 shrink-0'
                        }
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-6 h-6 rounded-md bg-[#111827] dark:bg-zinc-800 flex items-center justify-center border border-transparent dark:border-zinc-700 shrink-0">
                            <Box className="w-3.5 h-3.5 text-[#FACC15] stroke-[2.2]" />
                          </div>
                          <h2
                            className={`text-[13.5px] font-bold truncate ${
                              isFullscreen3d
                                ? 'text-white'
                                : 'text-zinc-900 dark:text-zinc-100'
                            }`}
                          >
                            {isFullscreen3d
                              ? `3D Preview — ${activeProject?.shortLabel || activeProject?.id}`
                              : '3D Preview'}
                          </h2>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {selectedPartObj ? (
                            <span className="text-[10.5px] font-mono font-extrabold text-zinc-950 bg-[#FACC15] border border-[#EAB308] px-2 py-0.5 rounded-md truncate max-w-[145px]">
                              {selectedPartObj.num} {selectedPartObj.part}
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-semibold text-zinc-500 dark:text-zinc-400 truncate max-w-[140px]">
                              {activeProject
                                ? activeProject.shortLabel || activeProject.id
                                : 'No Project Selected'}
                            </span>
                          )}

                          {hasActiveProject && (
                            <button
                              type="button"
                              onClick={() => setIsDesignExpanded((prev) => !prev)}
                              title={isFullscreen3d ? 'Exit Fullscreen' : 'Fullscreen 3D'}
                              aria-label={isFullscreen3d ? 'Exit Fullscreen 3D Viewer' : 'Open Fullscreen 3D Viewer'}
                              className={
                                isFullscreen3d
                                  ? 'p-1.5 rounded-lg text-zinc-200 hover:bg-[#FACC15] hover:text-zinc-950 transition-colors'
                                  : 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10.5px] font-bold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-[#FACC15] hover:text-zinc-950 border border-zinc-200 dark:border-zinc-700 transition-colors'
                              }
                            >
                              {isFullscreen3d ? (
                                <Minimize2 className="w-4 h-4" />
                              ) : (
                                <>
                                  <Maximize2 className="w-3 h-3" />
                                  <span className="hidden min-[380px]:inline">Fullscreen</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {/* 3D WebGL Viewport Container */}
                      <div
                        className={
                          isFullscreen3d
                            ? 'flex-1 min-h-0 w-full bg-[#111827] relative overflow-hidden touch-none'
                            : 'h-[270px] sm:h-[320px] w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#111827] relative overflow-hidden touch-none'
                        }
                      >
                        <div className="absolute inset-0 w-full h-full">
                          <CabinetWireframe
                            ref={wireframeRef}
                            activeProjectId={activeProjectId}
                            unit={unit}
                            zoom={zoom}
                            rotation={rotation}
                            selectedPart={selectedPartObj}
                            selectedPartIndex={selectedPartIndex}
                            selectedPartName={selectedPartObj?.part || ''}
                            parts={parts}
                            presetType={activeProject?.presetType || 'kitchen'}
                            modelFile={activeProject?.modelFile || null}
                            modelUrl={activeProject?.modelUrl || null}
                            focusTrigger={focusTrigger}
                            resetTrigger={resetTrigger}
                            isExploded={isExploded}
                            isExpanded={isFullscreen3d}
                            onToggleExplode={(nextState) => {
                              setIsExploded(nextState)
                              const code = normalizeUnitCode(unit)
                              triggerToast(
                                nextState
                                  ? `Exploded 3D cabinet assembly (${formatDim(120)} ${code} displacement)`
                                  : 'Restored assembled 3D cabinet view'
                              )
                            }}
                            onFocusCamera={() => {
                              setZoom(1)
                              setFocusTrigger((c) => c + 1)
                              triggerToast(
                                selectedPartObj
                                  ? `Focused 3D camera on ${selectedPartObj.num} ${selectedPartObj.part}`
                                  : 'Focused 3D camera on cabinet'
                              )
                            }}
                            onResetCamera={() => {
                              setZoom(1)
                              setRotation(0)
                              setResetTrigger((c) => c + 1)
                              triggerToast('Reset 3D camera to standard isometric perspective')
                            }}
                            onExpandViewer={() => setIsDesignExpanded((prev) => !prev)}
                            onTriggerToast={triggerToast}
                            onModelPartsExtracted={handleModelPartsExtracted}
                            onSelectPart={handle3dSelectPart}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {/* BOTTOM WIDGET: Live 2D Part Blueprint Card */}
                  <div className="min-w-0">
                    <PartBlueprintInspector
                      selectedPart={selectedPartObj}
                      unit={unit}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Temporary offscreen 3D extractor when user uploads a .dae/.obj on mobile and auto-lands on Cut List */}
          {needsBackground3dExtraction && (
            <div
              aria-hidden="true"
              className="fixed -left-[9999px] top-0 w-[320px] h-[240px] opacity-0 pointer-events-none overflow-hidden"
            >
              <CabinetWireframe
                ref={wireframeRef}
                activeProjectId={activeProjectId}
                unit={unit}
                selectedPart={selectedPartObj}
                selectedPartIndex={selectedPartIndex}
                selectedPartName={selectedPartObj?.part || ''}
                parts={parts}
                presetType={activeProject?.presetType || 'kitchen'}
                modelFile={activeProject?.modelFile || null}
                modelUrl={activeProject?.modelUrl || null}
                onModelPartsExtracted={handleModelPartsExtracted}
                onSelectPart={handle3dSelectPart}
              />
            </div>
          )}

          {/* Mobile Floating Toast Banner (shown on < md where Header inline toast is hidden) */}
          {toastMessage && (
            <div className="md:hidden fixed bottom-[72px] inset-x-3 z-30 flex justify-center pointer-events-none">
              <div className="inline-flex items-center gap-1.5 max-w-full bg-[#18181B]/95 border border-[#FACC15] text-white px-3 py-1.5 rounded-full text-xs font-semibold shadow-lg">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#FACC15] shrink-0" />
                <span className="truncate">{toastMessage}</span>
              </div>
            </div>
          )}

          {/* Sticky 3-Tab Bottom Navigation Bar (< 1024px) */}
          <nav
            aria-label="Mobile workspace navigation"
            className="fixed bottom-0 inset-x-0 z-40 pb-[env(safe-area-inset-bottom)] bg-[#18181B] border-t border-zinc-800 shadow-lg"
          >
            <div className="grid grid-cols-3 max-w-2xl mx-auto">
              {[
                {
                  id: 'jobs',
                  label: 'Jobs & Upload',
                  Icon: FolderUp,
                },
                {
                  id: 'cutlist',
                  label: 'Cut List',
                  Icon: ListChecks,
                  badge: parts.length > 0 ? parts.length : null,
                },
                {
                  id: 'inspect',
                  label: 'Inspect',
                  Icon: Box,
                },
              ].map(({ id, label, Icon, badge }) => {
                const isActive = mobileTab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMobileTab(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative min-h-[60px] flex flex-col items-center justify-center gap-1 px-2 py-2 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[#FACC15]'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 inset-x-4 h-[2px] bg-[#FACC15] rounded-b"
                      />
                    )}
                    <span className="relative inline-flex items-center justify-center">
                      <Icon className="w-5 h-5 stroke-[2.2]" />
                      {badge != null && (
                        <span className="absolute -top-1.5 -right-3.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#FACC15] text-zinc-950 font-mono text-[10px] font-black leading-none flex items-center justify-center shadow-xs">
                          {badge}
                        </span>
                      )}
                    </span>
                    <span
                      className={`text-[11px] leading-none tracking-tight ${
                        isActive ? 'font-extrabold text-[#FACC15]' : 'font-semibold'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                )
              })}
            </div>
          </nav>

          {/* Tap-to-Inspect 2D Part Blueprint Slide-Up Drawer */}
          <MobileBlueprintDrawer
            isOpen={Boolean(mobileBlueprintPart)}
            selectedPart={mobileBlueprintPart}
            unit={unit}
            isOcrActiveProject={isOcrActiveProject}
            onClose={() => setMobileBlueprintPartId(null)}
            onEditPart={(partToEdit) => {
              setMobileBlueprintPartId(null)
              setMobileEditPart(partToEdit)
            }}
            onOpenIn3D={handleMobileOpenIn3D}
          />

          {/* Slide-Up Bottom Sheet Row Editor */}
          <MobilePartEditorSheet
            part={mobileEditPart}
            unit={unit}
            availableMaterials={parts.map((p) => p?.material).filter(Boolean)}
            onClose={() => setMobileEditPart(null)}
            onSave={handleUpdatePart}
          />
        </>
      ) : (
      /* ============================================================
          THREE-COLUMN MAIN DASHBOARD (Desktop >= 1024px — Unchanged)
          Left: Input + Projects | Center: Expanded Cutting List | Right: 3D Preview + 2D Blueprint
         ============================================================ */
      <div className="w-full max-w-[1760px] mx-auto px-4 lg:px-5 py-3 flex-1 flex flex-col">
        <main className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)_420px] xl:grid-cols-[330px_minmax(0,1fr)_450px] gap-3.5 flex-1 items-stretch">
          {/* ------------------------------------------------------------
              A. LEFT COLUMN: `<UploadCard />` (top) + `<ProjectSidebar />` (bottom)
             ------------------------------------------------------------ */}
          <section className="flex flex-col gap-3 min-w-0">
            <UploadCard
              uploadMode={uploadMode}
              onSetUploadMode={setUploadMode}
              isDragging={isDragging}
              onSetIsDragging={setIsDragging}
              uploadedFile={uploadedFile}
              cadInputRef={cadInputRef}
              ocrInputRef={ocrInputRef}
              onFileReceive={handleFileReceive}
              onModelUpload={handleModelUpload}
              onDrop={handleDrop}
              onTriggerSampleOcr={() =>
                triggerOcrIntake(null, 'galvez_shop_sheet_scan.jpg')
              }
              isOcrLoading={isOcrLoading}
              ocrError={ocrError}
            />

            <ProjectSidebar
              projects={projects}
              selectedJobs={selectedJobs}
              activeProjectId={activeProjectId}
              onToggleJob={handleToggleJob}
              onDeleteProject={handleDeleteProject}
              onRestorePresets={handleRestorePresets}
              isConsolidated={isConsolidated}
              canUnmerge={canUnmerge}
              aggregationStats={aggregationStats}
              onConsolidateJobs={handleConsolidateJobs}
              onUnmergePanels={handleUnmergePanels}
            />
          </section>

          {/* ------------------------------------------------------------
              B. CENTER COLUMN: Expanded `<CuttingListTable />`
             ------------------------------------------------------------ */}
          <section className="flex flex-col min-w-0 lg:relative">
            <div className="flex flex-col flex-1 min-h-0 lg:absolute lg:inset-0">
              <CuttingListTable
                parts={parts}
                totalPiecesCount={totalPiecesCount}
                activeProjectLabel={activeProject?.shortLabel || activeProject?.id}
                selectedJobsCount={selectedJobs.length}
                isConsolidated={isConsolidated}
                isRipSorted={isRipSorted}
                unit={unit}
                onSetUnit={setUnit}
                selectedId={selectedId}
                formatDim={formatDim}
                onRowClick={handleRowClick}
                onSelectPart={handleSelectPart}
                onUpdatePart={handleUpdatePart}
                onDeletePart={deleteRow}
                onExportCsv={handleExportCsv}
                onExportPdf={handleExportPdf}
              />
            </div>
          </section>

          {/* ------------------------------------------------------------
              C. RIGHT COLUMN: `<CabinetWireframe />` (top) + `<PartBlueprintInspector />` (bottom)
             ------------------------------------------------------------ */}
          <section className="flex flex-col gap-3 min-w-0">
            {/* TOP CARD: Per-Project 3D WebGL Viewport (or OCR 2D-Only Empty State) */}
            <div
              className={
                isFullscreen3d
                  ? 'fixed inset-0 z-[100] w-screen h-screen bg-[#111827] flex flex-col'
                  : 'flex flex-col h-[356px] xl:h-[390px] shrink-0'
              }
            >
              <div
                className={
                  isFullscreen3d
                    ? 'bg-white dark:bg-zinc-900 w-full h-full flex flex-col relative transition-colors'
                    : 'bg-white dark:bg-zinc-900 rounded-2xl border border-gray-200 dark:border-zinc-800 shadow-sm p-3.5 flex flex-col h-full relative transition-colors'
                }
              >
                <div
                  className={
                    isFullscreen3d
                      ? 'flex items-center justify-between gap-2 px-4 py-2 border-b border-gray-200 dark:border-zinc-800 shrink-0'
                      : 'flex items-center justify-between gap-2 mb-2'
                  }
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-6 h-6 rounded-md bg-[#111827] dark:bg-zinc-800 flex items-center justify-center border border-transparent dark:border-zinc-700 shrink-0">
                      {isOcrActiveProject ? (
                        <FileText className="w-3.5 h-3.5 text-[#FACC15] stroke-[2.2]" />
                      ) : (
                        <Box className="w-3.5 h-3.5 text-[#FACC15] stroke-[2.2]" />
                      )}
                    </div>
                    <h2 className="text-[14px] font-bold text-zinc-900 dark:text-zinc-100 truncate">
                      {isFullscreen3d
                        ? `3D Preview — ${activeProject?.fullName || '3D Isometric Wireframe'}`
                        : '3D Preview'}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isFullscreen3d && (
                      <div className="inline-flex items-center gap-1.5 mr-0.5">
                        <span className="text-[10.5px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                          Unit
                        </span>
                        <select
                          aria-label="3D Preview measurement unit"
                          value={normalizeUnitCode(unit)}
                          onChange={(e) => {
                            setUnit(e.target.value)
                            e.target.blur()
                          }}
                          className="px-2 py-0.5 text-[11.5px] font-mono font-extrabold text-zinc-900 dark:text-[#FACC15] bg-zinc-100 dark:bg-zinc-800 hover:bg-[#FACC15]/40 dark:hover:bg-zinc-700 border border-zinc-300 dark:border-zinc-700 focus:border-[#EAB308] rounded-md focus:outline-none cursor-pointer transition-colors"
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
                    )}
                    {selectedPartObj ? (
                      <span className="text-[10.5px] font-mono font-extrabold text-zinc-950 bg-[#FACC15] border border-[#EAB308] px-2 py-0.5 rounded-md truncate max-w-[165px]">
                        {selectedPartObj.num} {selectedPartObj.part}
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 truncate max-w-[165px]">
                        {activeProject
                          ? activeProject.shortLabel || activeProject.id
                          : 'No Project Selected'}
                      </span>
                    )}
                    {isFullscreen3d && (
                      <button
                        type="button"
                        title="Exit Fullscreen 3D Viewer"
                        onClick={() => setIsDesignExpanded(false)}
                        className="p-1.5 rounded-lg text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 hover:bg-[#FACC15] transition-colors"
                      >
                        <Minimize2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div
                  className={
                    isFullscreen3d
                      ? 'flex-1 min-h-0 w-full bg-[#111827] relative flex items-center justify-center overflow-hidden'
                      : 'flex-1 min-h-0 rounded-xl border border-gray-200 dark:border-zinc-800 bg-[#111827] relative flex items-center justify-center overflow-hidden'
                  }
                >
                  {isOcrActiveProject ? (
                    <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 py-5 bg-[#111827] text-zinc-300">
                      <div className="w-11 h-11 rounded-xl bg-zinc-800/90 border border-zinc-700 flex items-center justify-center mb-3">
                        <FileText className="w-5 h-5 text-[#FACC15]" />
                      </div>
                      <p className="text-sm font-extrabold text-zinc-100 tracking-tight">
                        {isCsvActiveProject
                          ? 'No 3D Preview for CSV Project'
                          : 'No 3D Preview for OCR Project'}
                      </p>
                      <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed max-w-xs">
                        {isCsvActiveProject
                          ? 'This project was imported from a CSV cutting list. Select any row in the Cutting List to inspect its 2D Part Blueprint below.'
                          : 'This project was created from a 2D paper cutlist scan. Select any row in the Cutting List to inspect its 2D Part Blueprint below.'}
                      </p>
                      {activeProject?.client && (
                        <span className="mt-3 inline-flex items-center px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-700 font-mono text-[10.5px] font-bold text-[#FACC15] truncate max-w-full">
                          {activeProject.client}
                        </span>
                      )}
                    </div>
                  ) : (
                    <CabinetWireframe
                      ref={wireframeRef}
                      activeProjectId={activeProjectId}
                      unit={unit}
                      zoom={zoom}
                      rotation={rotation}
                      selectedPart={selectedPartObj}
                      selectedPartIndex={selectedPartIndex}
                      selectedPartName={selectedPartObj?.part || ''}
                      parts={parts}
                      presetType={activeProject?.presetType || 'kitchen'}
                      modelFile={activeProject?.modelFile || null}
                      modelUrl={activeProject?.modelUrl || null}
                      focusTrigger={focusTrigger}
                      resetTrigger={resetTrigger}
                      isExploded={isExploded}
                      isExpanded={isFullscreen3d}
                      onToggleExplode={(nextState) => {
                        setIsExploded(nextState)
                        const code = normalizeUnitCode(unit)
                        triggerToast(
                          nextState
                            ? `Exploded 3D cabinet assembly (${formatDim(120)} ${code} displacement)`
                            : 'Restored assembled 3D cabinet view'
                        )
                      }}
                      onFocusCamera={() => {
                        setZoom(1)
                        setFocusTrigger((c) => c + 1)
                        triggerToast(
                          selectedPartObj
                            ? `Focused 3D camera on ${selectedPartObj.num} ${selectedPartObj.part}`
                            : 'Focused 3D camera on cabinet'
                        )
                      }}
                      onResetCamera={() => {
                        setZoom(1)
                        setRotation(0)
                        setResetTrigger((c) => c + 1)
                        triggerToast('Reset 3D camera to standard isometric perspective')
                      }}
                      onExpandViewer={() => setIsDesignExpanded((prev) => !prev)}
                      onTriggerToast={triggerToast}
                      onModelPartsExtracted={handleModelPartsExtracted}
                      onSelectPart={handle3dSelectPart}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* BOTTOM CARD: Live 2D Part Blueprint & Spec Inspector */}
            <PartBlueprintInspector
              selectedPart={selectedPartObj}
              unit={unit}
            />
          </section>
        </main>
      </div>
      )}

      {/* ============================================================
          MODULE 2: HUMAN-IN-THE-LOOP OCR VERIFICATION MODAL
         ============================================================ */}
      <OcrReviewModal
        isOpen={isOcrModalOpen}
        onClose={() => setIsOcrModalOpen(false)}
        ocrData={ocrData}
        onCommitParts={handleCommitOcrParts}
        fileName={ocrFileName}
        imagePreviewUrl={ocrPreviewUrl}
        initialRows={DEFAULT_OCR_EXTRACTED_ROWS}
      />

      {/* ============================================================
          INTERACTIVE "HOW IT WORKS" HELP GUIDE OVERLAY (`HelpGuideModal.jsx`)
         ============================================================ */}
      <HelpGuideModal
        isOpen={isHelpOpen}
        onClose={() => setIsHelpOpen(false)}
      />
    </div>
  )
}
