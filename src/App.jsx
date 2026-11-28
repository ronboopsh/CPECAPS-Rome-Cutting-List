import React, { useState, useRef, useEffect } from 'react'
import { Box, Minimize2, FileText } from 'lucide-react'
import Header from './components/Header'
import SplashScreen from './components/SplashScreen'
import UploadCard from './components/UploadCard'
import CabinetWireframe from './components/CabinetWireframe'
import CuttingListTable from './components/CuttingListTable'
import ProjectSidebar from './components/ProjectSidebar'
import PartBlueprintInspector from './components/PartBlueprintInspector'
import OcrReviewModal, { DEFAULT_OCR_EXTRACTED_ROWS } from './components/OcrReviewModal'
import HelpGuideModal from './components/HelpGuideModal'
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

const INITIAL_SELECTED_JOBS = ['Job #1', 'Job #2']

export default function App() {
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
  const [projects, setProjects] = useState(PROJECT_SCHEDULES)
  const [activeProjectId, setActiveProjectId] = useState('Job #1')

  // Multi-Project Cutlist Aggregator & Rip Sorter state
  const [selectedJobs, setSelectedJobs] = useState(INITIAL_SELECTED_JOBS)
  const [isConsolidated, setIsConsolidated] = useState(false)
  const [isRipSorted, setIsRipSorted] = useState(false)
  const [aggregationStats, setAggregationStats] = useState(null)

  // Cutting list state (trimmed down: starts empty until user selects/consolidates/adds/uploads)
  const [parts, setParts] = useState([])
  const [selectedId, setSelectedId] = useState(null)

  // Inline edit state
  const [editingId, setEditingId] = useState(null)
  const [editDraft, setEditDraft] = useState(null)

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
  // MODULE 1 HANDLERS: MULTI-PROJECT SELECTOR, CONSOLIDATE & RIP SORTER
  // ==========================================================================
  const handleToggleJob = (jobId) => {
    const exists = selectedJobs.includes(jobId)
    const nextJobs = exists
      ? selectedJobs.filter((id) => id !== jobId)
      : [...selectedJobs, jobId]
    const finalJobs = nextJobs.length > 0 ? nextJobs : [jobId]
    const nextActiveId = finalJobs.includes(jobId)
      ? jobId
      : finalJobs[finalJobs.length - 1]

    setSelectedJobs(finalJobs)
    setActiveProjectId(nextActiveId)

    const rawParts = getRawSelectedParts(finalJobs, projects)
    const hasPreMerged = rawParts.some(
      (p) => Array.isArray(p.mergedItems) && p.mergedItems.length > 1
    )
    setParts(rawParts)
    setIsConsolidated(hasPreMerged)
    setIsRipSorted(false)
    setAggregationStats(null)
    triggerToast(`Active 3D Project: ${nextActiveId} · Loaded ${rawParts.length} rows`)
  }

  const handleCreateProject = (customLabel, initialParts = []) => {
    const currentCount = Object.keys(projects).length
    const nextNum = currentCount + 1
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

    if (taggedParts.length > 0) {
      const rawParts = getRawSelectedParts(nextSelected, updatedProjects)
      setParts(rawParts)
      setSelectedId(taggedParts[0]?.id || null)
    }

    triggerToast(`Created & selected ${shortLabel}`)
    return jobId
  }

  const handleConsolidateJobs = () => {
    const baseList =
      parts.length > 0 ? parts : getRawSelectedParts(selectedJobs, projects)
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
    triggerToast(`Running OCR on ${fileObj.name}...`)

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

  // Parse uploaded CSV cutlist file into parts
  const parseCsvCutlistText = (csvText, jobId) => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length < 2) return []
    const headers = lines[0].split(',').map((h) => h.trim().toLowerCase())
    return lines.slice(1).map((line, idx) => {
      const cols = line.split(',').map((c) => c.trim())
      const rowObj = {}
      headers.forEach((h, i) => {
        rowObj[h] = cols[i] ?? ''
      })
      const rawPartName = rowObj.part_name || rowObj.part || `Panel #${idx + 1}`
      const resolvedRole = disambiguateCutlistPartName(rawPartName, idx)
      return {
        id: Date.now() + idx,
        panelIndex: idx,
        num: `#${idx + 1}`,
        part: resolvedRole,
        panelRole: resolvedRole,
        qty: Number(rowObj.quantity || rowObj.qty || rowObj.count) || 1,
        l: Number(rowObj.length || rowObj.l) || 750,
        w: Number(rowObj.width || rowObj.w) || 500,
        h: Number(rowObj.thickness || rowObj.h) || 18,
        corner: rowObj.corner_cut || rowObj.corner || 'Edge 1x',
        material: rowObj.material || '18mm Marine Plywood',
        source_jobs: [jobId],
      }
    })
  }

  // Create a dedicated project for the uploaded 3D file (.dae / .obj / .csv) with its own `modelFile` and `modelUrl`
  const registerCadUploadProject = (file) => {
    if (!file) return
    if (lastUploadedRef.current === file) return
    lastUploadedRef.current = file

    const baseName =
      file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'CAD Model'
    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    const is3dMesh = ['dae', 'obj'].includes(ext)

    const currentCount = Object.keys(projects).length
    const nextNum = currentCount + 1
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

    if (ext === 'csv') {
      const reader = new FileReader()
      reader.onload = (ev) => {
        const text = ev.target?.result
        if (typeof text === 'string') {
          const csvParts = parseCsvCutlistText(text, jobId)
          if (csvParts.length > 0) {
            setProjects((prev) => ({
              ...prev,
              [jobId]: { ...prev[jobId], parts: csvParts },
            }))
            setParts(csvParts)
            setSelectedId(csvParts[0].id)
          }
        }
      }
      reader.readAsText(file)
    }

    setUploadedFile(file.name)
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
    const targetJobId = activeProjectId || selectedJobs[selectedJobs.length - 1] || 'Job #1'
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

    const nextNum = Object.keys(projects).length + 1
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
    triggerToast(`Created ${shortLabel} with ${taggedParts.length} verified OCR rows`)
  }

  // Shared export context resolver for both Excel (.xlsx) and PDF (.pdf)
  const resolveExportContext = async (orderedParts) => {
    const exportRows =
      Array.isArray(orderedParts) && orderedParts.length > 0
        ? orderedParts
        : parts.length > 0
        ? parts
        : getRawSelectedParts(selectedJobs, projects)

    if (!exportRows || exportRows.length === 0) {
      triggerToast('No parts available to export')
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
    if (partRow && partId != null) {
      setSelectedId(partId)
      triggerToast(`Selected ${partRow.num} (${partRow.part}) from 3D model`)
      return
    }

    // If the Cutting List table is currently empty, populate from the active project and select the matching row
    if (parts.length === 0) {
      const targetJobId = activeProjectId || selectedJobs[0] || 'Job #1'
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
    if (editingId === id) return
    const clickedRow = parts.find((p) => p.id === id)
    if (clickedRow?.source_jobs?.[0] && projects[clickedRow.source_jobs[0]]) {
      setActiveProjectId(clickedRow.source_jobs[0])
    }
    setSelectedId((prev) => (prev === id ? null : id))
  }

  const startEditing = (e, item) => {
    e.stopPropagation()
    setEditingId(item.id)
    setEditDraft({ ...item, qty: item.qty || 1 })
  }

  const saveEdit = (e) => {
    e.stopPropagation()
    if (!editDraft) return
    setParts((prev) =>
      prev.map((item) =>
        item.id === editingId
          ? {
              ...editDraft,
              qty: Math.max(1, Number(editDraft.qty) || 1),
              l: Number(editDraft.l) || 0,
              w: Number(editDraft.w) || 0,
              h: Number(editDraft.h) || 0,
            }
          : item
      )
    )
    setEditingId(null)
    setEditDraft(null)
    triggerToast(`Updated ${editDraft.num} (${editDraft.part})`)
  }

  const cancelEdit = (e) => {
    e.stopPropagation()
    setEditingId(null)
    setEditDraft(null)
  }

  const deleteRow = (e, item) => {
    e.stopPropagation()
    setParts((prev) => prev.filter((p) => p.id !== item.id))
    if (selectedId === item.id) setSelectedId(null)
    triggerToast(`Removed ${item.num} ${item.part}`)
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
  const totalPiecesCount = parts.reduce((acc, p) => acc + (Number(p.qty) || 1), 0)

  // Resolve the currently active project for per-project 3D viewport synchronization
  const activeProject =
    projects[activeProjectId] ||
    projects[selectedJobs[selectedJobs.length - 1]] ||
    projects['Job #1']
  const isOcrActiveProject =
    activeProject?.sourceType === 'ocr' || activeProject?.has3dModel === false
  const isFullscreen3d = isDesignExpanded && !isOcrActiveProject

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
          THREE-COLUMN MAIN DASHBOARD
          Left: Input + Projects | Center: Expanded Cutting List | Right: 3D Preview + 2D Blueprint
         ============================================================ */}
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
          <section className="flex flex-col min-w-0">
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
              onExportCsv={handleExportCsv}
              onExportPdf={handleExportPdf}
            />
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
                        {activeProject?.shortLabel || activeProject?.id}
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
                        No 3D Preview for OCR Project
                      </p>
                      <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed max-w-xs">
                        This project was created from a 2D paper cutlist scan. Select any row in the Cutting List to inspect its 2D Part Blueprint below.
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
