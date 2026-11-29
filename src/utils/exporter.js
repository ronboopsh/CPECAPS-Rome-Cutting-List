import ExcelJS from 'exceljs'
import { jsPDF } from 'jspdf'

/**
 * src/utils/exporter.js
 * Native browser exporters for:
 *  - Print-ready A4 Landscape Microsoft Excel Workbooks (.xlsx via exceljs)
 *  - Print-ready A4 Landscape Cutting List PDFs (.pdf via jspdf)
 *  - UTF-8 BOM CSV Workbooks (.csv)
 *  - Multi-unit carpentry dimension conversion (mm, cm, m, in, ft)
 */

export const MEASUREMENT_UNITS = [
  { value: 'mm', label: 'mm (Millimeters)' },
  { value: 'cm', label: 'cm (Centimeters)' },
  { value: 'm', label: 'm (Meters)' },
  { value: 'in', label: 'in (Inches)' },
  { value: 'ft', label: 'ft (Feet)' },
]

export const UNIT_TO_MM_MULTIPLIER = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
}

/**
 * Normalizes legacy 'metric'/'imperial' or unit code ('mm', 'cm', 'm', 'in', 'ft') into a canonical unit symbol.
 */
export function normalizeUnitCode(unit = 'mm') {
  if (unit === 'metric') return 'mm'
  if (unit === 'imperial') return 'in'
  if (['mm', 'cm', 'm', 'in', 'ft'].includes(unit)) return unit
  return 'mm'
}

/**
 * Converts a numeric dimension from the active carpentry measurement unit back into
 * canonical millimeters (mm), cleanly rounded to 0.1 mm.
 */
export function convertUnitToMm(value, unit = 'mm') {
  const num = Number(value)
  if (!Number.isFinite(num)) return NaN
  const code = normalizeUnitCode(unit)
  const multiplier = UNIT_TO_MM_MULTIPLIER[code] ?? 1
  return Math.round(num * multiplier * 10) / 10
}

/**
 * Converts a canonical millimeter (mm) dimension into a clean editable numeric string
 * in the requested carpentry measurement unit.
 */
export function convertMmToUnitInput(mmValue, unit = 'mm') {
  const num = Number(mmValue)
  if (!Number.isFinite(num)) return ''
  const code = normalizeUnitCode(unit)
  const multiplier = UNIT_TO_MM_MULTIPLIER[code] ?? 1
  const val = num / multiplier
  switch (code) {
    case 'cm':
      return String(Number(val.toFixed(2)))
    case 'm':
      return String(Number(val.toFixed(3)))
    case 'in':
      return String(Number(val.toFixed(2)))
    case 'ft':
      return String(Number(val.toFixed(3)))
    case 'mm':
    default:
      return String(Number(val.toFixed(1)))
  }
}

/**
 * Formats a millimeter dimension into the selected carpentry measurement unit:
 *  - mm (1:1, whole number or 1 decimal)
 *  - cm (value / 10, up to 2 decimals)
 *  - m  (value / 1000, 3 decimals)
 *  - in (value / 25.4, 2 decimals)
 *  - ft (value / 304.8, 3 decimals)
 */
export function formatDimensionByUnit(mmValue, unit = 'mm') {
  const num = Number(mmValue) || 0
  const code = normalizeUnitCode(unit)

  switch (code) {
    case 'cm': {
      const val = num / 10
      return Number.isInteger(val) ? `${val}` : val.toFixed(2)
    }
    case 'm': {
      const val = num / 1000
      return val.toFixed(3)
    }
    case 'in': {
      const val = num / 25.4
      return val.toFixed(2)
    }
    case 'ft': {
      const val = num / 304.8
      return val.toFixed(3)
    }
    case 'mm':
    default: {
      return Number.isInteger(num) ? `${num}` : num.toFixed(1)
    }
  }
}

/**
 * Safely escapes `&`, `<`, `>`, `"`, and `'` so long notes or part names containing
 * symbols do not break the Excel XML Spreadsheet syntax.
 */
export function escapeXml(value) {
  const str = value === null || value === undefined ? '' : String(value)
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Normalizes a single cutlist row into structured cell values for Excel / CSV export.
 */
function normalizeRowForExport(item) {
  const partName = String(item.part || item.part_name || 'Panel')
  const count = Number(item.qty ?? item.quantity) || 1
  const length = Number(item.l ?? item.length) || 0
  const width = Number(item.w ?? item.width) || 0
  const thickness = Number(item.h ?? item.thickness) || 0
  const material = String(
    item.material ||
      (item.isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood')
  )
  const jobs =
    Array.isArray(item.source_jobs) && item.source_jobs.length > 0
      ? item.source_jobs.join(' + ')
      : item.project_id || ''
  const corner = item.corner || item.corner_cut || (item.isOrnament ? 'Custom' : 'None')
  const baseRemarks =
    item.remarks ||
    [corner !== 'None' ? `Corner: ${corner}` : '', jobs ? `Jobs: ${jobs}` : '']
      .filter(Boolean)
      .join(' | ') ||
    'Standard Cut'
  let remarks = item.isOrnament
    ? baseRemarks.includes('[ORNAMENT]')
      ? baseRemarks
      : `[ORNAMENT] ${baseRemarks}`
    : baseRemarks
  if (item.autoAdjusted && !remarks.includes('[AUTO-ADJUSTED]')) {
    remarks = `[AUTO-ADJUSTED] ${remarks}`
  }

  return {
    partName,
    count,
    length,
    width,
    thickness,
    material,
    remarks,
  }
}

/**
 * Column definitions with explicit floor minimums (in points) and data types:
 *  - Part Name: min 120 pt
 *  - Count / Qty: min 60 pt
 *  - Length (L): min 75 pt
 *  - Width (W): min 75 pt
 *  - Thickness (H): min 75 pt
 *  - Material: min 130 pt
 *  - Remarks / Jobs: min 180 pt
 */
const EXCEL_COLUMNS = [
  { key: 'partName', header: 'Part', minWidth: 120, type: 'String' },
  { key: 'count', header: 'Count', minWidth: 60, type: 'Number' },
  { key: 'length', header: 'Length', minWidth: 75, type: 'Number' },
  { key: 'width', header: 'Width', minWidth: 75, type: 'Number' },
  { key: 'thickness', header: 'Thickness', minWidth: 75, type: 'Number' },
  { key: 'material', header: 'Material', minWidth: 130, type: 'String' },
  { key: 'remarks', header: 'Remarks', minWidth: 180, type: 'String' },
]

/**
 * Calculates auto-fitted column widths in points for each column across both the header
 * label and all active cutlist rows using:
 *   Math.max(minWidth, maxCharacters * 7.5 + 24)
 */
export function calculateAutoFitColumnWidths(normalizedRows = []) {
  return EXCEL_COLUMNS.map((col) => {
    let maxCharacters = col.header.length
    for (const row of normalizedRows) {
      const cellStr = row[col.key] === null || row[col.key] === undefined ? '' : String(row[col.key])
      if (cellStr.length > maxCharacters) {
        maxCharacters = cellStr.length
      }
    }
    const calculated = Math.round(Math.max(col.minWidth, maxCharacters * 7.5 + 24))
    return calculated
  })
}

const THIN_BLACK_BORDER_SIDE = { style: 'thin', color: { argb: 'FF000000' } }
const BASE_EXCEL_FONT = {
  name: 'Calibri',
  size: 11,
  bold: false,
  color: { argb: 'FF000000' },
}
const QTY_HEADER_FONT = {
  name: 'Calibri',
  size: 10,
  bold: false,
  color: { argb: 'FF000000' },
}
const CENTER_ALIGN = { horizontal: 'center', vertical: 'middle' }
const CENTER_WRAP_ALIGN = { horizontal: 'center', vertical: 'middle', wrapText: true }
const MAX_PARTS_PER_PAGE = 14
const MIN_PAGE_BLOCK_ROWS = 40
const TEMPLATE_ROW_HEIGHT = 14.5

/**
 * Applies a thin black border to EVERY individual cell inside a merged range so
 * Excel never drops outer right/bottom borders when printing.
 */
function applyBoxBorder(ws, startRow, startCol, endRow, endCol) {
  const fullBorder = {
    top: THIN_BLACK_BORDER_SIDE,
    left: THIN_BLACK_BORDER_SIDE,
    bottom: THIN_BLACK_BORDER_SIDE,
    right: THIN_BLACK_BORDER_SIDE,
  }
  for (let r = startRow; r <= endRow; r++) {
    for (let c = startCol; c <= endCol; c++) {
      ws.getCell(r, c).border = fullBorder
    }
  }
}

function setMergedBoxCell(
  ws,
  startRow,
  startCol,
  endRow,
  endCol,
  value,
  { font = BASE_EXCEL_FONT, alignment = CENTER_ALIGN, bordered = true } = {}
) {
  if (endRow > startRow || endCol > startCol) {
    ws.mergeCells(startRow, startCol, endRow, endCol)
  }
  const cell = ws.getCell(startRow, startCol)
  cell.value = value
  cell.font = font
  cell.alignment = alignment
  if (bordered) {
    applyBoxBorder(ws, startRow, startCol, endRow, endCol)
  }
}

function formatEdgebandForExcel(rawValue) {
  const trimmed = String(rawValue ?? '').trim()
  if (!trimmed) return '-'
  const lower = trimmed.toLowerCase()
  if (lower === 'none' || lower === 'custom') return '-'
  if (lower === 'edge 1x') return '1L'
  if (lower === 'edge 2x') return '2L'
  if (lower === 'edge 4x' || lower === 'all' || lower === 'all sides') {
    return 'all sides'
  }
  return trimmed
}

function formatMaterialForExcel(item) {
  const mat = String(
    item.material || (item.isOrnament ? 'Solid Wood / Custom' : 'MDF')
  ).trim()
  const h = Number(item.h ?? item.thickness) || 0
  if (h > 0 && !/^\d+(\.\d+)?\s*mm\b/i.test(mat)) {
    const hLabel = Number.isInteger(h) ? `${h}` : h.toFixed(1)
    return `${hLabel}mm ${mat}`
  }
  return mat
}

function getExcelUnitNumFmt(val, unitCode) {
  switch (unitCode) {
    case 'cm':
      return Number.isInteger(val) ? '0" cm"' : '0.00" cm"'
    case 'm':
      return '0.000" m"'
    case 'in':
      return '0.00" in"'
    case 'ft':
      return '0.000" ft"'
    case 'mm':
    default:
      return Number.isInteger(val) ? '0" mm"' : '0.0" mm"'
  }
}

/**
 * Shared page-block preparation used by BOTH `exportToExcelXlsx` and `exportToPDF`
 * so Excel and PDF outputs share identical grouping, pagination, sequential numbering,
 * edgeband/groove/material formatting, and unit conversions.
 */
export function buildCuttingListPageBlocks(
  cutlist = [],
  {
    unit = 'mm',
    projects = {},
    selectedJobs = [],
    activeProjectId = null,
    isConsolidated = false,
  } = {}
) {
  const unitCode = normalizeUnitCode(unit)
  const unwrappedRows = (Array.isArray(cutlist) ? cutlist : []).map(
    (item) => item?.row || item
  )

  const getProjectTitle = (jobId) => {
    const proj = projects?.[jobId]
    return String(
      proj?.fullName || proj?.shortLabel || jobId || 'CUTTING LIST'
    )
      .trim()
      .toUpperCase()
  }

  // Group rows into printable project groups
  const groups = []
  if (isConsolidated) {
    const primaryJobId =
      Array.isArray(selectedJobs) && selectedJobs.length === 1
        ? selectedJobs[0]
        : activeProjectId || (Array.isArray(selectedJobs) ? selectedJobs[0] : null)
    const title =
      Array.isArray(selectedJobs) && selectedJobs.length === 1
        ? getProjectTitle(selectedJobs[0])
        : 'CONSOLIDATED CUTTING LIST'
    groups.push({
      jobId: primaryJobId,
      title,
      rows: unwrappedRows,
    })
  } else {
    const byJob = new Map()
    unwrappedRows.forEach((raw) => {
      const jobId =
        (Array.isArray(raw.source_jobs) && raw.source_jobs[0]) ||
        raw.project_id ||
        activeProjectId ||
        'CUTTING LIST'
      if (!byJob.has(jobId)) byJob.set(jobId, [])
      byJob.get(jobId).push(raw)
    })

    const orderedJobIds = []
    if (Array.isArray(selectedJobs)) {
      selectedJobs.forEach((jid) => {
        if (byJob.has(jid) && !orderedJobIds.includes(jid)) {
          orderedJobIds.push(jid)
        }
      })
    }
    for (const jid of byJob.keys()) {
      if (!orderedJobIds.includes(jid)) orderedJobIds.push(jid)
    }

    if (orderedJobIds.length === 0) {
      groups.push({
        jobId: activeProjectId || 'CUTTING LIST',
        title: getProjectTitle(activeProjectId || 'CUTTING LIST'),
        rows: [],
      })
    } else {
      orderedJobIds.forEach((jid) => {
        groups.push({
          jobId: jid,
          title: getProjectTitle(jid),
          rows: byJob.get(jid) || [],
        })
      })
    }
  }

  // Paginate each group into chunks of MAX_PARTS_PER_PAGE = 14 with continuous numbering
  const pageBlocks = []
  let itemNumber = 1

  groups.forEach((group) => {
    if (group.rows.length === 0) {
      pageBlocks.push({
        jobId: group.jobId,
        title: group.title,
        chunkIdx: 0,
        rows: [],
      })
      return
    }
    let chunkIdx = 0
    for (let i = 0; i < group.rows.length; i += MAX_PARTS_PER_PAGE) {
      const slice = group.rows.slice(i, i + MAX_PARTS_PER_PAGE).map((raw) => {
        const lengthStr = formatDimensionByUnit(raw.l ?? raw.length, unitCode)
        const widthStr = formatDimensionByUnit(raw.w ?? raw.width, unitCode)
        const entry = {
          itemNumber,
          partName: String(raw.part || raw.part_name || 'Panel'),
          qty: Number(raw.qty ?? raw.quantity) || 1,
          lengthVal: Number(lengthStr),
          widthVal: Number(widthStr),
          lengthDisplay: `${lengthStr} ${unitCode}`,
          widthDisplay: `${widthStr} ${unitCode}`,
          edgeband: formatEdgebandForExcel(
            raw.edgeband || raw.corner || raw.corner_cut
          ),
          groove: String(raw.groove ?? '').trim() || '-',
          material: formatMaterialForExcel(raw),
        }
        itemNumber += 1
        return entry
      })

      pageBlocks.push({
        jobId: group.jobId,
        title: group.title,
        chunkIdx,
        rows: slice,
      })
      chunkIdx += 1
    }
  })

  return { unitCode, pageBlocks }
}

/**
 * Builds an ExcelJS Workbook matching the shop template (`cuttinglist OneMark.xlsx`):
 * 23-column A:W grid (A:O table, P:W embedded 3D views), merged 2-row data entries,
 * full per-cell borders, active measurement units, A4 landscape fit-to-width,
 * and manual horizontal page breaks.
 */
export function buildCuttingListWorkbook(
  cutlist = [],
  {
    unit = 'mm',
    projects = {},
    selectedJobs = [],
    activeProjectId = null,
    isConsolidated = false,
    projectSnapshots = {},
  } = {}
) {
  const workbook = new ExcelJS.Workbook()
  const ws = workbook.addWorksheet('Sheet1')
  const { unitCode, pageBlocks } = buildCuttingListPageBlocks(cutlist, {
    unit,
    projects,
    selectedJobs,
    activeProjectId,
    isConsolidated,
  })

  // Column A = 6.18, Columns B..W (indices 2..23) = 8.43
  ws.columns = Array.from({ length: 23 }, (_, idx) => ({
    width: idx === 0 ? 6.18 : 8.43,
  }))
  ws.properties.defaultRowHeight = TEMPLATE_ROW_HEIGHT

  // Deduplicate registered workbook images by base64 payload
  const imageIdCache = new Map()
  const getRegisteredImageId = (dataUrl) => {
    if (!dataUrl || typeof dataUrl !== 'string') return null
    if (imageIdCache.has(dataUrl)) return imageIdCache.get(dataUrl)
    const imgId = workbook.addImage({
      base64: dataUrl,
      extension: 'png',
    })
    imageIdCache.set(dataUrl, imgId)
    return imgId
  }

  let r0 = 1
  let finalLastRow = MIN_PAGE_BLOCK_ROWS

  pageBlocks.forEach((block, pageIdx) => {
    // A. Title Banner (r0 to r0 + 1): A blank (no borders), B:O merged
    setMergedBoxCell(ws, r0, 2, r0 + 1, 15, block.title, {
      font: BASE_EXCEL_FONT,
      alignment: CENTER_ALIGN,
    })

    // B. Spacer Row (r0 + 2): blank, no borders
    // C. Table Header Row (r0 + 3): A blank (no borders), B:O headers
    const hdrRow = r0 + 3
    setMergedBoxCell(ws, hdrRow, 2, hdrRow, 3, 'DESIGNATION')
    setMergedBoxCell(ws, hdrRow, 4, hdrRow, 4, 'QUANTITY', {
      font: QTY_HEADER_FONT,
      alignment: CENTER_ALIGN,
    })
    setMergedBoxCell(ws, hdrRow, 5, hdrRow, 6, `LENGTH (${unitCode})`)
    setMergedBoxCell(ws, hdrRow, 7, hdrRow, 8, `WIDTH (${unitCode})`)
    setMergedBoxCell(ws, hdrRow, 9, hdrRow, 10, 'EDGEBAND')
    setMergedBoxCell(ws, hdrRow, 11, hdrRow, 12, 'GROOVE 18-6-9')
    setMergedBoxCell(ws, hdrRow, 13, hdrRow, 15, 'MATERIAL')

    // D. Data Rows (each part occupies 2 vertically merged rows r to r + 1)
    let r = r0 + 4
    block.rows.forEach((row) => {
      setMergedBoxCell(ws, r, 1, r + 1, 1, row.itemNumber)
      setMergedBoxCell(ws, r, 2, r + 1, 3, row.partName, {
        alignment: CENTER_WRAP_ALIGN,
      })
      setMergedBoxCell(ws, r, 4, r + 1, 4, row.qty)
      setMergedBoxCell(ws, r, 5, r + 1, 6, row.lengthVal)
      ws.getCell(r, 5).numFmt = getExcelUnitNumFmt(row.lengthVal, unitCode)
      setMergedBoxCell(ws, r, 7, r + 1, 8, row.widthVal)
      ws.getCell(r, 7).numFmt = getExcelUnitNumFmt(row.widthVal, unitCode)
      setMergedBoxCell(ws, r, 9, r + 1, 10, row.edgeband)
      setMergedBoxCell(ws, r, 11, r + 1, 12, row.groove)
      setMergedBoxCell(ws, r, 13, r + 1, 15, row.material, {
        alignment: CENTER_WRAP_ALIGN,
      })

      r += 2
    })

    const rLast = r - 1

    // E. Bottom Empty Row (rLast + 1) & Blank Notes Box (rLast + 2 to rLast + 3)
    setMergedBoxCell(ws, rLast + 1, 2, rLast + 1, 15, '', {
      alignment: CENTER_ALIGN,
    })
    setMergedBoxCell(ws, rLast + 2, 2, rLast + 3, 15, '', {
      alignment: CENTER_WRAP_ALIGN,
    })

    // Ensure each page block spans at least 40 rows with explicit 14.5 pt row height
    const blockEndRow = Math.max(rLast + 3, r0 + MIN_PAGE_BLOCK_ROWS - 1)
    for (let rowIdx = r0; rowIdx <= blockEndRow; rowIdx++) {
      ws.getRow(rowIdx).height = TEMPLATE_ROW_HEIGHT
    }

    // F. Embed 4 print-ready 3D preview images into Columns P:W on the first page of each 3D project
    const blockProject = block.jobId ? projects?.[block.jobId] : null
    const isOcrPage =
      blockProject?.sourceType === 'ocr' || blockProject?.has3dModel === false
    if (
      !isOcrPage &&
      block.chunkIdx === 0 &&
      projectSnapshots &&
      typeof projectSnapshots === 'object'
    ) {
      const views =
        projectSnapshots[block.jobId] ||
        (isConsolidated
          ? projectSnapshots[activeProjectId] || Object.values(projectSnapshots)[0]
          : null) ||
        null
      if (views) {
        const baseRow = r0 - 1
        const placements = [
          {
            dataUrl: views.frontIso,
            tl: { col: 15.1, row: baseRow + 0.2 },
            br: { col: 18.9, row: baseRow + 10.6 },
          },
          {
            dataUrl: views.backIso,
            tl: { col: 19.1, row: baseRow + 0.2 },
            br: { col: 22.9, row: baseRow + 10.6 },
          },
          {
            dataUrl: views.explodedIso,
            tl: { col: 15.1, row: baseRow + 11.2 },
            br: { col: 22.9, row: baseRow + 24.4 },
          },
          {
            dataUrl: views.frontElevation,
            tl: { col: 15.1, row: baseRow + 25.0 },
            br: { col: 22.9, row: baseRow + 38.6 },
          },
        ]

        placements.forEach(({ dataUrl, tl, br }) => {
          const imgId = getRegisteredImageId(dataUrl)
          if (imgId != null) {
            ws.addImage(imgId, { tl, br, editAs: 'oneCell' })
          }
        })
      }
    }

    finalLastRow = blockEndRow

    // Insert manual horizontal page break between consecutive page blocks
    if (pageIdx < pageBlocks.length - 1) {
      ws.getRow(blockEndRow).addPageBreak()
      ws.getRow(blockEndRow + 1).height = TEMPLATE_ROW_HEIGHT
      r0 = blockEndRow + 2
    }
  })

  // Print-ready A4 landscape setup & Page Break Preview default view
  ws.pageSetup = {
    orientation: 'landscape',
    paperSize: 9, // A4
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    printArea: `A1:W${finalLastRow}`,
    margins: {
      left: 0.25,
      right: 0.25,
      top: 0.75,
      bottom: 0.75,
      header: 0.3,
      footer: 0.3,
    },
  }
  ws.views = [
    { state: 'normal', style: 'pageBreakPreview', zoomScale: 60 },
  ]

  return workbook
}

/**
 * Generates and downloads a native `.xlsx` cutting list workbook matching the shop template.
 */
export async function exportToExcelXlsx(cutlist = [], options = {}) {
  const opts = typeof options === 'string' ? { filename: options } : options || {}
  const {
    filename = 'Rome_Cabinets_Cutting_List.xlsx',
    unit = 'mm',
    projects = {},
    selectedJobs = [],
    activeProjectId = null,
    isConsolidated = false,
    projectSnapshots = {},
  } = opts

  const workbook = buildCuttingListWorkbook(cutlist, {
    unit,
    projects,
    selectedJobs,
    activeProjectId,
    isConsolidated,
    projectSnapshots,
  })

  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  const baseName = String(filename || 'Rome_Cabinets_Cutting_List.xlsx').replace(
    /\.(csv|xlsx|xls)$/i,
    ''
  )
  link.setAttribute('download', `${baseName}.xlsx`)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  return true
}

/**
 * Escapes a single CSV cell value to handle commas, quotes, and newlines safely.
 */
function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value)
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

/**
 * Standard CSV fallback export with UTF-8 Byte Order Mark (\uFEFF) so international
 * characters and formatting are preserved.
 * Headers: "Part,Count,Length,Width,Thickness,Material,Remarks"
 */
export function exportToCSV(cutlist = [], filename = 'Rome_Cabinets_Cutting_List.csv') {
  // If called from the main Excel/CSV button without forcing .csv, or if .xls is requested,
  // use the auto-fitted Excel XML export when filename ends with .xls
  if (filename.toLowerCase().endsWith('.xls')) {
    return exportToExcelXml(cutlist, filename)
  }

  const headers = ['Part', 'Count', 'Length', 'Width', 'Thickness', 'Material', 'Remarks']
  const normalizedRows = cutlist.map(normalizeRowForExport)

  const rows = normalizedRows.map((row) =>
    [
      escapeCsvCell(row.partName),
      escapeCsvCell(row.count),
      escapeCsvCell(row.length),
      escapeCsvCell(row.width),
      escapeCsvCell(row.thickness),
      escapeCsvCell(row.material),
      escapeCsvCell(row.remarks),
    ].join(',')
  )

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n')
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  const finalFilename = filename.endsWith('.csv') ? filename : `${filename}.csv`
  link.setAttribute('download', finalFilename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  return true
}

/**
 * Builds an A4 Landscape jsPDF document mirroring the shop Excel cutting list template
 * (`cuttinglist OneMark.pdf` / `cuttinglist OneMark.xlsx`):
 *  - Left table (Cols A:O -> x=6.35..188.66 mm) with bordered title, headers, data, and blank notes box
 *  - Right 3D picture zone (Cols P:W -> x=191.65..290.65 mm) with 4 crisp aspect-preserved PNG views
 *  - Zero accidental horizontal spillover pages
 */
export function buildCuttingListPdfDoc(
  cutlist = [],
  {
    unit = 'mm',
    projects = {},
    selectedJobs = [],
    activeProjectId = null,
    isConsolidated = false,
    projectSnapshots = {},
  } = {}
) {
  const { unitCode, pageBlocks } = buildCuttingListPageBlocks(cutlist, {
    unit,
    projects,
    selectedJobs,
    activeProjectId,
    isConsolidated,
  })

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })

  const MARGIN_X = 6.35
  const MARGIN_Y = 10.0
  const MAX_BOTTOM_Y = 200.0
  // Left table column widths (total 182.31 mm, matching Excel A:O proportions)
  const COL_WIDTHS = [9.07, 24.75, 12.37, 24.75, 24.75, 24.75, 24.75, 37.12]
  const colX = []
  let cursorX = MARGIN_X
  for (let i = 0; i < COL_WIDTHS.length; i++) {
    colX.push(cursorX)
    cursorX += COL_WIDTHS[i]
  }
  const bannerX = colX[1]
  const bannerW = COL_WIDTHS.slice(1).reduce((sum, w) => sum + w, 0)

  const drawCenteredCellText = (
    textOrLines,
    x,
    y,
    w,
    h,
    fontSize = 8,
    lineHeightMm = 3.2
  ) => {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(fontSize)
    doc.setTextColor(0, 0, 0)
    const lines = Array.isArray(textOrLines)
      ? textOrLines
      : [String(textOrLines ?? '')]
    const cx = x + w * 0.5
    const cy = y + h * 0.5
    if (lines.length <= 1) {
      doc.text(lines[0] || '', cx, cy, { align: 'center', baseline: 'middle' })
      return
    }
    const totalH = (lines.length - 1) * lineHeightMm
    const startY = cy - totalH * 0.5
    lines.forEach((line, idx) => {
      doc.text(line, cx, startY + idx * lineHeightMm, {
        align: 'center',
        baseline: 'middle',
      })
    })
  }

  pageBlocks.forEach((block, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('a4', 'landscape')
    }

    doc.setDrawColor(0, 0, 0)
    doc.setLineWidth(0.22)
    doc.setTextColor(0, 0, 0)

    // A. Title Banner (y = 10.0 mm, h = 10.0 mm; Col 0 blank & unbordered)
    let y = MARGIN_Y
    doc.rect(bannerX, y, bannerW, 10.0)
    drawCenteredCellText(block.title, bannerX, y, bannerW, 10.0, 9)
    y += 10.0

    // B. Blank Spacer Gap (4.0 mm)
    y += 4.0

    // C. Header Row (h = 7.0 mm; Col 0 blank & unbordered)
    const headers = [
      'DESIGNATION',
      'QUANTITY',
      `LENGTH (${unitCode})`,
      `WIDTH (${unitCode})`,
      'EDGEBAND',
      'GROOVE 18-6-9',
      'MATERIAL',
    ]
    headers.forEach((label, idx) => {
      const c = idx + 1
      doc.rect(colX[c], y, COL_WIDTHS[c], 7.0)
      drawCenteredCellText(
        label,
        colX[c],
        y,
        COL_WIDTHS[c],
        7.0,
        c === 2 ? 6.5 : 8
      )
    })
    y += 7.0

    // D. Data Rows (base 10.0 mm; expand to 11.5–12.5 mm for 3+ wrapped lines within 190 mm limit)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    const preparedRows = block.rows.map((row) => {
      const desLines = doc.splitTextToSize(row.partName, 22.5)
      const matLines = doc.splitTextToSize(row.material, 35.0)
      const maxLines = Math.max(desLines.length, matLines.length)
      const desiredHeight = maxLines >= 3 ? Math.min(13.0, 10.0 + (maxLines - 2) * 1.5) : 10.0
      return { row, desLines, matLines, height: desiredHeight }
    })

    // Keep total table height <= 190 mm (leaving 16 mm for bottom spacer + notes box)
    const availableForRows = MAX_BOTTOM_Y - y - 16.0
    const totalDesiredH = preparedRows.reduce((sum, r) => sum + r.height, 0)
    if (totalDesiredH > availableForRows && preparedRows.length > 0) {
      const scale = availableForRows / totalDesiredH
      preparedRows.forEach((pr) => {
        pr.height = Math.max(8.0, pr.height * scale)
      })
    }

    preparedRows.forEach(({ row, desLines, matLines, height }) => {
      const cellContents = [
        [String(row.itemNumber)],
        desLines,
        [String(row.qty)],
        [row.lengthDisplay],
        [row.widthDisplay],
        [row.edgeband],
        [row.groove],
        matLines,
      ]
      for (let c = 0; c < COL_WIDTHS.length; c++) {
        doc.rect(colX[c], y, COL_WIDTHS[c], height)
        drawCenteredCellText(
          cellContents[c],
          colX[c],
          y,
          COL_WIDTHS[c],
          height,
          8,
          3.1
        )
      }
      y += height
    })

    // E. Bottom Empty Bordered Spacer (5.0 mm) & Blank Notes Box (11.0 mm)
    doc.rect(bannerX, y, bannerW, 5.0)
    y += 5.0
    doc.rect(bannerX, y, bannerW, 11.0)

    // F. Right-Side 3D Preview Pictures (first page of each 3D project only; blank for OCR projects)
    const blockProject = block.jobId ? projects?.[block.jobId] : null
    const isOcrPage =
      blockProject?.sourceType === 'ocr' || blockProject?.has3dModel === false
    if (
      !isOcrPage &&
      block.chunkIdx === 0 &&
      projectSnapshots &&
      typeof projectSnapshots === 'object'
    ) {
      const views =
        projectSnapshots[block.jobId] ||
        (isConsolidated
          ? projectSnapshots[activeProjectId] || Object.values(projectSnapshots)[0]
          : null) ||
        null

      if (views) {
        const picPlacements = [
          { dataUrl: views.frontIso, x: 191.65, y: 10.0, w: 48.5, h: 40.4 },
          { dataUrl: views.backIso, x: 242.15, y: 10.0, w: 48.5, h: 40.4 },
          { dataUrl: views.explodedIso, x: 191.65, y: 53.4, w: 99.0, h: 53.6 },
          { dataUrl: views.frontElevation, x: 191.65, y: 110.0, w: 99.0, h: 53.6 },
        ]

        picPlacements.forEach(({ dataUrl, x, y: py, w, h }) => {
          if (!dataUrl || typeof dataUrl !== 'string') return
          try {
            doc.addImage(dataUrl, 'PNG', x, py, w, h, undefined, 'FAST')
            doc.setDrawColor(209, 213, 219)
            doc.setLineWidth(0.15)
            doc.rect(x, py, w, h)
          } catch (imgErr) {
            console.warn('Skipped invalid PDF 3D image:', imgErr)
          }
        })
        doc.setDrawColor(0, 0, 0)
        doc.setLineWidth(0.22)
      }
    }
  })

  return doc
}

/**
 * Generates and downloads a print-ready A4 Landscape `.pdf` cutting list
 * matching the Excel template with embedded 3D preview images.
 */
export async function exportToPDF(cutlist = [], options = {}) {
  const opts = typeof options === 'string' ? { filename: options } : options || {}
  const {
    filename = 'Rome_Cabinets_Cutting_List.pdf',
    unit = 'mm',
    projects = {},
    selectedJobs = [],
    activeProjectId = null,
    isConsolidated = false,
    projectSnapshots = {},
  } = opts

  const doc = buildCuttingListPdfDoc(cutlist, {
    unit,
    projects,
    selectedJobs,
    activeProjectId,
    isConsolidated,
    projectSnapshots,
  })

  const baseName = String(filename || 'Rome_Cabinets_Cutting_List.pdf').replace(
    /\.(pdf|csv|xlsx|xls)$/i,
    ''
  )
  const finalPdfFilename = `${baseName}.pdf`

  if (typeof document !== 'undefined' && typeof URL !== 'undefined') {
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', finalPdfFilename)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return true
  }

  doc.save(finalPdfFilename)
  return true
}

// Aliases so all existing or alternative call sites across App.jsx, CuttingListTable.jsx, and Header.jsx remain seamless
export const exportToExcelXml = exportToExcelXlsx
export const exportToExcel = exportToExcelXlsx
export const exportCuttingListToCsv = exportToExcelXlsx
export const exportToCsv = exportToCSV
export const exportCuttingListToPrintablePdf = exportToPDF
export const exportToPdf = exportToPDF
