import * as THREE from 'three'

/**
 * ============================================================================
 * DYNAMIC 3D PANEL CLASSIFIER, L-SHAPED / STEPPED PANEL DECOMPOSER,
 * OBB DIMENSION EXTRACTOR & STRICT ORNAMENT DETECTOR (`src/utils/panelClassifier.js`)
 * ============================================================================
 * 1. Zero-Thickness Orphan Filter:
 *    - Discards flat 0mm / <2mm orphan end-cap discs and zero-volume meshes before
 *      building the 3D scene and Cutting List.
 * 2. True Unrotated Local / OBB Dimensions:
 *    - Computes part dimensions (L, W, H) from the mesh's local unrotated geometry
 *      bounding box multiplied by world scale + OBB principal-axis alignment so
 *      rotated panels preserve their true board thickness (e.g., 18mm).
 * 3. Non-Rectangular / L-Shaped Back Panel Preservation & Step Decomposition:
 *    - Never replaces a non-rectangular or L-shaped mesh with a solid bounding-box
 *      slab when `actualFaceArea < 0.80 * boxFaceArea`.
 *    - Preserves actual parsed triangle geometry in the 3D viewport so hollow/open
 *      shelving bays stay open, while decomposing L-shaped/stepped panels along their
 *      actual step vertices into constituent rectangular sub-panels for the Cutting List.
 * 4. Strict Panel vs. Ornament Classification & Dynamic Naming:
 *    - Any flat rectilinear board (orthogonal normals, <= 24 triangles, thickness
 *      6mm..25mm) is strictly classified as a standard sheet panel (`isOrnament: false`).
 *    - Only genuinely curved, cylindrical, or complex non-rectilinear meshes
 *      (> 36 triangles with non-orthogonal curved normals) are tagged `isOrnament: true`
 *      and named dynamically ("Cabinet Foot / Leg", "Support Rod / Pole",
 *      "Oval / Curved Panel", or "Ornamental Part").
 */

export const MIN_VALID_THICKNESS_MM = 2.0
export const MIN_BOARD_THICKNESS_MM = 6
export const MAX_BOARD_THICKNESS_MM = 25
export const MIN_COMPOUND_BOARD_THICKNESS_MM = 4
export const MAX_COMPOUND_BOARD_THICKNESS_MM = 35
export const MIN_SHEET_WIDTH_MM = 40
export const MIN_SHEET_LENGTH_MM = 60
export const MIN_PANEL_SURFACE_AREA_MM2 = 4000
export const COMPOUND_CARCASS_MIN_EXTENT_MM = 35

const AMBIGUOUS_CAD_NAME_PATTERN =
  /^(group[\s_-]*\d*|component[\s_-]*#?\d*|instance[\s_-]*\d*|mesh[\s_-]*\d*|object[\s_-]*\d*|node[\s_-]*\d*|id\d+|sketchup.*|default.*|unnamed.*|panel[\s_-]*#?\d+|cad[\s_-]*model[\s_-]*panel|material[\s_-]*\d*|geom[\s_-]*\d*)$/i

/**
 * Returns true if a part/mesh name is an ambiguous auto-generated CAD/SketchUp
 * identifier such as "group 0", "group_1", "Component#1", "ID2", etc.
 */
export function isAmbiguousCadName(name) {
  const trimmed = String(name || '').trim()
  if (!trimmed) return true
  return AMBIGUOUS_CAD_NAME_PATTERN.test(trimmed)
}

/**
 * Fallback role disambiguator for tabular cutlist rows when only 1D/2D row
 * metadata or index is available.
 */
export function disambiguateCutlistPartName(rawName, rowIndex = 0) {
  const cleaned = String(rawName || '')
    .replace(/_/g, ' ')
    .trim()
  if (!isAmbiguousCadName(cleaned)) {
    return cleaned
  }
  const fallbackRoles = [
    'Side Panel',
    'Top Panel',
    'Bottom Panel',
    'Shelf #1',
    'Back Panel',
    'Vertical Divider',
    'Front Face / Door',
  ]
  return fallbackRoles[rowIndex % fallbackRoles.length]
}

/**
 * Computes tight Oriented Bounding Box (OBB) extents `[L, W, H]` (sorted descending)
 * and minimum thickness by testing angular orientations in XY, XZ, and YZ planes
 * alongside the local unrotated bounding box.
 */
export function computeTightOBBDimensions(geometry, localUnrotatedDims = null) {
  if (!geometry || !geometry.attributes?.position) {
    if (localUnrotatedDims) {
      const sorted = [
        localUnrotatedDims.dx,
        localUnrotatedDims.dy,
        localUnrotatedDims.dz,
      ].sort((a, b) => b - a)
      return {
        l: sorted[0],
        w: sorted[1],
        h: sorted[2],
        dx: localUnrotatedDims.dx,
        dy: localUnrotatedDims.dy,
        dz: localUnrotatedDims.dz,
      }
    }
    return { l: 0, w: 0, h: 0, dx: 0, dy: 0, dz: 0 }
  }

  geometry.computeBoundingBox()
  const bb = geometry.boundingBox
  if (!bb) return { l: 0, w: 0, h: 0, dx: 0, dy: 0, dz: 0 }

  let bestDx = bb.max.x - bb.min.x
  let bestDy = bb.max.y - bb.min.y
  let bestDz = bb.max.z - bb.min.z
  let minVolume = Math.max(0.001, bestDx) * Math.max(0.001, bestDy) * Math.max(0.001, bestDz)

  // If unrotated local bounding box from pre-baked transform has a smaller volume/thickness, prefer it
  if (
    localUnrotatedDims &&
    localUnrotatedDims.dx > 0 &&
    localUnrotatedDims.dy > 0 &&
    localUnrotatedDims.dz > 0
  ) {
    const localVol =
      localUnrotatedDims.dx * localUnrotatedDims.dy * localUnrotatedDims.dz
    const localMin = Math.min(
      localUnrotatedDims.dx,
      localUnrotatedDims.dy,
      localUnrotatedDims.dz
    )
    const worldMin = Math.min(bestDx, bestDy, bestDz)
    if (localVol <= minVolume * 1.05 || localMin < worldMin * 0.85) {
      bestDx = localUnrotatedDims.dx
      bestDy = localUnrotatedDims.dy
      bestDz = localUnrotatedDims.dz
      minVolume = localVol
    }
  }

  const posAttr = geometry.attributes.position
  const count = posAttr.count
  if (count >= 3 && count <= 25000) {
    const step = Math.max(1, Math.floor(count / 500))
    const angles = [10, 20, 30, 45, 60, 70, 80]

    // Sweep rotations around Y, X, and Z axes to recover true board thickness of rotated parts
    for (const axis of ['Y', 'Z', 'X']) {
      for (const deg of angles) {
        const rad = (deg * Math.PI) / 180
        const cos = Math.cos(rad)
        const sin = Math.sin(rad)

        let minX = Infinity,
          maxX = -Infinity
        let minY = Infinity,
          maxY = -Infinity
        let minZ = Infinity,
          maxZ = -Infinity

        for (let i = 0; i < count; i += step) {
          const x = posAttr.getX(i)
          const y = posAttr.getY(i)
          const z = posAttr.getZ(i)
          let rx = x,
            ry = y,
            rz = z
          if (axis === 'Y') {
            rx = x * cos - z * sin
            rz = x * sin + z * cos
          } else if (axis === 'Z') {
            rx = x * cos - y * sin
            ry = x * sin + y * cos
          } else {
            ry = y * cos - z * sin
            rz = y * sin + z * cos
          }
          if (rx < minX) minX = rx
          if (rx > maxX) maxX = rx
          if (ry < minY) minY = ry
          if (ry > maxY) maxY = ry
          if (rz < minZ) minZ = rz
          if (rz > maxZ) maxZ = rz
        }

        const dx = maxX - minX
        const dy = maxY - minY
        const dz = maxZ - minZ
        const vol = Math.max(0.001, dx) * Math.max(0.001, dy) * Math.max(0.001, dz)
        if (vol < minVolume * 0.96) {
          minVolume = vol
          bestDx = dx
          bestDy = dy
          bestDz = dz
        }
      }
    }
  }

  const sorted = [bestDx, bestDy, bestDz].sort((a, b) => b - a)
  return {
    l: sorted[0],
    w: sorted[1],
    h: sorted[2],
    dx: bestDx,
    dy: bestDy,
    dz: bestDz,
  }
}

/**
 * Inspects a BufferGeometry's triangle count, surface area, normal distribution,
 * and bounding box fill ratio to classify rectilinearity vs. curved ornament status.
 */
export function inspectGeometryCharacteristics(geometry, localUnrotatedDims = null) {
  const obb = computeTightOBBDimensions(geometry, localUnrotatedDims)
  const { l: length, w: width, h: thickness, dx, dy, dz } = obb

  if (!geometry || !geometry.attributes?.position) {
    return {
      ...obb,
      thickness,
      width,
      length,
      triCount: 0,
      nonOrthogonalTriCount: 0,
      distinctNormalBuckets: 0,
      totalArea: 0,
      orthogonalArea: 0,
      orthogonalAreaRatio: 0,
      actualFaceArea: 0,
      boxFaceArea: Math.max(1, width * length),
      faceFillRatio: 1,
      isZeroThickness: true,
      isCompoundAssembly: false,
      isCurvedOrnament: false,
      isRectilinearBoard: false,
    }
  }

  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry
  const posAttr = nonIndexed.attributes.position
  const rawTriCount = Math.floor(posAttr.count / 3)

  const vA = new THREE.Vector3()
  const vB = new THREE.Vector3()
  const vC = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const normal = new THREE.Vector3()

  let validTriCount = 0
  let nonOrthogonalTriCount = 0
  let totalArea = 0
  let orthogonalArea = 0
  const axisAreas = { XPos: 0, XNeg: 0, YPos: 0, YNeg: 0, ZPos: 0, ZNeg: 0 }
  const normalSignatures = new Set()

  // Track unique triangle centroids to ignore SketchUp double-sided duplicate faces
  const seenTriCentroids = new Set()

  for (let t = 0; t < rawTriCount; t++) {
    const i0 = t * 3
    vA.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0))
    vB.set(posAttr.getX(i0 + 1), posAttr.getY(i0 + 1), posAttr.getZ(i0 + 1))
    vC.set(posAttr.getX(i0 + 2), posAttr.getY(i0 + 2), posAttr.getZ(i0 + 2))

    e1.subVectors(vB, vA)
    e2.subVectors(vC, vA)
    normal.crossVectors(e1, e2)
    const doubleArea = normal.length()
    if (doubleArea < 1.0) continue

    const area = doubleArea * 0.5
    normal.divideScalar(doubleArea)

    const cx = Math.round(((vA.x + vB.x + vC.x) / 3) * 2)
    const cy = Math.round(((vA.y + vB.y + vC.y) / 3) * 2)
    const cz = Math.round(((vA.z + vB.z + vC.z) / 3) * 2)
    const triKey = `${cx},${cy},${cz},${Math.round(area)}`
    const isDuplicateDoubleSide = seenTriCentroids.has(triKey)
    seenTriCentroids.add(triKey)

    if (!isDuplicateDoubleSide) {
      validTriCount += 1
      totalArea += area
    }

    const ax = Math.abs(normal.x)
    const ay = Math.abs(normal.y)
    const az = Math.abs(normal.z)
    const maxAxisComp = Math.max(ax, ay, az)

    // Quantize normal direction up to sign to count distinct surface orientations
    const qnx = Math.round(ax * 5)
    const qny = Math.round(ay * 5)
    const qnz = Math.round(az * 5)
    normalSignatures.add(`${qnx},${qny},${qnz}`)

    if (maxAxisComp <= 0.95) {
      if (!isDuplicateDoubleSide) {
        nonOrthogonalTriCount += 1
      }
    } else {
      if (!isDuplicateDoubleSide) {
        orthogonalArea += area
      }
      if (ax >= ay && ax >= az) {
        if (normal.x >= 0) axisAreas.XPos += area
        else axisAreas.XNeg += area
      } else if (ay >= ax && ay >= az) {
        if (normal.y >= 0) axisAreas.YPos += area
        else axisAreas.YNeg += area
      } else {
        if (normal.z >= 0) axisAreas.ZPos += area
        else axisAreas.ZNeg += area
      }
    }
  }

  // Primary broad face area (one side of the panel)
  const maxSingleSideFaceArea = Math.max(
    axisAreas.XPos,
    axisAreas.XNeg,
    axisAreas.YPos,
    axisAreas.YNeg,
    axisAreas.ZPos,
    axisAreas.ZNeg,
    totalArea * 0.45
  )
  const boxFaceArea = Math.max(1, width * length)
  const faceFillRatio = Math.min(1.0, maxSingleSideFaceArea / boxFaceArea)
  const orthogonalAreaRatio = totalArea > 0 ? orthogonalArea / totalArea : 0

  // 1. Zero-thickness / zero-volume filter (< 2 mm true thickness)
  const isZeroThickness =
    thickness < MIN_VALID_THICKNESS_MM ||
    width < MIN_VALID_THICKNESS_MM ||
    length < MIN_VALID_THICKNESS_MM ||
    totalArea < 10

  // 2. Compound Assembly Guard (area-weighted, NOT triangle-count):
  //    A large welded carcass (minDim > 35 mm) where orthogonal faces account for >= 40%
  //    of total surface area must be decomposed BEFORE ornament classification so curved
  //    feet/trims welded to the carcass never turn the whole cabinet into one ornament.
  const isCompoundAssembly =
    !isZeroThickness &&
    thickness > COMPOUND_CARCASS_MIN_EXTENT_MM &&
    length > 150 &&
    orthogonalAreaRatio >= 0.4

  // 3. Strict Rectilinear Board Check:
  //    Any flat rectilinear board (orthogonal normals, <= 24 triangles, thickness between 6mm and 30mm)
  //    MUST be classified as a standard cuttable sheet panel — never tagged as ORNAMENT.
  const isRectilinearBoard =
    !isZeroThickness &&
    thickness >= MIN_BOARD_THICKNESS_MM - 0.5 &&
    thickness <= 30.5 &&
    (validTriCount <= 24 || (nonOrthogonalTriCount <= 4 && normalSignatures.size <= 5))

  // 4. Strict Ornament Check:
  //    Only tag a mesh with `isOrnament: true` if it genuinely has curved, cylindrical, or
  //    complex non-rectilinear geometry (> 36 triangles with non-orthogonal curved normals)
  //    and is NOT a large orthogonal compound carcass assembly.
  const isCurvedOrnament =
    !isZeroThickness &&
    !isRectilinearBoard &&
    !isCompoundAssembly &&
    validTriCount > 36 &&
    nonOrthogonalTriCount >= 6 &&
    normalSignatures.size >= 5

  return {
    ...obb,
    thickness,
    width,
    length,
    triCount: validTriCount,
    nonOrthogonalTriCount,
    distinctNormalBuckets: normalSignatures.size,
    totalArea,
    orthogonalArea,
    orthogonalAreaRatio,
    actualFaceArea: maxSingleSideFaceArea,
    boxFaceArea,
    faceFillRatio,
    isZeroThickness,
    isCompoundAssembly,
    isCurvedOrnament,
    isRectilinearBoard,
  }
}

/**
 * Analyzes sorted bounding box extents `[thickness, width, length]` (in mm) to
 * classify whether a mesh is `'flat_board'`, `'compound_carcass'`, or `'hardware_or_foot'`.
 */
export function evaluateMeshGeometryKind(dx, dy, dz) {
  const [thickness, width, length] = [dx, dy, dz].sort((a, b) => a - b)
  const surfaceAreaMm2 = width * length

  if (thickness < MIN_VALID_THICKNESS_MM) {
    return {
      kind: 'zero_thickness',
      thickness,
      width,
      length,
      surfaceAreaMm2,
    }
  }

  // Flat planar board (smallest dimension <= 30 mm and valid board span, including thin 3mm glass/backs)
  if (
    thickness <= 30.5 &&
    width >= MIN_SHEET_WIDTH_MM &&
    length >= MIN_SHEET_LENGTH_MM
  ) {
    return {
      kind: 'flat_board',
      thickness: Math.max(MIN_VALID_THICKNESS_MM, Math.round(thickness)),
      width: Math.round(width),
      length: Math.round(length),
      surfaceAreaMm2,
    }
  }

  // Small blocky foot/support leg where all extents are <= 150 mm
  if (dx <= 150 && dy <= 150 && dz <= 150) {
    return {
      kind: 'hardware_or_foot',
      thickness,
      width,
      length,
      surfaceAreaMm2,
    }
  }

  // Multi-board carcass enclosure where ALL three bounding box extents exceed 35 mm
  if (
    dx > COMPOUND_CARCASS_MIN_EXTENT_MM &&
    dy > COMPOUND_CARCASS_MIN_EXTENT_MM &&
    dz > COMPOUND_CARCASS_MIN_EXTENT_MM &&
    surfaceAreaMm2 >= MIN_PANEL_SURFACE_AREA_MM2
  ) {
    return {
      kind: 'compound_carcass',
      thickness,
      width,
      length,
      surfaceAreaMm2,
    }
  }

  return {
    kind: 'hardware_or_foot',
    thickness,
    width,
    length,
    surfaceAreaMm2,
  }
}

/**
 * Removes duplicate/back-to-back coplanar triangles from a BufferGeometry so
 * `THREE.EdgesGeometry(geometry, 28)` never renders internal diagonal spiderweb lines.
 */
export function cleanGeometryForCrispEdges(geometry) {
  if (!geometry || !geometry.attributes?.position) return geometry
  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry.clone()
  const posAttr = nonIndexed.attributes.position
  const triCount = Math.floor(posAttr.count / 3)
  if (triCount < 2 || triCount > 30000) return geometry

  const keptTris = []
  const seenUndirectedTris = new Set()

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3
    const verts = []
    for (let v = 0; v < 3; v++) {
      const idx = i0 + v
      const qx = Math.round(posAttr.getX(idx) * 5)
      const qy = Math.round(posAttr.getY(idx) * 5)
      const qz = Math.round(posAttr.getZ(idx) * 5)
      verts.push(`${qx},${qy},${qz}`)
    }
    // Ignore degenerate zero-area line triangles
    if (verts[0] === verts[1] || verts[1] === verts[2] || verts[0] === verts[2]) {
      continue
    }
    const sortedKey = [...verts].sort().join('|')
    if (seenUndirectedTris.has(sortedKey)) {
      continue
    }
    seenUndirectedTris.add(sortedKey)
    keptTris.push(t)
  }

  if (keptTris.length === triCount || keptTris.length === 0) {
    return geometry
  }

  const cleanPositions = new Float32Array(keptTris.length * 9)
  let wIdx = 0
  for (let i = 0; i < keptTris.length; i++) {
    const baseV = keptTris[i] * 3
    for (let v = 0; v < 3; v++) {
      cleanPositions[wIdx++] = posAttr.getX(baseV + v)
      cleanPositions[wIdx++] = posAttr.getY(baseV + v)
      cleanPositions[wIdx++] = posAttr.getZ(baseV + v)
    }
  }
  const cleanGeo = new THREE.BufferGeometry()
  cleanGeo.setAttribute('position', new THREE.BufferAttribute(cleanPositions, 3))
  cleanGeo.computeVertexNormals()
  cleanGeo.computeBoundingBox()
  return cleanGeo
}

/**
 * Computes signed 2D shoelace area of a polygon ring `[{ u, v }]`.
 * Positive = CCW, Negative = CW.
 */
function signedPolygonArea2D(ring) {
  let sum = 0
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    sum += a.u * b.v - b.u * a.v
  }
  return sum * 0.5
}

/**
 * Ray-casting 2D point-in-polygon check used to pair split keyhole loops with their outer contour.
 */
function isPointInsidePolygon2D(px, py, ring) {
  let inside = false
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i].u
    const yi = ring[i].v
    const xj = ring[j].u
    const yj = ring[j].v
    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-18) + xi
    if (intersect) inside = !inside
  }
  return inside
}

/**
 * Removes consecutive duplicate vertices and collapses zero-width keyhole bridge spikes (`A -> B -> A`).
 */
function cleanPolygonRing(rawRing) {
  if (!Array.isArray(rawRing) || rawRing.length === 0) return []
  let ring = []
  for (let i = 0; i < rawRing.length; i++) {
    if (ring.length === 0 || ring[ring.length - 1].posKey !== rawRing[i].posKey) {
      ring.push(rawRing[i])
    }
  }
  while (ring.length > 1 && ring[ring.length - 1].posKey === ring[0].posKey) {
    ring.pop()
  }

  // Iteratively collapse zero-width spikes `A -> B -> A` (including cyclic wrap-around)
  let changed = true
  while (changed && ring.length >= 3) {
    changed = false
    for (let i = 0; i < ring.length; i++) {
      const prevIdx = (i - 1 + ring.length) % ring.length
      const nextIdx = (i + 1) % ring.length
      if (ring[prevIdx].posKey === ring[nextIdx].posKey && prevIdx !== nextIdx) {
        // Drop spike tip `i` and duplicate return `nextIdx`
        const nextRing = []
        for (let k = 0; k < ring.length; k++) {
          if (k === i || k === nextIdx) continue
          nextRing.push(ring[k])
        }
        ring = nextRing
        changed = true
        break
      }
    }
    while (ring.length > 1 && ring[ring.length - 1].posKey === ring[0].posKey) {
      ring.pop()
    }
  }

  return ring
}

/**
 * Splits a single keyhole-bridged polygon ring (where repeated vertices connect an outer
 * boundary to one or more interior holes) into clean simple polygon loops.
 */
function splitKeyholeLoops(rawRing, depth = 0) {
  const ring = cleanPolygonRing(rawRing)
  if (ring.length < 3 || depth > 24) return ring.length >= 3 ? [ring] : []

  // Find shortest repeated-vertex sub-cycle so multiple/nested holes peel off cleanly
  let bestI = -1
  let bestJ = -1
  let bestCycleLen = Infinity
  const seenAt = new Map()

  for (let idx = 0; idx < ring.length; idx++) {
    const key = ring[idx].posKey
    if (seenAt.has(key)) {
      const prevIdx = seenAt.get(key)
      const directLen = idx - prevIdx
      const wrapLen = ring.length - directLen
      const minLen = Math.min(directLen, wrapLen)
      if (minLen < bestCycleLen) {
        bestCycleLen = minLen
        bestI = prevIdx
        bestJ = idx
      }
    }
    seenAt.set(key, idx)
  }

  if (bestI < 0) {
    return [ring]
  }

  const loopA = ring.slice(bestI, bestJ)
  const loopB = [...ring.slice(0, bestI), ...ring.slice(bestJ)]
  return [
    ...splitKeyholeLoops(loopA, depth + 1),
    ...splitKeyholeLoops(loopB, depth + 1),
  ]
}

/**
 * Pre-triangulates concave N-gons (> 3 vertices) and keyhole-bridged polygons with holes
 * in raw Wavefront `.obj` text BEFORE `OBJLoader.parse()` runs, preventing Three.js's
 * naive fan triangulation from creating overlapping/inverted spiderweb diagonals.
 *
 * Uses Newell's normal across all face vertices, orthonormal 2D projection, keyhole bridge
 * splitting (`{ contour, holes }`), `THREE.ShapeUtils.triangulateShape` ear-clipping,
 * consistent 3D Newell-normal winding, and preserves original `v/vt/vn` face tokens.
 */
export function triangulateObjNgons(objText) {
  if (typeof objText !== 'string' || objText.length === 0) return objText

  const lines = objText.split(/\r?\n/)
  const vertices = [] // 0-indexed `[x, y, z]`
  const outLines = []

  const tmpV1 = new THREE.Vector3()
  const tmpV2 = new THREE.Vector3()
  const tmpCross = new THREE.Vector3()

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx]
    const trimmed = rawLine.trim()

    if (trimmed.length === 0 || trimmed[0] === '#') {
      outLines.push(rawLine)
      continue
    }

    // Collect vertex coordinates (`v x y z`)
    if (trimmed.startsWith('v ') || trimmed.startsWith('v\t')) {
      const parts = trimmed.split(/\s+/)
      if (parts.length >= 4) {
        const x = parseFloat(parts[1])
        const y = parseFloat(parts[2])
        const z = parseFloat(parts[3])
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          vertices.push([x, y, z])
        } else {
          vertices.push([0, 0, 0])
        }
      }
      outLines.push(rawLine)
      continue
    }

    // Process face definitions (`f ...`)
    if (!(trimmed.startsWith('f ') || trimmed.startsWith('f\t'))) {
      outLines.push(rawLine)
      continue
    }

    const tokens = trimmed.split(/\s+/).slice(1)
    if (tokens.length <= 3) {
      outLines.push(rawLine)
      continue
    }

    // Resolve tokens to 3D vertex records (supporting negative relative OBJ indices)
    const faceItems = []
    let validFace = true
    for (let k = 0; k < tokens.length; k++) {
      const tok = tokens[k]
      const rawV = parseInt(tok.split('/')[0], 10)
      if (!Number.isFinite(rawV) || rawV === 0) {
        validFace = false
        break
      }
      const vIdx = rawV > 0 ? rawV - 1 : vertices.length + rawV
      if (vIdx < 0 || vIdx >= vertices.length) {
        validFace = false
        break
      }
      const coord = vertices[vIdx]
      faceItems.push({
        token: tok,
        vIdx,
        x: coord[0],
        y: coord[1],
        z: coord[2],
      })
    }

    if (!validFace || faceItems.length < 3) {
      outLines.push(rawLine)
      continue
    }

    // 1. Compute true polygon normal using Newell's method across ALL face vertices
    let nx = 0
    let ny = 0
    let nz = 0
    let minX = Infinity, maxX = -Infinity
    let minY = Infinity, maxY = -Infinity
    let minZ = Infinity, maxZ = -Infinity

    for (let i = 0; i < faceItems.length; i++) {
      const p1 = faceItems[i]
      const p2 = faceItems[(i + 1) % faceItems.length]
      nx += (p1.y - p2.y) * (p1.z + p2.z)
      ny += (p1.z - p2.z) * (p1.x + p2.x)
      nz += (p1.x - p2.x) * (p1.y + p2.y)
      if (p1.x < minX) minX = p1.x
      if (p1.x > maxX) maxX = p1.x
      if (p1.y < minY) minY = p1.y
      if (p1.y > maxY) maxY = p1.y
      if (p1.z < minZ) minZ = p1.z
      if (p1.z > maxZ) maxZ = p1.z
    }

    const polySpan = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-4)
    let nLen = Math.hypot(nx, ny, nz)

    // Fallback to largest triangle cross product if Newell sum vanished
    if (nLen < 1e-10 * polySpan * polySpan) {
      let bestCrossLen = 0
      const p0 = faceItems[0]
      for (let i = 1; i < faceItems.length - 1; i++) {
        const pa = faceItems[i]
        const pb = faceItems[i + 1]
        tmpV1.set(pa.x - p0.x, pa.y - p0.y, pa.z - p0.z)
        tmpV2.set(pb.x - p0.x, pb.y - p0.y, pb.z - p0.z)
        tmpCross.crossVectors(tmpV1, tmpV2)
        const cLen = tmpCross.length()
        if (cLen > bestCrossLen) {
          bestCrossLen = cLen
          nx = tmpCross.x
          ny = tmpCross.y
          nz = tmpCross.z
        }
      }
      nLen = bestCrossLen
    }

    if (nLen < 1e-12) {
      // Degenerate zero-area collinear N-gon — discard
      continue
    }

    const newellNormal = new THREE.Vector3(nx / nLen, ny / nLen, nz / nLen)

    // 2. Construct right-handed orthonormal 2D basis `(uAxis, vAxis)` perpendicular to Newell normal
    const refAxis =
      Math.abs(newellNormal.x) < 0.9
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0)
    const uAxis = new THREE.Vector3().crossVectors(refAxis, newellNormal).normalize()
    const vAxis = new THREE.Vector3().crossVectors(newellNormal, uAxis).normalize()

    // 3. Project all 3D vertices onto 2D `(u, v)` and stamp spatial coincidence keys
    const origin = faceItems[0]
    const snapScale = 1 / Math.max(1e-6, polySpan * 1e-5)
    const projectedItems = faceItems.map((item) => {
      const dx = item.x - origin.x
      const dy = item.y - origin.y
      const dz = item.z - origin.z
      const u = dx * uAxis.x + dy * uAxis.y + dz * uAxis.z
      const v = dx * vAxis.x + dy * vAxis.y + dz * vAxis.z
      return {
        ...item,
        u,
        v,
        posKey: `${Math.round(u * snapScale)},${Math.round(v * snapScale)}`,
      }
    })

    // 4. Split keyhole-bridged polygons into clean `{ contour, holes }` loops
    const rawLoops = splitKeyholeLoops(projectedItems)
    const minLoopArea = 1e-9 * polySpan * polySpan
    const validLoops = rawLoops
      .map((loop) => ({ loop, area: signedPolygonArea2D(loop) }))
      .filter((entry) => entry.loop.length >= 3 && Math.abs(entry.area) > minLoopArea)
      .sort((a, b) => Math.abs(b.area) - Math.abs(a.area))

    if (validLoops.length === 0) {
      continue
    }

    // Group holes under their enclosing outer contour(s)
    const polygonSets = []
    for (let i = 0; i < validLoops.length; i++) {
      const candidate = validLoops[i]
      // Sample an interior/vertex point to test containment inside existing outer contours
      let assignedParent = null
      for (let p = 0; p < polygonSets.length; p++) {
        const outer = polygonSets[p].contour
        // Pick a vertex of `candidate` that does not lie directly on `outer`, or fall back to its midpoint
        let testPt = null
        const outerKeys = polygonSets[p].keySet
        for (let k = 0; k < candidate.loop.length; k++) {
          if (!outerKeys.has(candidate.loop[k].posKey)) {
            testPt = candidate.loop[k]
            break
          }
        }
        if (!testPt) {
          let su = 0
          let sv = 0
          for (let k = 0; k < candidate.loop.length; k++) {
            su += candidate.loop[k].u
            sv += candidate.loop[k].v
          }
          testPt = { u: su / candidate.loop.length, v: sv / candidate.loop.length }
        }
        if (isPointInsidePolygon2D(testPt.u, testPt.v, outer)) {
          assignedParent = polygonSets[p]
          break
        }
      }

      if (assignedParent) {
        assignedParent.holes.push(candidate.loop)
      } else {
        polygonSets.push({
          contour: candidate.loop,
          keySet: new Set(candidate.loop.map((item) => item.posKey)),
          holes: [],
        })
      }
    }

    // 5. Triangulate each `{ contour, holes }` with `THREE.ShapeUtils.triangulateShape`
    const emittedTriangles = []
    const minTriDoubleArea = 1e-10 * polySpan * polySpan

    for (let s = 0; s < polygonSets.length; s++) {
      const polySet = polygonSets[s]
      // Pre-orient contour CCW (positive 2D area) and holes CW (negative 2D area)
      // so `THREE.ShapeUtils.triangulateShape` preserves exact index correspondence.
      const contourOriented =
        signedPolygonArea2D(polySet.contour) >= 0
          ? [...polySet.contour]
          : [...polySet.contour].reverse()
      const holesOriented = polySet.holes.map((h) =>
        signedPolygonArea2D(h) <= 0 ? [...h] : [...h].reverse()
      )

      const contourVec2 = contourOriented.map((pt) => new THREE.Vector2(pt.u, pt.v))
      const holesVec2 = holesOriented.map((h) =>
        h.map((pt) => new THREE.Vector2(pt.u, pt.v))
      )

      let triIndices = []
      try {
        triIndices = THREE.ShapeUtils.triangulateShape(contourVec2, holesVec2)
      } catch {
        triIndices = []
      }

      const flatItems = [...contourOriented]
      for (let h = 0; h < holesOriented.length; h++) {
        flatItems.push(...holesOriented[h])
      }

      for (let t = 0; t < triIndices.length; t++) {
        const [ia, ib, ic] = triIndices[t]
        const pA = flatItems[ia]
        const pB = flatItems[ib]
        const pC = flatItems[ic]
        if (!pA || !pB || !pC) continue
        if (
          pA.posKey === pB.posKey ||
          pB.posKey === pC.posKey ||
          pA.posKey === pC.posKey
        ) {
          continue
        }

        // Enforce consistent 3D winding aligned positively with the Newell normal
        tmpV1.set(pB.x - pA.x, pB.y - pA.y, pB.z - pA.z)
        tmpV2.set(pC.x - pA.x, pC.y - pA.y, pC.z - pA.z)
        tmpCross.crossVectors(tmpV1, tmpV2)
        const doubleArea = tmpCross.length()
        if (doubleArea < minTriDoubleArea) continue

        if (tmpCross.dot(newellNormal) < 0) {
          emittedTriangles.push(`f ${pA.token} ${pC.token} ${pB.token}`)
        } else {
          emittedTriangles.push(`f ${pA.token} ${pB.token} ${pC.token}`)
        }
      }
    }

    if (emittedTriangles.length > 0) {
      for (let t = 0; t < emittedTriangles.length; t++) {
        outLines.push(emittedTriangles[t])
      }
    } else {
      // Safe fallback if triangulation produced no triangles
      outLines.push(rawLine)
    }
  }

  return outLines.join('\n')
}

/**
 * Builds crisp structural crease and open-perimeter outlines for a `BufferGeometry`:
 *  1. Extracts position-only triangles and welds coincident vertices (`tolerance = 1e-4`+).
 *  2. Deduplicates identical/coincident triangles (removing double-faced OBJ trims/feet).
 *  3. Suppresses edges shared by coplanar triangles (both 0° and 180° inverted seams)
 *     and coplanar T-junction seams so only true creases (`>= thresholdAngle`) and
 *     genuine perimeter borders render.
 */
export function buildCleanEdgesGeometry(geometry, thresholdAngle = 28) {
  if (!geometry || !geometry.attributes?.position) {
    return new THREE.BufferGeometry()
  }

  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry
  const posAttr = nonIndexed.attributes.position
  const rawTriCount = Math.floor(posAttr.count / 3)
  if (rawTriCount === 0) {
    return new THREE.BufferGeometry()
  }

  // Fallback directly to THREE.EdgesGeometry on huge dense meshes
  if (rawTriCount > 60000) {
    return new THREE.EdgesGeometry(geometry, thresholdAngle)
  }

  geometry.computeBoundingBox()
  const bb = geometry.boundingBox
  const maxSpan = bb
    ? Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z, 1)
    : 1
  const weldTol = Math.max(1e-4, Math.min(0.05, maxSpan * 1e-5))
  const invTol = 1 / weldTol

  const weldedVerts = []
  const vertKeyToIdx = new Map()
  const getWeldedIdx = (x, y, z) => {
    const key = `${Math.round(x * invTol)},${Math.round(y * invTol)},${Math.round(z * invTol)}`
    let idx = vertKeyToIdx.get(key)
    if (idx === undefined) {
      idx = weldedVerts.length
      weldedVerts.push(new THREE.Vector3(x, y, z))
      vertKeyToIdx.set(key, idx)
    }
    return idx
  }

  const seenTris = new Set()
  const uniqueTris = []
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const normal = new THREE.Vector3()

  for (let t = 0; t < rawTriCount; t++) {
    const i0 = t * 3
    const v0 = getWeldedIdx(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0))
    const v1 = getWeldedIdx(
      posAttr.getX(i0 + 1),
      posAttr.getY(i0 + 1),
      posAttr.getZ(i0 + 1)
    )
    const v2 = getWeldedIdx(
      posAttr.getX(i0 + 2),
      posAttr.getY(i0 + 2),
      posAttr.getZ(i0 + 2)
    )

    if (v0 === v1 || v1 === v2 || v0 === v2) continue

    const a = Math.min(v0, v1, v2)
    const c = Math.max(v0, v1, v2)
    const b = v0 + v1 + v2 - a - c
    const triKey = `${a},${b},${c}`
    if (seenTris.has(triKey)) continue
    seenTris.add(triKey)

    const p0 = weldedVerts[v0]
    const p1 = weldedVerts[v1]
    const p2 = weldedVerts[v2]
    e1.subVectors(p1, p0)
    e2.subVectors(p2, p0)
    normal.crossVectors(e1, e2)
    const len = normal.length()
    if (len < 1e-6) continue
    normal.divideScalar(len)

    uniqueTris.push({
      v0,
      v1,
      v2,
      nx: normal.x,
      ny: normal.y,
      nz: normal.z,
      d: normal.x * p0.x + normal.y * p0.y + normal.z * p0.z,
    })
  }

  const edgeMap = new Map()
  const registerEdge = (va, vb, triIdx) => {
    const lo = va < vb ? va : vb
    const hi = va < vb ? vb : va
    const key = `${lo}:${hi}`
    let rec = edgeMap.get(key)
    if (!rec) {
      rec = { lo, hi, tris: [triIdx] }
      edgeMap.set(key, rec)
    } else {
      rec.tris.push(triIdx)
    }
  }

  for (let t = 0; t < uniqueTris.length; t++) {
    const tr = uniqueTris[t]
    registerEdge(tr.v0, tr.v1, t)
    registerEdge(tr.v1, tr.v2, t)
    registerEdge(tr.v2, tr.v0, t)
  }

  const cosThreshold = Math.cos((thresholdAngle * Math.PI) / 180)
  const openEdges = []
  const edgePositions = []

  const pushEdge = (loIdx, hiIdx) => {
    const pA = weldedVerts[loIdx]
    const pB = weldedVerts[hiIdx]
    edgePositions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z)
  }

  for (const edge of edgeMap.values()) {
    const tList = edge.tris
    if (tList.length === 1) {
      openEdges.push(edge)
      continue
    }

    // Check dihedral angle between incident faces (using |dot| to suppress 180° coplanar flips)
    let isCrease = false
    for (let i = 0; i < tList.length && !isCrease; i++) {
      const ti = uniqueTris[tList[i]]
      for (let j = i + 1; j < tList.length; j++) {
        const tj = uniqueTris[tList[j]]
        const absDot = Math.abs(ti.nx * tj.nx + ti.ny * tj.ny + ti.nz * tj.nz)
        if (absDot <= cosThreshold) {
          isCrease = true
          break
        }
      }
    }
    if (isCrease) {
      pushEdge(edge.lo, edge.hi)
    }
  }

  // Filter out T-junction split edges on coplanar faces before emitting open perimeter edges
  if (openEdges.length > 0) {
    const planeTol = Math.max(0.25, weldTol * 10)
    const segTolSq = planeTol * planeTol
    const ab = new THREE.Vector3()
    const ap = new THREE.Vector3()
    const mid = new THREE.Vector3()
    const triListByOpen = openEdges.length <= 2000

    for (let oi = 0; oi < openEdges.length; oi++) {
      const oe = openEdges[oi]
      const owner = uniqueTris[oe.tris[0]]
      let isCoplanarTJunction = false

      if (triListByOpen) {
        const pLo = weldedVerts[oe.lo]
        const pHi = weldedVerts[oe.hi]
        mid.addVectors(pLo, pHi).multiplyScalar(0.5)

        // Check if another open edge on the same coplanar plane colinearly covers this segment's midpoint
        for (let oj = 0; oj < openEdges.length; oj++) {
          if (oi === oj) continue
          const other = openEdges[oj]
          const otherTri = uniqueTris[other.tris[0]]
          const absDot = Math.abs(
            owner.nx * otherTri.nx + owner.ny * otherTri.ny + owner.nz * otherTri.nz
          )
          if (absDot < 0.995) continue

          const qA = weldedVerts[other.lo]
          const qB = weldedVerts[other.hi]
          ab.subVectors(qB, qA)
          const abLenSq = ab.lengthSq()
          if (abLenSq < 1e-8) continue

          ap.subVectors(mid, qA)
          const proj = ap.dot(ab) / abLenSq
          if (proj < -0.001 || proj > 1.001) continue

          const cx = qA.x + ab.x * proj - mid.x
          const cy = qA.y + ab.y * proj - mid.y
          const cz = qA.z + ab.z * proj - mid.z
          if (cx * cx + cy * cy + cz * cz <= segTolSq) {
            isCoplanarTJunction = true
            break
          }
        }
      }

      if (!isCoplanarTJunction) {
        pushEdge(oe.lo, oe.hi)
      }
    }
  }

  const outGeo = new THREE.BufferGeometry()
  outGeo.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(edgePositions, 3)
  )
  return outGeo
}

/**
 * Splits a single merged BufferGeometry into separate BufferGeometries if it
 * contains multiple disconnected 3D vertex islands.
 */
function splitDisconnectedGeometryIslands(geometry, minMaxExtent = 5) {
  if (!geometry || !geometry.attributes?.position) return [geometry]

  const nonIndexed = geometry.index ? geometry.toNonIndexed() : geometry.clone()
  const posAttr = nonIndexed.attributes.position
  const vertexCount = posAttr.count
  const triCount = Math.floor(vertexCount / 3)

  if (triCount < 2 || triCount > 30000) return [geometry]

  const parent = new Int32Array(triCount)
  for (let i = 0; i < triCount; i++) parent[i] = i

  const find = (i) => {
    let root = i
    while (parent[root] !== root) root = parent[root]
    let curr = i
    while (curr !== root) {
      const nxt = parent[curr]
      parent[curr] = root
      curr = nxt
    }
    return root
  }

  const union = (a, b) => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parent[rootB] = rootA
  }

  const vertexToTriMap = new Map()
  for (let t = 0; t < triCount; t++) {
    for (let v = 0; v < 3; v++) {
      const idx = t * 3 + v
      const x = Math.round(posAttr.getX(idx) * 10)
      const y = Math.round(posAttr.getY(idx) * 10)
      const z = Math.round(posAttr.getZ(idx) * 10)
      const key = `${x},${y},${z}`
      const existingTri = vertexToTriMap.get(key)
      if (existingTri !== undefined) {
        union(t, existingTri)
      } else {
        vertexToTriMap.set(key, t)
      }
    }
  }

  const groups = new Map()
  for (let t = 0; t < triCount; t++) {
    const root = find(t)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(t)
  }

  if (groups.size <= 1 || groups.size > 128) {
    return [geometry]
  }

  const subGeometries = []
  for (const triIndices of groups.values()) {
    if (triIndices.length < 2) continue
    const positions = new Float32Array(triIndices.length * 9)
    let writeIdx = 0
    for (let i = 0; i < triIndices.length; i++) {
      const baseVertex = triIndices[i] * 3
      for (let v = 0; v < 3; v++) {
        positions[writeIdx++] = posAttr.getX(baseVertex + v)
        positions[writeIdx++] = posAttr.getY(baseVertex + v)
        positions[writeIdx++] = posAttr.getZ(baseVertex + v)
      }
    }
    const subGeo = new THREE.BufferGeometry()
    subGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    subGeo.computeVertexNormals()
    subGeo.computeBoundingBox()
    const bb = subGeo.boundingBox
    if (bb) {
      const sx = bb.max.x - bb.min.x
      const sy = bb.max.y - bb.min.y
      const sz = bb.max.z - bb.min.z
      if (Math.max(sx, sy, sz) >= minMaxExtent) {
        subGeometries.push(subGeo)
      }
    }
  }

  return subGeometries.length > 1 ? subGeometries : [geometry]
}

/**
 * Computes 2D rectangle overlap ratio relative to the smaller rectangle's area.
 */
function compute2DOverlapRatio(a, b, margin = 0) {
  const overlapU = Math.max(
    0,
    Math.min(a.uMax + margin, b.uMax + margin) -
      Math.max(a.uMin - margin, b.uMin - margin)
  )
  const overlapV = Math.max(
    0,
    Math.min(a.vMax + margin, b.vMax + margin) -
      Math.max(a.vMin - margin, b.vMin - margin)
  )
  const overlapArea = overlapU * overlapV
  if (overlapArea <= 0) return 0
  const areaA = Math.max(1, (a.uMax - a.uMin) * (a.vMax - a.vMin))
  const areaB = Math.max(1, (b.uMax - b.uMin) * (b.vMax - b.vMin))
  return overlapArea / Math.min(areaA, areaB)
}

/**
 * Tests whether 2D point `(px, py)` lies inside or on the boundary of 2D triangle `(uA,vA)-(uB,vB)-(uC,vC)`.
 */
function isPointInTriangle2D(px, py, uA, vA, uB, vB, uC, vC) {
  const d1 = (px - uB) * (vA - vB) - (uA - uB) * (py - vB)
  const d2 = (px - uC) * (vB - vC) - (uB - uC) * (py - vC)
  const d3 = (px - uA) * (vC - vA) - (uC - uA) * (py - vA)
  const hasNeg = d1 < -1e-3 || d2 < -1e-3 || d3 < -1e-3
  const hasPos = d1 > 1e-3 || d2 > 1e-3 || d3 > 1e-3
  return !(hasNeg && hasPos)
}

/**
 * Computes the signed 2D area of triangle `(uA,vA)-(uB,vB)-(uC,vC)`.
 */
function triangleArea2D(uA, vA, uB, vB, uC, vC) {
  return 0.5 * Math.abs((uB - uA) * (vC - vA) - (vB - vA) * (uC - uA))
}

/**
 * Clips a list of 2D triangles `[{ uA, vA, uB, vB, uC, vC, area }]` against a 1D half-plane:
 *  - `axis === 'U'` and `keepLessOrEqual === true`: keeps `u <= splitVal`
 *  - `axis === 'U'` and `keepLessOrEqual === false`: keeps `u >= splitVal`
 *  - `axis === 'V'` and `keepLessOrEqual === true`: keeps `v <= splitVal`
 *  - `axis === 'V'` and `keepLessOrEqual === false`: keeps `v >= splitVal`
 * Uses exact Sutherland-Hodgman polygon clipping so diagonal triangles spanning across an
 * L-shaped step corner are cleanly sliced along the step line without leaking bounds.
 */
function clip2DTrianglesByHalfPlane(triList, axis, splitVal, keepLessOrEqual) {
  const result = []
  const isInside = (pt) => {
    const val = axis === 'U' ? pt.u : pt.v
    return keepLessOrEqual ? val <= splitVal + 1e-4 : val >= splitVal - 1e-4
  }
  const intersect = (p1, p2) => {
    if (axis === 'U') {
      const du = p2.u - p1.u
      const t = Math.abs(du) > 1e-6 ? (splitVal - p1.u) / du : 0
      return { u: splitVal, v: p1.v + t * (p2.v - p1.v) }
    } else {
      const dv = p2.v - p1.v
      const t = Math.abs(dv) > 1e-6 ? (splitVal - p1.v) / dv : 0
      return { u: p1.u + t * (p2.u - p1.u), v: splitVal }
    }
  }

  for (let i = 0; i < triList.length; i++) {
    const tr = triList[i]
    const poly = [
      { u: tr.uA, v: tr.vA },
      { u: tr.uB, v: tr.vB },
      { u: tr.uC, v: tr.vC },
    ]
    const clipped = []
    for (let e = 0; e < 3; e++) {
      const curr = poly[e]
      const next = poly[(e + 1) % 3]
      const inCurr = isInside(curr)
      const inNext = isInside(next)
      if (inCurr && inNext) {
        clipped.push(next)
      } else if (inCurr && !inNext) {
        clipped.push(intersect(curr, next))
      } else if (!inCurr && inNext) {
        clipped.push(intersect(curr, next))
        clipped.push(next)
      }
    }

    if (clipped.length >= 3) {
      const p0 = clipped[0]
      for (let k = 1; k < clipped.length - 1; k++) {
        const p1 = clipped[k]
        const p2 = clipped[k + 1]
        const a = triangleArea2D(p0.u, p0.v, p1.u, p1.v, p2.u, p2.v)
        if (a > 25.0) {
          result.push({
            uA: p0.u,
            vA: p0.v,
            uB: p1.u,
            vB: p1.v,
            uC: p2.u,
            vC: p2.v,
            uMin: Math.min(p0.u, p1.u, p2.u),
            uMax: Math.max(p0.u, p1.u, p2.u),
            vMin: Math.min(p0.v, p1.v, p2.v),
            vMax: Math.max(p0.v, p1.v, p2.v),
            area: a,
          })
        }
      }
    }
  }

  return result
}

/**
 * Computes the true 1-sided 2D polygon area (`actualArea`), bounding rectangle area (`rectArea`),
 * `fillRatio = actualArea / rectArea`, and deduplicated 2D triangles (`unique2DTris`) for a
 * coplanar panel cluster. Immune to double-sided SketchUp triangles (`+Z` and `-Z`) and
 * front/back face pairing.
 */
export function computeCoplanarPatchMetrics(tris, uMin, uMax, vMin, vMax) {
  const du = Math.max(1, uMax - uMin)
  const dv = Math.max(1, vMax - vMin)
  const rectArea = du * dv

  if (!tris || tris.length === 0) {
    return {
      actualArea: 0,
      rectArea,
      fillRatio: 0,
      unique2DTris: [],
    }
  }

  // 1. Deduplicate 2D triangles that share identical 2D vertices or 2D centroids
  //    (eliminates double-sided SketchUp faces and paired front+back faces)
  const seen2DKeys = new Set()
  const unique2DTris = []
  let uniqueSumArea = 0
  let posSignArea = 0
  let negSignArea = 0

  for (let i = 0; i < tris.length; i++) {
    const t = tris[i]
    const uA = t.uA ?? t.uMin
    const vA = t.vA ?? t.vMin
    const uB = t.uB ?? t.uMax
    const vB = t.vB ?? t.vMin
    const uC = t.uC ?? t.uMax
    const vC = t.vC ?? t.vMax
    const area = t.area || triangleArea2D(uA, vA, uB, vB, uC, vC)
    if (area < 5.0) continue

    if ((t.nSign ?? 1) >= 0) posSignArea += area
    else negSignArea += area

    const k1 = `${Math.round(uA * 0.5)},${Math.round(vA * 0.5)}`
    const k2 = `${Math.round(uB * 0.5)},${Math.round(vB * 0.5)}`
    const k3 = `${Math.round(uC * 0.5)},${Math.round(vC * 0.5)}`
    const sortedVerts = [k1, k2, k3].sort().join('|')
    const centroidKey = `c:${Math.round((uA + uB + uC) / 6)},${Math.round((vA + vB + vC) / 6)},${Math.round(area / 50)}`

    if (seen2DKeys.has(sortedVerts) || seen2DKeys.has(centroidKey)) {
      continue
    }
    seen2DKeys.add(sortedVerts)
    seen2DKeys.add(centroidKey)

    uniqueSumArea += area
    unique2DTris.push({
      ...t,
      uA,
      vA,
      uB,
      vB,
      uC,
      vC,
      uMin: Math.min(uA, uB, uC),
      uMax: Math.max(uA, uB, uC),
      vMin: Math.min(vA, vB, vC),
      vMax: Math.max(vA, vB, vC),
      area,
    })
  }

  // If both +normal and -normal faces were present, a single side cannot exceed max(posSignArea, negSignArea)
  const singleSideCap =
    posSignArea > 0 && negSignArea > 0
      ? Math.max(posSignArea, negSignArea)
      : uniqueSumArea

  // 2. Rasterize `unique2DTris` onto a 48x48 2D grid using exact point-in-triangle tests
  //    so overlapping coplanar triangles can never inflate `actualArea` above the true 2D silhouette.
  const GRID_N = 48
  const grid = new Uint8Array(GRID_N * GRID_N)
  let filledCount = 0

  for (let i = 0; i < unique2DTris.length; i++) {
    const tr = unique2DTris[i]
    const c0 = Math.max(0, Math.floor(((tr.uMin - uMin) / du) * GRID_N))
    const c1 = Math.min(GRID_N - 1, Math.floor(((tr.uMax - uMin) / du) * GRID_N))
    const r0 = Math.max(0, Math.floor(((tr.vMin - vMin) / dv) * GRID_N))
    const r1 = Math.min(GRID_N - 1, Math.floor(((tr.vMax - vMin) / dv) * GRID_N))

    for (let c = c0; c <= c1; c++) {
      const px = uMin + ((c + 0.5) / GRID_N) * du
      for (let r = r0; r <= r1; r++) {
        const idx = c * GRID_N + r
        if (grid[idx]) continue
        const py = vMin + ((r + 0.5) / GRID_N) * dv
        if (isPointInTriangle2D(px, py, tr.uA, tr.vA, tr.uB, tr.vB, tr.uC, tr.vC)) {
          grid[idx] = 1
          filledCount += 1
        }
      }
    }
  }

  const rasterArea = (filledCount / (GRID_N * GRID_N)) * rectArea
  const actualArea = Math.min(uniqueSumArea, singleSideCap, rasterArea * 1.04)
  const fillRatio = Math.min(1.0, actualArea / rectArea)

  return {
    actualArea,
    rectArea,
    fillRatio,
    unique2DTris,
  }
}

/**
 * Subdivides an L-shaped, U-shaped, or stepped 2D panel (`actualArea < 0.85 * rectArea`)
 * along its interior step vertex coordinates (`uSplit` or `vSplit`) into its actual
 * non-overlapping rectangular sub-panels for the Cutting List.
 */
export function subdivideStepped2DPanelIntoRectangles(
  unique2DTris,
  uMin,
  uMax,
  vMin,
  vMax,
  thickness = 18,
  depth = 0
) {
  const du = Math.max(1, uMax - uMin)
  const dv = Math.max(1, vMax - vMin)
  const rectArea = du * dv

  let actualArea = 0
  for (let i = 0; i < unique2DTris.length; i++) {
    actualArea += unique2DTris[i].area
  }
  const fillRatio = actualArea / rectArea

  const makeRectRecord = (u0, u1, v0, v1) => {
    const spanU = Math.max(1, Math.round(u1 - u0))
    const spanV = Math.max(1, Math.round(v1 - v0))
    const hVal = Math.max(2, Math.round(thickness))
    return {
      uMin: u0,
      uMax: u1,
      vMin: v0,
      vMax: v1,
      du: spanU,
      dv: spanV,
      thickness: hVal,
      l: Math.max(spanU, spanV),
      w: Math.min(spanU, spanV),
      h: hVal,
    }
  }

  if (
    fillRatio >= 0.85 ||
    depth >= 3 ||
    unique2DTris.length === 0 ||
    du < MIN_SHEET_WIDTH_MM * 1.5 ||
    dv < MIN_SHEET_WIDTH_MM * 1.5
  ) {
    return [makeRectRecord(uMin, uMax, vMin, vMax)]
  }

  // Collect candidate interior step coordinates from all triangle vertices
  const marginU = Math.max(35, du * 0.08)
  const marginV = Math.max(35, dv * 0.08)
  const rawUSplits = []
  const rawVSplits = []

  for (let i = 0; i < unique2DTris.length; i++) {
    const tr = unique2DTris[i]
    const us = [tr.uA, tr.uB, tr.uC]
    const vs = [tr.vA, tr.vB, tr.vC]
    for (let k = 0; k < 3; k++) {
      const u = Math.round(us[k])
      const v = Math.round(vs[k])
      if (u > uMin + marginU && u < uMax - marginU) rawUSplits.push(u)
      if (v > vMin + marginV && v < vMax - marginV) rawVSplits.push(v)
    }
  }

  const dedupeCoords = (arr) => {
    const sorted = [...new Set(arr)].sort((a, b) => a - b)
    const out = []
    for (let i = 0; i < sorted.length; i++) {
      if (out.length === 0 || sorted[i] - out[out.length - 1] >= 6) {
        out.push(sorted[i])
      }
    }
    return out
  }

  const uSplits = dedupeCoords(rawUSplits)
  const vSplits = dedupeCoords(rawVSplits)

  const measureClippedBounds = (tris) => {
    let cUMin = Infinity,
      cUMax = -Infinity,
      cVMin = Infinity,
      cVMax = -Infinity,
      cArea = 0
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i]
      if (t.uMin < cUMin) cUMin = t.uMin
      if (t.uMax > cUMax) cUMax = t.uMax
      if (t.vMin < cVMin) cVMin = t.vMin
      if (t.vMax > cVMax) cVMax = t.vMax
      cArea += t.area
    }
    return {
      uMin: cUMin,
      uMax: cUMax,
      vMin: cVMin,
      vMax: cVMax,
      du: Math.max(0, cUMax - cUMin),
      dv: Math.max(0, cVMax - cVMin),
      boxArea: Math.max(1, Math.max(0, cUMax - cUMin) * Math.max(0, cVMax - cVMin)),
      area: cArea,
    }
  }

  let bestSplit = null
  let bestScore = rectArea * 0.94 // require meaningful reduction in empty bounding box area

  // 1. Evaluate vertical splits `u = uSplit` (splits into Left section + Right section)
  for (let i = 0; i < uSplits.length; i++) {
    const uSplit = uSplits[i]
    const leftTris = clip2DTrianglesByHalfPlane(unique2DTris, 'U', uSplit, true)
    const rightTris = clip2DTrianglesByHalfPlane(unique2DTris, 'U', uSplit, false)
    if (leftTris.length === 0 || rightTris.length === 0) continue

    const bL = measureClippedBounds(leftTris)
    const bR = measureClippedBounds(rightTris)
    if (
      Math.min(bL.du, bL.dv) < MIN_SHEET_WIDTH_MM ||
      Math.min(bR.du, bR.dv) < MIN_SHEET_WIDTH_MM
    ) {
      continue
    }

    const combinedBoxArea = bL.boxArea + bR.boxArea
    // Slight 3% preference for vertical U-splits so tall wardrobe back panels remain full height
    const score = combinedBoxArea * 0.97
    if (score < bestScore) {
      bestScore = score
      bestSplit = {
        type: 'U',
        partA: { ...bL, tris: leftTris },
        partB: { ...bR, tris: rightTris },
      }
    }
  }

  // 2. Evaluate horizontal splits `v = vSplit` (splits into Bottom section + Top section)
  for (let i = 0; i < vSplits.length; i++) {
    const vSplit = vSplits[i]
    const botTris = clip2DTrianglesByHalfPlane(unique2DTris, 'V', vSplit, true)
    const topTris = clip2DTrianglesByHalfPlane(unique2DTris, 'V', vSplit, false)
    if (botTris.length === 0 || topTris.length === 0) continue

    const bB = measureClippedBounds(botTris)
    const bT = measureClippedBounds(topTris)
    if (
      Math.min(bB.du, bB.dv) < MIN_SHEET_WIDTH_MM ||
      Math.min(bT.du, bT.dv) < MIN_SHEET_WIDTH_MM
    ) {
      continue
    }

    const combinedBoxArea = bB.boxArea + bT.boxArea
    if (combinedBoxArea < bestScore) {
      bestScore = combinedBoxArea
      bestSplit = {
        type: 'V',
        partA: { ...bB, tris: botTris },
        partB: { ...bT, tris: topTris },
      }
    }
  }

  if (bestSplit) {
    const subA = subdivideStepped2DPanelIntoRectangles(
      bestSplit.partA.tris,
      bestSplit.partA.uMin,
      bestSplit.partA.uMax,
      bestSplit.partA.vMin,
      bestSplit.partA.vMax,
      thickness,
      depth + 1
    )
    const subB = subdivideStepped2DPanelIntoRectangles(
      bestSplit.partB.tris,
      bestSplit.partB.uMin,
      bestSplit.partB.uMax,
      bestSplit.partB.vMin,
      bestSplit.partB.vMax,
      thickness,
      depth + 1
    )
    const combined = [...subA, ...subB]
    // Sort so the largest/tallest section (e.g. Wardrobe Back Panel) comes first
    combined.sort((a, b) => b.l * b.w - a.l * a.w)
    return combined
  }

  return [makeRectRecord(uMin, uMax, vMin, vMax)]
}

/**
 * Builds a watertight 3D BufferGeometry by extruding the actual 2D polygon triangles
 * `unique2DTris` along `axis` (`'X'`, `'Y'`, or `'Z'`) by `thickness` around `pCenter`.
 * Preserves the exact L-shaped / stepped silhouette without filling open bays, and
 * ensures coplanar faces have 0-degree dihedral angles so `EdgesGeometry(geo, 28)`
 * renders only the crisp outer perimeter!
 */
function buildExtrudedPolygonGeometryFrom2DTris(
  unique2DTris,
  axis,
  pCenter,
  thickness = 18
) {
  const halfT = Math.max(1, thickness * 0.5)
  const pMin = pCenter - halfT
  const pMax = pCenter + halfT

  const to3D = (u, v, p) => {
    if (axis === 'Y') return [u, p, v]
    if (axis === 'X') return [p, u, v]
    return [u, v, p] // axis === 'Z'
  }

  // Ensure consistent 2D counter-clockwise orientation for every triangle
  const orientedTris = unique2DTris.map((t) => {
    const cross =
      (t.uB - t.uA) * (t.vC - t.vA) - (t.vB - t.vA) * (t.uC - t.uA)
    if (cross < 0) {
      return {
        uA: t.uA,
        vA: t.vA,
        uB: t.uC,
        vB: t.vC,
        uC: t.uB,
        vC: t.vB,
      }
    }
    return {
      uA: t.uA,
      vA: t.vA,
      uB: t.uB,
      vB: t.vB,
      uC: t.uC,
      vC: t.vC,
    }
  })

  // Detect exterior boundary edges (edges belonging to only 1 triangle) to stitch perimeter walls
  const edgeMap = new Map()
  const addEdge = (u1, v1, u2, v2) => {
    const k1 = `${Math.round(u1)},${Math.round(v1)}`
    const k2 = `${Math.round(u2)},${Math.round(v2)}`
    if (k1 === k2) return
    const undirectedKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`
    if (!edgeMap.has(undirectedKey)) {
      edgeMap.set(undirectedKey, { count: 1, u1, v1, u2, v2 })
    } else {
      edgeMap.get(undirectedKey).count += 1
    }
  }

  for (let i = 0; i < orientedTris.length; i++) {
    const tr = orientedTris[i]
    addEdge(tr.uA, tr.vA, tr.uB, tr.vB)
    addEdge(tr.uB, tr.vB, tr.uC, tr.vC)
    addEdge(tr.uC, tr.vC, tr.uA, tr.vA)
  }

  const boundaryEdges = []
  for (const e of edgeMap.values()) {
    if (e.count === 1) boundaryEdges.push(e)
  }

  const totalOutTris = orientedTris.length * 2 + boundaryEdges.length * 2
  const positions = new Float32Array(totalOutTris * 9)
  let wIdx = 0

  const pushTri3D = (p0, p1, p2) => {
    positions[wIdx++] = p0[0]
    positions[wIdx++] = p0[1]
    positions[wIdx++] = p0[2]
    positions[wIdx++] = p1[0]
    positions[wIdx++] = p1[1]
    positions[wIdx++] = p1[2]
    positions[wIdx++] = p2[0]
    positions[wIdx++] = p2[1]
    positions[wIdx++] = p2[2]
  }

  // Front & back L-shaped faces
  for (let i = 0; i < orientedTris.length; i++) {
    const tr = orientedTris[i]
    const fA = to3D(tr.uA, tr.vA, pMax)
    const fB = to3D(tr.uB, tr.vB, pMax)
    const fC = to3D(tr.uC, tr.vC, pMax)
    pushTri3D(fA, fB, fC)

    const bA = to3D(tr.uA, tr.vA, pMin)
    const bB = to3D(tr.uB, tr.vB, pMin)
    const bC = to3D(tr.uC, tr.vC, pMin)
    pushTri3D(bA, bC, bB)
  }

  // Perimeter side walls along the L-shaped contour
  for (let i = 0; i < boundaryEdges.length; i++) {
    const e = boundaryEdges[i]
    const f1 = to3D(e.u1, e.v1, pMax)
    const f2 = to3D(e.u2, e.v2, pMax)
    const b1 = to3D(e.u1, e.v1, pMin)
    const b2 = to3D(e.u2, e.v2, pMin)
    pushTri3D(f1, b1, f2)
    pushTri3D(f2, b1, b2)
  }

  const extGeo = new THREE.BufferGeometry()
  extGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  extGeo.computeBoundingBox()
  const center = new THREE.Vector3()
  extGeo.boundingBox.getCenter(center)
  extGeo.translate(-center.x, -center.y, -center.z)
  extGeo.computeVertexNormals()
  extGeo.computeBoundingBox()
  return { geometry: extGeo, position: center }
}

/**
 * Decomposes a multi-board compound carcass mesh (`minDim > 35 mm`) using
 * hybrid decomposition:
 *  1. Separates localized curved/ornamental sub-regions (e.g., 4 welded curved
 *     cabinet feet) via connected-component flood-fill BEFORE orthogonal extraction.
 *  2. Groups remaining orthogonal faces (`max(|nx|,|ny|,|nz|) > 0.95`) by plane
 *     and pairs opposing parallel planes (`4 mm <= |d1 - d2| <= 35 mm`,
 *     2D overlap `>= 50%`) into real volumetric slab boards.
 *  3. Discards thin bridging edge rim strips from becoming fake standalone boards.
 *  4. Preserves/extrudes non-rectangular L-shaped panels (`actualArea < 0.85 * rectArea`)
 *     and subdivides them into rectangular sub-panels for the Cutting List.
 */
export function decomposeCompoundGeometry(geometry, parentWorldBox, defaultThickness = 18) {
  if (!geometry || !geometry.attributes?.position) {
    return { boards: [], hardware: [] }
  }

  const cleanedInput = cleanGeometryForCrispEdges(geometry)
  const nonIndexed = cleanedInput.index ? cleanedInput.toNonIndexed() : cleanedInput.clone()
  const posAttr = nonIndexed.attributes.position
  const triCount = Math.floor(posAttr.count / 3)
  if (triCount < 2) {
    return { boards: [], hardware: [] }
  }

  const parentSize = new THREE.Vector3()
  if (parentWorldBox && !parentWorldBox.isEmpty()) {
    parentWorldBox.getSize(parentSize)
  }

  const buckets = {
    X: [], // Lateral vertical faces (normal ~ ±X), plane coord = x, (u, v) = (y, z)
    Y: [], // Horizontal faces (normal ~ ±Y), plane coord = y, (u, v) = (x, z)
    Z: [], // Depth vertical faces (normal ~ ±Z), plane coord = z, (u, v) = (x, y)
  }
  const rimStrips = []

  const recordRimStrip = (
    axis,
    p,
    uAxis,
    uMin,
    uMax,
    vAxis,
    vMin,
    vMax,
    area
  ) => {
    const uSpan = uMax - uMin
    const vSpan = vMax - vMin
    const thickSpan = Math.min(uSpan, vSpan)
    const longSpan = Math.max(uSpan, vSpan)
    if (
      thickSpan < MIN_COMPOUND_BOARD_THICKNESS_MM - 0.5 ||
      thickSpan > MAX_COMPOUND_BOARD_THICKNESS_MM + 1.0 ||
      longSpan < 25.0
    ) {
      return
    }
    const uIsThick = uSpan <= vSpan
    rimStrips.push({
      axis,
      p,
      thickAxis: uIsThick ? uAxis : vAxis,
      thickMin: uIsThick ? uMin : vMin,
      thickMax: uIsThick ? uMax : vMax,
      thickSpan,
      longAxis: uIsThick ? vAxis : uAxis,
      longMin: uIsThick ? vMin : uMin,
      longMax: uIsThick ? vMax : uMax,
      area,
    })
  }

  // Pass 0: Collect all valid triangles & separate orthogonal vs. non-orthogonal faces
  const allTriRecords = []
  const nonOrthoTris = []
  const orthoTris = []
  const vA = new THREE.Vector3()
  const vB = new THREE.Vector3()
  const vC = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const normal = new THREE.Vector3()

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3
    vA.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0))
    vB.set(posAttr.getX(i0 + 1), posAttr.getY(i0 + 1), posAttr.getZ(i0 + 1))
    vC.set(posAttr.getX(i0 + 2), posAttr.getY(i0 + 2), posAttr.getZ(i0 + 2))

    e1.subVectors(vB, vA)
    e2.subVectors(vC, vA)
    normal.crossVectors(e1, e2)
    const doubleArea = normal.length()
    if (doubleArea < 1.5) continue
    normal.divideScalar(doubleArea)

    const xMin = Math.min(vA.x, vB.x, vC.x)
    const xMax = Math.max(vA.x, vB.x, vC.x)
    const yMin = Math.min(vA.y, vB.y, vC.y)
    const yMax = Math.max(vA.y, vB.y, vC.y)
    const zMin = Math.min(vA.z, vB.z, vC.z)
    const zMax = Math.max(vA.z, vB.z, vC.z)
    const cx = (vA.x + vB.x + vC.x) / 3
    const cy = (vA.y + vB.y + vC.y) / 3
    const cz = (vA.z + vB.z + vC.z) / 3
    const ax = Math.abs(normal.x)
    const ay = Math.abs(normal.y)
    const az = Math.abs(normal.z)
    const maxAxisComp = Math.max(ax, ay, az)
    const isOrtho = maxAxisComp > 0.95

    const rec = {
      t,
      ax,
      ay,
      az,
      nx: normal.x,
      ny: normal.y,
      nz: normal.z,
      area: doubleArea * 0.5,
      isOrtho,
      xMin,
      xMax,
      yMin,
      yMax,
      zMin,
      zMax,
      cx,
      cy,
      cz,
      vAx: vA.x,
      vAy: vA.y,
      vAz: vA.z,
      vBx: vB.x,
      vBy: vB.y,
      vBz: vB.z,
      vCx: vC.x,
      vCy: vC.y,
      vCz: vC.z,
    }
    allTriRecords.push(rec)
    if (isOrtho) {
      orthoTris.push(rec)
    } else {
      nonOrthoTris.push(rec)
    }
  }

  // Stage 1: Partition curved / ornamental sub-regions (e.g., 4 welded corner feet) FIRST
  // Seed from non-orthogonal curved triangles and expand via shared vertices across
  // adjacent small orthogonal facets (<= 150 mm span, e.g. cardinal 0°/90°/180°/270°
  // cylinder facets & foot caps) so turned/cylindrical feet never split into 4 arcs,
  // while stopping cleanly at broad carcass panels (> 150 mm span).
  const extractedHardware = []
  const claimedByOrnament = new Uint8Array(triCount)

  if (nonOrthoTris.length >= 4) {
    const smallOrthoCandidates = orthoTris.filter((ot) => {
      const spanX = ot.xMax - ot.xMin
      const spanY = ot.yMax - ot.yMin
      const spanZ = ot.zMax - ot.zMin
      return Math.max(spanX, spanY, spanZ) <= 150
    })

    const combinedOrnPool = [...nonOrthoTris, ...smallOrthoCandidates]
    const nPool = combinedOrnPool.length
    const isSeedCurved = new Uint8Array(nPool)
    for (let i = 0; i < nonOrthoTris.length; i++) isSeedCurved[i] = 1

    const cParent = new Int32Array(nPool)
    for (let i = 0; i < nPool; i++) cParent[i] = i
    const findC = (i) => {
      let r = i
      while (cParent[r] !== r) r = cParent[r]
      let curr = i
      while (curr !== r) {
        const nxt = cParent[curr]
        cParent[curr] = r
        curr = nxt
      }
      return r
    }
    const unionC = (a, b) => {
      const ra = findC(a)
      const rb = findC(b)
      if (ra !== rb) cParent[rb] = ra
    }

    // 1a. Flood-fill over shared quantized vertices (tolerance ~2 mm)
    const vertToPoolIdx = new Map()
    const regVert = (vx, vy, vz, idx) => {
      const key = `${Math.round(vx * 0.5)},${Math.round(vy * 0.5)},${Math.round(vz * 0.5)}`
      const prev = vertToPoolIdx.get(key)
      if (prev !== undefined) unionC(idx, prev)
      else vertToPoolIdx.set(key, idx)
    }
    for (let i = 0; i < nPool; i++) {
      const tr = combinedOrnPool[i]
      regVert(tr.vAx, tr.vAy, tr.vAz, i)
      regVert(tr.vBx, tr.vBy, tr.vBz, i)
      regVert(tr.vCx, tr.vCy, tr.vCz, i)
    }

    // Keep only connected components that actually contain curved non-orthogonal seed triangles
    const rawClustersMap = new Map()
    for (let i = 0; i < nPool; i++) {
      const r = findC(i)
      const tr = combinedOrnPool[i]
      if (!rawClustersMap.has(r)) {
        rawClustersMap.set(r, {
          xMin: tr.xMin,
          xMax: tr.xMax,
          yMin: tr.yMin,
          yMax: tr.yMax,
          zMin: tr.zMin,
          zMax: tr.zMax,
          curvedCount: isSeedCurved[i] ? 1 : 0,
          tris: [tr],
        })
      } else {
        const c = rawClustersMap.get(r)
        c.xMin = Math.min(c.xMin, tr.xMin)
        c.xMax = Math.max(c.xMax, tr.xMax)
        c.yMin = Math.min(c.yMin, tr.yMin)
        c.yMax = Math.max(c.yMax, tr.yMax)
        c.zMin = Math.min(c.zMin, tr.zMin)
        c.zMax = Math.max(c.zMax, tr.zMax)
        if (isSeedCurved[i]) c.curvedCount += 1
        c.tris.push(tr)
      }
    }

    // 1b. Merge curved sub-islands within close proximity (<= 6 mm) belonging to the same foot/trim
    const rawClusters = [...rawClustersMap.values()].filter((c) => c.curvedCount >= 4)
    const clCount = rawClusters.length
    const clParent = new Int32Array(clCount)
    for (let i = 0; i < clCount; i++) clParent[i] = i
    const findCl = (i) => {
      let r = i
      while (clParent[r] !== r) r = clParent[r]
      return r
    }
    for (let i = 0; i < clCount; i++) {
      const a = rawClusters[i]
      for (let j = i + 1; j < clCount; j++) {
        const b = rawClusters[j]
        const nearX = Math.min(a.xMax + 6, b.xMax + 6) >= Math.max(a.xMin - 6, b.xMin - 6)
        const nearY = Math.min(a.yMax + 6, b.yMax + 6) >= Math.max(a.yMin - 6, b.yMin - 6)
        const nearZ = Math.min(a.zMax + 6, b.zMax + 6) >= Math.max(a.zMin - 6, b.zMin - 6)
        if (nearX && nearY && nearZ) {
          const ra = findCl(i)
          const rb = findCl(j)
          if (ra !== rb) clParent[rb] = ra
        }
      }
    }

    const mergedClusters = new Map()
    for (let i = 0; i < clCount; i++) {
      const r = findCl(i)
      const c = rawClusters[i]
      if (!mergedClusters.has(r)) {
        mergedClusters.set(r, { ...c, tris: [...c.tris] })
      } else {
        const g = mergedClusters.get(r)
        g.xMin = Math.min(g.xMin, c.xMin)
        g.xMax = Math.max(g.xMax, c.xMax)
        g.yMin = Math.min(g.yMin, c.yMin)
        g.yMax = Math.max(g.yMax, c.yMax)
        g.zMin = Math.min(g.zMin, c.zMin)
        g.zMax = Math.max(g.zMax, c.zMax)
        g.curvedCount += c.curvedCount
        g.tris.push(...c.tris)
      }
    }

    // 1c. Absorb any remaining tiny orthogonal cap triangles strictly inside each localized curved cluster
    const pMaxX = parentSize.x > 0 ? parentSize.x * 0.55 : Infinity
    const pMaxY = parentSize.y > 0 ? parentSize.y * 0.55 : Infinity
    const pMaxZ = parentSize.z > 0 ? parentSize.z * 0.55 : Infinity

    for (const cluster of mergedClusters.values()) {
      if (cluster.curvedCount < 4) continue
      const cDx = cluster.xMax - cluster.xMin
      const cDy = cluster.yMax - cluster.yMin
      const cDz = cluster.zMax - cluster.zMin
      const cMax = Math.max(cDx, cDy, cDz)
      if (cMax < 12 || cMax > 260) continue
      if (cDx > pMaxX && cDy > pMaxY && cDz > pMaxZ) continue

      const clusterTriIndices = cluster.tris.map((tr) => tr.t)
      clusterTriIndices.forEach((tIdx) => {
        claimedByOrnament[tIdx] = 1
      })

      // Absorb localized orthogonal cap/side faces bounded inside this protrusion
      const maxCapSpan = cMax + 12
      for (let k = 0; k < orthoTris.length; k++) {
        const ot = orthoTris[k]
        if (claimedByOrnament[ot.t]) continue
        const otMaxSpan = Math.max(
          ot.xMax - ot.xMin,
          ot.yMax - ot.yMin,
          ot.zMax - ot.zMin
        )
        if (otMaxSpan > maxCapSpan) continue
        if (
          ot.xMin >= cluster.xMin - 4.0 &&
          ot.xMax <= cluster.xMax + 4.0 &&
          ot.yMin >= cluster.yMin - 4.0 &&
          ot.yMax <= cluster.yMax + 4.0 &&
          ot.zMin >= cluster.zMin - 4.0 &&
          ot.zMax <= cluster.zMax + 4.0
        ) {
          claimedByOrnament[ot.t] = 1
          clusterTriIndices.push(ot.t)
        }
      }

      const subPositions = new Float32Array(clusterTriIndices.length * 9)
      let wIdx = 0
      for (let i = 0; i < clusterTriIndices.length; i++) {
        const baseV = clusterTriIndices[i] * 3
        for (let v = 0; v < 3; v++) {
          subPositions[wIdx++] = posAttr.getX(baseV + v)
          subPositions[wIdx++] = posAttr.getY(baseV + v)
          subPositions[wIdx++] = posAttr.getZ(baseV + v)
        }
      }
      const ornGeo = new THREE.BufferGeometry()
      ornGeo.setAttribute('position', new THREE.BufferAttribute(subPositions, 3))
      ornGeo.computeBoundingBox()
      const fb = ornGeo.boundingBox
      if (!fb) continue
      const fSize = new THREE.Vector3()
      const fCenter = new THREE.Vector3()
      fb.getSize(fSize)
      fb.getCenter(fCenter)
      const ornInfo = inspectGeometryCharacteristics(ornGeo)
      if (!ornInfo.isZeroThickness && Math.max(fSize.x, fSize.y, fSize.z) >= 12) {
        const cleanedOrn = cleanGeometryForCrispEdges(ornGeo)
        cleanedOrn.translate(-fCenter.x, -fCenter.y, -fCenter.z)
        cleanedOrn.computeVertexNormals()
        cleanedOrn.computeBoundingBox()
        extractedHardware.push({
          geometry: cleanedOrn,
          position: fCenter,
          isCurvedOrnament: true,
        })
      }
    }
  }

  // Stage 2: Bucket remaining unclaimed orthogonal faces into ±X, ±Y, ±Z planes.
  // Separate broad triangles from thin sliver/rim triangles (`<= edgeStripLimit`) so we
  // cluster broad faces first and re-attach thin slivers lying inside a broad face's envelope
  // before routing remaining unattached thin strips to `rimStrips`.
  const edgeStripLimit = MAX_COMPOUND_BOARD_THICKNESS_MM + 4.0
  const thinBuckets = { X: [], Y: [], Z: [] }

  for (let k = 0; k < orthoTris.length; k++) {
    const tr = orthoTris[k]
    if (claimedByOrnament[tr.t]) continue

    if (tr.ay >= tr.ax && tr.ay >= tr.az) {
      const uSpan = tr.xMax - tr.xMin
      const vSpan = tr.zMax - tr.zMin
      const entry = {
        t: tr.t,
        nSign: tr.ny >= 0 ? 1 : -1,
        p: tr.cy,
        pMin: tr.yMin,
        pMax: tr.yMax,
        uA: tr.vAx,
        vA: tr.vAz,
        uB: tr.vBx,
        vB: tr.vBz,
        uC: tr.vCx,
        vC: tr.vCz,
        uMin: tr.xMin,
        uMax: tr.xMax,
        vMin: tr.zMin,
        vMax: tr.zMax,
        area: tr.area,
      }
      if (Math.min(uSpan, vSpan) <= edgeStripLimit) {
        thinBuckets.Y.push(entry)
      } else {
        buckets.Y.push(entry)
      }
    } else if (tr.ax >= tr.ay && tr.ax >= tr.az) {
      const uSpan = tr.yMax - tr.yMin
      const vSpan = tr.zMax - tr.zMin
      const entry = {
        t: tr.t,
        nSign: tr.nx >= 0 ? 1 : -1,
        p: tr.cx,
        pMin: tr.xMin,
        pMax: tr.xMax,
        uA: tr.vAy,
        vA: tr.vAz,
        uB: tr.vBy,
        vB: tr.vBz,
        uC: tr.vCy,
        vC: tr.vCz,
        uMin: tr.yMin,
        uMax: tr.yMax,
        vMin: tr.zMin,
        vMax: tr.zMax,
        area: tr.area,
      }
      if (Math.min(uSpan, vSpan) <= edgeStripLimit) {
        thinBuckets.X.push(entry)
      } else {
        buckets.X.push(entry)
      }
    } else {
      const uSpan = tr.xMax - tr.xMin
      const vSpan = tr.yMax - tr.yMin
      const entry = {
        t: tr.t,
        nSign: tr.nz >= 0 ? 1 : -1,
        p: tr.cz,
        pMin: tr.zMin,
        pMax: tr.zMax,
        uA: tr.vAx,
        vA: tr.vAy,
        uB: tr.vBx,
        vB: tr.vBy,
        uC: tr.vCx,
        vC: tr.vCy,
        uMin: tr.xMin,
        uMax: tr.xMax,
        vMin: tr.yMin,
        vMax: tr.yMax,
        area: tr.area,
      }
      if (Math.min(uSpan, vSpan) <= edgeStripLimit) {
        thinBuckets.Z.push(entry)
      } else {
        buckets.Z.push(entry)
      }
    }
  }

  const extractedBoards = []
  const pendingAxisBoards = []

  for (const axis of ['Y', 'X', 'Z']) {
    const tris = buckets[axis]
    const thinTris = thinBuckets[axis]
    const [uAxisName, vAxisName] =
      axis === 'Y' ? ['X', 'Z'] : axis === 'X' ? ['Y', 'Z'] : ['X', 'Y']

    if (tris.length === 0) {
      for (let ti = 0; ti < thinTris.length; ti++) {
        const st = thinTris[ti]
        recordRimStrip(axis, st.p, uAxisName, st.uMin, st.uMax, vAxisName, st.vMin, st.vMax, st.area)
      }
      continue
    }

    // 1. Cluster broad coplanar triangles on the same plane (within 3.0 mm)
    const nTris = tris.length
    const parent = new Int32Array(nTris)
    for (let i = 0; i < nTris; i++) parent[i] = i

    const find = (i) => {
      let r = i
      while (parent[r] !== r) r = parent[r]
      let c = i
      while (c !== r) {
        const nxt = parent[c]
        parent[c] = r
        c = nxt
      }
      return r
    }

    for (let i = 0; i < nTris; i++) {
      const ti = tris[i]
      for (let j = i + 1; j < nTris; j++) {
        const tj = tris[j]
        if (Math.abs(ti.p - tj.p) > 3.0) continue
        const touchU =
          Math.min(ti.uMax + 2.0, tj.uMax + 2.0) >=
          Math.max(ti.uMin - 2.0, tj.uMin - 2.0)
        const touchV =
          Math.min(ti.vMax + 2.0, tj.vMax + 2.0) >=
          Math.max(ti.vMin - 2.0, tj.vMin - 2.0)
        if (touchU && touchV) {
          const ri = find(i)
          const rj = find(j)
          if (ri !== rj) parent[rj] = ri
        }
      }
    }

    const patchMap = new Map()
    for (let i = 0; i < nTris; i++) {
      const r = find(i)
      const t = tris[i]
      if (!patchMap.has(r)) {
        patchMap.set(r, {
          pSum: t.p * t.area,
          rawAreaSum: t.area,
          posSignArea: t.nSign >= 0 ? t.area : 0,
          negSignArea: t.nSign < 0 ? t.area : 0,
          pMin: t.pMin,
          pMax: t.pMax,
          uMin: t.uMin,
          uMax: t.uMax,
          vMin: t.vMin,
          vMax: t.vMax,
          tris: [t],
        })
      } else {
        const g = patchMap.get(r)
        g.pSum += t.p * t.area
        g.rawAreaSum += t.area
        if (t.nSign >= 0) g.posSignArea += t.area
        else g.negSignArea += t.area
        g.pMin = Math.min(g.pMin, t.pMin)
        g.pMax = Math.max(g.pMax, t.pMax)
        g.uMin = Math.min(g.uMin, t.uMin)
        g.uMax = Math.max(g.uMax, t.uMax)
        g.vMin = Math.min(g.vMin, t.vMin)
        g.vMax = Math.max(g.vMax, t.vMax)
        g.tris.push(t)
      }
    }

    // 1b. Attach thin coplanar sliver triangles ONLY when they lie completely inside
    //     an existing broad cluster's envelope (without expanding its bounds); route
    //     all remaining unattached perimeter/edge strips to `rimStrips`.
    const broadClusters = [...patchMap.values()]
    for (let ti = 0; ti < thinTris.length; ti++) {
      const st = thinTris[ti]
      let bestCluster = null
      let bestPlaneDist = Infinity

      for (let ci = 0; ci < broadClusters.length; ci++) {
        const g = broadClusters[ci]
        const gPlane = g.pSum / Math.max(1e-5, g.rawAreaSum)
        const pDist = Math.abs(st.p - gPlane)
        if (pDist > 3.0) continue
        if (
          st.uMin >= g.uMin - 1.5 &&
          st.uMax <= g.uMax + 1.5 &&
          st.vMin >= g.vMin - 1.5 &&
          st.vMax <= g.vMax + 1.5
        ) {
          if (pDist < bestPlaneDist) {
            bestPlaneDist = pDist
            bestCluster = g
          }
        }
      }

      if (bestCluster) {
        bestCluster.pSum += st.p * st.area
        bestCluster.rawAreaSum += st.area
        if (st.nSign >= 0) bestCluster.posSignArea += st.area
        else bestCluster.negSignArea += st.area
        bestCluster.pMin = Math.min(bestCluster.pMin, st.pMin)
        bestCluster.pMax = Math.max(bestCluster.pMax, st.pMax)
        bestCluster.tris.push(st)
      } else {
        recordRimStrip(axis, st.p, uAxisName, st.uMin, st.uMax, vAxisName, st.vMin, st.vMax, st.area)
      }
    }

    // 2. Filter valid coplanar face clusters using deduplicated 1-sided area
    const broadPatches = []
    for (const g of broadClusters) {
      const du = g.uMax - g.uMin
      const dv = g.vMax - g.vMin
      const minSpan = Math.min(du, dv)
      const maxSpan = Math.max(du, dv)
      if (minSpan <= edgeStripLimit) {
        recordRimStrip(axis, g.pSum / Math.max(1e-5, g.rawAreaSum), uAxisName, g.uMin, g.uMax, vAxisName, g.vMin, g.vMax, g.rawAreaSum)
        continue
      }
      if (minSpan < MIN_SHEET_WIDTH_MM || maxSpan < MIN_SHEET_LENGTH_MM) {
        continue
      }

      const metrics = computeCoplanarPatchMetrics(
        g.tris,
        g.uMin,
        g.uMax,
        g.vMin,
        g.vMax
      )
      if (
        metrics.actualArea < MIN_PANEL_SURFACE_AREA_MM2 ||
        metrics.fillRatio < 0.25
      ) {
        continue
      }

      const maxSignArea = Math.max(g.posSignArea, g.negSignArea)
      const minSignArea = Math.min(g.posSignArea, g.negSignArea)
      broadPatches.push({
        ...g,
        p: g.pSum / Math.max(1e-5, g.rawAreaSum),
        dominantSign: g.posSignArea >= g.negSignArea ? 1 : -1,
        isDoubleSided: maxSignArea > 0 && minSignArea / maxSignArea > 0.25,
        du,
        dv,
        actualArea: metrics.actualArea,
        rectArea: metrics.rectArea,
        fillRatio: metrics.fillRatio,
      })
    }

    if (broadPatches.length === 0) continue

    // 3. Opposing Face Pairing: pair opposing parallel face clusters separated by
    //    valid board thickness (`4 mm <= |d1 - d2| <= 35 mm`, overlap >= 50%) into
    //    discrete volumetric panels, processed closest-first without >35mm chaining.
    const m = broadPatches.length
    const pParent = new Int32Array(m)
    const groupMinP = new Float64Array(m)
    const groupMaxP = new Float64Array(m)
    for (let i = 0; i < m; i++) {
      pParent[i] = i
      groupMinP[i] = broadPatches[i].pMin
      groupMaxP[i] = broadPatches[i].pMax
    }
    const findPatch = (i) => {
      let r = i
      while (pParent[r] !== r) r = pParent[r]
      return r
    }

    const candidatePairs = []
    for (let i = 0; i < m; i++) {
      const pi = broadPatches[i]
      for (let j = i + 1; j < m; j++) {
        const pj = broadPatches[j]
        const dp = Math.abs(pi.p - pj.p)
        if (dp > MAX_COMPOUND_BOARD_THICKNESS_MM) continue

        // Require opposing normal directions (+N and -N) for distinct parallel planes (>= 4 mm)
        if (
          dp >= MIN_COMPOUND_BOARD_THICKNESS_MM &&
          !pi.isDoubleSided &&
          !pj.isDoubleSided &&
          pi.dominantSign === pj.dominantSign
        ) {
          continue
        }

        const diffU = Math.abs(pi.du - pj.du)
        const diffV = Math.abs(pi.dv - pj.dv)
        if (
          diffU > MAX_COMPOUND_BOARD_THICKNESS_MM * 2.5 ||
          diffV > MAX_COMPOUND_BOARD_THICKNESS_MM * 2.5
        ) {
          continue
        }

        const overlapRatio = compute2DOverlapRatio(pi, pj, 12.0)
        if (overlapRatio >= 0.5 || (dp <= 3.5 && overlapRatio > 0.25)) {
          candidatePairs.push({ i, j, dp, overlapRatio })
        }
      }
    }

    candidatePairs.sort((a, b) => a.dp - b.dp || b.overlapRatio - a.overlapRatio)

    for (let c = 0; c < candidatePairs.length; c++) {
      const { i, j } = candidatePairs[c]
      const ri = findPatch(i)
      const rj = findPatch(j)
      if (ri === rj) continue
      const combinedMinP = Math.min(groupMinP[ri], groupMinP[rj])
      const combinedMaxP = Math.max(groupMaxP[ri], groupMaxP[rj])
      if (combinedMaxP - combinedMinP > MAX_COMPOUND_BOARD_THICKNESS_MM + 0.5) {
        continue
      }
      pParent[rj] = ri
      groupMinP[ri] = combinedMinP
      groupMaxP[ri] = combinedMaxP
    }

    // 3b. Multi-Bay Opposing Face Pairing:
    //     When a full outer wall (e.g. Right Side or Back Wall spanning multiple cubbies)
    //     faces multiple smaller shelf-split inner bay patches on one opposing parallel plane
    //     within valid board thickness, pair those inner patches with the outer face into ONE
    //     volumetric board so exact wall thickness is recovered and duplicate bay shells vanish.
    const outerOrder = Array.from({ length: m }, (_, idx) => idx).sort(
      (a, b) => broadPatches[b].rectArea - broadPatches[a].rectArea
    )
    for (let oi = 0; oi < outerOrder.length; oi++) {
      const i = outerOrder[oi]
      const ri = findPatch(i)
      if (groupMaxP[ri] - groupMinP[ri] >= MIN_COMPOUND_BOARD_THICKNESS_MM) {
        continue
      }
      const outer = broadPatches[i]
      const planeGroups = []

      for (let j = 0; j < m; j++) {
        if (j === i) continue
        const rj = findPatch(j)
        if (rj === ri) continue
        if (groupMaxP[rj] - groupMinP[rj] >= MIN_COMPOUND_BOARD_THICKNESS_MM) {
          continue
        }
        const sub = broadPatches[j]
        const dp = Math.abs(outer.p - sub.p)
        if (
          dp < MIN_COMPOUND_BOARD_THICKNESS_MM ||
          dp > MAX_COMPOUND_BOARD_THICKNESS_MM
        ) {
          continue
        }
        if (
          !outer.isDoubleSided &&
          !sub.isDoubleSided &&
          outer.dominantSign === sub.dominantSign
        ) {
          continue
        }
        if (sub.rectArea >= outer.rectArea * 0.95) continue
        if (
          sub.uMin < outer.uMin - 4.0 ||
          sub.uMax > outer.uMax + 4.0 ||
          sub.vMin < outer.vMin - 4.0 ||
          sub.vMax > outer.vMax + 4.0
        ) {
          continue
        }
        const ovRatio = compute2DOverlapRatio(outer, sub, 2.0)
        if (ovRatio < 0.85) continue

        let pg = planeGroups.find((g) => Math.abs(g.pMean - sub.p) <= 3.0)
        if (!pg) {
          pg = {
            pSum: 0,
            areaSum: 0,
            uMin: Infinity,
            uMax: -Infinity,
            vMin: Infinity,
            vMax: -Infinity,
            indices: [],
            pMean: sub.p,
          }
          planeGroups.push(pg)
        }
        pg.pSum += sub.p * sub.actualArea
        pg.areaSum += sub.actualArea
        pg.pMean = pg.pSum / Math.max(1e-5, pg.areaSum)
        pg.uMin = Math.min(pg.uMin, sub.uMin)
        pg.uMax = Math.max(pg.uMax, sub.uMax)
        pg.vMin = Math.min(pg.vMin, sub.vMin)
        pg.vMax = Math.max(pg.vMax, sub.vMax)
        pg.indices.push(j)
      }

      if (planeGroups.length === 0) continue

      // Pick the closest coplanar opposing group that covers >= 50% of the outer face's span/area
      const validGroups = planeGroups
        .map((pg) => {
          const dp = Math.abs(outer.p - pg.pMean)
          const uCov = (pg.uMax - pg.uMin) / Math.max(1, outer.du)
          const vCov = (pg.vMax - pg.vMin) / Math.max(1, outer.dv)
          const areaCov = pg.areaSum / Math.max(1, outer.rectArea)
          return { ...pg, dp, uCov, vCov, areaCov }
        })
        .filter((pg) => pg.areaCov >= 0.5 || (pg.uCov >= 0.5 && pg.vCov >= 0.5 && pg.areaCov >= 0.35))
        .sort((a, b) => a.dp - b.dp || b.areaCov - a.areaCov)

      if (validGroups.length === 0) continue
      const winner = validGroups[0]

      for (let wi = 0; wi < winner.indices.length; wi++) {
        const j = winner.indices[wi]
        const curRi = findPatch(i)
        const curRj = findPatch(j)
        if (curRi === curRj) continue
        const combinedMinP = Math.min(groupMinP[curRi], groupMinP[curRj])
        const combinedMaxP = Math.max(groupMaxP[curRi], groupMaxP[curRj])
        if (combinedMaxP - combinedMinP > MAX_COMPOUND_BOARD_THICKNESS_MM + 0.5) {
          continue
        }
        pParent[curRj] = curRi
        groupMinP[curRi] = combinedMinP
        groupMaxP[curRi] = combinedMaxP
      }
    }

    const boardMap = new Map()
    for (let i = 0; i < m; i++) {
      const r = findPatch(i)
      const p = broadPatches[i]
      if (!boardMap.has(r)) {
        boardMap.set(r, {
          pMin: p.pMin,
          pMax: p.pMax,
          uMin: p.uMin,
          uMax: p.uMax,
          vMin: p.vMin,
          vMax: p.vMax,
          tris: [...(p.tris || [])],
        })
      } else {
        const b = boardMap.get(r)
        b.pMin = Math.min(b.pMin, p.pMin)
        b.pMax = Math.max(b.pMax, p.pMax)
        b.uMin = Math.min(b.uMin, p.uMin)
        b.uMax = Math.max(b.uMax, p.uMax)
        b.vMin = Math.min(b.vMin, p.vMin)
        b.vMax = Math.max(b.vMax, p.vMax)
        if (p.tris) b.tris.push(...p.tris)
      }
    }

    for (const b of boardMap.values()) {
      pendingAxisBoards.push({ axis, b })
    }
  }

  const getBoard3DBounds = (axis, b) => {
    const [uAx, vAx] =
      axis === 'Y' ? ['X', 'Z'] : axis === 'X' ? ['Y', 'Z'] : ['X', 'Y']
    return {
      min: { [axis]: b.pMin, [uAx]: b.uMin, [vAx]: b.vMin },
      max: { [axis]: b.pMax, [uAx]: b.uMax, [vAx]: b.vMax },
    }
  }

  const hasParentBox = Boolean(parentWorldBox && !parentWorldBox.isEmpty())
  const parentMinMap = hasParentBox
    ? { X: parentWorldBox.min.x, Y: parentWorldBox.min.y, Z: parentWorldBox.min.z }
    : null
  const parentMaxMap = hasParentBox
    ? { X: parentWorldBox.max.x, Y: parentWorldBox.max.y, Z: parentWorldBox.max.z }
    : null

  for (let i = 0; i < pendingAxisBoards.length; i++) {
    pendingAxisBoards[i].bounds = getBoard3DBounds(
      pendingAxisBoards[i].axis,
      pendingAxisBoards[i].b
    )
  }

  // Match discarded perpendicular rim strips back to single-face shells to recover
  // exact board thickness, extrusion side, and exposed rim span.
  for (let i = 0; i < pendingAxisBoards.length; i++) {
    const item = pendingAxisBoards[i]
    const { axis, b, bounds: bBounds } = item
    const rawThick = b.pMax - b.pMin
    if (rawThick >= MIN_BOARD_THICKNESS_MM) continue

    const rawP = (b.pMin + b.pMax) * 0.5
    const matchBuckets = new Map()

    for (let rIdx = 0; rIdx < rimStrips.length; rIdx++) {
      const r = rimStrips[rIdx]
      if (r.thickAxis !== axis || r.axis === axis) continue
      if (
        Math.abs(r.p - bBounds.min[r.axis]) > 3.0 &&
        Math.abs(r.p - bBounds.max[r.axis]) > 3.0
      ) {
        continue
      }

      const dir =
        Math.abs(r.thickMin - rawP) <= 2.5
          ? 1
          : Math.abs(r.thickMax - rawP) <= 2.5
          ? -1
          : 0
      if (dir === 0) continue

      const farP = dir > 0 ? r.thickMax : r.thickMin
      if (
        parentMinMap &&
        (farP < parentMinMap[axis] - 2.5 || farP > parentMaxMap[axis] + 2.5)
      ) {
        continue
      }

      const longSpanBoard = bBounds.max[r.longAxis] - bBounds.min[r.longAxis]
      const longOv =
        Math.min(r.longMax, bBounds.max[r.longAxis]) -
        Math.max(r.longMin, bBounds.min[r.longAxis])
      if (longOv < Math.min(40, longSpanBoard * 0.25)) continue

      // Anti-soffit check: reject interior rim strips whose opposite-edge broad face
      // terminates at rawP strictly on the opposite (-dir) side (e.g. toe-kick soffit).
      const isInteriorRim =
        parentMinMap &&
        r.p > parentMinMap[r.axis] + 3.0 &&
        r.p < parentMaxMap[r.axis] - 3.0
      if (isInteriorRim) {
        const touchedSide =
          Math.abs(r.p - bBounds.max[r.axis]) <= 3.0 ? 'max' : 'min'
        const oppEdge =
          touchedSide === 'max' ? bBounds.min[r.axis] : bBounds.max[r.axis]
        let isSoffit = false
        for (let k = 0; k < pendingAxisBoards.length; k++) {
          if (k === i) continue
          const other = pendingAxisBoards[k]
          if (other.axis !== r.axis) continue
          const oBounds = other.bounds
          if (
            Math.abs(oBounds.min[r.axis] - oppEdge) > 3.0 &&
            Math.abs(oBounds.max[r.axis] - oppEdge) > 3.0
          ) {
            continue
          }
          const oLongOv =
            Math.min(oBounds.max[r.longAxis], bBounds.max[r.longAxis]) -
            Math.max(oBounds.min[r.longAxis], bBounds.min[r.longAxis])
          if (oLongOv < 25) continue
          const terminatesOnOppSide =
            dir > 0
              ? oBounds.max[axis] <= rawP + 2.5 && oBounds.min[axis] < rawP - 20
              : oBounds.min[axis] >= rawP - 2.5 && oBounds.max[axis] > rawP + 20
          if (terminatesOnOppSide) {
            isSoffit = true
            break
          }
        }
        if (isSoffit) continue
      }

      const bKey = `${dir}:${Math.round(r.thickSpan)}`
      if (!matchBuckets.has(bKey)) {
        matchBuckets.set(bKey, {
          dir,
          areaSum: 0,
          weightedThickSum: 0,
          rims: [],
        })
      }
      const bucket = matchBuckets.get(bKey)
      bucket.areaSum += r.area
      bucket.weightedThickSum += r.thickSpan * r.area
      bucket.rims.push(r)
    }

    let winner = null
    for (const bucket of matchBuckets.values()) {
      if (!winner || bucket.areaSum > winner.areaSum) {
        winner = bucket
      }
    }

    if (winner) {
      item.rimDir = winner.dir
      item.rimThickness =
        winner.weightedThickSum / Math.max(1e-5, winner.areaSum)
      item.outerMatchingRims = winner.rims.filter(
        (r) =>
          !parentMinMap ||
          Math.abs(r.p - parentMinMap[r.axis]) <= 3.0 ||
          Math.abs(r.p - parentMaxMap[r.axis]) <= 3.0
      )
    }
  }

  // Infer the carcass's actual wall thickness from paired boards and rim-verified shells
  // so unrimmed single-face shells match the model's real board thickness
  const pairedThicknesses = []
  for (let i = 0; i < pendingAxisBoards.length; i++) {
    const item = pendingAxisBoards[i]
    const rawThick = item.b.pMax - item.b.pMin
    if (
      rawThick >= MIN_COMPOUND_BOARD_THICKNESS_MM &&
      rawThick <= MAX_COMPOUND_BOARD_THICKNESS_MM
    ) {
      pairedThicknesses.push(rawThick)
    } else if (
      item.rimThickness >= MIN_COMPOUND_BOARD_THICKNESS_MM &&
      item.rimThickness <= MAX_COMPOUND_BOARD_THICKNESS_MM
    ) {
      pairedThicknesses.push(item.rimThickness)
    }
  }
  let inferredThickness = defaultThickness
  if (pairedThicknesses.length > 0) {
    pairedThicknesses.sort((a, b) => a - b)
    inferredThickness = pairedThicknesses[Math.floor(pairedThicknesses.length / 2)]
  }

  // 4. Construct volumetric 3D board geometries:
  //    - If `actualArea >= 0.85 * rectArea`: generate standard rectangular `BoxGeometry`
  //    - If `actualArea < 0.85 * rectArea`: DO NOT use `BoxGeometry`! Extrude/preserve the
  //      actual source triangles for the 3D viewer, and subdivide the L-shaped / stepped
  //      polygon into real rectangular sub-panels for the Cutting List.
  for (let i = 0; i < pendingAxisBoards.length; i++) {
    const item = pendingAxisBoards[i]
    const { axis, b, bounds: bBounds } = item
    let du = b.uMax - b.uMin
    let dv = b.vMax - b.vMin
    let minSpan = Math.min(du, dv)
    let maxSpan = Math.max(du, dv)
    let rectArea = du * dv

    if (
      minSpan < MIN_SHEET_WIDTH_MM ||
      maxSpan < MIN_SHEET_LENGTH_MM ||
      rectArea < MIN_PANEL_SURFACE_AREA_MM2
    ) {
      continue
    }

    const rawThick = b.pMax - b.pMin
    const isSingleFaceShell = rawThick < MIN_COMPOUND_BOARD_THICKNESS_MM
    const thickness =
      !isSingleFaceShell && rawThick <= MAX_COMPOUND_BOARD_THICKNESS_MM
        ? rawThick
        : item.rimThickness || inferredThickness
    const rawShellPlane = (b.pMin + b.pMax) * 0.5

    // Determine inward extrusion center for single-face shells using rim strips first,
    // then outer envelope boundary, then recessed perpendicular broad-face support.
    let pCenter = rawShellPlane
    if (isSingleFaceShell) {
      if (item.rimDir && item.rimThickness) {
        pCenter = rawShellPlane + item.rimDir * thickness * 0.5
      } else if (parentMinMap && Math.abs(rawShellPlane - parentMinMap[axis]) <= 2.5) {
        pCenter = rawShellPlane + thickness * 0.5
      } else if (parentMaxMap && Math.abs(rawShellPlane - parentMaxMap[axis]) <= 2.5) {
        pCenter = rawShellPlane - thickness * 0.5
      } else {
        let negCount = 0
        let posCount = 0
        const [spanA, spanB] =
          axis === 'Y' ? ['X', 'Z'] : axis === 'X' ? ['Y', 'Z'] : ['X', 'Y']
        for (let k = 0; k < pendingAxisBoards.length; k++) {
          if (k === i) continue
          const o = pendingAxisBoards[k]
          if (o.axis === axis) continue
          const oBounds = o.bounds
          if (
            Math.abs(oBounds.min[o.axis] - bBounds.min[o.axis]) > 3.0 &&
            Math.abs(oBounds.max[o.axis] - bBounds.max[o.axis]) > 3.0 &&
            Math.abs(oBounds.min[o.axis] - bBounds.max[o.axis]) > 3.0 &&
            Math.abs(oBounds.max[o.axis] - bBounds.min[o.axis]) > 3.0
          ) {
            continue
          }
          const thirdAx = o.axis === spanA ? spanB : spanA
          const ovThird =
            Math.min(oBounds.max[thirdAx], bBounds.max[thirdAx]) -
            Math.max(oBounds.min[thirdAx], bBounds.min[thirdAx])
          if (ovThird < 25) continue

          if (
            oBounds.max[axis] <= rawShellPlane + 2.5 &&
            oBounds.min[axis] < rawShellPlane - 20
          ) {
            negCount += 1
          }
          if (
            oBounds.min[axis] >= rawShellPlane - 2.5 &&
            oBounds.max[axis] > rawShellPlane + 20
          ) {
            posCount += 1
          }
        }
        if (negCount > 0 && posCount === 0) {
          pCenter = rawShellPlane - thickness * 0.5
        } else if (posCount > 0 && negCount === 0) {
          pCenter = rawShellPlane + thickness * 0.5
        }
      }
    }

    const { actualArea, unique2DTris } = computeCoplanarPatchMetrics(
      b.tris,
      b.uMin,
      b.uMax,
      b.vMin,
      b.vMax
    )

    if (actualArea < 0.85 * rectArea && unique2DTris.length > 0) {
      const { geometry: preservedGeo, position: preservedPos } =
        buildExtrudedPolygonGeometryFrom2DTris(
          unique2DTris,
          axis,
          pCenter,
          thickness
        )
      const subPanels = subdivideStepped2DPanelIntoRectangles(
        unique2DTris,
        b.uMin,
        b.uMax,
        b.vMin,
        b.vMax,
        thickness
      )
      extractedBoards.push({
        geometry: preservedGeo,
        position: preservedPos,
        axis,
        pMin: pCenter - thickness * 0.5,
        pMax: pCenter + thickness * 0.5,
        shellPlane: rawShellPlane,
        isSingleFaceShell,
        parentBox: parentWorldBox.clone(),
        wasDecomposedFromCompound: true,
        preservedNonRectGeometry: true,
        subPanels,
      })
      continue
    }

    // Extend rectangular single-face shells along outer matching rim strips
    // (closing exposed stiles whose broad inner wall was omitted in CAD export).
    if (
      isSingleFaceShell &&
      item.outerMatchingRims &&
      item.outerMatchingRims.length > 0
    ) {
      const [uAx, vAx] =
        axis === 'Y' ? ['X', 'Z'] : axis === 'X' ? ['Y', 'Z'] : ['X', 'Y']
      item.outerMatchingRims.forEach((r) => {
        if (r.longAxis === uAx) {
          const lo = parentMinMap
            ? Math.max(parentMinMap[uAx], Math.min(b.uMin, r.longMin))
            : Math.min(b.uMin, r.longMin)
          const hi = parentMaxMap
            ? Math.min(parentMaxMap[uAx], Math.max(b.uMax, r.longMax))
            : Math.max(b.uMax, r.longMax)
          b.uMin = lo
          b.uMax = hi
        } else if (r.longAxis === vAx) {
          const lo = parentMinMap
            ? Math.max(parentMinMap[vAx], Math.min(b.vMin, r.longMin))
            : Math.min(b.vMin, r.longMin)
          const hi = parentMaxMap
            ? Math.min(parentMaxMap[vAx], Math.max(b.vMax, r.longMax))
            : Math.max(b.vMax, r.longMax)
          b.vMin = lo
          b.vMax = hi
        }
      })
      du = b.uMax - b.uMin
      dv = b.vMax - b.vMin
    }

    const uCenter = (b.uMin + b.uMax) * 0.5
    const vCenter = (b.vMin + b.vMax) * 0.5

    let sx = 0
    let sy = 0
    let sz = 0
    const pos = new THREE.Vector3()

    if (axis === 'Y') {
      sx = du
      sy = thickness
      sz = dv
      pos.set(uCenter, pCenter, vCenter)
    } else if (axis === 'X') {
      sx = thickness
      sy = du
      sz = dv
      pos.set(pCenter, uCenter, vCenter)
    } else {
      sx = du
      sy = dv
      sz = thickness
      pos.set(uCenter, vCenter, pCenter)
    }

    const boxGeo = new THREE.BoxGeometry(sx, sy, sz)
    boxGeo.computeVertexNormals()
    boxGeo.computeBoundingBox()

    extractedBoards.push({
      geometry: boxGeo,
      position: pos,
      axis,
      pMin: pCenter - thickness * 0.5,
      pMax: pCenter + thickness * 0.5,
      shellPlane: rawShellPlane,
      isSingleFaceShell,
      parentBox: parentWorldBox.clone(),
      wasDecomposedFromCompound: true,
      preservedNonRectGeometry: false,
      subPanels: null,
    })
  }

  // 5. Check for remaining unclaimed rectilinear cabinet feet / legs attached below the lowest horizontal panel
  const yBoards = extractedBoards.filter((b) => b.axis === 'Y')
  if (yBoards.length > 0) {
    const lowestBoardMinY = Math.min(...yBoards.map((b) => b.pMin))
    if (lowestBoardMinY - parentWorldBox.min.y > 12) {
      const subBaseTriIndices = allTriRecords
        .filter(
          (tr) =>
            !claimedByOrnament[tr.t] &&
            tr.cy < lowestBoardMinY - 1.5 &&
            tr.yMax <= lowestBoardMinY + 2.0
        )
        .map((tr) => tr.t)

      if (subBaseTriIndices.length >= 4) {
        const subPositions = new Float32Array(subBaseTriIndices.length * 9)
        let wIdx = 0
        for (let i = 0; i < subBaseTriIndices.length; i++) {
          const baseV = subBaseTriIndices[i] * 3
          for (let v = 0; v < 3; v++) {
            subPositions[wIdx++] = posAttr.getX(baseV + v)
            subPositions[wIdx++] = posAttr.getY(baseV + v)
            subPositions[wIdx++] = posAttr.getZ(baseV + v)
          }
        }
        const subBaseGeo = new THREE.BufferGeometry()
        subBaseGeo.setAttribute('position', new THREE.BufferAttribute(subPositions, 3))
        const footIslands = splitDisconnectedGeometryIslands(subBaseGeo, 10)
        footIslands.forEach((footGeo) => {
          const info = inspectGeometryCharacteristics(footGeo)
          if (info.isZeroThickness) return
          const fb = footGeo.boundingBox
          if (!fb) return
          const fSize = new THREE.Vector3()
          const fCenter = new THREE.Vector3()
          fb.getSize(fSize)
          fb.getCenter(fCenter)
          if (Math.max(fSize.x, fSize.y, fSize.z) >= 12 && Math.min(fSize.x, fSize.z) <= 150) {
            footGeo.translate(-fCenter.x, -fCenter.y, -fCenter.z)
            footGeo.computeVertexNormals()
            footGeo.computeBoundingBox()
            extractedHardware.push({
              geometry: cleanGeometryForCrispEdges(footGeo),
              position: fCenter,
              isCurvedOrnament: info.isCurvedOrnament,
            })
          }
        })
      }
    }
  }

  return { boards: extractedBoards, hardware: extractedHardware }
}

/**
 * Spatial Co-Location & Redundant Face Deduplication Filter.
 * Preserves non-rectangular/stepped panels (`preservedNonRectGeometry`) without
 * replacing their geometry or merging unequal L-shaped spans.
 */
function deduplicateAndMergeRedundantPanels(meshes, assemblyBox) {
  if (!meshes || meshes.length <= 1) return meshes

  const panelInfos = meshes.map((mesh) => {
    mesh.updateWorldMatrix(true, false)
    const box = new THREE.Box3().setFromObject(mesh)
    const size = box.getSize(new THREE.Vector3())
    const center = box.getCenter(new THREE.Vector3())
    const dx = size.x
    const dy = size.y
    const dz = size.z

    let axis = 'Y'
    let area2D = dx * dz
    let pCenter = center.y
    let pMin = box.min.y
    let pMax = box.max.y
    let uMin = box.min.x
    let uMax = box.max.x
    let vMin = box.min.z
    let vMax = box.max.z

    if (dy <= dx && dy <= dz) {
      axis = 'Y'
      area2D = dx * dz
      pCenter = center.y
      pMin = box.min.y
      pMax = box.max.y
      uMin = box.min.x
      uMax = box.max.x
      vMin = box.min.z
      vMax = box.max.z
    } else if (dx <= dy && dx <= dz) {
      axis = 'X'
      area2D = dy * dz
      pCenter = center.x
      pMin = box.min.x
      pMax = box.max.x
      uMin = box.min.y
      uMax = box.max.y
      vMin = box.min.z
      vMax = box.min.z
    } else {
      axis = 'Z'
      area2D = dx * dy
      pCenter = center.z
      pMin = box.min.z
      pMax = box.max.z
      uMin = box.min.x
      uMax = box.max.x
      vMin = box.min.y
      vMax = box.max.y
    }

    if (axis === 'X') {
      vMax = box.max.z
    }

    const isSingleFace = Boolean(mesh.userData?.isSingleFaceShell)
    const shellP =
      typeof mesh.userData?.shellPlane === 'number'
        ? mesh.userData.shellPlane
        : pCenter

    return {
      mesh,
      box,
      size,
      center,
      dx,
      dy,
      dz,
      axis,
      area2D,
      pCenter,
      pMin,
      pMax,
      isSingleFace,
      minShellPlane: isSingleFace ? shellP : pMin,
      maxShellPlane: isSingleFace ? shellP : pMax,
      uMin,
      uMax,
      vMin,
      vMax,
      du: uMax - uMin,
      dv: vMax - vMin,
      discard: false,
    }
  })

  const isHorizontalStretcher = (info) =>
    info.axis === 'Y' && Math.min(info.dx, info.dz) <= 150

  // 1. REDUNDANT TOP FACE MERGING (CUBBY & TOP PANEL)
  const topCandidates = panelInfos.filter(
    (info) =>
      info.axis === 'Y' &&
      !info.mesh.userData?.preservedNonRectGeometry &&
      !isHorizontalStretcher(info) &&
      (Math.abs(info.box.max.y - assemblyBox.max.y) <= 28 ||
        (info.mesh.userData?.parentCompoundBox &&
          Math.abs(info.mesh.userData.parentCompoundBox.max.y - assemblyBox.max.y) <= 28 &&
          Math.abs(info.box.max.y - info.mesh.userData.parentCompoundBox.max.y) <= 25))
  )

  if (topCandidates.length > 1) {
    topCandidates.sort((a, b) => b.area2D - a.area2D)
    const primaryTop = topCandidates[0]

    for (let i = 1; i < topCandidates.length; i++) {
      const candidate = topCandidates[i]
      const distToAssemblyTop = Math.abs(candidate.box.max.y - assemblyBox.max.y)
      const distToPrimaryBottom = Math.abs(candidate.box.max.y - primaryTop.box.min.y)
      const distBetweenCenters = Math.abs(candidate.center.y - primaryTop.center.y)
      const verticalGap = Math.min(
        distToAssemblyTop,
        distToPrimaryBottom,
        distBetweenCenters
      )
      const overlap = compute2DOverlapRatio(primaryTop, candidate, 8)
      if (verticalGap <= 28 && overlap > 0.25) {
        primaryTop.minShellPlane = Math.min(
          primaryTop.minShellPlane,
          candidate.minShellPlane
        )
        primaryTop.maxShellPlane = Math.max(
          primaryTop.maxShellPlane,
          candidate.maxShellPlane
        )
        candidate.discard = true
      }
    }

    const topSpan = primaryTop.maxShellPlane - primaryTop.minShellPlane
    if (topSpan >= MIN_BOARD_THICKNESS_MM && topSpan <= MAX_BOARD_THICKNESS_MM + 4) {
      const newCenterY =
        (primaryTop.minShellPlane + primaryTop.maxShellPlane) * 0.5
      const newGeo = new THREE.BoxGeometry(
        primaryTop.dx,
        topSpan,
        primaryTop.dz
      )
      newGeo.computeVertexNormals()
      newGeo.computeBoundingBox()
      primaryTop.mesh.geometry?.dispose()
      primaryTop.mesh.geometry = newGeo
      primaryTop.mesh.position.y = newCenterY
      primaryTop.mesh.updateWorldMatrix(true, false)
      primaryTop.box.setFromObject(primaryTop.mesh)
      primaryTop.box.getCenter(primaryTop.center)
      primaryTop.dy = topSpan
      primaryTop.pCenter = newCenterY
      primaryTop.pMin = primaryTop.box.min.y
      primaryTop.pMax = primaryTop.box.max.y
      primaryTop.wasPairedShell = true
      primaryTop.mesh.userData = {
        ...primaryTop.mesh.userData,
        localDimensionsMm: {
          dx: primaryTop.dx,
          dy: topSpan,
          dz: primaryTop.dz,
        },
      }
    }
  }

  // 2. SPATIAL CO-LOCATION DEDUPLICATION FILTER (Horizontal Shelves, Vertical Dividers/Sides, Back/Front)
  const sortedByArea = [...panelInfos].sort((a, b) => b.area2D - a.area2D)

  for (let i = 0; i < sortedByArea.length; i++) {
    const primary = sortedByArea[i]
    if (primary.discard) continue

    for (let j = i + 1; j < sortedByArea.length; j++) {
      const secondary = sortedByArea[j]
      if (secondary.discard || primary.axis !== secondary.axis) continue

      if (secondary.mesh.userData?.preservedNonRectGeometry) {
        continue
      }

      // Never merge Glass inserts with Wood doors/frames or distinct named OBJ groups
      if (
        Boolean(primary.mesh.userData?.isGlass) !==
          Boolean(secondary.mesh.userData?.isGlass) ||
        Boolean(primary.mesh.userData?.isDoor) !==
          Boolean(secondary.mesh.userData?.isDoor)
      ) {
        continue
      }

      if (primary.mesh.userData?.preservedNonRectGeometry) {
        // If `primary` is a preserved L-shaped / stepped outer panel (e.g., outer back wall at Z=-800)
        // and `secondary` is a smaller co-located single-face inner shell (e.g., cubby inner back at Z=-780),
        // discard the redundant inner shell without altering `primary`'s L-shaped geometry.
        if (secondary.isSingleFace) {
          const distP = Math.min(
            Math.abs(primary.pCenter - secondary.pCenter),
            Math.abs(primary.minShellPlane - secondary.minShellPlane),
            Math.abs(primary.maxShellPlane - secondary.minShellPlane)
          )
          const overlapNonRect = compute2DOverlapRatio(primary, secondary, 8)
          if (distP <= 25 && overlapNonRect > 0.8) {
            secondary.discard = true
          }
        }
        continue
      }

      if (
        primary.axis === 'Y' &&
        isHorizontalStretcher(primary) !== isHorizontalStretcher(secondary)
      ) {
        continue
      }

      // Never merge two Z-facing back/front panels if they have substantially different heights/widths
      // (e.g. adjacent sub-panels of an L-shaped stepped back panel)
      if (
        primary.axis === 'Z' &&
        (Math.abs(primary.du - secondary.du) > 35 ||
          Math.abs(primary.dv - secondary.dv) > 35)
      ) {
        continue
      }

      const centerDist = Math.abs(primary.pCenter - secondary.pCenter)
      const shellDist =
        primary.isSingleFace && secondary.isSingleFace
          ? Math.abs(primary.minShellPlane - secondary.minShellPlane)
          : centerDist
      const effectivePlaneDist = Math.min(centerDist, shellDist)

      if (effectivePlaneDist <= 25) {
        const overlap = compute2DOverlapRatio(primary, secondary, 8)
        if (overlap > 0.35) {
          // Track true outer & inner plane bounds across all merged coplanar/opposing faces
          // so merging 2 half-width cubby floors with 1 full-width ceiling never double-averages!
          primary.minShellPlane = Math.min(
            primary.minShellPlane,
            secondary.minShellPlane
          )
          primary.maxShellPlane = Math.max(
            primary.maxShellPlane,
            secondary.maxShellPlane
          )
          const planeSpan = primary.maxShellPlane - primary.minShellPlane

          if (planeSpan > 1.0 && planeSpan <= MAX_BOARD_THICKNESS_MM) {
            const combinedMid =
              (primary.minShellPlane + primary.maxShellPlane) * 0.5

            // If paired from single-wall shell faces, rebuild thickness to match exact face separation
            if (
              primary.isSingleFace &&
              secondary.isSingleFace &&
              planeSpan >= MIN_BOARD_THICKNESS_MM
            ) {
              const newThick = planeSpan
              const sx = primary.axis === 'X' ? newThick : primary.dx
              const sy = primary.axis === 'Y' ? newThick : primary.dy
              const sz = primary.axis === 'Z' ? newThick : primary.dz
              const newGeo = new THREE.BoxGeometry(sx, sy, sz)
              newGeo.computeVertexNormals()
              newGeo.computeBoundingBox()
              primary.mesh.geometry?.dispose()
              primary.mesh.geometry = newGeo
              primary.dx = sx
              primary.dy = sy
              primary.dz = sz
              primary.wasPairedShell = true
              primary.mesh.userData = {
                ...primary.mesh.userData,
                localDimensionsMm: { dx: sx, dy: sy, dz: sz },
              }
            }

            if (primary.axis === 'Y') {
              primary.mesh.position.y = combinedMid
            } else if (primary.axis === 'X') {
              primary.mesh.position.x = combinedMid
            } else if (primary.axis === 'Z') {
              primary.mesh.position.z = combinedMid
            }
            primary.mesh.updateWorldMatrix(true, false)
            primary.box.setFromObject(primary.mesh)
            primary.box.getCenter(primary.center)
            primary.pCenter = combinedMid
            primary.pMin =
              primary.axis === 'Y'
                ? primary.box.min.y
                : primary.axis === 'X'
                ? primary.box.min.x
                : primary.box.min.z
            primary.pMax =
              primary.axis === 'Y'
                ? primary.box.max.y
                : primary.axis === 'X'
                ? primary.box.max.x
                : primary.box.max.z
          }
          secondary.discard = true
        }
      }
    }
  }

  // 3. ENSURE FLUSH VERTICAL CONTACT BETWEEN DECOMPOSED INTERIOR DIVIDERS AND SUPPORTING SHELVES
  const activeHorizontals = panelInfos.filter(
    (info) => !info.discard && info.axis === 'Y'
  )
  const assemblyHeight = Math.max(1, assemblyBox.max.y - assemblyBox.min.y)

  panelInfos.forEach((divInfo) => {
    if (
      divInfo.discard ||
      divInfo.axis !== 'X' ||
      !divInfo.mesh.userData?.wasDecomposed ||
      divInfo.mesh.userData?.preservedNonRectGeometry
    ) {
      return
    }
    const isOuterSide =
      divInfo.dy >= assemblyHeight * 0.85 &&
      (Math.abs(divInfo.box.min.x - assemblyBox.min.x) <= 15 ||
        Math.abs(divInfo.box.max.x - assemblyBox.max.x) <= 15)
    const pBox = divInfo.mesh.userData?.parentCompoundBox
    const isOuterOfParent =
      pBox &&
      !pBox.isEmpty() &&
      (Math.abs(divInfo.box.min.x - pBox.min.x) <= 15 ||
        Math.abs(divInfo.box.max.x - pBox.max.x) <= 15)
    if (isOuterSide || isOuterOfParent) return

    let targetMinY = divInfo.box.min.y
    let targetMaxY = divInfo.box.max.y
    let bestBelowGap = 32
    let bestAboveGap = 32

    activeHorizontals.forEach((hInfo) => {
      const xCovers =
        divInfo.center.x >= hInfo.box.min.x - 20 &&
        divInfo.center.x <= hInfo.box.max.x + 20
      const zOverlap =
        Math.min(divInfo.box.max.z, hInfo.box.max.z) -
        Math.max(divInfo.box.min.z, hInfo.box.min.z)
      if (!xCovers || zOverlap <= 20) return

      if (hInfo.center.y < divInfo.center.y) {
        const gapBelow = Math.abs(divInfo.box.min.y - hInfo.box.max.y)
        if (gapBelow > 0.1 && gapBelow <= bestBelowGap) {
          bestBelowGap = gapBelow
          targetMinY = hInfo.box.max.y
        }
      } else if (hInfo.center.y > divInfo.center.y) {
        const gapAbove = Math.abs(hInfo.box.min.y - divInfo.box.max.y)
        if (gapAbove > 0.1 && gapAbove <= bestAboveGap) {
          bestAboveGap = gapAbove
          targetMaxY = hInfo.box.min.y
        }
      }
    })

    const newHeight = targetMaxY - targetMinY
    if (
      newHeight >= MIN_SHEET_WIDTH_MM &&
      (Math.abs(targetMinY - divInfo.box.min.y) > 0.1 ||
        Math.abs(targetMaxY - divInfo.box.max.y) > 0.1)
    ) {
      const newCenterY = (targetMinY + targetMaxY) * 0.5
      const newGeo = new THREE.BoxGeometry(divInfo.dx, newHeight, divInfo.dz)
      newGeo.computeVertexNormals()
      newGeo.computeBoundingBox()
      divInfo.mesh.geometry?.dispose()
      divInfo.mesh.geometry = newGeo
      divInfo.mesh.position.y = newCenterY
      divInfo.mesh.updateWorldMatrix(true, false)
      divInfo.box.setFromObject(divInfo.mesh)
      divInfo.dy = newHeight
    }
  })

  const retainedMeshes = []
  panelInfos.forEach((info) => {
    if (info.discard) {
      info.mesh.parent?.remove(info.mesh)
      info.mesh.geometry?.dispose()
    } else {
      retainedMeshes.push(info.mesh)
    }
  })

  return retainedMeshes
}

/**
 * Dynamically names an ornament or non-sheet part based on its 3D shape, aspect ratio,
 * and vertical position in the cabinet assembly (removing hardcoded "Cabinet Foot / Leg").
 */
export function classifyOrnamentOrCustomPartName(
  dimsSorted,
  meshBox,
  assemblyBox,
  rawName = ''
) {
  const [L, W, H] = dimsSorted
  const boxHeight = meshBox ? meshBox.max.y - meshBox.min.y : H

  // 1. Small blocks/cylinders located at the very bottom (`panelBox.min.y <= assemblyBox.min.y + 15 mm` and height `< 150 mm`)
  if (
    meshBox &&
    assemblyBox &&
    !assemblyBox.isEmpty() &&
    meshBox.min.y <= assemblyBox.min.y + 15 &&
    boxHeight < 150 &&
    L <= 200
  ) {
    return 'Cabinet Foot / Leg'
  }

  // 2. Slender cylindrical poles/rods (circular cross-section where `W ≈ H` and `L > 3 * W`)
  if (
    W > 0 &&
    Math.abs(W - H) <= Math.max(8, W * 0.3) &&
    L > 3 * W
  ) {
    return 'Support Rod / Pole'
  }

  // 3. Cleaned custom SketchUp component/material name if present and non-ambiguous
  const cleanedRaw = String(rawName || '')
    .replace(/[_-]+/g, ' ')
    .trim()
  if (cleanedRaw && !isAmbiguousCadName(cleanedRaw)) {
    return cleanedRaw
  }

  // 4. Large curved/oval flat panels or frames
  if (H <= 45 && L >= 120 && W >= 80) {
    return 'Oval / Curved Panel'
  }

  return 'Ornamental Part'
}

/**
 * Normalizes an uploaded 3D model (.dae or .obj) into centered millimeter (mm)
 * Y-up world coordinates, filters out zero-thickness (< 2mm) orphan discs,
 * preserves actual parsed triangle geometry for non-rectangular / L-shaped panels,
 * and separates curved ornaments (> 36 triangles with curved normals) from flat boards.
 */
/**
 * Reverses triangle winding order `(v1 <-> v2)` on a BufferGeometry so that
 * meshes transformed by a negative-determinant (mirrored) matrix preserve outward normals.
 */
function flipGeometryTriangleWinding(geometry) {
  if (!geometry || !geometry.attributes?.position) return geometry
  if (geometry.index) {
    const idx = geometry.index.array
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const tmp = idx[i + 1]
      idx[i + 1] = idx[i + 2]
      idx[i + 2] = tmp
    }
    geometry.index.needsUpdate = true
  } else {
    const pos = geometry.attributes.position
    for (let i = 0; i + 2 < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1)
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2))
      pos.setXYZ(i + 2, x1, y1, z1)
    }
    pos.needsUpdate = true
  }
  geometry.computeVertexNormals()
  return geometry
}

/**
 * Merges an array of BufferGeometries into a single non-indexed position-only BufferGeometry.
 */
function mergePositionBufferGeometries(geos) {
  const valid = []
  let totalVerts = 0
  for (let i = 0; i < geos.length; i++) {
    const g = geos[i]
    if (!g || !g.attributes?.position) continue
    const ni = g.index ? g.toNonIndexed() : g
    const count = ni.attributes.position.count
    if (count >= 3) {
      valid.push(ni)
      totalVerts += count
    }
  }
  if (valid.length === 0) return null
  if (valid.length === 1) return valid[0].clone()
  const positions = new Float32Array(totalVerts * 3)
  let offset = 0
  for (let i = 0; i < valid.length; i++) {
    const attr = valid[i].attributes.position
    for (let k = 0; k < attr.count; k++) {
      positions[offset++] = attr.getX(k)
      positions[offset++] = attr.getY(k)
      positions[offset++] = attr.getZ(k)
    }
  }
  const merged = new THREE.BufferGeometry()
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  merged.computeBoundingBox()
  merged.computeVertexNormals()
  return merged
}

/**
 * Splits a flat planar board mesh (e.g., 3 side-by-side wardrobe doors or a stacked
 * door + drawer front) that is bridged only by narrow `3..15 mm` shadow-reveal grooves
 * into discrete 3D panel geometries while preserving every recessed finger-pull cutout.
 */
function splitGroovedMultiPanelGeometry(geometry, box) {
  if (!geometry || !geometry.attributes?.position || !box) return [geometry]
  const size = box.getSize(new THREE.Vector3())
  let thinAxis = 'z'
  if (size.x <= size.y && size.x <= size.z) thinAxis = 'x'
  else if (size.y <= size.x && size.y <= size.z) thinAxis = 'y'
  if (size[thinAxis] > MAX_BOARD_THICKNESS_MM + 2) return [geometry]

  const uAxis = thinAxis === 'x' ? 'y' : 'x'
  const vAxis = thinAxis === 'z' ? 'y' : 'z'

  const nonIdx = geometry.index ? geometry.toNonIndexed() : geometry
  const pos = nonIdx.attributes.position
  const triCount = Math.floor(pos.count / 3)
  if (triCount < 8 || triCount > 10000) return [geometry]

  const vA = new THREE.Vector3()
  const vB = new THREE.Vector3()
  const vC = new THREE.Vector3()
  const e1 = new THREE.Vector3()
  const e2 = new THREE.Vector3()
  const n = new THREE.Vector3()

  // Collect broad planar triangles lying on the two outer faces (`min` and `max` along thinAxis)
  const faceGroups = { max: [], min: [] }
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3
    vA.fromBufferAttribute(pos, i0)
    vB.fromBufferAttribute(pos, i0 + 1)
    vC.fromBufferAttribute(pos, i0 + 2)
    e1.subVectors(vB, vA)
    e2.subVectors(vC, vA)
    n.crossVectors(e1, e2)
    const area = n.length() * 0.5
    if (area < 50) continue
    n.normalize()
    if (Math.abs(n[thinAxis]) < 0.96) continue

    const pAvg = (vA[thinAxis] + vB[thinAxis] + vC[thinAxis]) / 3
    const uMin = Math.min(vA[uAxis], vB[uAxis], vC[uAxis])
    const uMax = Math.max(vA[uAxis], vB[uAxis], vC[uAxis])
    const vMin = Math.min(vA[vAxis], vB[vAxis], vC[vAxis])
    const vMax = Math.max(vA[vAxis], vB[vAxis], vC[vAxis])
    if (Math.min(uMax - uMin, vMax - vMin) <= 25) continue

    if (Math.abs(pAvg - box.max[thinAxis]) <= 2.0) {
      faceGroups.max.push({ uMin, uMax, vMin, vMax, area })
    } else if (Math.abs(pAvg - box.min[thinAxis]) <= 2.0) {
      faceGroups.min.push({ uMin, uMax, vMin, vMax, area })
    }
  }

  const areaOf = (arr) => arr.reduce((s, r) => s + r.area, 0)
  const primaryFace =
    areaOf(faceGroups.max) >= areaOf(faceGroups.min)
      ? faceGroups.max
      : faceGroups.min
  if (primaryFace.length < 4) return [geometry]

  // Cluster primary face triangles into 2D connected patches (touching within 1.5 mm)
  const kCount = primaryFace.length
  const parent = new Int32Array(kCount)
  for (let i = 0; i < kCount; i++) parent[i] = i
  const find = (i) => {
    let r = i
    while (parent[r] !== r) r = parent[r]
    return r
  }
  for (let i = 0; i < kCount; i++) {
    const a = primaryFace[i]
    for (let j = i + 1; j < kCount; j++) {
      const b = primaryFace[j]
      const tu = Math.min(a.uMax + 1.5, b.uMax + 1.5) >= Math.max(a.uMin - 1.5, b.uMin - 1.5)
      const tv = Math.min(a.vMax + 1.5, b.vMax + 1.5) >= Math.max(a.vMin - 1.5, b.vMin - 1.5)
      if (tu && tv) {
        const ra = find(i)
        const rb = find(j)
        if (ra !== rb) parent[rb] = ra
      }
    }
  }

  const patchMap = new Map()
  for (let i = 0; i < kCount; i++) {
    const r = find(i)
    const t = primaryFace[i]
    if (!patchMap.has(r)) {
      patchMap.set(r, { uMin: t.uMin, uMax: t.uMax, vMin: t.vMin, vMax: t.vMax })
    } else {
      const g = patchMap.get(r)
      g.uMin = Math.min(g.uMin, t.uMin)
      g.uMax = Math.max(g.uMax, t.uMax)
      g.vMin = Math.min(g.vMin, t.vMin)
      g.vMax = Math.max(g.vMax, t.vMax)
    }
  }

  const patches = [...patchMap.values()].filter(
    (p) =>
      p.uMax - p.uMin >= MIN_SHEET_WIDTH_MM &&
      p.vMax - p.vMin >= MIN_SHEET_WIDTH_MM
  )
  if (patches.length < 2) return [geometry]

  // Check if patches form a clean 1D row (separated along U) or column (separated along V)
  const findAxisCuts = (sorted, minKey, maxKey) => {
    const cuts = []
    for (let i = 0; i < sorted.length - 1; i++) {
      const gap = sorted[i + 1][minKey] - sorted[i][maxKey]
      if (gap >= 2.5 && gap <= 20.0) {
        cuts.push((sorted[i][maxKey] + sorted[i + 1][minKey]) * 0.5)
      } else {
        return null
      }
    }
    return cuts
  }

  const byU = [...patches].sort((a, b) => a.uMin - b.uMin)
  const byV = [...patches].sort((a, b) => a.vMin - b.vMin)
  let splitAxis = null
  let cuts = findAxisCuts(byU, 'uMin', 'uMax')
  if (cuts && cuts.length > 0) {
    splitAxis = uAxis
  } else {
    cuts = findAxisCuts(byV, 'vMin', 'vMax')
    if (cuts && cuts.length > 0) {
      splitAxis = vAxis
    }
  }
  if (!splitAxis || !cuts || cuts.length === 0) return [geometry]

  // Assign each triangle to the slice bucket containing its centroid (skipping groove floor bridges)
  const bucketBounds = []
  const sortedPatches = splitAxis === uAxis ? byU : byV
  const kMin = splitAxis === uAxis ? 'uMin' : 'vMin'
  const kMax = splitAxis === uAxis ? 'uMax' : 'vMax'
  for (let i = 0; i < sortedPatches.length; i++) {
    bucketBounds.push({
      lo: sortedPatches[i][kMin] - 1.5,
      hi: sortedPatches[i][kMax] + 1.5,
      tris: [],
    })
  }

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3
    vA.fromBufferAttribute(pos, i0)
    vB.fromBufferAttribute(pos, i0 + 1)
    vC.fromBufferAttribute(pos, i0 + 2)
    const cVal = (vA[splitAxis] + vB[splitAxis] + vC[splitAxis]) / 3
    const tMin = Math.min(vA[splitAxis], vB[splitAxis], vC[splitAxis])
    const tMax = Math.max(vA[splitAxis], vB[splitAxis], vC[splitAxis])
    for (let b = 0; b < bucketBounds.length; b++) {
      const bk = bucketBounds[b]
      if (cVal >= bk.lo && cVal <= bk.hi && tMin >= bk.lo - 2.0 && tMax <= bk.hi + 2.0) {
        bk.tris.push(t)
        break
      }
    }
  }

  const outGeos = []
  for (let b = 0; b < bucketBounds.length; b++) {
    const tris = bucketBounds[b].tris
    if (tris.length < 2) continue
    const arr = new Float32Array(tris.length * 9)
    let w = 0
    for (let i = 0; i < tris.length; i++) {
      const base = tris[i] * 3
      for (let k = 0; k < 3; k++) {
        arr[w++] = pos.getX(base + k)
        arr[w++] = pos.getY(base + k)
        arr[w++] = pos.getZ(base + k)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3))
    g.computeBoundingBox()
    g.computeVertexNormals()
    outGeos.push(g)
  }

  return outGeos.length >= 2 ? outGeos : [geometry]
}

export function normalizeLoadedCabinetModel(loadedModel) {
  if (!loadedModel) return { meshes: [], hardwareMeshes: [], scaleToMm: 1 }

  // 1. Strip stray non-outline CAD construction lines
  const strayLines = []
  loadedModel.traverse((child) => {
    if ((child.isLine || child.isLineSegments) && !child.userData?.isEdgeOutline) {
      strayLines.push(child)
    }
  })
  strayLines.forEach((ln) => ln.parent?.remove(ln))

  // 2. Measure initial world bounds to detect unit scale (meters / inches / mm)
  loadedModel.updateMatrixWorld(true)
  const initialBox = new THREE.Box3().setFromObject(loadedModel)
  const initialSize = initialBox.getSize(new THREE.Vector3())
  const initialCenter = initialBox.getCenter(new THREE.Vector3())

  const maxOverall = Math.max(initialSize.x, initialSize.y, initialSize.z, 0.001)
  const scaleToMm = maxOverall < 10 ? 1000 : maxOverall < 100 ? 25.4 : 1

  const rawMeshes = []
  loadedModel.traverse((child) => {
    if (child.isMesh && child.geometry) {
      rawMeshes.push(child)
    }
  })

  if (rawMeshes.length === 0) {
    return { meshes: [], hardwareMeshes: [], scaleToMm }
  }

  const centerTransform = new THREE.Matrix4().makeTranslation(
    -initialCenter.x,
    -initialCenter.y,
    -initialCenter.z
  )
  const scaleTransform = new THREE.Matrix4().makeScale(
    scaleToMm,
    scaleToMm,
    scaleToMm
  )
  const worldToCenteredMm = new THREE.Matrix4().multiplyMatrices(
    scaleTransform,
    centerTransform
  )

  const rawEntries = []
  const tempPos = new THREE.Vector3()
  const tempQuat = new THREE.Quaternion()
  const tempScale = new THREE.Vector3()

  rawMeshes.forEach((mesh) => {
    // Compute local unrotated geometry bounding box BEFORE baking world rotation
    mesh.geometry.computeBoundingBox()
    const localBox = mesh.geometry.boundingBox
    const bakedMatrix = new THREE.Matrix4().multiplyMatrices(
      worldToCenteredMm,
      mesh.matrixWorld
    )
    bakedMatrix.decompose(tempPos, tempQuat, tempScale)

    const localUnrotatedDims = localBox
      ? {
          dx: (localBox.max.x - localBox.min.x) * Math.abs(tempScale.x),
          dy: (localBox.max.y - localBox.min.y) * Math.abs(tempScale.y),
          dz: (localBox.max.z - localBox.min.z) * Math.abs(tempScale.z),
        }
      : null

    const clonedGeo = mesh.geometry.clone()
    clonedGeo.applyMatrix4(bakedMatrix)
    // Reverse triangle winding when the transform has a negative determinant (mirrored SketchUp component)
    if (bakedMatrix.determinant() < 0) {
      flipGeometryTriangleWinding(clonedGeo)
    }
    clonedGeo.computeBoundingBox()

    const rawName = mesh.name || mesh.parent?.name || ''
    const rawMaterialName = Array.isArray(mesh.material)
      ? mesh.material.map((m) => m?.name || '').filter(Boolean).join(' ')
      : mesh.material?.name || ''
    const parentNode = mesh.parent || null
    const isNamedSubGroup =
      parentNode &&
      parentNode !== loadedModel &&
      String(parentNode.name || '').toLowerCase() !== 'sketchup'

    rawEntries.push({
      mesh,
      parentNode,
      parentKey: isNamedSubGroup ? parentNode.uuid : null,
      bakedMatrix,
      scaleAbs: {
        x: Math.abs(tempScale.x),
        y: Math.abs(tempScale.y),
        z: Math.abs(tempScale.z),
      },
      geometry: clonedGeo,
      rawName,
      rawMaterialName,
      localUnrotatedDims,
      info: inspectGeometryCharacteristics(clonedGeo, localUnrotatedDims),
    })
  })

  // Consolidate SketchUp material-split sibling `<instance_geometry>` meshes under the same `<node>`:
  //  A. Ornament sub-groups (e.g., cylinder poles + end-cap discs, oval mirror + flat glass face,
  //     outer + inner oval frame walls) merge into ONE watertight ornament mesh.
  //  B. Broad 0 mm planar floor/underside faces (e.g., unpainted bench bottom or wardrobe base)
  //     merge into their sibling compound carcass mesh so they are not discarded by `isZeroThickness`.
  const preparedMeshes = []
  const groupedByParent = new Map()
  rawEntries.forEach((entry) => {
    if (!entry.parentKey) {
      preparedMeshes.push({
        geometry: entry.geometry,
        rawName: entry.rawName,
        rawMaterialName: entry.rawMaterialName,
        localUnrotatedDims: entry.localUnrotatedDims,
      })
      return
    }
    if (!groupedByParent.has(entry.parentKey)) {
      groupedByParent.set(entry.parentKey, [])
    }
    groupedByParent.get(entry.parentKey).push(entry)
  })

  for (const siblings of groupedByParent.values()) {
    if (siblings.length === 1) {
      const s = siblings[0]
      preparedMeshes.push({
        geometry: s.geometry,
        rawName: s.rawName,
        rawMaterialName: s.rawMaterialName,
        localUnrotatedDims: s.localUnrotatedDims,
      })
      continue
    }

    const hasCurvedOrn = siblings.some((s) => s.info.isCurvedOrnament)
    const hasRectSheetOrCarcass = siblings.some((s) => {
      if (s.info.isZeroThickness || s.info.isCurvedOrnament) return false
      if (s.info.isCompoundAssembly) return true
      const k = evaluateMeshGeometryKind(s.info.dx, s.info.dy, s.info.dz).kind
      return k === 'flat_board' || k === 'compound_carcass'
    })

    // Case A: Pure ornament sub-group (all siblings are curved ornament surfaces or its 0mm caps/faces)
    if (hasCurvedOrn && !hasRectSheetOrCarcass) {
      const mergedWorld = mergePositionBufferGeometries(
        siblings.map((s) => s.geometry)
      )
      // Compute combined local unrotated bounding box across all sibling local geometries
      const combinedLocalBox = new THREE.Box3()
      siblings.forEach((s) => {
        s.mesh.geometry.computeBoundingBox()
        if (s.mesh.geometry.boundingBox) {
          combinedLocalBox.union(s.mesh.geometry.boundingBox)
        }
      })
      const refScale = siblings[0].scaleAbs
      const mergedLocalDims = !combinedLocalBox.isEmpty()
        ? {
            dx: (combinedLocalBox.max.x - combinedLocalBox.min.x) * refScale.x,
            dy: (combinedLocalBox.max.y - combinedLocalBox.min.y) * refScale.y,
            dz: (combinedLocalBox.max.z - combinedLocalBox.min.z) * refScale.z,
          }
        : siblings[0].localUnrotatedDims

      if (mergedWorld) {
        preparedMeshes.push({
          geometry: mergedWorld,
          rawName: siblings[0].rawName,
          rawMaterialName: siblings[0].rawMaterialName,
          localUnrotatedDims: mergedLocalDims,
        })
      }
      continue
    }

    // Case B: Structural sub-group — merge all compound_carcass siblings and broad
    // 0 mm planar floor/wall faces under the same named node so inner cavity shells
    // retain access to outer edge rim strips during decomposition.
    const zeroThickPlanarSiblings = []
    const carcassSiblings = []
    const otherSiblings = []

    siblings.forEach((s) => {
      if (
        s.info.isZeroThickness &&
        s.info.nonOrthogonalTriCount === 0 &&
        s.info.width >= MIN_SHEET_WIDTH_MM &&
        s.info.length >= MIN_SHEET_LENGTH_MM
      ) {
        zeroThickPlanarSiblings.push(s)
        return
      }
      const k = evaluateMeshGeometryKind(s.info.dx, s.info.dy, s.info.dz).kind
      if (
        !s.info.isZeroThickness &&
        !s.info.isCurvedOrnament &&
        !s.info.isRectilinearBoard &&
        (k === 'compound_carcass' || s.info.isCompoundAssembly)
      ) {
        carcassSiblings.push(s)
        return
      }
      otherSiblings.push(s)
    })

    if (
      carcassSiblings.length >= 1 &&
      carcassSiblings.length + zeroThickPlanarSiblings.length >= 2
    ) {
      const mergedCarcass = mergePositionBufferGeometries([
        ...carcassSiblings.map((c) => c.geometry),
        ...zeroThickPlanarSiblings.map((z) => z.geometry),
      ])
      if (mergedCarcass) {
        preparedMeshes.push({
          geometry: mergedCarcass,
          rawName: carcassSiblings[0].rawName,
          rawMaterialName: carcassSiblings[0].rawMaterialName,
          localUnrotatedDims: null,
          keepMergedCompound: true,
        })
      }
    } else {
      carcassSiblings.forEach((s) => {
        preparedMeshes.push({
          geometry: s.geometry,
          rawName: s.rawName,
          rawMaterialName: s.rawMaterialName,
          localUnrotatedDims: s.localUnrotatedDims,
        })
      })
    }

    otherSiblings.forEach((s) => {
      preparedMeshes.push({
        geometry: s.geometry,
        rawName: s.rawName,
        rawMaterialName: s.rawMaterialName,
        localUnrotatedDims: s.localUnrotatedDims,
      })
    })
  }

  // Rebuild clean mesh children directly under `loadedModel`
  while (loadedModel.children.length > 0) {
    loadedModel.remove(loadedModel.children[0])
  }
  loadedModel.position.set(0, 0, 0)
  loadedModel.rotation.set(0, 0, 0)
  loadedModel.scale.set(1, 1, 1)
  loadedModel.updateMatrixWorld(true)

  const candidatePanelMeshes = []
  const hardwareMeshes = []

  const registerSpecialOrOrnamentMesh = (geo, rawName, localDims = null) => {
    const info = inspectGeometryCharacteristics(geo, localDims)
    // Filter out zero-thickness orphan meshes (< 2 mm)
    if (info.isZeroThickness) return

    // If this island is actually a flat rectilinear board (6mm..25mm, <= 24 tris),
    // route it to standard sheet panels instead of ornaments!
    if (
      info.isRectilinearBoard &&
      info.width >= MIN_SHEET_WIDTH_MM &&
      info.length >= MIN_SHEET_LENGTH_MM
    ) {
      geo.computeBoundingBox()
      const hb = geo.boundingBox
      if (!hb) return
      const center = new THREE.Vector3()
      hb.getCenter(center)
      const cleaned = cleanGeometryForCrispEdges(geo)
      cleaned.translate(-center.x, -center.y, -center.z)
      cleaned.computeVertexNormals()
      cleaned.computeBoundingBox()
      const panelMesh = new THREE.Mesh(cleaned)
      panelMesh.position.copy(center)
      panelMesh.name = rawName
      panelMesh.userData = {
        rawOriginalName: rawName,
        wasDecomposed: false,
        isHardware: false,
        isOrnament: false,
        localDimensionsMm: { dx: info.dx, dy: info.dy, dz: info.dz },
      }
      loadedModel.add(panelMesh)
      candidatePanelMeshes.push(panelMesh)
      return
    }

    geo.computeBoundingBox()
    const hb = geo.boundingBox
    if (!hb) return
    const hSize = new THREE.Vector3()
    hb.getSize(hSize)
    if (Math.max(hSize.x, hSize.y, hSize.z) < 10) return

    const geomCenter = new THREE.Vector3()
    hb.getCenter(geomCenter)
    const cleaned = cleanGeometryForCrispEdges(geo)
    cleaned.translate(-geomCenter.x, -geomCenter.y, -geomCenter.z)
    cleaned.computeVertexNormals()
    cleaned.computeBoundingBox()

    const hwMesh = new THREE.Mesh(cleaned)
    hwMesh.position.copy(geomCenter)
    hwMesh.name = rawName || 'Ornamental Part'
    hwMesh.userData = {
      rawOriginalName: rawName,
      isHardware: true,
      isOrnament: info.isCurvedOrnament,
      isRectilinearBoard: info.isRectilinearBoard,
      triCount: info.triCount,
      nonOrthogonalTriCount: info.nonOrthogonalTriCount,
      dimensionsMm: { dx: info.dx, dy: info.dy, dz: info.dz },
      localDimensionsMm: { dx: info.dx, dy: info.dy, dz: info.dz },
    }
    loadedModel.add(hwMesh)
    hardwareMeshes.push(hwMesh)
  }

  // 3. Evaluate each mesh dynamically
  preparedMeshes.forEach(
    ({ geometry, rawName, rawMaterialName = '', localUnrotatedDims, keepMergedCompound }) => {
      const isGlassGroup =
        /\bglass\b|glazing/i.test(rawName || '') ||
        /\bglass\b|glazing/i.test(rawMaterialName || '')
      const isDoorGroup = !isGlassGroup && /\bdoor\b/i.test(rawName || '')
      const islands = keepMergedCompound
        ? [geometry]
        : splitDisconnectedGeometryIslands(geometry, 4)
      const hasMultipleIslands = islands.length > 1

      islands.forEach((islGeo) => {
        const effectiveLocalDims = hasMultipleIslands ? null : localUnrotatedDims
        const info = inspectGeometryCharacteristics(islGeo, effectiveLocalDims)

        // 3a. Ignore/discard any mesh whose true thickness is < 2 mm or has zero 3D volume
        if (info.isZeroThickness) {
          return
        }

        // 3a-bis. Preserve thin flat arched/cutout Door & Glass panels (`minDim <= 30 mm`)
        //         as distinct polygon sheet panels — NEVER convert to BoxGeometry, NEVER
        //         subdivide into fake rectangular sub-panels, and NEVER tag as ornament.
        if (
          (isGlassGroup || isDoorGroup) &&
          info.thickness <= 30.5 &&
          info.width >= MIN_SHEET_WIDTH_MM &&
          info.length >= MIN_SHEET_LENGTH_MM &&
          info.orthogonalAreaRatio >= 0.45
        ) {
          islGeo.computeBoundingBox()
          const sBox = islGeo.boundingBox
          if (!sBox) return
          const geomCenter = new THREE.Vector3()
          sBox.getCenter(geomCenter)
          const finalGeometry = cleanGeometryForCrispEdges(islGeo)
          finalGeometry.translate(-geomCenter.x, -geomCenter.y, -geomCenter.z)
          finalGeometry.computeVertexNormals()
          finalGeometry.computeBoundingBox()

          const mesh = new THREE.Mesh(finalGeometry)
          mesh.position.copy(geomCenter)
          mesh.name = rawName
          mesh.userData = {
            rawOriginalName: rawName,
            rawMaterialName,
            isGlass: isGlassGroup,
            isDoor: isDoorGroup,
            detectedMaterial: isGlassGroup ? 'Glass' : null,
            wasDecomposed: false,
            preservedNonRectGeometry: true,
            subPanels: null,
            isHardware: false,
            isOrnament: false,
            localDimensionsMm: { dx: info.dx, dy: info.dy, dz: info.dz },
          }
          loadedModel.add(mesh)
          candidatePanelMeshes.push(mesh)
          return
        }

        // 3b. Curved, cylindrical, or complex non-rectilinear ornament (> 36 tris with curved normals)
        //     NOTE: Large compound assemblies (`minDim > 35 mm` with `>= 40%` orthogonal area)
        //     have `info.isCurvedOrnament === false` so they ALWAYS decompose first in Step 3d!
        if (info.isCurvedOrnament) {
          registerSpecialOrOrnamentMesh(islGeo, rawName, effectiveLocalDims)
          return
        }

        const evalResult = evaluateMeshGeometryKind(info.dx, info.dy, info.dz)
        if (evalResult.kind === 'zero_thickness') {
          return
        }

        // 3c. Small sub-threshold blocks or cabinet feet
        if (evalResult.kind === 'hardware_or_foot' && !info.isRectilinearBoard) {
          registerSpecialOrOrnamentMesh(islGeo, rawName, effectiveLocalDims)
          return
        }

        // 3d. Compound Multi-Board Carcass (`minDim > 35 mm`, orthogonal area >= 40% or compound_carcass)
        if (
          (evalResult.kind === 'compound_carcass' || info.isCompoundAssembly) &&
          !info.isRectilinearBoard
        ) {
          islGeo.computeBoundingBox()
          const box = islGeo.boundingBox
          const { boards, hardware } = decomposeCompoundGeometry(islGeo, box, 18)
          if (boards.length === 0 && hardware.length === 0) {
            registerSpecialOrOrnamentMesh(islGeo, rawName, effectiveLocalDims)
            return
          }

          boards.forEach((board) => {
            const bInfo = inspectGeometryCharacteristics(board.geometry)
            if (bInfo.isZeroThickness) return
            const panelMesh = new THREE.Mesh(board.geometry)
            panelMesh.position.copy(board.position)
            panelMesh.name = rawName
            panelMesh.userData = {
              rawOriginalName: rawName,
              rawMaterialName,
              parentCompoundBox: board.parentBox,
              panelAxis: board.axis,
              wasDecomposed: true,
              isSingleFaceShell: Boolean(board.isSingleFaceShell),
              shellPlane: board.shellPlane ?? null,
              preservedNonRectGeometry: Boolean(board.preservedNonRectGeometry),
              subPanels: board.subPanels || null,
              isHardware: false,
              isOrnament: false,
              localDimensionsMm: { dx: bInfo.dx, dy: bInfo.dy, dz: bInfo.dz },
            }
            loadedModel.add(panelMesh)
            candidatePanelMeshes.push(panelMesh)
          })

          hardware.forEach((hw) => {
            const hwInfo = inspectGeometryCharacteristics(hw.geometry)
            if (hwInfo.isZeroThickness) return
            const hwMesh = new THREE.Mesh(hw.geometry)
            hwMesh.position.copy(hw.position)
            hwMesh.name = rawName
            hwMesh.userData = {
              rawOriginalName: rawName,
              rawMaterialName,
              isHardware: true,
              isOrnament: Boolean(hw.isCurvedOrnament && !hwInfo.isRectilinearBoard),
              isRectilinearBoard: hwInfo.isRectilinearBoard,
              dimensionsMm: { dx: hwInfo.dx, dy: hwInfo.dy, dz: hwInfo.dz },
              localDimensionsMm: { dx: hwInfo.dx, dy: hwInfo.dy, dz: hwInfo.dz },
            }
            loadedModel.add(hwMesh)
            hardwareMeshes.push(hwMesh)
          })
          return
        }

      // 3e. Flat planar board (`thickness <= 25 mm`):
      //     Check if it is an L-shaped or stepped non-rectangular panel (`faceFillRatio < 0.85`).
      islGeo.computeBoundingBox()
      const box = islGeo.boundingBox
      if (!box) return

      if (info.faceFillRatio < 0.85) {
        // Preserve actual polygon geometry in the 3D viewer and subdivide into rectangular
        // sub-panels (`board.subPanels`) for the Cutting List!
        const { boards } = decomposeCompoundGeometry(
          islGeo,
          box,
          Math.round(info.thickness) || 18
        )
        if (boards.length >= 1) {
          boards.forEach((board) => {
            const bInfo = inspectGeometryCharacteristics(board.geometry)
            if (bInfo.isZeroThickness) return
            const panelMesh = new THREE.Mesh(board.geometry)
            panelMesh.position.copy(board.position)
            panelMesh.name = rawName
            panelMesh.userData = {
              rawOriginalName: rawName,
              parentCompoundBox: board.parentBox,
              panelAxis: board.axis,
              wasDecomposed: true,
              preservedNonRectGeometry: Boolean(board.preservedNonRectGeometry),
              subPanels: board.subPanels || null,
              isHardware: false,
              isOrnament: false,
              localDimensionsMm: { dx: bInfo.dx, dy: bInfo.dy, dz: bInfo.dz },
            }
            loadedModel.add(panelMesh)
            candidatePanelMeshes.push(panelMesh)
          })
          return
        }
      }

      // Preserve the actual parsed triangle geometry (never replacing non-rectangular or recessed-handle meshes with BoxGeometry),
      // while splitting multi-door / door+drawer front slabs separated by narrow shadow-reveal grooves into discrete 3D panels.
      const groovedSlices = splitGroovedMultiPanelGeometry(islGeo, box)
      groovedSlices.forEach((sliceGeo) => {
        sliceGeo.computeBoundingBox()
        const sBox = sliceGeo.boundingBox
        if (!sBox) return
        const sInfo =
          groovedSlices.length > 1
            ? inspectGeometryCharacteristics(sliceGeo, null)
            : info
        if (sInfo.isZeroThickness) return

        const geomCenter = new THREE.Vector3()
        sBox.getCenter(geomCenter)
        const finalGeometry = cleanGeometryForCrispEdges(sliceGeo)
        finalGeometry.translate(-geomCenter.x, -geomCenter.y, -geomCenter.z)
        finalGeometry.computeVertexNormals()
        finalGeometry.computeBoundingBox()

        const mesh = new THREE.Mesh(finalGeometry)
        mesh.position.copy(geomCenter)
        mesh.name = rawName
        mesh.userData = {
          rawOriginalName: rawName,
          wasDecomposed: groovedSlices.length > 1,
          preservedNonRectGeometry: sInfo.faceFillRatio < 0.85,
          subPanels: null,
          isHardware: false,
          isOrnament: false,
          localDimensionsMm: { dx: sInfo.dx, dy: sInfo.dy, dz: sInfo.dz },
        }
        loadedModel.add(mesh)
        candidatePanelMeshes.push(mesh)
      })
    })
  })

  loadedModel.updateMatrixWorld(true)

  // Compute structural carcass bounding box from sheet-good panels
  const structuralBox = new THREE.Box3()
  candidatePanelMeshes.forEach((m) => {
    m.updateWorldMatrix(true, false)
    structuralBox.union(new THREE.Box3().setFromObject(m))
  })
  if (structuralBox.isEmpty()) {
    structuralBox.setFromObject(loadedModel)
  }

  // 4. Spatial Co-Location & Redundant Face Deduplication
  const deduplicatedMeshes = deduplicateAndMergeRedundantPanels(
    candidatePanelMeshes,
    structuralBox
  )

  // 5. Panel-to-Panel Intersection Resolution (trims smaller-intrusion panel flush)
  resolvePanelIntersections(deduplicatedMeshes, structuralBox)

  loadedModel.updateMatrixWorld(true)
  return { meshes: deduplicatedMeshes, hardwareMeshes, scaleToMm }
}

/**
 * Detects and resolves 3D volumetric intersections between rectangular sheet panels.
 *
 * Rule:
 *   - For any pair of intersecting sheet panels (overlap > 1 mm on all 3 axes and
 *     >= 5 mm along the shared span axis), evaluate how much each panel intrudes
 *     into the other along the mating face.
 *   - The panel with the smaller intersection going into the other panel is trimmed
 *     flush against the mating face (preserving its own board thickness).
 *   - Exact corner ties (e.g., 18 mm vs 18 mm flush corner) break by structural
 *     hierarchy (outer Top/Bottom caps > outer Side Panels > Back/Front > interior)
 *     and then larger face area.
 *   - Updates each trimmed mesh's BufferGeometry, position, and `localDimensionsMm`
 *     in place, and tags `mesh.userData.autoAdjusted = true` with `originalDimsMm`
 *     and `adjustmentNote` so the 3D preview and Cutting List stay synchronized.
 */
export function resolvePanelIntersections(panelMeshes = [], structuralBox = null) {
  if (!Array.isArray(panelMeshes) || panelMeshes.length < 2) {
    return { adjustedCount: 0 }
  }

  const OVERLAP_EPS = 1.0 // mm — ignore sub-millimeter flush contact / float noise
  const MIN_SHARED_SPAN_OVERLAP = 5.0 // mm — ignore tiny corner point grazes
  const AXES = ['x', 'y', 'z']

  // Evaluate each panel's structural role strictly against its OWN local cabinet bounds
  // (`parentCompoundBox` when available, falling back to `structuralBox` only if missing).
  const computeBoxPriority = (thinAxis, box, size, refBox, isLocalCabinetBox) => {
    if (!refBox || refBox.isEmpty()) return 0
    const refSize = new THREE.Vector3()
    refBox.getSize(refSize)
    const capTol = isLocalCabinetBox ? 3.0 : 25.0
    const sideTol = isLocalCabinetBox ? 3.0 : 25.0

    const isAtTopOrBottom =
      box.max.y >= refBox.max.y - capTol || box.min.y <= refBox.min.y + capTol
    const isFullLocalWidth = size.x >= refSize.x - 5.0

    // Priority 3: Full-width horizontal Floor/Top caps (e.g., qtr_book_66 full-width Bottom/Top)
    if (thinAxis === 'y' && isAtTopOrBottom && isFullLocalWidth) {
      return 3
    }
    // Priority 2: Outer Left / Right side gables
    if (
      thinAxis === 'x' &&
      (box.min.x <= refBox.min.x + sideTol || box.max.x >= refBox.max.x - sideTol)
    ) {
      return 2
    }
    // Priority 1.5: Between-gables outer Top/Bottom caps (below Side Gables, above Back Panel)
    if (thinAxis === 'y' && isAtTopOrBottom) {
      return 1.5
    }
    // Priority 1: Outer Back / Front Z-panels and plinths
    if (
      thinAxis === 'z' &&
      (box.min.z <= refBox.min.z + capTol || box.max.z >= refBox.max.z - capTol)
    ) {
      return 1
    }
    // Priority 0.5: Raised interior bottom decks (below Front Plinth / Closed Door, above interior shelves)
    if (
      thinAxis === 'y' &&
      box.min.y > refBox.min.y + 5.0 &&
      box.min.y <= refBox.min.y + 150.0
    ) {
      return 0.5
    }
    return 0
  }

  // Build mutable AABB + metadata records for each panel mesh
  const records = panelMeshes.map((mesh) => {
    mesh.updateWorldMatrix(true, false)
    const box = new THREE.Box3().setFromObject(mesh)
    const size = new THREE.Vector3()
    box.getSize(size)

    const minExtent = Math.min(size.x, size.y, size.z)
    let thinAxis = 'y'
    if (size.x <= size.y && size.x <= size.z) thinAxis = 'x'
    else if (size.z <= size.x && size.z <= size.y) thinAxis = 'z'

    const spanAxes = AXES.filter((a) => a !== thinAxis)
    const area = size[spanAxes[0]] * size[spanAxes[1]]

    const localCabinetBox =
      mesh.userData?.parentCompoundBox && !mesh.userData.parentCompoundBox.isEmpty()
        ? mesh.userData.parentCompoundBox
        : null
    const priority = localCabinetBox
      ? computeBoxPriority(thinAxis, box, size, localCabinetBox, true)
      : computeBoxPriority(thinAxis, box, size, structuralBox, false)

    let subBoxes = null
    if (
      mesh.userData?.preservedNonRectGeometry &&
      Array.isArray(mesh.userData?.subPanels) &&
      mesh.userData.subPanels.length > 1
    ) {
      const panelAxis = String(
        mesh.userData?.panelAxis || thinAxis.toUpperCase()
      ).toUpperCase()
      subBoxes = mesh.userData.subPanels.map((sp) => {
        const min =
          panelAxis === 'Z'
            ? { x: sp.uMin, y: sp.vMin, z: box.min.z }
            : panelAxis === 'Y'
            ? { x: sp.uMin, y: box.min.y, z: sp.vMin }
            : { x: box.min.x, y: sp.uMin, z: sp.vMin }
        const max =
          panelAxis === 'Z'
            ? { x: sp.uMax, y: sp.vMax, z: box.max.z }
            : panelAxis === 'Y'
            ? { x: sp.uMax, y: box.max.y, z: sp.vMax }
            : { x: box.max.x, y: sp.uMax, z: sp.vMax }
        return {
          min,
          max,
          size: {
            x: max.x - min.x,
            y: max.y - min.y,
            z: max.z - min.z,
          },
        }
      })
    }

    // Detect rotated / non-axis-aligned meshes (e.g., swung-open doors whose inflated
    // world AABB would falsely overlap adjacent rails or side panels) and non-structural parts.
    const worldBoxVolume = Math.max(0, size.x * size.y * size.z)
    const localDims = mesh.userData?.localDimensionsMm
    const localVolume =
      localDims &&
      Number(localDims.dx) > 0 &&
      Number(localDims.dy) > 0 &&
      Number(localDims.dz) > 0
        ? Number(localDims.dx) * Number(localDims.dy) * Number(localDims.dz)
        : null
    const isRotatedOffAxis =
      localVolume != null && localVolume > 0 && worldBoxVolume > localVolume * 1.15

    const isRotatedOrNonStructural = Boolean(
      isRotatedOffAxis ||
        mesh.userData?.isDoor ||
        mesh.userData?.isGlass ||
        mesh.userData?.isOrnament ||
        mesh.userData?.isHardware
    )

    // Only auto-trim axis-aligned rectangular panels decomposed from a welded compound mesh.
    // Discrete, explicitly modeled SketchUp boards (`wasDecomposed !== true`) keep their real 1:1 dimensions.
    const canTrim =
      mesh.userData?.wasDecomposed === true &&
      !isRotatedOrNonStructural &&
      !mesh.userData?.preservedNonRectGeometry &&
      !(Array.isArray(mesh.userData?.subPanels) && mesh.userData.subPanels.length > 1) &&
      minExtent >= MIN_VALID_THICKNESS_MM &&
      minExtent <= MAX_COMPOUND_BOARD_THICKNESS_MM + 2.0

    const sortedOrig = [size.x, size.y, size.z]
      .map((v) => Math.max(2, Math.round(v)))
      .sort((a, b) => b - a)

    return {
      mesh,
      min: { x: box.min.x, y: box.min.y, z: box.min.z },
      max: { x: box.max.x, y: box.max.y, z: box.max.z },
      size: { x: size.x, y: size.y, z: size.z },
      origSize: { x: size.x, y: size.y, z: size.z },
      origDims: { l: sortedOrig[0], w: sortedOrig[1], h: sortedOrig[2] },
      thinAxis,
      area,
      priority,
      subBoxes,
      wasDecomposed: mesh.userData?.wasDecomposed === true,
      isRotatedOrNonStructural,
      canTrim,
      totalTrimMm: 0,
      geometryCloned: false,
    }
  })

  // Promote stepped-bay horizontal countertops that cap an outer X-side wall
  // (where no X-side wall continues above the countertop at that edge).
  records.forEach((rec) => {
    if (rec.isRotatedOrNonStructural || rec.thinAxis !== 'y' || rec.priority >= 3) return
    let capsOuterWall = false
    let wallContinuesAbove = false
    for (let i = 0; i < records.length; i++) {
      const vRec = records[i]
      if (vRec.isRotatedOrNonStructural || vRec.thinAxis !== 'x' || vRec.priority < 2) continue
      const ovX = Math.min(rec.max.x, vRec.max.x) - Math.max(rec.min.x, vRec.min.x)
      const ovZ = Math.min(rec.max.z, vRec.max.z) - Math.max(rec.min.z, vRec.min.z)
      if (ovX <= 1.0 || ovZ <= 5.0) continue
      if (vRec.max.y > rec.max.y + 5.0 && vRec.min.y < rec.max.y + 5.0) {
        wallContinuesAbove = true
        break
      }
      const ovY = Math.min(rec.max.y, vRec.max.y) - Math.max(rec.min.y, vRec.min.y)
      if (ovY > 1.0 && Math.abs(vRec.max.y - rec.max.y) <= 2.5) {
        capsOuterWall = true
      }
    }
    if (capsOuterWall && !wallContinuesAbove) {
      rec.priority = 3
    }
  })

  // Evaluate single-end trim option for `mover` along `axis` to clear `blocker`
  const computeEndTrimOption = (mover, blocker, axis) => {
    if (
      !mover.canTrim ||
      mover.isRotatedOrNonStructural ||
      blocker.isRotatedOrNonStructural ||
      mover.thinAxis === axis
    ) {
      return null
    }

    // Anti-Notch Guard: applies strictly to non-decomposed discrete exterior boards so
    // valid compound-decomposed butt joints (e.g. raised bottom deck behind front plinth/door
    // or outer wall corners) are always resolved cleanly to 0 overlap.
    if (!mover.wasDecomposed) {
      const nonTrimAxes = AXES.filter((a) => a !== axis)
      for (let i = 0; i < nonTrimAxes.length; i++) {
        const otherAxis = nonTrimAxes[i]
        const coversExposedFace =
          blocker.min[otherAxis] <= mover.min[otherAxis] + 2.0 &&
          blocker.max[otherAxis] >= mover.max[otherAxis] - 2.0
        if (!coversExposedFace) {
          return null
        }
      }
    }

    const maxAllowedTrim = Math.max(45, blocker.size[axis] * 2.2)
    const minAllowedRemaining = Math.max(
      MIN_SHEET_WIDTH_MM,
      mover.origSize[axis] * 0.5
    )

    const candidates = []

    // Option 1: Trim mover's min end up to blocker.max[axis]
    if (mover.max[axis] > blocker.max[axis] + 1.0 && mover.min[axis] < blocker.max[axis]) {
      const amount = blocker.max[axis] - mover.min[axis]
      const remaining = mover.max[axis] - blocker.max[axis]
      if (
        amount > OVERLAP_EPS &&
        amount <= maxAllowedTrim &&
        remaining >= minAllowedRemaining
      ) {
        candidates.push({
          axis,
          side: 'min',
          newEdge: blocker.max[axis],
          amount,
        })
      }
    }

    // Option 2: Trim mover's max end down to blocker.min[axis]
    if (mover.min[axis] < blocker.min[axis] - 1.0 && mover.max[axis] > blocker.min[axis]) {
      const amount = mover.max[axis] - blocker.min[axis]
      const remaining = blocker.min[axis] - mover.min[axis]
      if (
        amount > OVERLAP_EPS &&
        amount <= maxAllowedTrim &&
        remaining >= minAllowedRemaining
      ) {
        candidates.push({
          axis,
          side: 'max',
          newEdge: blocker.min[axis],
          amount,
        })
      }
    }

    if (candidates.length === 0) return null
    candidates.sort((a, b) => a.amount - b.amount)
    return candidates[0]
  }

  // Apply an axis trim directly to the mesh's BufferGeometry + world position
  const applyTrimToRecord = (rec, trim) => {
    const { axis, side, newEdge, amount } = trim
    const oldMin = rec.min[axis]
    const oldMax = rec.max[axis]
    const newMin = side === 'min' ? newEdge : oldMin
    const newMax = side === 'max' ? newEdge : oldMax
    const newSize = newMax - newMin
    if (newSize < MIN_SHEET_WIDTH_MM) return false

    const mesh = rec.mesh
    if (!rec.geometryCloned && mesh.geometry) {
      mesh.geometry = mesh.geometry.clone()
      rec.geometryCloned = true
    }

    const geo = mesh.geometry
    const posAttr = geo?.attributes?.position
    if (!posAttr) return false

    geo.computeBoundingBox()
    const bb = geo.boundingBox
    if (!bb) return false

    const localMin = bb.min[axis]
    const localMax = bb.max[axis]
    const localSpan = localMax - localMin
    if (localSpan < 1e-3) return false

    const newWorldCenter = (newMin + newMax) * 0.5
    const getCoord = axis === 'x' ? 'getX' : axis === 'y' ? 'getY' : 'getZ'
    const setCoord = axis === 'x' ? 'setX' : axis === 'y' ? 'setY' : 'setZ'

    for (let i = 0; i < posAttr.count; i++) {
      const oldVal = posAttr[getCoord](i)
      const u = (oldVal - localMin) / localSpan
      posAttr[setCoord](i, (u - 0.5) * newSize)
    }

    posAttr.needsUpdate = true
    mesh.position[axis] = newWorldCenter
    geo.computeBoundingBox()
    geo.computeBoundingSphere()
    geo.computeVertexNormals()
    mesh.updateWorldMatrix(true, false)

    rec.min[axis] = newMin
    rec.max[axis] = newMax
    rec.size[axis] = newSize
    const spanAxes = AXES.filter((a) => a !== rec.thinAxis)
    rec.area = rec.size[spanAxes[0]] * rec.size[spanAxes[1]]
    rec.totalTrimMm += amount

    mesh.userData = {
      ...mesh.userData,
      localDimensionsMm: {
        dx: rec.size.x,
        dy: rec.size.y,
        dz: rec.size.z,
      },
    }
    return true
  }

  // Evaluate a pair of panels and resolve if they intersect
  const tryResolvePair = (recA, recB, allowExactTies) => {
    if (recA.isRotatedOrNonStructural || recB.isRotatedOrNonStructural) {
      return false
    }

    const ovX = Math.min(recA.max.x, recB.max.x) - Math.max(recA.min.x, recB.min.x)
    const ovY = Math.min(recA.max.y, recB.max.y) - Math.max(recA.min.y, recB.min.y)
    const ovZ = Math.min(recA.max.z, recB.max.z) - Math.max(recA.min.z, recB.min.z)

    if (ovX <= OVERLAP_EPS || ovY <= OVERLAP_EPS || ovZ <= OVERLAP_EPS) {
      return false
    }

    if (recA.subBoxes && recB.subBoxes) {
      return false
    }
    if (recA.subBoxes) {
      for (let s = 0; s < recA.subBoxes.length; s++) {
        const sb = recA.subBoxes[s]
        if (
          tryResolvePair(
            { ...recA, min: sb.min, max: sb.max, size: sb.size, subBoxes: null },
            recB,
            allowExactTies
          )
        ) {
          return true
        }
      }
      return false
    }
    if (recB.subBoxes) {
      for (let s = 0; s < recB.subBoxes.length; s++) {
        const sb = recB.subBoxes[s]
        if (
          tryResolvePair(
            recA,
            { ...recB, min: sb.min, max: sb.max, size: sb.size, subBoxes: null },
            allowExactTies
          )
        ) {
          return true
        }
      }
      return false
    }

    const overlaps = { x: ovX, y: ovY, z: ovZ }

    // Case 1: Perpendicular panels (`tA !== tB`)
    if (recA.thinAxis !== recB.thinAxis) {
      const sharedAxis = AXES.find(
        (a) => a !== recA.thinAxis && a !== recB.thinAxis
      )
      if (overlaps[sharedAxis] < MIN_SHARED_SPAN_OVERLAP) {
        return false
      }

      const trimA = computeEndTrimOption(recA, recB, recB.thinAxis)
      const trimB = computeEndTrimOption(recB, recA, recA.thinAxis)
      if (!trimA && !trimB) return false

      // Unambiguous: only one panel can be end-trimmed
      if (trimA && !trimB) return applyTrimToRecord(recA, trimA)
      if (trimB && !trimA) return applyTrimToRecord(recB, trimB)

      // Check if both panels intrude across essentially the full thickness of the mating board
      // (a flush board-thickness joint, e.g. 20.4 mm side vs 25.4 mm bottom cap, or 16 mm deck vs 20 mm plinth).
      // Treat all such full-thickness corner joints as priority ties so local cabinet hierarchy
      // (Full-Width Caps 3 > Side Gables 2 > Between-Gables Caps 1.5 > Back/Front 1 > Raised Deck 0.5 > Interior 0)
      // always determines the cleanly trimmed panel.
      const ratioA = trimA.amount / Math.max(1, recB.size[recB.thinAxis])
      const ratioB = trimB.amount / Math.max(1, recA.size[recA.thinAxis])
      const isFullThicknessJoint = ratioA >= 0.75 && ratioB >= 0.75

      if (!isFullThicknessJoint) {
        // Genuine partial intrusion — the panel with the smaller intrusion adjusts
        const diff = trimA.amount - trimB.amount
        if (diff < -0.5) return applyTrimToRecord(recA, trimA)
        if (diff > 0.5) return applyTrimToRecord(recB, trimB)
      }

      // Full-thickness flush joint / tie: wait for tie-break pass
      if (!allowExactTies) return false

      if (recA.priority !== recB.priority) {
        return recA.priority < recB.priority
          ? applyTrimToRecord(recA, trimA)
          : applyTrimToRecord(recB, trimB)
      }
      return recA.area <= recB.area
        ? applyTrimToRecord(recA, trimA)
        : applyTrimToRecord(recB, trimB)
    }

    // Case 2: Parallel panels (`tA === tB`) overlapping slightly along a span edge
    const spanAxes = AXES.filter((a) => a !== recA.thinAxis)
    const [uAxis, vAxis] = spanAxes
    const overlapArea = overlaps[uAxis] * overlaps[vAxis]
    const minArea = Math.max(1, Math.min(recA.area, recB.area))
    // Never trim nested/co-located duplicate faces (> 65% area overlap)
    if (overlapArea / minArea > 0.65) return false

    // Pick the span axis with the smaller overlap as the trim direction
    const trimAxis = overlaps[uAxis] <= overlaps[vAxis] ? uAxis : vAxis
    const otherSpanAxis = trimAxis === uAxis ? vAxis : uAxis
    if (overlaps[otherSpanAxis] < MIN_SHARED_SPAN_OVERLAP) return false

    const trimA = computeEndTrimOption(recA, recB, trimAxis)
    const trimB = computeEndTrimOption(recB, recA, trimAxis)
    if (!trimA && !trimB) return false
    if (trimA && !trimB) return applyTrimToRecord(recA, trimA)
    if (trimB && !trimA) return applyTrimToRecord(recB, trimB)

    const diff = trimA.amount - trimB.amount
    if (diff < -0.5) return applyTrimToRecord(recA, trimA)
    if (diff > 0.5) return applyTrimToRecord(recB, trimB)
    if (!allowExactTies) return false

    if (recA.priority !== recB.priority) {
      return recA.priority < recB.priority
        ? applyTrimToRecord(recA, trimA)
        : applyTrimToRecord(recB, trimB)
    }
    return recA.area <= recB.area
      ? applyTrimToRecord(recA, trimA)
      : applyTrimToRecord(recB, trimB)
  }

  // Run up to 5 iterations: resolve unambiguous smaller-intrusion overlaps first, then corner ties,
  // exiting early once multi-panel corners converge to 0 overlapping pairs.
  for (let pass = 0; pass < 5; pass++) {
    let anyChanged = false
    for (const allowExactTies of [false, true]) {
      for (let i = 0; i < records.length; i++) {
        for (let j = i + 1; j < records.length; j++) {
          if (tryResolvePair(records[i], records[j], allowExactTies)) {
            anyChanged = true
          }
        }
      }
    }
    if (!anyChanged) break
  }

  // Stamp adjustment metadata only for non-routine trims (routine compound-shell butt-joint
  // separations restore real SketchUp board dimensions without noisy AUTO-ADJ badges).
  const routineCompoundButtLimit = MAX_COMPOUND_BOARD_THICKNESS_MM * 2 + 2.0
  let adjustedCount = 0
  records.forEach((rec) => {
    if (rec.totalTrimMm >= OVERLAP_EPS) {
      adjustedCount += 1
      const isRoutineCompoundButtSeparation =
        rec.wasDecomposed && rec.totalTrimMm <= routineCompoundButtLimit
      if (isRoutineCompoundButtSeparation) {
        return
      }
      const sortedFinal = [rec.size.x, rec.size.y, rec.size.z]
        .map((v) => Math.max(2, Math.round(v)))
        .sort((a, b) => b - a)
      const orig = rec.origDims
      const trimRounded = Math.round(rec.totalTrimMm)
      const note = `Auto-adjusted to clear panel overlap: ${orig.l} × ${orig.w} × ${orig.h} mm → ${sortedFinal[0]} × ${sortedFinal[1]} × ${sortedFinal[2]} mm (-${trimRounded} mm)`

      rec.mesh.userData = {
        ...rec.mesh.userData,
        autoAdjusted: true,
        originalDimsMm: orig,
        adjustedDimsMm: {
          l: sortedFinal[0],
          w: sortedFinal[1],
          h: sortedFinal[2],
        },
        totalTrimMm: trimRounded,
        adjustmentNote: note,
      }
    }
  })

  return { adjustedCount }
}

/**
 * Performs automatic panel role classification for all structural sheet panels
 * and configures ornament / non-sheet component naming & explosion kinematics.
 */
export function classifyCabinetPanels(loadedModel, options = {}) {
  if (!loadedModel) {
    return { assemblyBox: new THREE.Box3(), panels: [], hardware: [] }
  }

  const preserveExplicitName = Boolean(options.preserveExplicitName)
  loadedModel.updateMatrixWorld(true)

  const structuralBox = new THREE.Box3()
  const sheetMeshes = []
  const hwMeshes = []

  loadedModel.traverse((child) => {
    if (!child.isMesh || !child.geometry) return
    child.updateWorldMatrix(true, false)
    if (child.userData?.isHardware) {
      hwMeshes.push(child)
    } else {
      sheetMeshes.push(child)
      structuralBox.union(new THREE.Box3().setFromObject(child))
    }
  })

  const assemblyBox = structuralBox.isEmpty()
    ? new THREE.Box3().setFromObject(loadedModel)
    : structuralBox
  const assemblyCenter = assemblyBox.getCenter(new THREE.Vector3())
  const assemblySize = assemblyBox.getSize(new THREE.Vector3())
  const assemblyHeight = assemblySize.y

  const maxAssemblyDim = Math.max(assemblySize.x, assemblySize.y, assemblySize.z, 1)
  const scaleFactor = maxAssemblyDim < 10 ? 1000 : maxAssemblyDim < 100 ? 25.4 : 1
  const tolerance = (options.tolerance ?? 10) / scaleFactor

  const panelRecords = []
  const shelfRecords = []
  const dividerRecords = []

  // Pre-compute world bounding boxes for all sheet meshes so Z-facing front/back
  // and X-facing cubby divider vs drawer checks can use local carcass context (crucial for L-shaped units).
  const sheetBoxes = sheetMeshes.map((m) => new THREE.Box3().setFromObject(m))

  let panelIdx = 0
  sheetMeshes.forEach((child, sIdx) => {
    const panelBox = sheetBoxes[sIdx]
    const panelCenter = panelBox.getCenter(new THREE.Vector3())

    const worldDx = panelBox.max.x - panelBox.min.x
    const worldDy = panelBox.max.y - panelBox.min.y
    const worldDz = panelBox.max.z - panelBox.min.z

    const localDims = child.userData?.localDimensionsMm
    const dx = localDims?.dx > 0 ? localDims.dx : worldDx
    const dy = localDims?.dy > 0 ? localDims.dy : worldDy
    const dz = localDims?.dz > 0 ? localDims.dz : worldDz

    let role = 'Shelf'
    let axisType = 'horizontal' // 'horizontal' | 'vertical' | 'facing'

    // 0. Explicit Glass Panel / Insert or Door group override
    if (child.userData?.isGlass) {
      axisType = 'facing'
      role = 'Glass Panel / Insert'
    } else if (child.userData?.isDoor) {
      axisType = 'facing'
      role = 'Front Face / Door'
    }
    // 1. Horizontal panel (Y is thin axis)
    else if (worldDy <= worldDx && worldDy <= worldDz) {
      axisType = 'horizontal'
      const minPlanarW = Math.min(worldDx, worldDz)
      const isNarrowStretcher = minPlanarW <= 150 / scaleFactor

      if (isNarrowStretcher) {
        role =
          panelCenter.y >= assemblyCenter.y ? 'Top Stretcher' : 'Cabinet Rail'
      } else if (panelBox.max.y >= assemblyBox.max.y - tolerance) {
        role = 'Top Panel'
      } else if (
        panelBox.min.y <=
        assemblyBox.min.y + Math.max(tolerance, assemblyHeight * 0.14)
      ) {
        role = 'Bottom Panel'
      } else {
        role = 'Shelf'
      }
    }
    // 2. Vertical side panel / divider (X is thin axis)
    else if (worldDx <= worldDy && worldDx <= worldDz) {
      axisType = 'vertical'
      // Stepped / L-height cabinets have outer side walls shorter than 55% of full height (> 260 mm)
      const isOuterSideHeight =
        worldDy >= assemblyHeight * 0.55 || worldDy > 260 / scaleFactor
      if (panelBox.min.x <= assemblyBox.min.x + tolerance && isOuterSideHeight) {
        role = 'Left Side Panel'
      } else if (
        panelBox.max.x >= assemblyBox.max.x - tolerance &&
        isOuterSideHeight
      ) {
        role = 'Right Side Panel'
      } else if (worldDy <= 260 / scaleFactor) {
        // Distinguish full-depth interior cubby dividers (e.g., 101 mm tall cubby partition spanning 100% cabinet depth)
        // from drawer box sides (which sit inside a shallow/short drawer module or don't span full carcass depth)
        const spansFullCabinetDepth = worldDz >= assemblySize.z * 0.92
        const isInteriorX =
          panelBox.min.x > assemblyBox.min.x + tolerance * 2 &&
          panelBox.max.x < assemblyBox.max.x - tolerance * 2
        if (spansFullCabinetDepth && isInteriorX) {
          role = 'Vertical Divider'
        } else {
          role = 'Drawer Panel'
        }
      } else {
        role = 'Vertical Divider'
      }
    }
    // 3. Facing panel (Z is thin axis)
    else {
      axisType = 'facing'
      // Determine local Z carcass bounds from other structural panels overlapping this panel in X and Y
      let localMinZ = Infinity
      let localMaxZ = -Infinity
      for (let j = 0; j < sheetBoxes.length; j++) {
        if (j === sIdx) continue
        const ob = sheetBoxes[j]
        const oDx = ob.max.x - ob.min.x
        const oDy = ob.max.y - ob.min.y
        const oDz = ob.max.z - ob.min.z
        // Only consider depth-spanning panels (horizontal shelves/tops or vertical sides/dividers)
        if (oDz <= oDx && oDz <= oDy) continue
        const ovX = Math.min(panelBox.max.x, ob.max.x) - Math.max(panelBox.min.x, ob.min.x)
        const ovY = Math.min(panelBox.max.y, ob.max.y) - Math.max(panelBox.min.y, ob.min.y)
        if (ovX > 25 && ovY > -200) {
          if (ob.min.z < localMinZ) localMinZ = ob.min.z
          if (ob.max.z > localMaxZ) localMaxZ = ob.max.z
        }
      }
      const hasLocalCarcass =
        Number.isFinite(localMinZ) &&
        Number.isFinite(localMaxZ) &&
        localMaxZ - localMinZ > 50
      const refMinZ = hasLocalCarcass ? localMinZ : assemblyBox.min.z
      const refMaxZ = hasLocalCarcass ? localMaxZ : assemblyBox.max.z
      const refCenterZ = (refMinZ + refMaxZ) * 0.5

      if (panelBox.min.z <= refMinZ + tolerance) {
        role = 'Back Panel'
      } else if (panelBox.max.z >= refMaxZ - Math.max(tolerance, 30 / scaleFactor)) {
        if (
          worldDy <= 140 / scaleFactor &&
          panelBox.min.y <= assemblyBox.min.y + Math.max(tolerance, 30 / scaleFactor)
        ) {
          role = 'Cabinet Rail'
        } else {
          role = worldDy <= 280 / scaleFactor ? 'Drawer Panel' : 'Front Face / Door'
        }
      } else {
        role =
          panelCenter.z < refCenterZ
            ? 'Back Panel'
            : worldDy <= 280 / scaleFactor
            ? 'Drawer Panel'
            : 'Front Face / Door'
      }
    }

    const dir = panelCenter.clone().sub(assemblyCenter)
    const explodeDir = new THREE.Vector3()

    if (axisType === 'horizontal') {
      if (role === 'Top Panel') {
        explodeDir.set(0, 1, 0)
      } else if (role === 'Top Stretcher') {
        explodeDir.set(0, 0.85, dir.z >= 0 ? 0.35 : -0.35)
      } else if (role === 'Cabinet Rail') {
        explodeDir.set(0, -0.85, dir.z >= 0 ? 0.35 : -0.35)
      } else if (role === 'Bottom Panel') {
        explodeDir.set(0, -1, 0)
      } else {
        explodeDir.set(0, dir.y >= 0 ? 0.45 : -0.45, 0)
      }
    } else if (axisType === 'vertical') {
      if (role === 'Left Side Panel') {
        explodeDir.set(-1, 0, 0)
      } else if (role === 'Right Side Panel') {
        explodeDir.set(1, 0, 0)
      } else {
        explodeDir.set(Math.abs(dir.x) > 25 ? (dir.x > 0 ? 0.5 : -0.5) : 0, 0.45, 0)
      }
    } else {
      if (role === 'Back Panel') {
        explodeDir.set(0, 0, -1)
      } else if (role === 'Glass Panel / Insert') {
        explodeDir.set(0, 0, 1.45)
      } else if (
        role === 'Front Face / Door' ||
        role === 'Drawer Panel' ||
        role === 'Cabinet Rail'
      ) {
        explodeDir.set(0, 0, 1)
      } else {
        explodeDir.set(0, 0, dir.z >= 0 ? 1 : -1)
      }
    }

    const record = {
      mesh: child,
      panelIndex: panelIdx,
      panelBox,
      panelCenter,
      dx,
      dy,
      dz,
      role,
      axisType,
      isGlass: Boolean(child.userData?.isGlass),
      isDoor: Boolean(child.userData?.isDoor),
      detectedMaterial: child.userData?.detectedMaterial || null,
      isOrnament: false,
      autoAdjusted: Boolean(child.userData?.autoAdjusted),
      adjustmentNote: child.userData?.adjustmentNote || '',
      originalDimsMm: child.userData?.originalDimsMm || null,
      totalTrimMm: child.userData?.totalTrimMm || 0,
      subPanels: child.userData?.subPanels || null,
      explodeDir,
    }

    panelRecords.push(record)
    if (role === 'Shelf') {
      shelfRecords.push(record)
    } else if (role === 'Vertical Divider') {
      dividerRecords.push(record)
    }
    panelIdx += 1
  })

  // Sort shelves by ascending `panelCenter.y` to label sequentially: "Shelf #1", "Shelf #2", ...
  shelfRecords.sort((a, b) => a.panelCenter.y - b.panelCenter.y)
  shelfRecords.forEach((shelfRec, idx) => {
    shelfRec.role = shelfRecords.length === 1 ? 'Shelf #1' : `Shelf #${idx + 1}`
    if (shelfRecords.length > 1) {
      const frac = idx / (shelfRecords.length - 1) - 0.5 // -0.5 .. +0.5
      shelfRec.explodeDir.set(0, frac * 0.9, 0.35)
    }
  })

  // Sort vertical dividers by ascending `panelCenter.x`
  dividerRecords.sort((a, b) => a.panelCenter.x - b.panelCenter.x)
  if (dividerRecords.length === 1) {
    dividerRecords[0].role = 'Vertical Divider'
  } else if (dividerRecords.length === 2) {
    dividerRecords[0].role = 'Divider L'
    dividerRecords[0].explodeDir.set(-0.55, 0, 0)
    dividerRecords[1].role = 'Divider R'
    dividerRecords[1].explodeDir.set(0.55, 0, 0)
  } else if (dividerRecords.length > 2) {
    dividerRecords.forEach((divRec, idx) => {
      if (idx === 0) {
        divRec.role = 'Divider L'
        divRec.explodeDir.set(-0.55, 0, 0)
      } else if (idx === dividerRecords.length - 1) {
        divRec.role = 'Divider R'
        divRec.explodeDir.set(0.55, 0, 0)
      } else {
        divRec.role = `Divider #${idx + 1}`
      }
    })
  }

  // Finalize mesh metadata on every structural panel
  panelRecords.forEach((rec) => {
    const { mesh, panelIndex, role, explodeDir, dx, dy, dz } = rec
    const existingCustomName = mesh.userData?.partName || mesh.name || ''
    const finalName =
      preserveExplicitName &&
      existingCustomName &&
      !isAmbiguousCadName(existingCustomName)
        ? existingCustomName
        : role

    rec.role = finalName
    mesh.name = finalName
    mesh.userData = {
      ...mesh.userData,
      isHardware: false,
      isOrnament: false,
      meshUuid: mesh.userData?.meshUuid || mesh.uuid,
      panelRole: finalName,
      partName: finalName,
      category:
        finalName.toLowerCase().includes('stretcher')
          ? 'stretcher'
          : finalName.toLowerCase().includes('rail')
          ? 'rail'
          : mesh.userData?.category || finalName.toLowerCase(),
      panelIndex,
      partIndex: panelIndex,
      basePosition: mesh.position.clone(),
      explodeDir: explodeDir.clone(),
      dimensionsMm: { dx, dy, dz },
    }
  })

  // Configure ornament & custom non-sheet meshes dynamically (no hardcoded "Cabinet Foot / Leg")
  const fullModelBox = new THREE.Box3().setFromObject(loadedModel)
  const hardwareRecords = []

  hwMeshes.forEach((hwMesh, hwIdx) => {
    const hwBox = new THREE.Box3().setFromObject(hwMesh)
    const hwCenter = hwBox.getCenter(new THREE.Vector3())
    const localDims = hwMesh.userData?.localDimensionsMm
    const obb = computeTightOBBDimensions(hwMesh.geometry, localDims)

    // Filter out any residual < 2mm zero-thickness cap
    if (obb.h < MIN_VALID_THICKNESS_MM) {
      hwMesh.parent?.remove(hwMesh)
      hwMesh.geometry?.dispose()
      return
    }

    const sortedDims = [obb.l, obb.w, obb.h].map((v) => Math.max(2, Math.round(v)))
    const isGenuineOrnament = Boolean(hwMesh.userData?.isOrnament)
    const rawName = hwMesh.userData?.rawOriginalName || hwMesh.name || ''

    const dynamicRoleName = classifyOrnamentOrCustomPartName(
      sortedDims,
      hwBox,
      fullModelBox,
      rawName
    )

    const dir = hwCenter.clone().sub(assemblyCenter)
    const explodeDir =
      dynamicRoleName === 'Cabinet Foot / Leg'
        ? new THREE.Vector3(
            dir.x >= 0 ? 0.38 : -0.38,
            -0.95,
            dir.z >= 0 ? 0.38 : -0.38
          )
        : dir.lengthSq() > 1
        ? dir.normalize().multiplyScalar(0.6)
        : new THREE.Vector3(0, 0.5, 0.5)

    hwMesh.name = dynamicRoleName
    hwMesh.userData = {
      ...hwMesh.userData,
      isHardware: false,
      isOrnament: isGenuineOrnament,
      category: isGenuineOrnament ? 'ornament' : dynamicRoleName.toLowerCase(),
      meshUuid: hwMesh.uuid,
      panelRole: dynamicRoleName,
      partName: dynamicRoleName,
      hardwareIndex: hwIdx,
      basePosition: hwMesh.position.clone(),
      explodeDir,
      dimensionsMm: { dx: obb.dx, dy: obb.dy, dz: obb.dz },
    }

    hardwareRecords.push({
      mesh: hwMesh,
      hardwareIndex: hwIdx,
      box: hwBox,
      center: hwCenter,
      dx: sortedDims[0],
      dy: sortedDims[1],
      dz: sortedDims[2],
      role: dynamicRoleName,
      isOrnament: isGenuineOrnament,
      explodeDir,
    })
  })

  return {
    assemblyBox,
    assemblyCenter,
    assemblySize,
    panels: panelRecords,
    hardware: hardwareRecords,
  }
}
