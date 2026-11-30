import React, { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { ColladaLoader } from 'three/addons/loaders/ColladaLoader.js'
import { Box, Layers, Search, RefreshCw, Maximize2, Minimize2 } from 'lucide-react'
import { formatDimensionByUnit, normalizeUnitCode } from '../utils/exporter'
import {
  classifyCabinetPanels,
  normalizeLoadedCabinetModel,
  computeTightOBBDimensions,
  isAmbiguousCadName,
  triangulateObjNgons,
  buildCleanEdgesGeometry,
} from '../utils/panelClassifier'

/**
 * Interactive 3D WebGL Cabinet Viewer (`src/components/CabinetWireframe.jsx`)
 * Supports:
 *  - Compound 3D Mesh Decomposition (`minDim > 25 mm`) into discrete flat boards
 *  - Redundant Top Face Merging (cubby top face flush beneath cabinet Top Panel)
 *  - Automated Panel Role Classification via 3D Bounding Box geometry analysis
 *  - Interactive Exploded View vector engine (0 mm to 120 mm orthogonal displacement)
 *  - Persistent DOM mounting across normal & fullscreen modes (`meshListRef.current`)
 */

const EXPLODE_MAX_DISTANCE_MM = 120
const EXPLODE_TRANSITION_MS = 400

// 1. Job #1 Preset: Base Kitchen Cabinet (750mm W x 500mm H x 500mm D)
const KITCHEN_CABINET_PANELS = [
  { key: 'k-left-side', partName: 'Left Side Panel', category: 'side', dims: [18, 500, 500], pos: [-366, 0, 0], dimsMm: [750, 500, 18], displayDims: '750 × 500 × 18 mm' },
  { key: 'k-right-side', partName: 'Right Side Panel', category: 'side', dims: [18, 500, 500], pos: [366, 0, 0], dimsMm: [750, 500, 18], displayDims: '750 × 500 × 18 mm' },
  { key: 'k-top-panel', partName: 'Top Panel', category: 'top', dims: [750, 18, 500], pos: [0, 241, 0], dimsMm: [600, 500, 18], displayDims: '600 × 500 × 18 mm' },
  { key: 'k-bottom-deck', partName: 'Bottom Panel', category: 'bottom', dims: [714, 18, 480], pos: [0, -181, 0], dimsMm: [564, 480, 18], displayDims: '564 × 480 × 18 mm' },
  { key: 'k-mid-shelf', partName: 'Shelf #1', category: 'shelf', dims: [714, 18, 460], pos: [0, 25, -10], dimsMm: [564, 460, 18], displayDims: '564 × 460 × 18 mm' },
  { key: 'k-top-stretcher-f', partName: 'Top Stretcher', category: 'stretcher', dims: [714, 18, 100], pos: [0, 214, 190], dimsMm: [564, 100, 18], displayDims: '564 × 100 × 18 mm' },
  { key: 'k-top-stretcher-b', partName: 'Top Stretcher', category: 'stretcher', dims: [714, 18, 100], pos: [0, 214, -190], dimsMm: [564, 100, 18], displayDims: '564 × 100 × 18 mm' },
  { key: 'k-door-left', partName: 'Front Face / Door', category: 'door', dims: [354, 410, 18], pos: [-180, 24, 252], dimsMm: [746, 296, 18], displayDims: '746 × 296 × 18 mm' },
  { key: 'k-door-right', partName: 'Front Face / Door', category: 'door', dims: [354, 410, 18], pos: [180, 24, 252], dimsMm: [746, 296, 18], displayDims: '746 × 296 × 18 mm' },
]

// 2. Job #2 Preset: Tall Wardrobe Carcass (900mm W x 2100mm H x 600mm D)
const WARDROBE_CABINET_PANELS = [
  { key: 'w-left-gable', partName: 'Left Side Panel', category: 'side', dims: [18, 2100, 600], pos: [-441, 0, 0], dimsMm: [2100, 600, 18], displayDims: '2100 × 600 × 18 mm' },
  { key: 'w-right-gable', partName: 'Right Side Panel', category: 'side', dims: [18, 2100, 600], pos: [441, 0, 0], dimsMm: [2100, 600, 18], displayDims: '2100 × 600 × 18 mm' },
  { key: 'w-center-divider', partName: 'Center Gable / Divider', category: 'divider', dims: [18, 1512, 560], pos: [0, -185, -10], dimsMm: [1512, 560, 18], displayDims: '1512 × 560 × 18 mm' },
  { key: 'w-top-cap', partName: 'Top Panel', category: 'top', dims: [900, 18, 600], pos: [0, 1041, 0], dimsMm: [900, 600, 18], displayDims: '900 × 600 × 18 mm' },
  { key: 'w-bottom-deck', partName: 'Bottom Panel', category: 'bottom', dims: [864, 18, 580], pos: [0, -950, 0], dimsMm: [864, 580, 18], displayDims: '864 × 580 × 18 mm' },
  { key: 'w-upper-shelf', partName: 'Upper Fixed Shelf', category: 'shelf', dims: [864, 18, 560], pos: [0, 580, -10], dimsMm: [864, 560, 18], displayDims: '864 × 560 × 18 mm' },
  { key: 'w-mid-shelf-1', partName: 'Right-Bay Cubby Shelf', category: 'shelf', dims: [423, 18, 560], pos: [215, 120, -10], dimsMm: [423, 560, 18], displayDims: '423 × 560 × 18 mm' },
  { key: 'w-mid-shelf-2', partName: 'Right-Bay Cubby Shelf', category: 'shelf', dims: [423, 18, 560], pos: [215, -350, -10], dimsMm: [423, 560, 18], displayDims: '423 × 560 × 18 mm' },
  { key: 'w-valance-rail', partName: 'Valance Rail', category: 'rail', dims: [864, 100, 18], pos: [0, -1000, 282], dimsMm: [864, 100, 18], displayDims: '864 × 100 × 18 mm' },
]

// 3. Job #3 Preset: 3-Tier Workshop Drawer Bank Carcass (750mm W x 750mm H x 500mm D)
const DRAWER_BANK_PANELS = [
  { key: 'd-left-side', partName: 'Left Side Panel', category: 'side', dims: [18, 750, 500], pos: [-366, 0, 0], dimsMm: [750, 500, 18], displayDims: '750 × 500 × 18 mm' },
  { key: 'd-right-side', partName: 'Right Side Panel', category: 'side', dims: [18, 750, 500], pos: [366, 0, 0], dimsMm: [750, 500, 18], displayDims: '750 × 500 × 18 mm' },
  { key: 'd-top-stretcher-f', partName: 'Top Stretcher', category: 'stretcher', dims: [714, 18, 100], pos: [0, 366, 195], dimsMm: [564, 100, 18], displayDims: '564 × 100 × 18 mm' },
  { key: 'd-top-stretcher-b', partName: 'Top Stretcher', category: 'stretcher', dims: [714, 18, 100], pos: [0, 366, -195], dimsMm: [564, 100, 18], displayDims: '564 × 100 × 18 mm' },
  { key: 'd-bottom-stretcher', partName: 'Bottom Panel', category: 'bottom', dims: [714, 18, 480], pos: [0, -330, 0], dimsMm: [564, 480, 18], displayDims: '564 × 480 × 18 mm' },
  { key: 'd-front-top', partName: 'Front Face / Door', category: 'door', dims: [738, 210, 18], pos: [0, 235, 255], dimsMm: [746, 296, 18], displayDims: '746 × 296 × 18 mm' },
  { key: 'd-box-top-l', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [-330, 235, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
  { key: 'd-box-top-r', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [330, 235, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
  { key: 'd-front-mid', partName: 'Front Face / Door', category: 'door', dims: [738, 210, 18], pos: [0, 10, 255], dimsMm: [746, 296, 18], displayDims: '746 × 296 × 18 mm' },
  { key: 'd-box-mid-l', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [-330, 10, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
  { key: 'd-box-mid-r', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [330, 10, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
  { key: 'd-front-bot', partName: 'Front Face / Door', category: 'door', dims: [738, 210, 18], pos: [0, -215, 255], dimsMm: [746, 296, 18], displayDims: '746 × 296 × 18 mm' },
  { key: 'd-box-bot-l', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [-330, -215, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
  { key: 'd-box-bot-r', partName: 'Drawer Box Side', category: 'drawer_side', dims: [18, 160, 450], pos: [330, -215, 15], dimsMm: [450, 160, 18], displayDims: '450 × 160 × 18 mm' },
]

const PRESET_CONFIGS = {
  kitchen: {
    panels: KITCHEN_CABINET_PANELS,
    title: 'Job #1: Base Kitchen Cabinet',
    label: 'Job #1: Base Kitchen Cabinet (750 × 500 × 500 mm)',
    bounds: { w: 750, d: 500, h: 500 },
  },
  wardrobe: {
    panels: WARDROBE_CABINET_PANELS,
    title: 'Job #2: Tall Wardrobe Carcass',
    label: 'Job #2: Tall Wardrobe Carcass (900 × 600 × 2100 mm)',
    bounds: { w: 900, d: 600, h: 2100 },
  },
  drawer_bank: {
    panels: DRAWER_BANK_PANELS,
    title: 'Job #3: 3-Tier Drawer Bank',
    label: 'Job #3: 3-Tier Drawer Bank (750 × 500 × 750 mm)',
    bounds: { w: 750, d: 500, h: 750 },
  },
}

/**
 * Computes the tightest 3D minimum bounding box extents `[L, W, H]` (sorted descending: `L >= W >= H`)
 * for an ornament or panel mesh using local unrotated dimensions + 3D OBB angular sweep.
 */
function computeMinimumBoundingBoxExtents(mesh, fallbackDx = 50, fallbackDy = 38, fallbackDz = 38) {
  const localDims = mesh?.userData?.localDimensionsMm || null
  if (mesh?.geometry) {
    const obb = computeTightOBBDimensions(mesh.geometry, localDims)
    if (obb && obb.l > 0 && obb.w > 0 && obb.h > 0) {
      return [obb.l, obb.w, obb.h]
        .map((v) => Math.max(2, Math.round(v)))
        .sort((a, b) => b - a)
    }
  }
  return [fallbackDx, fallbackDy, fallbackDz]
    .map((v) => Math.max(2, Math.round(v)))
    .sort((a, b) => b - a)
}

/**
 * Matches a 3D mesh's metadata with the active row in the Cutting List table.
 */
function doesMeshMatchSelectedPart(
  meshUserData,
  selectedPart,
  selectedPartName,
  selectedPartIndex,
  meshUuid = null
) {
  if (!selectedPart && !selectedPartName && (selectedPartIndex == null || selectedPartIndex < 0)) {
    return false
  }

  const effectiveUuid = meshUserData.meshUuid || meshUserData.key || meshUuid || null

  // 1. Multi-Mesh Selection Sync via `selectedPart.meshUuids` (highlights all consolidated panel or ornament meshes simultaneously)
  if (
    effectiveUuid &&
    Array.isArray(selectedPart?.meshUuids) &&
    selectedPart.meshUuids.length > 0
  ) {
    return (
      selectedPart.meshUuids.includes(effectiveUuid) ||
      (meshUuid && selectedPart.meshUuids.includes(meshUuid))
    )
  }
  if (effectiveUuid && selectedPart?.meshUuid) {
    return (
      selectedPart.meshUuid === effectiveUuid ||
      (meshUuid && selectedPart.meshUuid === meshUuid)
    )
  }

  // 2. Multi-Panel Index Sync via `selectedPart.panelIndices`
  if (
    typeof meshUserData.panelIndex === 'number' &&
    Array.isArray(selectedPart?.panelIndices) &&
    selectedPart.panelIndices.length > 0
  ) {
    return selectedPart.panelIndices.includes(meshUserData.panelIndex)
  }

  // 3. Direct unique part ID match (for single-mesh extracted 3D CAD parts or ornaments)
  if (selectedPart?.id != null && meshUserData.partId != null) {
    if (meshUserData.partId === selectedPart.id) return true
    if (
      (String(selectedPart.id).startsWith('cad-') ||
        String(selectedPart.id).startsWith('orn-')) &&
      !selectedPart?.consolidated
    ) {
      return false
    }
  }

  // 3b. Ornament vs. standard sheet panel isolation
  const isMeshOrnament = Boolean(meshUserData.isOrnament || meshUserData.isHardware)
  const isTargetOrnament = Boolean(selectedPart?.isOrnament)
  if (isMeshOrnament !== isTargetOrnament) {
    return false
  }

  // 4. Direct unique panelIndex match when present on an unconsolidated row
  if (
    !selectedPart?.consolidated &&
    typeof selectedPart?.panelIndex === 'number' &&
    typeof meshUserData.panelIndex === 'number'
  ) {
    return meshUserData.panelIndex === selectedPart.panelIndex
  }

  const targetName = String(
    selectedPart?.panelRole ||
      selectedPart?.part ||
      selectedPart?.part_name ||
      selectedPartName ||
      ''
  )
    .toLowerCase()
    .trim()

  if (!targetName) {
    if (
      typeof selectedPartIndex === 'number' &&
      selectedPartIndex >= 0 &&
      meshUserData.partIndex === selectedPartIndex
    ) {
      return true
    }
    return false
  }

  const meshRole = String(meshUserData.panelRole || '')
    .toLowerCase()
    .trim()
  const meshName = String(meshUserData.partName || meshUserData.name || '')
    .toLowerCase()
    .trim()
  const category = String(meshUserData.category || '').toLowerCase()

  // Strict Stretcher / Rail Isolation: never match a stretcher/rail with a Top Panel or Shelf
  const isMeshStretcherOrRail =
    category === 'stretcher' ||
    category === 'rail' ||
    meshRole.includes('stretcher') ||
    meshRole.includes('rail') ||
    meshRole.includes('valance') ||
    meshName.includes('stretcher') ||
    meshName.includes('rail') ||
    meshName.includes('valance')

  const isTargetStretcherOrRail =
    targetName.includes('stretcher') ||
    targetName.includes('rail') ||
    targetName.includes('valance')

  if (isMeshStretcherOrRail !== isTargetStretcherOrRail) {
    return false
  }

  // Strict Divider vs. Side Gable Isolation: never match a central divider with outer Side Gables
  const isMeshDivider =
    category === 'divider' ||
    meshRole.includes('divider') ||
    meshName.includes('divider')
  const isTargetDivider =
    targetName.includes('divider') || targetName.includes('partition')

  if (isMeshDivider !== isTargetDivider) {
    return false
  }

  // 3. Exact match on classified panelRole or partName (e.g., "Left Side Panel", "Divider L", "Shelf #1")
  if (meshRole && targetName === meshRole) return true
  if (meshName && targetName === meshName) return true

  // 4. Disambiguated directional/indexed role checks
  if (targetName === 'divider l') return meshRole === 'divider l'
  if (targetName === 'divider r') return meshRole === 'divider r'
  if (targetName.includes('left side')) return meshRole === 'left side panel'
  if (targetName.includes('right side')) return meshRole === 'right side panel'
  if (isTargetDivider) return isMeshDivider
  if (targetName.includes('bottom panel')) return meshRole === 'bottom panel' || category === 'bottom'
  if (targetName.includes('back panel')) return meshRole === 'back panel'
  if (targetName.includes('front face')) return meshRole === 'front face / door' || category === 'door'

  const shelfMatch = targetName.match(/^shelf\s*#(\d+)$/)
  if (shelfMatch) {
    return meshRole === `shelf #${shelfMatch[1]}`
  }

  // 5. Consolidated / Preset category matches
  if (isTargetStretcherOrRail) {
    return isMeshStretcherOrRail
  }
  if (targetName.includes('top')) {
    return meshRole === 'top panel' || category === 'top'
  }
  if (targetName.includes('base shelf')) {
    return meshRole === 'bottom panel' || category === 'bottom'
  }
  if (targetName.includes('drawer') && targetName.includes('side')) {
    return category === 'drawer_side' || meshName.includes('drawer box side')
  }
  if (targetName.includes('side') || targetName.includes('gable')) {
    return (category === 'side' || meshRole.includes('side')) && !isMeshDivider
  }
  if (targetName.includes('shelf') || targetName.includes('shelves')) {
    return (category === 'shelf' || meshRole.startsWith('shelf')) && !isMeshStretcherOrRail
  }
  if (targetName.includes('door') || targetName.includes('front') || targetName.includes('slab')) {
    return category === 'door' || meshRole === 'front face / door'
  }

  if (
    typeof selectedPartIndex === 'number' &&
    selectedPartIndex >= 0 &&
    meshUserData.partIndex === selectedPartIndex
  ) {
    return true
  }

  return false
}

/**
 * Snaps a Three.js raycast hit point to the nearest 3D mesh vertex/bounding-box corner
 * (within 14 px) or edge midpoint (within 10 px) in screen space for SketchUp-style Tape Measure precision.
 */
function getSnappedHitPoint(hit, camera, rect) {
  if (!hit || !hit.object || !camera || !rect?.width || !rect?.height) {
    return { point: hit?.point?.clone() || new THREE.Vector3(), snapType: 'surface' }
  }

  const mesh = hit.object
  mesh.updateWorldMatrix(true, false)
  const worldMat = mesh.matrixWorld

  const projectToScreen = (worldPt) => {
    const p = worldPt.clone().project(camera)
    if (p.z > 1) return null
    return {
      x: (p.x + 1) * 0.5 * rect.width,
      y: (1 - p.y) * 0.5 * rect.height,
    }
  }

  const hitScreen = projectToScreen(hit.point)
  if (!hitScreen) {
    return { point: hit.point.clone(), snapType: 'surface' }
  }

  const vertexCandidates = []
  const midpointCandidates = []
  const posAttr = mesh.geometry?.attributes?.position

  if (hit.face && posAttr) {
    const vA = new THREE.Vector3().fromBufferAttribute(posAttr, hit.face.a).applyMatrix4(worldMat)
    const vB = new THREE.Vector3().fromBufferAttribute(posAttr, hit.face.b).applyMatrix4(worldMat)
    const vC = new THREE.Vector3().fromBufferAttribute(posAttr, hit.face.c).applyMatrix4(worldMat)
    vertexCandidates.push(vA, vB, vC)
    midpointCandidates.push(
      vA.clone().add(vB).multiplyScalar(0.5),
      vB.clone().add(vC).multiplyScalar(0.5),
      vC.clone().add(vA).multiplyScalar(0.5)
    )
  }

  if (mesh.geometry) {
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox()
    }
    const bb = mesh.geometry.boundingBox
    if (bb) {
      const xs = [bb.min.x, bb.max.x]
      const ys = [bb.min.y, bb.max.y]
      const zs = [bb.min.z, bb.max.z]
      for (let xi = 0; xi < 2; xi++) {
        for (let yi = 0; yi < 2; yi++) {
          for (let zi = 0; zi < 2; zi++) {
            vertexCandidates.push(
              new THREE.Vector3(xs[xi], ys[yi], zs[zi]).applyMatrix4(worldMat)
            )
          }
        }
      }
    }
  }

  let bestVertex = null
  let bestVertexDist = 14
  for (let i = 0; i < vertexCandidates.length; i++) {
    const pt = vertexCandidates[i]
    const sc = projectToScreen(pt)
    if (!sc) continue
    const d = Math.hypot(sc.x - hitScreen.x, sc.y - hitScreen.y)
    if (d <= bestVertexDist) {
      bestVertexDist = d
      bestVertex = pt
    }
  }
  if (bestVertex) {
    return { point: bestVertex, snapType: 'vertex' }
  }

  let bestMid = null
  let bestMidDist = 10
  for (let i = 0; i < midpointCandidates.length; i++) {
    const pt = midpointCandidates[i]
    const sc = projectToScreen(pt)
    if (!sc) continue
    const d = Math.hypot(sc.x - hitScreen.x, sc.y - hitScreen.y)
    if (d <= bestMidDist) {
      bestMidDist = d
      bestMid = pt
    }
  }
  if (bestMid) {
    return { point: bestMid, snapType: 'midpoint' }
  }

  return { point: hit.point.clone(), snapType: 'surface' }
}

/**
 * Classifies whether a 3D Tape Measure segment is axis-aligned (SketchUp Red/Blue/Green)
 * or an arbitrary diagonal (Rome Industrial Yellow).
 */
function getMeasurementAxisStyle(p1, p2) {
  if (!p1 || !p2) return { color: '#FACC15', axisLabel: '3D' }
  const dx = Math.abs(p2.x - p1.x)
  const dy = Math.abs(p2.y - p1.y)
  const dz = Math.abs(p2.z - p1.z)
  const dist = p1.distanceTo(p2)
  if (dist < 1e-4) return { color: '#FACC15', axisLabel: '3D' }
  if (dy / dist < 0.03 && dz / dist < 0.03) return { color: '#EF4444', axisLabel: 'X' }
  if (dx / dist < 0.03 && dz / dist < 0.03) return { color: '#3B82F6', axisLabel: 'Y' }
  if (dx / dist < 0.03 && dy / dist < 0.03) return { color: '#22C55E', axisLabel: 'Z' }
  return { color: '#FACC15', axisLabel: '3D' }
}

function SelectToolIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
      <path
        d="M6.5 3.5L17.5 13.5L12.6 14.3L15.1 19.7L12.6 20.8L10.1 15.4L6.5 18.8V3.5Z"
        fill="#1E3A5F"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function TapeMeasureToolIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
      <path
        d="M9.2 15.4L5.5 19.1L4.2 17.8"
        stroke="#1E3A5F"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect
        x="7.2"
        y="5.2"
        width="11.2"
        height="11.2"
        rx="3.2"
        transform="rotate(-22 12.8 10.8)"
        fill="#E0F2FE"
        stroke="#1E3A5F"
        strokeWidth="1.6"
      />
      <circle cx="13.2" cy="10.6" r="2.7" fill="#EA3C12" />
    </svg>
  )
}

function PanToolIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
      <path d="M4.5 6.5H19.5" stroke="#EA3C12" strokeWidth="1.8" strokeLinecap="round" />
      <path
        d="M6.8 4.4L4.2 6.5L6.8 8.6"
        stroke="#EA3C12"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M17.2 4.4L19.8 6.5L17.2 8.6"
        stroke="#EA3C12"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.5 13.8V9.2C9.5 8.5 10.7 8.5 10.7 9.2V13.2M10.7 13.2V8.4C10.7 7.7 12.1 7.7 12.1 8.4V13.2M12.1 13.2V8.9C12.1 8.2 13.5 8.2 13.5 8.9V13.4M13.5 13.4V10.1C13.5 9.4 14.8 9.4 14.8 10.1V15.5C14.8 18.1 13.2 19.8 10.9 19.8C8.8 19.8 7.6 18.5 6.7 16.4L5.8 14.4C5.4 13.7 6.3 13 7 13.5L9.5 15.2"
        fill="#E0F2FE"
        stroke="#1E3A5F"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function ZoomExtentsToolIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" fill="#E0F2FE" stroke="#1E3A5F" strokeWidth="1.6" />
      <line x1="8.9" y1="15.1" x2="5.4" y2="18.6" stroke="#1E3A5F" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M4.5 8.5L4.5 4.5H8.5M4.5 4.5L8.2 8.2" stroke="#EA3C12" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15.5 4.5H19.5V8.5M19.5 4.5L15.8 8.2" stroke="#EA3C12" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.5 15.5V19.5H15.5M19.5 19.5L15.8 15.8" stroke="#EA3C12" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const FULLSCREEN_WAREHOUSE_TOOLS = [
  {
    id: 'select',
    label: 'Select',
    shortcut: 'Space',
    tooltip: 'Select (Space): Click on an object to select.',
    hint: 'Click: Select · Drag: Orbit · Right-drag: Pan · Scroll: Zoom',
    touchHint: 'Tap to select · Drag to orbit · Pinch to zoom',
    Icon: SelectToolIcon,
  },
  {
    id: 'measure',
    label: 'Tape Measure',
    shortcut: 'T',
    tooltip: 'Tape Measure (T): Click two points to measure the distance between them.',
    hint: 'Click two points to measure · Right-drag: Orbit · Esc: Clear',
    touchHint: 'Tap two points to measure',
    Icon: TapeMeasureToolIcon,
  },
  {
    id: 'pan',
    label: 'Pan',
    shortcut: 'H',
    tooltip: 'Pan (H): Click and drag to move left, right, up, or down.',
    hint: 'Drag to pan view · Right-drag: Orbit · Scroll: Zoom',
    touchHint: 'Drag to pan view · Pinch to zoom',
    Icon: PanToolIcon,
  },
  {
    id: 'zoomExtents',
    label: 'Zoom Extents',
    shortcut: 'Ctrl+Shift+E',
    tooltip: 'Zoom Extents (Ctrl+Shift+E): Click the icon to make the whole model visible.',
    hint: '',
    touchHint: '',
    isAction: true,
    Icon: ZoomExtentsToolIcon,
  },
]

const CabinetWireframe = forwardRef(function CabinetWireframe(
  {
    activeProjectId = null,
    onSnapshotsReady = null,
    unit = 'mm',
    zoom = 1,
    rotation = 0,
    selectedPart = null,
    selectedPartIndex = null,
    selectedPartName = '',
    parts = [],
    presetType = 'kitchen',
    modelFile = null,
    modelUrl = null,
    onSelectPart = null,
    onModelPartsExtracted = null,
    focusTrigger = 0,
    resetTrigger = 0,
    isExploded: externalIsExploded = undefined,
    onToggleExplode: externalOnToggleExplode = null,
    onFocusCamera = null,
    onResetCamera = null,
    onExpandViewer = null,
    onTriggerToast = null,
    isExpanded = false,
  },
  ref
) {
  const containerRef = useRef(null)
  const canvasRef = useRef(null)

  const sceneRef = useRef(null)
  const cameraRef = useRef(null)
  const rendererRef = useRef(null)
  const controlsRef = useRef(null)
  const gridHelperRef = useRef(null)
  const cabinetGroupRef = useRef(null)

  // Persistent ref array of active panel meshes indexed by cutting list order
  const meshListRef = useRef([])
  const isCustomModelRef = useRef(false)
  const defaultCameraPosRef = useRef(new THREE.Vector3(920, 680, 960))
  const defaultTargetRef = useRef(new THREE.Vector3(0, 0, 0))
  const cameraAnimFrameRef = useRef(null)

  // Interactive Exploded View state (0.0 = assembled, 1.0 = 120mm exploded)
  const [internalExploded, setInternalExploded] = useState(false)
  const isExploded =
    typeof externalIsExploded === 'boolean' ? externalIsExploded : internalExploded
  const [explodeProgress, setExplodeProgress] = useState(0)
  const explodeProgressRef = useRef(0)
  const explodeAnimFrameRef = useRef(null)

  const hasActiveProject = Boolean(activeProjectId)
  const [hoveredPanel, setHoveredPanel] = useState(null)
  const [modelStatusInfo, setModelStatusInfo] = useState(() =>
    activeProjectId
      ? {
          kind: 'preset',
          title: PRESET_CONFIGS.kitchen.title,
          bounds: PRESET_CONFIGS.kitchen.bounds,
        }
      : {
          kind: 'empty',
          text: '',
        }
  )
  const [modelBoundsSummary, setModelBoundsSummary] = useState(
    activeProjectId ? PRESET_CONFIGS.kitchen.bounds : { w: 0, d: 0, h: 0 }
  )

  // SketchUp 3D Warehouse Fullscreen Toolbar & 3D Tape Measure state
  const [activeTool, setActiveTool] = useState('select')
  const [hoveredToolId, setHoveredToolId] = useState(null)
  const [measurementInfo, setMeasurementInfo] = useState(null)

  const activeToolRef = useRef('select')
  activeToolRef.current = activeTool
  const isExpandedRef = useRef(isExpanded)
  isExpandedRef.current = isExpanded
  const unitRef = useRef(unit)
  unitRef.current = unit
  const onTriggerToastRef = useRef(onTriggerToast)
  onTriggerToastRef.current = onTriggerToast
  const onExpandViewerRef = useRef(onExpandViewer)
  onExpandViewerRef.current = onExpandViewer
  const activeProjectIdRef = useRef(activeProjectId)
  activeProjectIdRef.current = activeProjectId
  const onSnapshotsReadyRef = useRef(onSnapshotsReady)
  onSnapshotsReadyRef.current = onSnapshotsReady
  const snapshotCacheRef = useRef(new Map())

  const measureStateRef = useRef({
    start: null,
    end: null,
    hover: null,
    startSnap: null,
    endSnap: null,
    hoverSnap: null,
    locked: false,
  })
  const measureHaloLineRef = useRef(null)
  const measureLineRef = useRef(null)
  const measureStartMarkRef = useRef(null)
  const measureEndMarkRef = useRef(null)
  const measureHoverMarkRef = useRef(null)
  const measurePillRef = useRef(null)
  const measurePillTextRef = useRef(null)

  const partsRef = useRef(parts)
  partsRef.current = parts
  const selectedPartRef = useRef(selectedPart)
  selectedPartRef.current = selectedPart
  const selectedPartIndexRef = useRef(selectedPartIndex)
  selectedPartIndexRef.current = selectedPartIndex
  const selectedPartNameRef = useRef(selectedPartName)
  selectedPartNameRef.current = selectedPartName
  const onSelectPartRef = useRef(onSelectPart)
  onSelectPartRef.current = onSelectPart
  const onModelPartsExtractedRef = useRef(onModelPartsExtracted)
  onModelPartsExtractedRef.current = onModelPartsExtracted

  const hideMeasurementOverlay = () => {
    if (measureHaloLineRef.current) measureHaloLineRef.current.style.display = 'none'
    if (measureLineRef.current) measureLineRef.current.style.display = 'none'
    if (measureStartMarkRef.current) measureStartMarkRef.current.style.display = 'none'
    if (measureEndMarkRef.current) measureEndMarkRef.current.style.display = 'none'
    if (measureHoverMarkRef.current) measureHoverMarkRef.current.style.display = 'none'
    if (measurePillRef.current) measurePillRef.current.style.display = 'none'
  }

  const clearMeasurement = () => {
    measureStateRef.current = {
      start: null,
      end: null,
      hover: null,
      startSnap: null,
      endSnap: null,
      hoverSnap: null,
      locked: false,
    }
    hideMeasurementOverlay()
    setMeasurementInfo(null)
  }

  const selectTool = (nextTool) => {
    if (nextTool !== 'measure') {
      clearMeasurement()
    }
    activeToolRef.current = nextTool
    setActiveTool(nextTool)
  }

  const activeUnit = normalizeUnitCode(unit)

  const fmt = (mm) => `${formatDimensionByUnit(mm, activeUnit)} ${activeUnit}`

  const formatPanelDims = (dimsMm, subPanelsMm = null, fallbackStr = '') => {
    if (Array.isArray(subPanelsMm) && subPanelsMm.length > 1) {
      return `${subPanelsMm
        .map(
          (s) =>
            `${formatDimensionByUnit(s[0], activeUnit)} × ${formatDimensionByUnit(s[1], activeUnit)} × ${formatDimensionByUnit(s[2], activeUnit)}`
        )
        .join(' + ')} ${activeUnit}`
    }
    if (Array.isArray(dimsMm) && dimsMm.length === 3) {
      return `${fmt(dimsMm[0])} × ${fmt(dimsMm[1])} × ${fmt(dimsMm[2])}`
    }
    return fallbackStr
  }

  const modelStatus =
    modelStatusInfo.kind === 'preset'
      ? `${modelStatusInfo.title} (${formatDimensionByUnit(modelStatusInfo.bounds.w, activeUnit)} × ${formatDimensionByUnit(modelStatusInfo.bounds.d, activeUnit)} × ${formatDimensionByUnit(modelStatusInfo.bounds.h, activeUnit)} ${activeUnit})`
      : modelStatusInfo.text

  // Interpolate mesh positions along their orthogonal outward explosion vectors
  const updateExplodedPositions = (progressVal, explodeDistance = EXPLODE_MAX_DISTANCE_MM) => {
    const meshes = meshListRef.current
    if (!meshes || meshes.length === 0) return

    meshes.forEach((mesh) => {
      if (mesh.userData?.basePosition && mesh.userData?.explodeDir) {
        mesh.position
          .copy(mesh.userData.basePosition)
          .addScaledVector(mesh.userData.explodeDir, explodeDistance * progressVal)
      }
    })
    cabinetGroupRef.current?.updateMatrixWorld(true)
  }

  // Animate `explodeProgress` smoothly over 400ms using `requestAnimationFrame` lerp
  const animateExplodeTo = (targetProgress) => {
    const clampedTarget = Math.min(1, Math.max(0, targetProgress))
    const startProgress = explodeProgressRef.current
    const startTime = performance.now()

    if (explodeAnimFrameRef.current) {
      cancelAnimationFrame(explodeAnimFrameRef.current)
      explodeAnimFrameRef.current = null
    }

    if (Math.abs(clampedTarget - startProgress) < 0.001) {
      explodeProgressRef.current = clampedTarget
      setExplodeProgress(clampedTarget)
      updateExplodedPositions(clampedTarget)
      return
    }

    const stepTransition = (now) => {
      const elapsed = now - startTime
      const t = Math.min(1, Math.max(0, elapsed / EXPLODE_TRANSITION_MS))
      // Cubic ease-in-out lerp
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
      const currentProgress = startProgress + (clampedTarget - startProgress) * eased

      explodeProgressRef.current = currentProgress
      setExplodeProgress(currentProgress)
      updateExplodedPositions(currentProgress)

      if (t < 1) {
        explodeAnimFrameRef.current = requestAnimationFrame(stepTransition)
      } else {
        explodeProgressRef.current = clampedTarget
        setExplodeProgress(clampedTarget)
        updateExplodedPositions(clampedTarget)
        explodeAnimFrameRef.current = null
      }
    }

    explodeAnimFrameRef.current = requestAnimationFrame(stepTransition)
  }

  // Sync external `isExploded` prop if controlled from parent
  useEffect(() => {
    if (typeof externalIsExploded === 'boolean') {
      animateExplodeTo(externalIsExploded ? 1.0 : 0.0)
    }
  }, [externalIsExploded])

  const handleToggleExplode = () => {
    const nextState = !isExploded
    setInternalExploded(nextState)
    animateExplodeTo(nextState ? 1.0 : 0.0)
    if (typeof externalOnToggleExplode === 'function') {
      externalOnToggleExplode(nextState)
    }
  }

  // Dispose all children inside a Three.js Group
  const clearGroup = (group) => {
    if (!group) return
    while (group.children.length > 0) {
      const child = group.children[0]
      group.remove(child)
      child.traverse?.((obj) => {
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose())
          } else {
            obj.material.dispose()
          }
        }
      })
    }
    meshListRef.current = []
  }

  // Highlight mesh by Cutting List row index or active part metadata
  const highlightMeshByIndex = (targetIndex = selectedPartIndexRef.current) => {
    const meshes = meshListRef.current
    if (!meshes || meshes.length === 0) return

    const activePart = selectedPartRef.current
    const activeName = selectedPartNameRef.current
    const isUploadedModel = isCustomModelRef.current

    const matchFlags = meshes.map((mesh, idx) => {
      if (
        doesMeshMatchSelectedPart(
          mesh.userData,
          activePart,
          activeName,
          targetIndex,
          mesh.uuid
        )
      ) {
        return true
      }
      if (
        !activePart &&
        !activeName &&
        typeof targetIndex === 'number' &&
        targetIndex >= 0 &&
        idx === targetIndex
      ) {
        return true
      }
      return false
    })

    // Enforce strict Highlight-to-Quantity parity (`highlightedCount <= activePart.qty`)
    const maxExpectedHighlights = activePart
      ? Math.max(
          1,
          Number(activePart.qty) || 1,
          Array.isArray(activePart.meshUuids) ? activePart.meshUuids.length : 1
        )
      : Infinity
    let highlightedSoFar = 0
    for (let i = 0; i < matchFlags.length; i++) {
      if (matchFlags[i]) {
        if (highlightedSoFar < maxExpectedHighlights) {
          highlightedSoFar += 1
        } else {
          matchFlags[i] = false
        }
      }
    }

    const hasAnySelectedMesh = matchFlags.some(Boolean)

    meshes.forEach((mesh, idx) => {
      const isSelected = matchFlags[idx]

      if (mesh.material) {
        if (isSelected) {
          // Bright Industrial Yellow (#FACC15) with full visibility whether assembled or exploded
          mesh.material.color.setHex(0xfacc15)
          mesh.material.emissive.setHex(0xca8a04)
          mesh.material.emissiveIntensity = 0.25
          mesh.material.opacity = 0.98
          mesh.material.transparent = true
          mesh.material.depthWrite = true
        } else if (isUploadedModel) {
          if (mesh.userData?.isGlass) {
            mesh.material.color.setHex(0xdbeafe)
            mesh.material.roughness = 0.15
            mesh.material.metalness = 0.1
            mesh.material.emissive.setHex(0x000000)
            mesh.material.emissiveIntensity = 0
            mesh.material.opacity = hasAnySelectedMesh ? 0.16 : 0.32
            mesh.material.transparent = true
            mesh.material.depthWrite = false
          } else {
            mesh.material.color.setHex(0xf3f4f6)
            mesh.material.roughness = 0.4
            mesh.material.metalness = 0.05
            mesh.material.emissive.setHex(0x000000)
            mesh.material.emissiveIntensity = 0
            mesh.material.opacity = hasAnySelectedMesh ? 0.32 : 1.0
            mesh.material.transparent = hasAnySelectedMesh
            mesh.material.depthWrite = !hasAnySelectedMesh
          }
        } else {
          mesh.material.color.setHex(0x1f2937)
          mesh.material.emissive.setHex(0x000000)
          mesh.material.emissiveIntensity = 0
          mesh.material.opacity = 0.28
          mesh.material.transparent = true
          mesh.material.depthWrite = false
        }
        mesh.material.needsUpdate = true
      }

      const edgeLine = mesh.children.find((c) => c.userData?.isEdgeOutline)
      if (edgeLine && edgeLine.material) {
        if (isSelected) {
          edgeLine.material.color.setHex(0x111827)
          edgeLine.material.opacity = 1.0
        } else if (isUploadedModel) {
          edgeLine.material.color.setHex(0x1f2937)
          edgeLine.material.opacity = hasAnySelectedMesh ? 0.55 : 0.95
        } else {
          edgeLine.material.color.setHex(0x9ca3af)
          edgeLine.material.opacity = 0.75
        }
        edgeLine.material.needsUpdate = true
      }
    })
  }

  const applyVisualStyles = () => {
    highlightMeshByIndex(selectedPartIndex)
  }

  const cancelCameraAnimation = () => {
    if (cameraAnimFrameRef.current) {
      cancelAnimationFrame(cameraAnimFrameRef.current)
      cameraAnimFrameRef.current = null
    }
  }

  // Smoothly center camera & OrbitControls pivot onto a specific 3D panel mesh
  const centerCameraOnMesh = (targetMesh) => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!camera || !controls || !targetMesh) return

    targetMesh.updateWorldMatrix(true, false)
    const box = new THREE.Box3().setFromObject(targetMesh)
    if (box.isEmpty()) return

    cancelCameraAnimation()

    const endTarget = new THREE.Vector3()
    const size = new THREE.Vector3()
    box.getCenter(endTarget)
    box.getSize(size)

    const maxDim = Math.max(size.x, size.y, size.z, 1)
    const fov = camera.fov * (Math.PI / 180)
    const distance = Math.max((maxDim / (2 * Math.tan(fov / 2))) * 1.65, 120)

    const direction = camera.position.clone().sub(controls.target).normalize()
    if (direction.lengthSq() < 0.0001) {
      direction.set(1.15, 0.85, 1.25).normalize()
    }

    const startPos = camera.position.clone()
    const endPos = endTarget.clone().add(direction.multiplyScalar(distance))
    const startTarget = controls.target.clone()

    // Keep full-assembly zoom-out range intact while allowing close-up inspection
    camera.near = Math.min(camera.near || 1, Math.max(0.1, maxDim / 500))
    camera.far = Math.max(camera.far || 20000, maxDim * 50)
    camera.updateProjectionMatrix()
    controls.minDistance = Math.min(controls.minDistance || maxDim * 0.15, maxDim * 0.15)
    controls.maxDistance = Math.max(controls.maxDistance || maxDim * 12, maxDim * 12)

    const durationMs = 320
    const startTime = performance.now()

    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - startTime) / durationMs))
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - t, 3)

      camera.position.lerpVectors(startPos, endPos, eased)
      controls.target.lerpVectors(startTarget, endTarget, eased)
      controls.update()

      if (t < 1) {
        cameraAnimFrameRef.current = requestAnimationFrame(step)
      } else {
        camera.position.copy(endPos)
        controls.target.copy(endTarget)
        controls.update()
        cameraAnimFrameRef.current = null
      }
    }

    cameraAnimFrameRef.current = requestAnimationFrame(step)
  }

  // Auto-scale camera, clipping planes, OrbitControls, and ground grid to fit any unit scale
  const fitCameraAndGridToBox = (box, isIsometricReset = true) => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const grid = gridHelperRef.current
    if (!camera || !controls || box.isEmpty()) return

    cancelCameraAnimation()

    const center = new THREE.Vector3()
    const size = new THREE.Vector3()
    box.getCenter(center)
    box.getSize(size)

    const maxDim = Math.max(size.x, size.y, size.z, 0.001)
    const fov = camera.fov * (Math.PI / 180)
    const distance = (maxDim / (2 * Math.tan(fov / 2))) * 1.65

    const direction = isIsometricReset
      ? new THREE.Vector3(1.15, 0.85, 1.25).normalize()
      : camera.position.clone().sub(controls.target).normalize()

    if (direction.lengthSq() < 0.0001) {
      direction.set(1.15, 0.85, 1.25).normalize()
    }

    const newPos = center.clone().add(direction.multiplyScalar(distance))

    camera.near = Math.max(0.001, maxDim / 500)
    camera.far = Math.max(100, maxDim * 50)
    camera.position.copy(newPos)
    camera.updateProjectionMatrix()

    controls.minDistance = maxDim * 0.15
    controls.maxDistance = maxDim * 12
    controls.target.copy(center)
    controls.update()

    if (grid && isIsometricReset) {
      const gridScale = (maxDim * 2.5) / 1800
      grid.scale.set(gridScale, gridScale, gridScale)
      grid.position.set(center.x, box.min.y - maxDim * 0.005, center.z)
    }

    if (isIsometricReset) {
      defaultCameraPosRef.current.copy(newPos)
      defaultTargetRef.current.copy(center)
    }
  }

  // Smoothly fit the entire 3D model inside the viewport using bounding-sphere min-FOV math
  const handleZoomExtents = () => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const group = cabinetGroupRef.current
    if (!camera || !controls || !group) return

    const fullBox = new THREE.Box3().setFromObject(group)
    if (fullBox.isEmpty()) return

    cancelCameraAnimation()

    const sphere = fullBox.getBoundingSphere(new THREE.Sphere())
    const vFov = camera.fov * (Math.PI / 180)
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(camera.aspect || 1, 0.2))
    const minFov = Math.min(vFov, hFov)
    const distance = Math.max((sphere.radius / Math.sin(minFov / 2)) * 1.15, 100)

    const direction = camera.position.clone().sub(controls.target).normalize()
    if (direction.lengthSq() < 0.0001) {
      direction.set(1.15, 0.85, 1.25).normalize()
    }

    const startPos = camera.position.clone()
    const endTarget = sphere.center.clone()
    const endPos = endTarget.clone().add(direction.multiplyScalar(distance))
    const startTarget = controls.target.clone()

    const maxDim = Math.max(sphere.radius * 2, 1)
    camera.near = Math.max(0.001, maxDim / 500)
    camera.far = Math.max(20000, maxDim * 50)
    camera.updateProjectionMatrix()
    controls.minDistance = Math.min(controls.minDistance || maxDim * 0.1, maxDim * 0.1)
    controls.maxDistance = Math.max(controls.maxDistance || maxDim * 12, maxDim * 12)

    const durationMs = 280
    const startTime = performance.now()

    const step = (now) => {
      const t = Math.min(1, Math.max(0, (now - startTime) / durationMs))
      const eased = 1 - Math.pow(1 - t, 3)

      camera.position.lerpVectors(startPos, endPos, eased)
      controls.target.lerpVectors(startTarget, endTarget, eased)
      controls.update()

      if (t < 1) {
        cameraAnimFrameRef.current = requestAnimationFrame(step)
      } else {
        camera.position.copy(endPos)
        controls.target.copy(endTarget)
        controls.update()
        cameraAnimFrameRef.current = null
      }
    }

    cameraAnimFrameRef.current = requestAnimationFrame(step)
    onTriggerToastRef.current?.('Zoom Extents: Framed entire 3D model')
  }

  // Build procedural 3D wireframe preset ('kitchen', 'wardrobe', or 'drawer_bank')
  const buildProceduralPreset = (type = 'kitchen') => {
    const group = cabinetGroupRef.current
    if (!group) return
    clearGroup(group)
    isCustomModelRef.current = false

    const preset = PRESET_CONFIGS[type] || PRESET_CONFIGS.kitchen

    preset.panels.forEach((panel, idx) => {
      const [w, h, d] = panel.dims
      const geometry = new THREE.BoxGeometry(w, h, d)
      const material = new THREE.MeshStandardMaterial({
        color: 0x1f2937,
        roughness: 0.45,
        metalness: 0.15,
        transparent: true,
        opacity: 0.28,
      })

      const mesh = new THREE.Mesh(geometry, material)
      mesh.uuid = panel.key
      mesh.position.set(...panel.pos)
      mesh.name = panel.partName
      mesh.userData = {
        key: panel.key,
        meshUuid: panel.key,
        partName: panel.partName,
        panelRole: panel.partName,
        category: panel.category,
        panelIndex: idx,
        partIndex: idx,
        dimsMm: panel.dimsMm,
        displayDims: panel.displayDims,
        basePosition: mesh.position.clone(),
      }

      // Anchor wireframe edge outline as child object of mesh so it displaces seamlessly
      const edgesGeo = new THREE.EdgesGeometry(geometry, 28)
      const edgesMat = new THREE.LineBasicMaterial({
        color: 0x9ca3af,
        transparent: true,
        opacity: 0.75,
      })
      const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat)
      edgeLines.userData = { isEdgeOutline: true }
      mesh.add(edgeLines)

      group.add(mesh)
      meshListRef.current.push(mesh)
    })

    // Run automated bounding-box classification & outward explosion vector calculation
    classifyCabinetPanels(group, { preserveExplicitName: true })

    if (explodeProgressRef.current > 0) {
      updateExplodedPositions(explodeProgressRef.current)
    }

    const box = new THREE.Box3().setFromObject(group)
    fitCameraAndGridToBox(box, true)
    applyVisualStyles()
    setModelStatusInfo({
      kind: 'preset',
      title: preset.title,
      bounds: preset.bounds,
    })
    setModelBoundsSummary(preset.bounds)

    const cachePid = activeProjectIdRef.current
    if (cachePid && rendererRef.current && group.children.length > 0) {
      requestAnimationFrame(() => {
        if (activeProjectIdRef.current !== cachePid || !cabinetGroupRef.current) return
        const views = captureViewsFromGroup(cabinetGroupRef.current)
        if (views) {
          snapshotCacheRef.current.set(cachePid, views)
          onSnapshotsReadyRef.current?.(cachePid, views)
        }
      })
    }
  }

  // Mount uploaded 3D model (.dae or .obj) with compound mesh decomposition, redundant top merging & role classification
  const mountLoadedModel = (loadedObject, label = 'Uploaded 3D Model') => {
    const group = cabinetGroupRef.current
    if (!group || !loadedObject) return

    clearGroup(group)
    isCustomModelRef.current = true

    // 1. Normalize units to mm, decompose compound meshes (`minDim > 25 mm`), and merge redundant top faces
    const { meshes: normalizedMeshes } = normalizeLoadedCabinetModel(loadedObject)
    if (normalizedMeshes.length === 0) {
      if (activeProjectIdRef.current) {
        buildProceduralPreset(presetType)
      }
      return
    }

    // 2. Compute overall cabinet assembly bounding box & classify every discrete panel & ornament mesh
    const assemblyBox = new THREE.Box3().setFromObject(loadedObject)
    const {
      panels: classifiedPanels,
      hardware: classifiedHardware = [],
    } = classifyCabinetPanels(loadedObject, {
      tolerance: 10,
      preserveExplicitName: false,
    })

    const extractedCutlistParts = []
    const timestamp = Date.now()

    classifiedPanels.forEach((rec, meshIdx) => {
      const child = rec.mesh
      const assignedRole = rec.role

      // Filter out any residual < 2mm zero-thickness cap
      if (Math.min(rec.dx, rec.dy, rec.dz) < 2) {
        return
      }

      child.material = rec.isGlass
        ? new THREE.MeshStandardMaterial({
            color: 0xdbeafe,
            roughness: 0.15,
            metalness: 0.1,
            transparent: true,
            opacity: 0.32,
            depthWrite: false,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          })
        : new THREE.MeshStandardMaterial({
            color: 0xf3f4f6,
            roughness: 0.4,
            metalness: 0.05,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          })

      // Welded, deduplicated crease & perimeter outlines (28° threshold) — suppresses coplanar/keyhole diagonals
      const edgesGeo = buildCleanEdgesGeometry(child.geometry, 28)
      const edgesMat = new THREE.LineBasicMaterial({
        color: 0x1f2937,
        transparent: true,
        opacity: 0.95,
      })
      const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat)
      edgeLines.userData = { isEdgeOutline: true }
      child.add(edgeLines)

      const sortedDims = computeMinimumBoundingBoxExtents(
        child,
        rec.dx,
        rec.dy,
        rec.dz
      )

      const generatedPartId = `cad-${timestamp}-${meshIdx}`
      const deterministicMeshId = `${label}::panel-${meshIdx}`
      const subPanels =
        Array.isArray(rec.subPanels) && rec.subPanels.length > 1
          ? rec.subPanels
          : null
      const subPanelsMm = subPanels
        ? subPanels.map((s) => [
            Math.max(2, Math.round(s.l)),
            Math.max(2, Math.round(s.w)),
            Math.max(2, Math.round(s.h || sortedDims[2])),
          ])
        : null

      // Store assigned role in `mesh.userData.panelRole`, `mesh.name`, deterministic `meshUuid`, and unique panel index
      child.name = assignedRole
      child.userData = {
        ...child.userData,
        key: deterministicMeshId,
        meshUuid: deterministicMeshId,
        isOrnament: false,
        panelRole: assignedRole,
        partName: assignedRole,
        category: assignedRole.toLowerCase(),
        panelIndex: meshIdx,
        partIndex: meshIdx,
        partId: generatedPartId,
        basePosition: child.position.clone(),
        explodeDir: rec.explodeDir.clone(),
        dimsMm: sortedDims,
        subPanelsMm,
        displayDims: subPanels
          ? `${subPanels.map((s) => `${s.l} × ${s.w} × ${s.h}`).join(' + ')} mm`
          : `${sortedDims[0]} × ${sortedDims[1]} × ${sortedDims[2]} mm`,
      }

      if (subPanels) {
        // Subdivide L-shaped or stepped panels into their real constituent rectangular sub-panels
        // for the Cutting List while linking all sub-panel rows to the L-shaped 3D mesh (`deterministicMeshId`).
        subPanels.forEach((sub, subIdx) => {
          const rowIndex = extractedCutlistParts.length
          extractedCutlistParts.push({
            id: `${generatedPartId}-sub-${subIdx}`,
            meshUuid: deterministicMeshId,
            meshUuids: [deterministicMeshId],
            panelIndex: meshIdx,
            panelIndices: [meshIdx],
            partIndex: rowIndex,
            num: `#${rowIndex + 1}`,
            part: assignedRole,
            panelRole: assignedRole,
            isOrnament: false,
            autoAdjusted: Boolean(rec.autoAdjusted),
            adjustmentNote: rec.adjustmentNote || '',
            originalDimsMm: rec.originalDimsMm || null,
            totalTrimMm: rec.totalTrimMm || 0,
            qty: 1,
            l: Math.max(2, Math.round(sub.l)),
            w: Math.max(2, Math.round(sub.w)),
            h: Math.max(2, Math.round(sub.h || sortedDims[2])),
            corner: rec.isGlass ? 'None' : 'Edge 1x',
            material: rec.detectedMaterial || '18mm Marine Plywood',
          })
        })
      } else {
        const rowIndex = extractedCutlistParts.length
        extractedCutlistParts.push({
          id: generatedPartId,
          meshUuid: deterministicMeshId,
          meshUuids: [deterministicMeshId],
          panelIndex: meshIdx,
          panelIndices: [meshIdx],
          partIndex: rowIndex,
          num: `#${rowIndex + 1}`,
          part: assignedRole,
          panelRole: assignedRole,
          isOrnament: false,
          autoAdjusted: Boolean(rec.autoAdjusted),
          adjustmentNote: rec.adjustmentNote || '',
          originalDimsMm: rec.originalDimsMm || null,
          totalTrimMm: rec.totalTrimMm || 0,
          qty: 1,
          l: sortedDims[0],
          w: sortedDims[1],
          h: sortedDims[2],
          corner: rec.isGlass ? 'None' : 'Edge 1x',
          material: rec.detectedMaterial || '18mm Marine Plywood',
        })
      }

      meshListRef.current.push(child)
    })

    // 3. Include curved ornaments (> 36 tris with curved normals) and small non-sheet components in the Cutting List
    if (classifiedHardware.length > 0) {
      classifiedHardware.forEach((hwRec, hwIdx) => {
        const hwMesh = hwRec.mesh
        const assignedRole = hwRec.role || 'Ornamental Part'
        const isOrnament = Boolean(hwRec.isOrnament)
        const combinedIdx = classifiedPanels.length + hwIdx

        // Compute tightest 3D minimum bounding box extents (sorted descending: L >= W >= H)
        const sortedDims = computeMinimumBoundingBoxExtents(
          hwMesh,
          hwRec.dx,
          hwRec.dy,
          hwRec.dz
        )
        if (sortedDims[2] < 2) {
          return
        }

        hwMesh.material = new THREE.MeshStandardMaterial({
          color: 0xf3f4f6,
          roughness: 0.4,
          metalness: 0.05,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })

        const edgesGeo = buildCleanEdgesGeometry(hwMesh.geometry, 28)
        const edgesMat = new THREE.LineBasicMaterial({
          color: 0x1f2937,
          transparent: true,
          opacity: 0.95,
        })
        const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat)
        edgeLines.userData = { isEdgeOutline: true }
        hwMesh.add(edgeLines)

        const generatedOrnamentId = `${isOrnament ? 'orn' : 'cad'}-${timestamp}-${combinedIdx}`
        const deterministicOrnId = `${label}::orn-${hwIdx}`

        hwMesh.name = assignedRole
        hwMesh.userData = {
          ...hwMesh.userData,
          key: deterministicOrnId,
          meshUuid: deterministicOrnId,
          isOrnament,
          isHardware: false,
          category: isOrnament ? 'ornament' : assignedRole.toLowerCase(),
          panelRole: assignedRole,
          partName: assignedRole,
          panelIndex: combinedIdx,
          partIndex: combinedIdx,
          partId: generatedOrnamentId,
          basePosition: hwMesh.position.clone(),
          explodeDir: hwRec.explodeDir.clone(),
          dimsMm: sortedDims,
          displayDims: `${sortedDims[0]} × ${sortedDims[1]} × ${sortedDims[2]} mm`,
        }

        extractedCutlistParts.push({
          id: generatedOrnamentId,
          meshUuid: deterministicOrnId,
          meshUuids: [deterministicOrnId],
          panelIndex: combinedIdx,
          panelIndices: [combinedIdx],
          partIndex: combinedIdx,
          num: `#${combinedIdx + 1}`,
          part: assignedRole,
          panelRole: assignedRole,
          isOrnament,
          qty: 1,
          l: sortedDims[0],
          w: sortedDims[1],
          h: sortedDims[2],
          corner: isOrnament ? 'Custom' : 'None',
          material: isOrnament ? 'Solid Wood / Custom' : '18mm Marine Plywood',
        })

        meshListRef.current.push(hwMesh)
      })
    }

    if (typeof onModelPartsExtractedRef.current === 'function') {
      onModelPartsExtractedRef.current(extractedCutlistParts, label)
    }

    group.add(loadedObject)
    loadedObject.updateMatrixWorld(true)

    if (explodeProgressRef.current > 0) {
      updateExplodedPositions(explodeProgressRef.current)
    }

    const centeredBox = new THREE.Box3().setFromObject(group)
    fitCameraAndGridToBox(centeredBox, true)
    applyVisualStyles()

    const size = assemblyBox.getSize(new THREE.Vector3())
    setModelBoundsSummary({
      w: Math.max(1, Math.round(size.x)),
      h: Math.max(1, Math.round(size.y)),
      d: Math.max(1, Math.round(size.z)),
    })
    const panelCount = classifiedPanels.length
    const hwCount = classifiedHardware.length
    setModelStatusInfo({
      kind: 'custom',
      text:
        hwCount > 0
          ? `${label} (${panelCount} ${panelCount === 1 ? 'panel' : 'panels'} · ${hwCount} ${hwCount === 1 ? 'ornament' : 'ornaments'})`
          : `${label} (${panelCount} ${panelCount === 1 ? 'panel' : 'panels'})`,
    })

    const cachePid = activeProjectIdRef.current
    if (cachePid && rendererRef.current && group.children.length > 0) {
      requestAnimationFrame(() => {
        if (activeProjectIdRef.current !== cachePid || !cabinetGroupRef.current) return
        const views = captureViewsFromGroup(cabinetGroupRef.current)
        if (views) {
          snapshotCacheRef.current.set(cachePid, views)
          onSnapshotsReadyRef.current?.(cachePid, views)
        }
      })
    }
  }

  // Dispose a temporary offscreen Three.js Group without touching `meshListRef`
  const disposeTempGroup = (group) => {
    if (!group) return
    while (group.children.length > 0) {
      const child = group.children[0]
      group.remove(child)
      child.traverse?.((obj) => {
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose())
          } else {
            obj.material.dispose()
          }
        }
      })
    }
  }

  // Apply exploded offset to any Three.js Group (live or temporary offscreen)
  const applyGroupExplosion = (
    group,
    progressVal,
    explodeDistance = EXPLODE_MAX_DISTANCE_MM
  ) => {
    if (!group) return
    group.traverse((obj) => {
      if (obj.isMesh && obj.userData?.basePosition && obj.userData?.explodeDir) {
        obj.position
          .copy(obj.userData.basePosition)
          .addScaledVector(obj.userData.explodeDir, explodeDistance * progressVal)
      }
    })
    group.updateMatrixWorld(true)
  }

  // Capture 4 print-friendly SketchUp-style technical PNG renders of a Three.js Group
  const captureViewsFromGroup = (group) => {
    const scene = sceneRef.current
    const camera = cameraRef.current
    const renderer = rendererRef.current
    const controls = controlsRef.current
    const grid = gridHelperRef.current
    if (!scene || !camera || !renderer || !group || group.children.length === 0) {
      return null
    }

    const origBg = scene.background
      ? scene.background.clone()
      : new THREE.Color(0x111827)
    const origGridVis = grid ? grid.visible : true
    const origCamPos = camera.position.clone()
    const origCamNear = camera.near
    const origCamFar = camera.far
    const origAspect = camera.aspect
    const origTarget = controls ? controls.target.clone() : new THREE.Vector3()
    const origSize = new THREE.Vector2()
    renderer.getSize(origSize)
    const origPixelRatio = renderer.getPixelRatio()
    const origExplode = explodeProgressRef.current
    const isLiveGroup = group === cabinetGroupRef.current

    const VIEW_SPECS = [
      {
        key: 'frontIso',
        width: 720,
        height: 600,
        explode: 0,
        dir: new THREE.Vector3(-1.1, 0.7, 1.35).normalize(),
      },
      {
        key: 'backIso',
        width: 720,
        height: 600,
        explode: 0,
        dir: new THREE.Vector3(1.15, 0.7, -1.35).normalize(),
      },
      {
        key: 'explodedIso',
        width: 960,
        height: 520,
        explode: 0.55,
        dir: new THREE.Vector3(1.15, 0.8, 1.25).normalize(),
      },
      {
        key: 'frontElevation',
        width: 960,
        height: 520,
        explode: 0,
        dir: new THREE.Vector3(0, 0.04, 1).normalize(),
      },
    ]

    const views = {}

    try {
      scene.background = new THREE.Color(0xf3f4f6)
      if (grid) grid.visible = false

      // Temporarily override panel materials & edge outlines to crisp print-friendly SketchUp shading
      group.traverse((obj) => {
        if (obj.isMesh && obj.material) {
          obj.material.color?.setHex(0xffffff)
          if (obj.material.emissive) obj.material.emissive.setHex(0x000000)
          obj.material.emissiveIntensity = 0
          obj.material.opacity = 1.0
          obj.material.transparent = false
          obj.material.depthWrite = true
          obj.material.needsUpdate = true
        } else if (obj.userData?.isEdgeOutline && obj.material) {
          obj.material.color?.setHex(0x1f2937)
          obj.material.opacity = 1.0
          obj.material.transparent = false
          obj.material.needsUpdate = true
        }
      })

      renderer.setPixelRatio(1)

      VIEW_SPECS.forEach((spec) => {
        if (isLiveGroup) {
          updateExplodedPositions(spec.explode)
        } else {
          applyGroupExplosion(group, spec.explode)
        }

        const box = new THREE.Box3().setFromObject(group)
        if (box.isEmpty()) return

        const center = box.getCenter(new THREE.Vector3())
        const sphere = box.getBoundingSphere(new THREE.Sphere())

        renderer.setSize(spec.width, spec.height, false)
        camera.aspect = spec.width / spec.height
        const maxDim = Math.max(sphere.radius * 2, 1)
        camera.near = Math.max(0.001, maxDim / 500)
        camera.far = Math.max(20000, maxDim * 50)
        camera.updateProjectionMatrix()

        const vFov = camera.fov * (Math.PI / 180)
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect)
        const minFov = Math.min(vFov, hFov)
        const distance = Math.max(
          (sphere.radius / Math.sin(minFov / 2)) * 1.18,
          100
        )

        camera.position.copy(center).addScaledVector(spec.dir, distance)
        camera.lookAt(center)
        renderer.render(scene, camera)
        views[spec.key] = renderer.domElement.toDataURL('image/png')
      })

      return views
    } finally {
      scene.background = origBg
      if (grid) grid.visible = origGridVis

      if (isLiveGroup) {
        updateExplodedPositions(origExplode)
        applyVisualStyles()
      } else {
        applyGroupExplosion(group, 0)
      }

      renderer.setPixelRatio(origPixelRatio)
      renderer.setSize(origSize.x, origSize.y, false)
      camera.near = origCamNear
      camera.far = origCamFar
      camera.aspect = origAspect
      camera.updateProjectionMatrix()
      camera.position.copy(origCamPos)
      if (controls) {
        controls.target.copy(origTarget)
        controls.update()
      } else {
        camera.lookAt(origTarget)
      }
      renderer.render(scene, camera)
    }
  }

  // Build an offscreen temporary procedural preset group for multi-project snapshot capture
  const buildTempPresetGroup = (type = 'kitchen') => {
    const tempGroup = new THREE.Group()
    const preset = PRESET_CONFIGS[type] || PRESET_CONFIGS.kitchen

    preset.panels.forEach((panel, idx) => {
      const [w, h, d] = panel.dims
      const geometry = new THREE.BoxGeometry(w, h, d)
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.45,
        metalness: 0.05,
        side: THREE.DoubleSide,
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(...panel.pos)
      mesh.name = panel.partName
      mesh.userData = {
        partName: panel.partName,
        panelRole: panel.partName,
        category: panel.category,
        panelIndex: idx,
        basePosition: mesh.position.clone(),
      }
      const edgesGeo = new THREE.EdgesGeometry(geometry, 28)
      const edgesMat = new THREE.LineBasicMaterial({ color: 0x1f2937 })
      const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat)
      edgeLines.userData = { isEdgeOutline: true }
      mesh.add(edgeLines)
      tempGroup.add(mesh)
    })

    classifyCabinetPanels(tempGroup, { preserveExplicitName: true })
    return tempGroup
  }

  // Load a project's uploaded .dae/.obj model into a temporary offscreen group for snapshot capture
  const loadTempModelGroup = async (proj) => {
    const mUrl = proj?.modelUrl || null
    const mFile = proj?.modelFile || null
    const fileName =
      mFile?.name ||
      (typeof mUrl === 'string' ? mUrl.split('/').pop() : '') ||
      'Uploaded Model'
    const ext = fileName.split('.').pop()?.toLowerCase() || ''
    const mimeType = mFile?.type?.toLowerCase() || ''
    const isDae = ext === 'dae' || mimeType.includes('collada')
    const isObj = ext === 'obj'

    const prepareLoadedObject = (loadedObject) => {
      if (!loadedObject) return null
      const { meshes: normalizedMeshes } = normalizeLoadedCabinetModel(loadedObject)
      if (!normalizedMeshes || normalizedMeshes.length === 0) return null

      const {
        panels: classifiedPanels = [],
        hardware: classifiedHardware = [],
      } = classifyCabinetPanels(loadedObject, {
        tolerance: 10,
        preserveExplicitName: false,
      })

      const applyPrintMesh = (mesh, explodeDir) => {
        mesh.material = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          roughness: 0.4,
          metalness: 0.05,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1,
          polygonOffsetUnits: 1,
        })
        const edgesGeo = buildCleanEdgesGeometry(mesh.geometry, 28)
        const edgesMat = new THREE.LineBasicMaterial({ color: 0x1f2937 })
        const edgeLines = new THREE.LineSegments(edgesGeo, edgesMat)
        edgeLines.userData = { isEdgeOutline: true }
        mesh.add(edgeLines)
        mesh.userData = {
          ...mesh.userData,
          basePosition: mesh.position.clone(),
          explodeDir: explodeDir ? explodeDir.clone() : new THREE.Vector3(),
        }
      }

      classifiedPanels.forEach((rec) => applyPrintMesh(rec.mesh, rec.explodeDir))
      classifiedHardware.forEach((hwRec) =>
        applyPrintMesh(hwRec.mesh, hwRec.explodeDir)
      )

      const wrapper = new THREE.Group()
      wrapper.add(loadedObject)
      wrapper.updateMatrixWorld(true)
      return wrapper
    }

    try {
      if (isDae && mUrl) {
        const loadingManager = new THREE.LoadingManager()
        loadingManager.setURLModifier((url) => {
          if (
            url !== mUrl &&
            /\.(jpe?g|png|gif|bmp|webp|tga)(\?.*)?$/i.test(url)
          ) {
            return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
          }
          return url
        })
        const loader = new ColladaLoader(loadingManager)
        const collada = await new Promise((resolve, reject) => {
          loader.load(mUrl, resolve, undefined, reject)
        })
        const prepared = prepareLoadedObject(collada?.scene)
        if (prepared) return prepared
      } else if (isObj && mUrl) {
        const rawObjText = await fetch(mUrl).then((r) => r.text())
        const objGroup = new OBJLoader().parse(triangulateObjNgons(rawObjText))
        const prepared = prepareLoadedObject(objGroup)
        if (prepared) return prepared
      } else if (mFile instanceof File && (isDae || isObj)) {
        const text = await mFile.text()
        const loaded = isDae
          ? new ColladaLoader().parse(text, '')?.scene
          : new OBJLoader().parse(triangulateObjNgons(text))
        const prepared = prepareLoadedObject(loaded)
        if (prepared) return prepared
      }
    } catch (err) {
      console.warn('Offscreen model snapshot load failed, falling back to preset:', err)
    }

    return buildTempPresetGroup(proj?.presetType || 'kitchen')
  }

  // Imperative snapshot API exposed to App.jsx for Excel .xlsx embedding
  useImperativeHandle(ref, () => ({
    captureCurrentViews: () => {
      if (!cabinetGroupRef.current) return null
      const views = captureViewsFromGroup(cabinetGroupRef.current)
      if (views && activeProjectIdRef.current) {
        snapshotCacheRef.current.set(activeProjectIdRef.current, views)
      }
      return views
    },
    captureViewsForProjects: async (projectList = []) => {
      const results = {}
      const scene = sceneRef.current
      const liveGroup = cabinetGroupRef.current
      const renderer = rendererRef.current
      const camera = cameraRef.current
      if (!scene || !renderer || !camera || !Array.isArray(projectList)) {
        return results
      }

      for (const proj of projectList) {
        const pid = proj?.id
        if (!pid) continue

        if (
          pid === activeProjectIdRef.current &&
          liveGroup &&
          liveGroup.children.length > 0
        ) {
          const views = captureViewsFromGroup(liveGroup)
          if (views) {
            snapshotCacheRef.current.set(pid, views)
            results[pid] = views
          }
          continue
        }

        if (snapshotCacheRef.current.has(pid)) {
          results[pid] = snapshotCacheRef.current.get(pid)
          continue
        }

        const tempGroup =
          proj.modelUrl || proj.modelFile
            ? await loadTempModelGroup(proj)
            : buildTempPresetGroup(proj.presetType || 'kitchen')

        if (!tempGroup) continue

        const prevLiveVis = liveGroup ? liveGroup.visible : true
        try {
          if (liveGroup) liveGroup.visible = false
          scene.add(tempGroup)
          const views = captureViewsFromGroup(tempGroup)
          if (views) {
            snapshotCacheRef.current.set(pid, views)
            results[pid] = views
          }
        } finally {
          scene.remove(tempGroup)
          disposeTempGroup(tempGroup)
          if (liveGroup) liveGroup.visible = prevLiveVis
          renderer.render(scene, camera)
        }
      }

      return results
    },
  }))

  // 1. Initialize Three.js Scene, Camera, Lighting, Grid, OrbitControls, and Raycaster
  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return

    const width = container.clientWidth || 380
    const height = container.clientHeight || 320

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x111827)
    sceneRef.current = scene

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 20000)
    camera.position.copy(defaultCameraPosRef.current)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    renderer.setSize(width, height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    rendererRef.current = renderer

    const ambientLight = new THREE.AmbientLight(0xffffff, 0.85)
    scene.add(ambientLight)

    const hemiLight = new THREE.HemisphereLight(0xffffff, 0x9ca3af, 0.55)
    hemiLight.position.set(0, 1000, 0)
    scene.add(hemiLight)

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.8)
    dirLight1.position.set(800, 1200, 900)
    scene.add(dirLight1)

    const dirLight2 = new THREE.DirectionalLight(0xffffff, 0.5)
    dirLight2.position.set(-700, -400, -800)
    scene.add(dirLight2)

    const gridHelper = new THREE.GridHelper(1800, 18, 0xeab308, 0x374151)
    scene.add(gridHelper)
    gridHelperRef.current = gridHelper

    const cabinetGroup = new THREE.Group()
    scene.add(cabinetGroup)
    cabinetGroupRef.current = cabinetGroup

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.target.copy(defaultTargetRef.current)
    controls.addEventListener('start', cancelCameraAnimation)
    controls.update()
    controlsRef.current = controls

    if (activeProjectIdRef.current) {
      buildProceduralPreset(presetType)
    }

    const raycaster = new THREE.Raycaster()
    const mouse = new THREE.Vector2()
    let pointerDownPos = { x: 0, y: 0 }
    let pointerDownButton = 0
    let pointerDownOnCanvas = false

    const getIntersects = (event) => {
      if (!containerRef.current) return { hits: [], rect: null }
      const rect = containerRef.current.getBoundingClientRect()
      if (!rect.width || !rect.height) return { hits: [], rect: null }
      mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      cabinetGroup.updateMatrixWorld(true)
      raycaster.setFromCamera(mouse, camera)
      return { hits: raycaster.intersectObjects(meshListRef.current, false), rect }
    }

    const handlePointerDown = (e) => {
      pointerDownPos = { x: e.clientX, y: e.clientY }
      pointerDownButton = e.button
      pointerDownOnCanvas = true
      if (isExpandedRef.current && activeToolRef.current === 'pan' && e.button === 0) {
        canvas.style.cursor = 'grabbing'
      }
    }

    const findMatchingPartRow = (hitMesh) => {
      if (!hitMesh) return null
      const hitData = hitMesh.userData
      const hitUuid = hitData?.meshUuid || hitData?.key || hitMesh.uuid
      const currentParts = partsRef.current || []

      let matchedRow = null
      // 1. Map mesh's UUID back to the consolidated or individual part/ornament record (`meshUuids`)
      if (hitUuid) {
        matchedRow = currentParts.find(
          (p) =>
            (Array.isArray(p.meshUuids) && p.meshUuids.includes(hitUuid)) ||
            p.meshUuid === hitUuid
        )
      }
      // 2. Match by unique partId
      if (!matchedRow && hitData.partId) {
        matchedRow = currentParts.find((p) => p.id === hitData.partId)
      }
      // 3. Match by panelIndices / panelIndex
      if (!matchedRow && typeof hitData.panelIndex === 'number') {
        matchedRow = currentParts.find(
          (p) =>
            (Array.isArray(p.panelIndices) &&
              p.panelIndices.includes(hitData.panelIndex)) ||
            p.panelIndex === hitData.panelIndex
        )
      }
      // 4. Match by classified panelRole / partName / ornament flag
      if (!matchedRow) {
        matchedRow = currentParts.find((p) =>
          doesMeshMatchSelectedPart(hitData, p, p.part, null, hitUuid)
        )
      }
      // 5. Fallback to partIndex
      if (!matchedRow && typeof hitData.partIndex === 'number') {
        matchedRow = currentParts[hitData.partIndex] || null
      }
      return matchedRow
    }

    const handlePointerMove = (e) => {
      if (!activeProjectIdRef.current || meshListRef.current.length === 0) {
        setHoveredPanel(null)
        return
      }
      const expanded = isExpandedRef.current
      const tool = activeToolRef.current

      if (expanded && tool === 'measure') {
        const { hits, rect } = getIntersects(e)
        if (hits.length > 0) {
          const snapped = getSnappedHitPoint(hits[0], camera, rect)
          measureStateRef.current.hover = snapped.point
          measureStateRef.current.hoverSnap = snapped.snapType
        } else {
          measureStateRef.current.hover = null
          measureStateRef.current.hoverSnap = null
        }
        canvas.style.cursor = 'crosshair'
        setHoveredPanel(null)
        return
      }

      if (expanded && tool === 'pan') {
        canvas.style.cursor = e.buttons === 1 ? 'grabbing' : 'grab'
        setHoveredPanel(null)
        return
      }

      // Touch devices do not hover; avoid leaving a stale hoveredPanel overriding selectedPart
      if (e.pointerType === 'touch') {
        setHoveredPanel(null)
        return
      }

      const { hits } = getIntersects(e)
      if (hits.length > 0) {
        const hitMesh = hits[0].object
        const liveRow = findMatchingPartRow(hitMesh)
        canvas.style.cursor = 'pointer'
        setHoveredPanel({
          partName:
            (liveRow?.isManuallyEdited ? liveRow.part : null) ||
            liveRow?.part ||
            hitMesh.userData.panelRole ||
            hitMesh.userData.partName,
          dimsMm:
            liveRow && Number(liveRow.l) > 0 && Number(liveRow.w) > 0 && Number(liveRow.h) > 0
              ? [Number(liveRow.l), Number(liveRow.w), Number(liveRow.h)]
              : hitMesh.userData.dimsMm || null,
          subPanelsMm: liveRow?.isManuallyEdited ? null : hitMesh.userData.subPanelsMm || null,
          displayDims: hitMesh.userData.displayDims,
        })
      } else {
        canvas.style.cursor = 'grab'
        setHoveredPanel(null)
      }
    }

    const selectHitMesh = (hitMesh) => {
      if (!hitMesh || !onSelectPartRef.current) return
      const hitData = hitMesh.userData
      const matchedRow = findMatchingPartRow(hitMesh)

      if (matchedRow) {
        onSelectPartRef.current(matchedRow.id, matchedRow)
      } else {
        onSelectPartRef.current(hitData.partId || null, null, hitData)
      }
    }

    const handlePointerUp = (e) => {
      if (!pointerDownOnCanvas) return
      pointerDownOnCanvas = false

      if (!activeProjectIdRef.current || meshListRef.current.length === 0) return
      const expanded = isExpandedRef.current
      const tool = activeToolRef.current

      if (expanded && tool === 'pan') {
        canvas.style.cursor = 'grab'
        return
      }

      if (pointerDownButton !== 0 || e.button !== 0) return

      const dx = Math.abs(e.clientX - pointerDownPos.x)
      const dy = Math.abs(e.clientY - pointerDownPos.y)
      if (dx > 6 || dy > 6) return

      if (expanded && tool === 'measure') {
        const { hits, rect } = getIntersects(e)
        if (hits.length === 0) return
        const snapped = getSnappedHitPoint(hits[0], camera, rect)
        const ms = measureStateRef.current

        if (!ms.start || ms.locked) {
          ms.start = snapped.point.clone()
          ms.startSnap = snapped.snapType
          ms.end = null
          ms.endSnap = null
          ms.locked = false
          setMeasurementInfo({
            distanceMm: 0,
            dx: 0,
            dy: 0,
            dz: 0,
            axisLabel: '3D',
            locked: false,
          })
        } else {
          ms.end = snapped.point.clone()
          ms.endSnap = snapped.snapType
          ms.locked = true
          const dist = ms.start.distanceTo(ms.end)
          const axisStyle = getMeasurementAxisStyle(ms.start, ms.end)
          setMeasurementInfo({
            distanceMm: dist,
            dx: Math.abs(ms.end.x - ms.start.x),
            dy: Math.abs(ms.end.y - ms.start.y),
            dz: Math.abs(ms.end.z - ms.start.z),
            axisLabel: axisStyle.axisLabel,
            locked: true,
          })
        }
        return
      }

      const { hits } = getIntersects(e)
      if (hits.length > 0) {
        selectHitMesh(hits[0].object)
      } else if (
        Boolean(selectedPartRef.current) ||
        (typeof selectedPartIndexRef.current === 'number' &&
          selectedPartIndexRef.current >= 0)
      ) {
        setHoveredPanel(null)
        onSelectPartRef.current?.(null, null, null)
      }
    }

    const handleDoubleClick = (e) => {
      if (!activeProjectIdRef.current || meshListRef.current.length === 0) return
      if (
        isExpandedRef.current &&
        (activeToolRef.current === 'measure' || activeToolRef.current === 'pan')
      ) {
        return
      }
      const { hits } = getIntersects(e)
      if (hits.length > 0) {
        const hitMesh = hits[0].object
        selectHitMesh(hitMesh)
        centerCameraOnMesh(hitMesh)
      }
    }

    const handlePointerLeave = () => {
      pointerDownOnCanvas = false
      setHoveredPanel(null)
    }

    canvas.addEventListener('pointerdown', handlePointerDown)
    canvas.addEventListener('pointermove', handlePointerMove)
    canvas.addEventListener('pointerup', handlePointerUp)
    canvas.addEventListener('pointerleave', handlePointerLeave)
    canvas.addEventListener('dblclick', handleDoubleClick)

    const resizeObserver = new ResizeObserver(() => {
      if (!containerRef.current || !rendererRef.current || !cameraRef.current) return
      const w = containerRef.current.clientWidth || 380
      const h = containerRef.current.clientHeight || 320
      rendererRef.current.setSize(w, h)
      cameraRef.current.aspect = w / h
      cameraRef.current.updateProjectionMatrix()
      highlightMeshByIndex(selectedPartIndexRef.current)
    })
    resizeObserver.observe(container)

    let animFrameId = null
    const animate = () => {
      animFrameId = requestAnimationFrame(animate)

      const currentExplodeProgress = explodeProgressRef.current
      const meshes = meshListRef.current
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i]
        if (mesh.userData?.basePosition && mesh.userData?.explodeDir) {
          mesh.position
            .copy(mesh.userData.basePosition)
            .addScaledVector(
              mesh.userData.explodeDir,
              EXPLODE_MAX_DISTANCE_MM * currentExplodeProgress
            )
        }
      }

      controls.update()
      renderer.render(scene, camera)

      // Update 60fps 2D projected Tape Measure SVG overlay & distance pill when expanded in measure mode
      if (!isExpandedRef.current || activeToolRef.current !== 'measure') {
        if (measureHaloLineRef.current) measureHaloLineRef.current.style.display = 'none'
        if (measureLineRef.current) measureLineRef.current.style.display = 'none'
        if (measureStartMarkRef.current) measureStartMarkRef.current.style.display = 'none'
        if (measureEndMarkRef.current) measureEndMarkRef.current.style.display = 'none'
        if (measureHoverMarkRef.current) measureHoverMarkRef.current.style.display = 'none'
        if (measurePillRef.current) measurePillRef.current.style.display = 'none'
      } else if (containerRef.current) {
        const cw = containerRef.current.clientWidth || 0
        const ch = containerRef.current.clientHeight || 0
        const ms = measureStateRef.current
        const haloEl = measureHaloLineRef.current
        const lineEl = measureLineRef.current
        const startMarkEl = measureStartMarkRef.current
        const endMarkEl = measureEndMarkRef.current
        const hoverMarkEl = measureHoverMarkRef.current
        const pillEl = measurePillRef.current
        const pillTextEl = measurePillTextRef.current

        const projectPt = (pt) => {
          if (!pt || !cw || !ch) return null
          const p = pt.clone().project(camera)
          if (p.z > 1) return null
          return {
            x: (p.x + 1) * 0.5 * cw,
            y: (1 - p.y) * 0.5 * ch,
          }
        }

        const setMarker = (el, sc, snapType, isHoverOnly = false) => {
          if (!el) return
          if (!sc) {
            el.style.display = 'none'
            return
          }
          const sz = snapType === 'surface' ? 8 : 10
          const rx = snapType === 'vertex' ? 1.5 : sz / 2
          const fill =
            snapType === 'vertex'
              ? '#A855F7'
              : snapType === 'midpoint'
              ? '#06B6D4'
              : '#FACC15'
          el.setAttribute('x', (sc.x - sz / 2).toFixed(1))
          el.setAttribute('y', (sc.y - sz / 2).toFixed(1))
          el.setAttribute('width', String(sz))
          el.setAttribute('height', String(sz))
          el.setAttribute('rx', String(rx))
          el.setAttribute('fill', fill)
          el.setAttribute('stroke', isHoverOnly ? '#FFFFFF' : '#111827')
          el.style.display = 'block'
        }

        const activeEnd = ms.locked ? ms.end : ms.hover
        const s1 = projectPt(ms.start)
        const s2 = projectPt(activeEnd)
        const sh =
          !ms.locked && activeToolRef.current === 'measure'
            ? projectPt(ms.hover)
            : null

        if (s1 && s2 && haloEl && lineEl) {
          const axisStyle = getMeasurementAxisStyle(ms.start, activeEnd)
          const x1 = s1.x.toFixed(1)
          const y1 = s1.y.toFixed(1)
          const x2 = s2.x.toFixed(1)
          const y2 = s2.y.toFixed(1)

          haloEl.setAttribute('x1', x1)
          haloEl.setAttribute('y1', y1)
          haloEl.setAttribute('x2', x2)
          haloEl.setAttribute('y2', y2)
          haloEl.setAttribute('stroke-dasharray', ms.locked ? 'none' : '5 4')
          haloEl.style.display = 'block'

          lineEl.setAttribute('x1', x1)
          lineEl.setAttribute('y1', y1)
          lineEl.setAttribute('x2', x2)
          lineEl.setAttribute('y2', y2)
          lineEl.setAttribute('stroke', axisStyle.color)
          lineEl.setAttribute('stroke-dasharray', ms.locked ? 'none' : '5 4')
          lineEl.style.display = 'block'

          if (pillEl && pillTextEl) {
            const distMm = ms.start.distanceTo(activeEnd)
            const unitCode = normalizeUnitCode(unitRef.current)
            const mx = Math.max(54, Math.min(cw - 54, (s1.x + s2.x) * 0.5))
            const my = Math.max(40, Math.min(ch - 28, (s1.y + s2.y) * 0.5))
            pillTextEl.textContent = `${formatDimensionByUnit(distMm, unitCode)} ${unitCode}`
            pillEl.style.borderColor = axisStyle.color
            pillEl.style.transform = `translate(${mx.toFixed(1)}px, ${(my - 14).toFixed(1)}px) translate(-50%, -100%)`
            pillEl.style.display = 'flex'
          }
        } else {
          if (haloEl) haloEl.style.display = 'none'
          if (lineEl) lineEl.style.display = 'none'
          if (pillEl) pillEl.style.display = 'none'
        }

        setMarker(startMarkEl, s1, ms.startSnap, false)
        setMarker(endMarkEl, ms.locked ? s2 : null, ms.endSnap, false)
        setMarker(hoverMarkEl, sh, ms.hoverSnap, true)
      }
    }
    animate()

    return () => {
      if (animFrameId) cancelAnimationFrame(animFrameId)
      if (explodeAnimFrameRef.current) cancelAnimationFrame(explodeAnimFrameRef.current)
      cancelCameraAnimation()
      resizeObserver.disconnect()
      canvas.removeEventListener('pointerdown', handlePointerDown)
      canvas.removeEventListener('pointermove', handlePointerMove)
      canvas.removeEventListener('pointerup', handlePointerUp)
      canvas.removeEventListener('pointerleave', handlePointerLeave)
      canvas.removeEventListener('dblclick', handleDoubleClick)
      controls.removeEventListener('start', cancelCameraAnimation)
      controls.dispose()
      clearGroup(cabinetGroup)
      gridHelper.geometry?.dispose()
      if (Array.isArray(gridHelper.material)) {
        gridHelper.material.forEach((m) => m.dispose())
      } else {
        gridHelper.material?.dispose()
      }
      renderer.dispose()
    }
  }, [])

  // Window resize & fullscreenchange listener that forces re-application of active selection highlight
  useEffect(() => {
    const handleResize = () => {
      if (!containerRef.current || !rendererRef.current || !cameraRef.current) return
      const width = containerRef.current.clientWidth
      const height = containerRef.current.clientHeight
      if (!width || !height) return
      rendererRef.current.setSize(width, height)
      cameraRef.current.aspect = width / height
      cameraRef.current.updateProjectionMatrix()

      // Force re-apply visual styles & active selection highlight
      applyVisualStyles()
    }
    handleResize()
    const rafId = requestAnimationFrame(handleResize)
    window.addEventListener('resize', handleResize)
    document.addEventListener('fullscreenchange', handleResize)
    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', handleResize)
      document.removeEventListener('fullscreenchange', handleResize)
    }
  }, [selectedPartIndex, isExpanded])

  // 2. Per-Project 3D Viewport Synchronization
  useEffect(() => {
    clearMeasurement()
    setHoveredPanel(null)

    if (!activeProjectId) {
      if (cabinetGroupRef.current) {
        clearGroup(cabinetGroupRef.current)
      }
      meshListRef.current = []
      isCustomModelRef.current = false
      explodeProgressRef.current = 0
      setExplodeProgress(0)
      setModelBoundsSummary({ w: 0, d: 0, h: 0 })
      setModelStatusInfo({ kind: 'empty', text: '' })
      return
    }

    if (!modelUrl && !modelFile) {
      buildProceduralPreset(presetType)
      return
    }

    const expectedProjectId = activeProjectId
    const fileName =
      modelFile?.name ||
      (typeof modelUrl === 'string' ? modelUrl.split('/').pop() : '') ||
      'Uploaded Model'
    const ext = fileName.split('.').pop()?.toLowerCase() || ''
    const mimeType = modelFile?.type?.toLowerCase() || ''

    const isDae = ext === 'dae' || mimeType.includes('collada')
    const isObj = ext === 'obj'

    if (isDae && modelUrl) {
      // Stub missing external SketchUp texture references (`model/*.jpg`) when loading from a local `blob:` URL
      const loadingManager = new THREE.LoadingManager()
      loadingManager.setURLModifier((url) => {
        if (
          url !== modelUrl &&
          /\.(jpe?g|png|gif|bmp|webp|tga)(\?.*)?$/i.test(url)
        ) {
          return 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
        }
        return url
      })
      const colladaLoader = new ColladaLoader(loadingManager)
      colladaLoader.load(
        modelUrl,
        (collada) => {
          if (activeProjectIdRef.current !== expectedProjectId) return
          if (collada && collada.scene) {
            mountLoadedModel(collada.scene, fileName)
          } else {
            buildProceduralPreset(presetType)
          }
        },
        undefined,
        () => {
          if (activeProjectIdRef.current !== expectedProjectId) return
          buildProceduralPreset(presetType)
        }
      )
      return
    }

    if (isObj && modelUrl) {
      fetch(modelUrl)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.text()
        })
        .then((rawObjText) => {
          if (activeProjectIdRef.current !== expectedProjectId) return
          const triangulated = triangulateObjNgons(rawObjText)
          const objGroup = new OBJLoader().parse(triangulated)
          mountLoadedModel(objGroup, fileName)
        })
        .catch(() => {
          if (activeProjectIdRef.current !== expectedProjectId) return
          buildProceduralPreset(presetType)
        })
      return
    }

    if (modelFile instanceof File && (isDae || isObj)) {
      const reader = new FileReader()
      reader.onload = (ev) => {
        if (activeProjectIdRef.current !== expectedProjectId) return
        const text = ev.target?.result
        if (typeof text !== 'string') return
        if (isDae) {
          const collada = new ColladaLoader().parse(text, '')
          if (collada?.scene) mountLoadedModel(collada.scene, fileName)
        } else {
          const objGroup = new OBJLoader().parse(triangulateObjNgons(text))
          mountLoadedModel(objGroup, fileName)
        }
      }
      reader.readAsText(modelFile)
      return
    }

    buildProceduralPreset(presetType)
  }, [activeProjectId, modelUrl, modelFile, presetType])

  // 3. Sync Two-Way Selection Highlighting (and clear stale hover preview on selection change)
  useEffect(() => {
    setHoveredPanel(null)
    highlightMeshByIndex(selectedPartIndex)
  }, [selectedPart, selectedPartIndex, selectedPartName, parts])

  // 4a. Zoom / Focus on Selected Part Bounding Box
  useEffect(() => {
    const camera = cameraRef.current
    const controls = controlsRef.current
    const group = cabinetGroupRef.current
    if (!camera || !controls || !group) return

    const matchingMeshes = meshListRef.current.filter((m) =>
      doesMeshMatchSelectedPart(
        m.userData,
        selectedPart,
        selectedPartName,
        selectedPartIndex,
        m.uuid
      )
    )

    if (focusTrigger > 0) {
      if (matchingMeshes.length > 0) {
        const targetBox = new THREE.Box3()
        matchingMeshes.forEach((m) => {
          const b = new THREE.Box3().setFromObject(m)
          targetBox.union(b)
        })
        fitCameraAndGridToBox(targetBox, false)
      } else {
        const fullBox = new THREE.Box3().setFromObject(group)
        fitCameraAndGridToBox(fullBox, false)
      }
      return
    }

    if (zoom && zoom !== 1) {
      const dir = camera.position.clone().sub(controls.target)
      const baseDist = defaultCameraPosRef.current.distanceTo(defaultTargetRef.current)
      dir.normalize().multiplyScalar(baseDist / zoom)
      camera.position.copy(controls.target).add(dir)
      controls.update()
    }
  }, [zoom, focusTrigger])

  // 4b. Rotate / Isometric Reset Trigger
  useEffect(() => {
    const group = cabinetGroupRef.current
    const camera = cameraRef.current
    const controls = controlsRef.current
    if (!group || !camera || !controls) return

    if (resetTrigger > 0) {
      group.rotation.y = 0
      const fullBox = new THREE.Box3().setFromObject(group)
      fitCameraAndGridToBox(fullBox, true)
      return
    }

    group.rotation.y = (rotation * Math.PI) / 180
  }, [rotation, resetTrigger])

  // 5a. Synchronize OrbitControls mouse/touch behavior with the active fullscreen tool
  useEffect(() => {
    const controls = controlsRef.current
    const canvas = canvasRef.current
    if (!controls) return

    controls.screenSpacePanning = true

    if (!isExpanded) {
      setActiveTool('select')
      setHoveredToolId(null)
      clearMeasurement()
      controls.enableRotate = true
      controls.enablePan = true
      controls.enableZoom = true
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      }
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }
      if (canvas) canvas.style.cursor = 'grab'
      return
    }

    if (activeTool !== 'measure') {
      clearMeasurement()
    }

    controls.enableRotate = true
    controls.enablePan = true
    controls.enableZoom = true

    if (activeTool === 'pan') {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      }
      controls.touches = {
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }
      if (canvas) canvas.style.cursor = 'grab'
    } else if (activeTool === 'measure') {
      controls.mouseButtons = {
        LEFT: -1,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      }
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }
      if (canvas) canvas.style.cursor = 'crosshair'
    } else {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      }
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      }
      if (canvas) canvas.style.cursor = 'grab'
    }
  }, [activeTool, isExpanded])

  // 5b. Fullscreen SketchUp 3D Warehouse Keyboard Shortcuts (Space, T, H, Ctrl+Shift+E, Esc)
  useEffect(() => {
    if (!isExpanded) return

    // Clear focus from the Expand/Fullscreen button so pressing Space activates Select immediately
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }

    const handleKeyDown = (e) => {
      const target = e.target
      const tag = target?.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return
      }

      const key = String(e.key || '').toLowerCase()

      if ((e.ctrlKey || e.metaKey) && e.shiftKey && key === 'e') {
        e.preventDefault()
        clearMeasurement()
        handleZoomExtents()
        return
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault()
        e.stopPropagation()
        selectTool('select')
      } else if (key === 't') {
        e.preventDefault()
        selectTool('measure')
      } else if (key === 'h') {
        e.preventDefault()
        selectTool('pan')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        if (measureStateRef.current.start || measureStateRef.current.end) {
          clearMeasurement()
        } else {
          onExpandViewerRef.current?.()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true })
  }, [isExpanded])

  const selectedLabel = selectedPart
    ? selectedPart.isManuallyEdited
      ? selectedPart.part || selectedPart.part_name
      : isAmbiguousCadName(selectedPart.part || selectedPart.part_name)
      ? selectedPart.panelRole || selectedPart.part || selectedPart.part_name
      : selectedPart.part || selectedPart.part_name
    : ''

  const activeToolMeta =
    FULLSCREEN_WAREHOUSE_TOOLS.find((t) => t.id === activeTool) ||
    FULLSCREEN_WAREHOUSE_TOOLS[0]

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full min-h-0 bg-[#111827] flex items-center justify-center overflow-hidden select-none ${
        isExpanded ? '' : 'rounded-xl'
      }`}
    >
      {/* Interactive Three.js WebGL Canvas */}
      <canvas ref={canvasRef} className="w-full h-full block outline-none" />

      {/* Clean Industrial 0-Project Empty State Overlay */}
      {!hasActiveProject && (
        <div className="absolute inset-0 z-20 bg-[#111827] flex flex-col items-center justify-center text-center px-6 py-5">
          <div className="w-11 h-11 rounded-xl bg-zinc-800/90 border border-zinc-700 flex items-center justify-center mb-3">
            <Box className="w-5 h-5 text-[#FACC15]" />
          </div>
          <p className="text-sm font-extrabold text-zinc-100 tracking-tight">
            No Project Selected
          </p>
          <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed max-w-xs">
            Select a project or upload a 3D CAD file to inspect in 3D.
          </p>
        </div>
      )}

      {/* 3D Tape Measure 2D Projected SVG & Live Distance Pill (Fullscreen only) */}
      {hasActiveProject && isExpanded && (
        <>
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
            aria-hidden="true"
          >
            <line
              ref={measureHaloLineRef}
              style={{ display: 'none' }}
              stroke="#0B0D11"
              strokeWidth="4.5"
              strokeOpacity="0.7"
              strokeLinecap="round"
            />
            <line
              ref={measureLineRef}
              style={{ display: 'none' }}
              stroke="#FACC15"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <rect
              ref={measureStartMarkRef}
              style={{ display: 'none' }}
              strokeWidth="1.6"
            />
            <rect
              ref={measureEndMarkRef}
              style={{ display: 'none' }}
              strokeWidth="1.6"
            />
            <rect
              ref={measureHoverMarkRef}
              style={{ display: 'none' }}
              strokeWidth="1.5"
            />
          </svg>

          <div
            ref={measurePillRef}
            style={{ display: 'none' }}
            className="absolute top-0 left-0 pointer-events-none z-20 items-center gap-1.5 bg-zinc-950/95 border-2 border-[#FACC15] text-white px-2 py-0.5 rounded-md text-[11px] font-mono font-extrabold shadow-lg whitespace-nowrap"
          >
            <span ref={measurePillTextRef} />
          </div>
        </>
      )}

      {/* SketchUp 3D Warehouse Left Vertical Toolbar (Fullscreen only) */}
      {hasActiveProject && isExpanded && (
        <div
          role="toolbar"
          aria-label="3D Preview Fullscreen Tools"
          className="absolute left-3 top-1/2 -translate-y-1/2 z-20 flex flex-col bg-white/95 dark:bg-zinc-900/95 border border-zinc-200 dark:border-zinc-700 rounded-xl shadow-lg py-1.5 px-1 gap-1 backdrop-blur-xs"
        >
          {FULLSCREEN_WAREHOUSE_TOOLS.map((tool) => {
            const isSelectedTool = !tool.isAction && activeTool === tool.id
            const IconComp = tool.Icon
            return (
              <div
                key={tool.id}
                className="relative flex items-center"
                onMouseEnter={() => setHoveredToolId(tool.id)}
                onMouseLeave={() =>
                  setHoveredToolId((prev) => (prev === tool.id ? null : prev))
                }
              >
                <button
                  type="button"
                  aria-label={tool.tooltip}
                  aria-pressed={tool.isAction ? undefined : isSelectedTool}
                  onClick={() => {
                    if (tool.id === 'zoomExtents') {
                      clearMeasurement()
                      handleZoomExtents()
                    } else {
                      selectTool(tool.id)
                    }
                  }}
                  className={`relative w-9 h-9 rounded-lg flex items-center justify-center transition-all ${
                    isSelectedTool
                      ? 'bg-[#FACC15]/20 dark:bg-[#FACC15]/15 text-zinc-900 dark:text-white'
                      : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  }`}
                >
                  {isSelectedTool && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#EAB308]" />
                  )}
                  <IconComp />
                </button>

                {hoveredToolId === tool.id && (
                  <div
                    role="tooltip"
                    className="hidden lg:block pointer-events-none absolute left-full ml-3 z-30 w-max max-w-[260px] bg-[#1D4074] text-white text-[11.5px] font-semibold leading-snug px-3 py-2 rounded-lg shadow-xl border border-[#2C599D]"
                  >
                    <span
                      className="absolute -left-[6px] top-1/2 -translate-y-1/2 w-0 h-0 border-y-[6px] border-y-transparent border-r-[6px] border-r-[#1D4074]"
                      aria-hidden="true"
                    />
                    {tool.tooltip}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Top-Left HUD Badge: Active Model & Controls Hint */}
      {hasActiveProject && (
      <div className="absolute top-2.5 left-2.5 pointer-events-none flex flex-col gap-1 max-w-[46%] sm:max-w-[52%]">
        <div className="inline-flex items-center gap-1.5 bg-zinc-900/90 border border-zinc-700 text-zinc-200 px-2 py-1 rounded-md text-[11px] sm:text-[10px] font-semibold shadow-xs max-w-full">
          <span className="w-2 h-2 rounded-full bg-[#FACC15] shrink-0 inline-block" />
          <span className="truncate">{modelStatus}</span>
          {explodeProgress > 0.01 && (
            <span className="ml-1 px-1.5 py-0.2 rounded bg-[#FACC15] text-zinc-950 text-[9px] font-extrabold shrink-0">
              {Math.round(explodeProgress * 100)}%
            </span>
          )}
        </div>
        {isExpanded && (
          <>
            {/* Desktop Fullscreen Controls Hint (with keyboard shortcuts) */}
            <div className="hidden lg:inline-flex items-center gap-2 text-[10px] text-zinc-300 bg-zinc-950/80 px-2 py-0.5 rounded border border-zinc-800 w-fit">
              <span className="font-bold text-[#FACC15]">
                {activeToolMeta.label} ({activeToolMeta.shortcut})
              </span>
              <span className="text-zinc-500">·</span>
              <span>{activeToolMeta.hint}</span>
            </div>

            {/* Mobile/Tablet Touch-Only Active Tool Pill (zero keyboard shortcuts) */}
            <div className="inline-flex lg:hidden items-center gap-1.5 text-[10px] text-zinc-300 bg-zinc-950/85 px-2 py-0.5 rounded border border-zinc-800 w-fit max-w-full">
              <span className="font-bold text-[#FACC15] shrink-0">
                {activeToolMeta.label}
              </span>
              {activeToolMeta.touchHint && (
                <>
                  <span className="text-zinc-500 shrink-0">·</span>
                  <span className="truncate">{activeToolMeta.touchHint}</span>
                </>
              )}
            </div>
          </>
        )}
      </div>
      )}

      {/* Bottom-Center Compact Tape Measure Readout Bar (Fullscreen when active/locked) */}
      {hasActiveProject && isExpanded && activeTool === 'measure' && measurementInfo && (
        <div className="absolute bottom-14 lg:bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-zinc-950/92 border border-[#FACC15] text-zinc-100 px-2.5 py-1 rounded-lg text-[10.5px] font-mono shadow-lg whitespace-nowrap">
          <span className="text-[9.5px] font-extrabold uppercase tracking-wider text-[#FACC15]">
            {measurementInfo.locked ? (
              'Measured'
            ) : (
              <>
                <span className="lg:hidden">Tap 2nd point</span>
                <span className="hidden lg:inline">Click 2nd point</span>
              </>
            )}
          </span>
          {measurementInfo.locked && (
            <>
              <span className="font-extrabold text-white">
                {fmt(measurementInfo.distanceMm)}
              </span>
              <span className="hidden lg:inline text-zinc-400">
                (ΔX {formatDimensionByUnit(measurementInfo.dx, activeUnit)} · ΔY{' '}
                {formatDimensionByUnit(measurementInfo.dy, activeUnit)} · ΔZ{' '}
                {formatDimensionByUnit(measurementInfo.dz, activeUnit)})
              </span>
            </>
          )}
          <button
            type="button"
            onClick={clearMeasurement}
            className="ml-1 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-[#FACC15] text-zinc-200 hover:text-zinc-950 text-[9.5px] font-sans font-bold transition-colors"
          >
            <span className="lg:hidden">Clear</span>
            <span className="hidden lg:inline">Clear (Esc)</span>
          </button>
        </div>
      )}

      {/* Top-Right HUD Dimension Callout for Active/Hovered Part */}
      {hasActiveProject && (hoveredPanel || selectedPart) && (
        <div className="absolute top-2.5 right-2.5 pointer-events-none bg-zinc-950/90 border border-[#FACC15] text-zinc-100 px-2 py-1 rounded-lg text-[11px] sm:text-[10.5px] shadow-md max-w-[46%] sm:max-w-[48%]">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[9px] font-extrabold uppercase tracking-wider text-[#FACC15] truncate">
              {hoveredPanel
                ? 'Inspecting 3D Panel'
                : selectedPart?.isOrnament
                ? 'Selected Ornament'
                : 'Selected Cut Plane'}
            </span>
            {!hoveredPanel && selectedPart?.autoAdjusted && (
              <span className="px-1 py-[0.5px] rounded bg-sky-500/25 border border-sky-400/50 text-sky-300 text-[8px] font-extrabold uppercase tracking-wider shrink-0">
                AUTO-ADJ
              </span>
            )}
          </div>
          <div className="font-bold text-white truncate">
            {hoveredPanel
              ? hoveredPanel.partName
              : `${selectedPart.num || ''} ${selectedLabel}`}
          </div>
          <div className="text-[10px] text-zinc-300 font-mono truncate">
            {hoveredPanel
              ? formatPanelDims(
                  hoveredPanel.dimsMm,
                  hoveredPanel.subPanelsMm,
                  hoveredPanel.displayDims
                )
              : `${fmt(selectedPart.l)} × ${fmt(selectedPart.w)} × ${fmt(selectedPart.h)}`}
          </div>
        </div>
      )}

      {/* Bottom-Left Overall Cabinet Dimension Reference Pill (Fullscreen only to prevent overlap with Explode controls) */}
      {hasActiveProject && isExpanded && (
        <div className="absolute bottom-3 left-3 pointer-events-none hidden sm:flex items-center gap-1.5 bg-zinc-900/85 border border-zinc-700 text-zinc-300 px-2.5 py-1 rounded-md text-[10.5px] font-mono">
          <span>W: {fmt(modelBoundsSummary.w)}</span>
          <span className="text-zinc-600">·</span>
          <span>D: {fmt(modelBoundsSummary.d)}</span>
          <span className="text-zinc-600">·</span>
          <span>H: {fmt(modelBoundsSummary.h)}</span>
        </div>
      )}

      {/* Bottom-Right Floating Action Capsule (Explode, Focus/Zoom, Reset, Expand/Minimize) */}
      {hasActiveProject && (
      <div
        className={`absolute bottom-3 right-3 flex items-center gap-2 z-10 ${
          isExpanded ? 'pb-[env(safe-area-inset-bottom)]' : ''
        }`}
      >
        <button
          type="button"
          title="Toggle Exploded View"
          aria-label="Toggle Exploded View"
          aria-pressed={isExploded}
          onClick={handleToggleExplode}
          className={`h-8 px-2.5 rounded-full border shadow-sm flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
            isExploded || explodeProgress > 0.05
              ? 'bg-[#FACC15] text-zinc-950 border-[#EAB308] hover:bg-[#EAB308]'
              : 'bg-white dark:bg-zinc-800 hover:bg-[#FACC15] dark:hover:bg-[#FACC15] border-zinc-300 dark:border-zinc-700 hover:border-[#EAB308] text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-zinc-950'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span className="text-[11px] font-bold">Explode</span>
        </button>

        {onFocusCamera && (
          <button
            type="button"
            title="Focus on Selected Part Bounding Box"
            onClick={onFocusCamera}
            className="w-8 h-8 rounded-full bg-white dark:bg-zinc-800 hover:bg-[#FACC15] dark:hover:bg-[#FACC15] border border-zinc-300 dark:border-zinc-700 hover:border-[#EAB308] shadow-sm flex items-center justify-center text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-zinc-950 transition-all"
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        )}

        {onResetCamera && (
          <button
            type="button"
            title="Reset Camera to Isometric View"
            onClick={onResetCamera}
            className="w-8 h-8 rounded-full bg-white dark:bg-zinc-800 hover:bg-[#FACC15] dark:hover:bg-[#FACC15] border border-zinc-300 dark:border-zinc-700 hover:border-[#EAB308] shadow-sm flex items-center justify-center text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-zinc-950 transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        )}

        {onExpandViewer && (
          <button
            type="button"
            title={isExpanded ? 'Exit Fullscreen 3D Viewer' : 'Fullscreen / Expand 3D Viewer'}
            onClick={onExpandViewer}
            className="w-8 h-8 rounded-full bg-white dark:bg-zinc-800 hover:bg-[#FACC15] dark:hover:bg-[#FACC15] border border-zinc-300 dark:border-zinc-700 hover:border-[#EAB308] shadow-sm flex items-center justify-center text-zinc-800 dark:text-zinc-200 hover:text-zinc-950 dark:hover:text-zinc-950 transition-all"
          >
            {isExpanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </div>
      )}
    </div>
  )
})

export default CabinetWireframe
