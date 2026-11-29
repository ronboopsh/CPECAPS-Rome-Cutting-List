/**
 * ============================================================================
 * FASTAPI REST CLIENT (`src/utils/api.js`)
 * Connects the React frontend to the FastAPI backend (`backend/main.py`) with
 * seamless local fallback when running in frontend-only mode.
 * ============================================================================
 */

import { aggregateProjectCutlists, sortPartsForRipCuts } from './aggregator'

const API_BASE_URL = (
  import.meta.env.VITE_API_URL || "http://localhost:8000"
).replace(/\/$/, "");

const OCR_REQUEST_TIMEOUT_MS = 90000
const OCR_MAX_RAW_BYTES = Math.round(1.2 * 1024 * 1024)

/**
 * Downscales large phone camera photos (e.g. 12 MP+) on the client before OCR
 * upload so Render Free Tier's 512 MB RAM container never has to decode giant
 * multi-megapixel bitmaps. Preserves EXIF portrait orientation and falls back
 * gracefully to the original File on any browser error.
 */
export async function downscaleImageForOcr(file, maxDim = 1100, quality = 0.85) {
  if (!file || typeof window === 'undefined' || typeof document === 'undefined') {
    return file
  }

  let bitmap = null
  let objectUrl = null
  let canvas = null

  try {
    let srcDrawable = null
    let origW = 0
    let origH = 0

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      } catch {
        bitmap = await createImageBitmap(file)
      }
      srcDrawable = bitmap
      origW = bitmap.width
      origH = bitmap.height
    } else {
      objectUrl = URL.createObjectURL(file)
      const img = await new Promise((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = (err) => reject(err)
        el.src = objectUrl
      })
      srcDrawable = img
      origW = img.naturalWidth || img.width
      origH = img.naturalHeight || img.height
    }

    if (!origW || !origH) {
      return file
    }

    const longestEdge = Math.max(origW, origH)
    if (longestEdge <= maxDim && file.size <= OCR_MAX_RAW_BYTES) {
      return file
    }

    const scale = longestEdge > maxDim ? maxDim / longestEdge : 1
    const targetW = Math.max(1, Math.round(origW * scale))
    const targetH = Math.max(1, Math.round(origH * scale))

    canvas = document.createElement('canvas')
    canvas.width = targetW
    canvas.height = targetH
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return file
    }

    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, targetW, targetH)
    ctx.drawImage(srcDrawable, 0, 0, targetW, targetH)

    const blob = await new Promise((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', quality)
    })

    if (!blob) {
      return file
    }

    const baseName = String(file.name || 'cutlist_scan').replace(/\.[^/.]+$/, '') || 'cutlist_scan'
    return new File([blob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    })
  } catch {
    return file
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      try {
        bitmap.close()
      } catch {
        // ignore close error
      }
    }
    if (objectUrl) {
      try {
        URL.revokeObjectURL(objectUrl)
      } catch {
        // ignore revoke error
      }
    }
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
  }
}

export async function uploadCadFileApi(file) {
  try {
    const formData = new FormData()
    formData.append('file', file)
    const response = await fetch(`${API_BASE_URL}/api/upload-cad`, {
      method: 'POST',
      body: formData,
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } catch {
    return {
      status: 'local_fallback',
      fileName: file?.name || 'sample_cabinet.dae',
    }
  }
}

export async function uploadOcrImageApi(file) {
  // No silent fallback here: if OCR fails, the caller must show a real error.
  const preparedFile = await downscaleImageForOcr(file)
  const formData = new FormData()
  formData.append('file', preparedFile)

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), OCR_REQUEST_TIMEOUT_MS)

  let response
  try {
    response = await fetch(`${API_BASE_URL}/api/upload-ocr`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    })
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(
        'OCR server took too long to respond (Render free tier may be waking up). Please retry in a few seconds.'
      )
    }
    throw new Error(`Cannot reach the OCR server. Is the backend running on ${API_BASE_URL}?`)
  } finally {
    clearTimeout(timeoutId)
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`
    try {
      detail = (await response.json()).detail || detail
    } catch {
      /* response was not JSON */
    }
    throw new Error(detail)
  }
  return await response.json()
}

export async function aggregateProjectsApi(partsList = []) {
  try {
    const response = await fetch(`${API_BASE_URL}/api/aggregate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parts: partsList }),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } catch {
    const aggregated = aggregateProjectCutlists(partsList)
    const sorted = sortPartsForRipCuts(aggregated.parts)
    return {
      parts: sorted.parts,
      stats: aggregated.stats,
      fenceSetupsCount: sorted.fenceSetupsCount,
    }
  }
}
