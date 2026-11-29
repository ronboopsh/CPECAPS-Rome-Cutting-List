"""
==============================================================================
CAD PARSER & GEOMETRY SANITIZER (`backend/cad_parser.py`)
Owner: Benjamin Torres
Rome Cabinets - Automated Cutting List & Shop-Floor Coordinator
==============================================================================
Extracts axis-aligned bounding boxes (Length, Width, Thickness) from
intermediate 3D CAD exports (.dae Collada, .obj Wavefront, .csv Schedules)
and enforces the Pre-Check Geometry Sanitizer (halts on zero-thickness,
negative volume, or non-manifold mesh topology).
"""

from __future__ import annotations
from typing import Any, Dict, List, Tuple
import math
import uuid


def _signed_area_2d(ring: List[Dict[str, Any]]) -> float:
    area = 0.0
    n = len(ring)
    for i in range(n):
        a = ring[i]
        b = ring[(i + 1) % n]
        area += a["u"] * b["v"] - b["u"] * a["v"]
    return area * 0.5


def _point_in_polygon_2d(px: float, py: float, ring: List[Dict[str, Any]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]["u"], ring[i]["v"]
        xj, yj = ring[j]["u"], ring[j]["v"]
        if (yi > py) != (yj > py):
            x_int = (xj - xi) * (py - yi) / (yj - yi + 1e-18) + xi
            if px < x_int:
                inside = not inside
        j = i
    return inside


def _clean_polygon_ring(raw_ring: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    ring: List[Dict[str, Any]] = []
    for item in raw_ring:
        if not ring or ring[-1]["pos_key"] != item["pos_key"]:
            ring.append(item)
    while len(ring) > 1 and ring[-1]["pos_key"] == ring[0]["pos_key"]:
        ring.pop()

    changed = True
    while changed and len(ring) >= 3:
        changed = False
        n = len(ring)
        for i in range(n):
            prev_idx = (i - 1) % n
            next_idx = (i + 1) % n
            if ring[prev_idx]["pos_key"] == ring[next_idx]["pos_key"] and prev_idx != next_idx:
                ring = [ring[k] for k in range(n) if k != i and k != next_idx]
                changed = True
                break
        while len(ring) > 1 and ring[-1]["pos_key"] == ring[0]["pos_key"]:
            ring.pop()
    return ring


def _split_keyhole_loops(raw_ring: List[Dict[str, Any]], depth: int = 0) -> List[List[Dict[str, Any]]]:
    ring = _clean_polygon_ring(raw_ring)
    if len(ring) < 3 or depth > 24:
        return [ring] if len(ring) >= 3 else []

    best_i = -1
    best_j = -1
    best_len = 10**9
    seen: Dict[str, int] = {}
    n = len(ring)
    for idx, item in enumerate(ring):
        key = item["pos_key"]
        if key in seen:
            prev_idx = seen[key]
            d_len = idx - prev_idx
            min_len = min(d_len, n - d_len)
            if min_len < best_len:
                best_len = min_len
                best_i = prev_idx
                best_j = idx
        seen[key] = idx

    if best_i < 0:
        return [ring]

    loop_a = ring[best_i:best_j]
    loop_b = ring[:best_i] + ring[best_j:]
    return _split_keyhole_loops(loop_a, depth + 1) + _split_keyhole_loops(loop_b, depth + 1)


def _point_in_tri_2d(
    px: float, py: float,
    ax: float, ay: float,
    bx: float, by: float,
    cx: float, cy: float,
) -> bool:
    c1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
    c2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
    c3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
    return c1 >= -1e-9 and c2 >= -1e-9 and c3 >= -1e-9


def _segments_intersect_proper(
    ax: float, ay: float, bx: float, by: float,
    cx: float, cy: float, dx: float, dy: float,
) -> bool:
    def orient(px: float, py: float, qx: float, qy: float, rx: float, ry: float) -> float:
        return (qx - px) * (ry - py) - (qy - py) * (rx - px)

    o1 = orient(ax, ay, bx, by, cx, cy)
    o2 = orient(ax, ay, bx, by, dx, dy)
    o3 = orient(cx, cy, dx, dy, ax, ay)
    o4 = orient(cx, cy, dx, dy, bx, by)
    return (o1 > 1e-10 and o2 < -1e-10 or o1 < -1e-10 and o2 > 1e-10) and (
        o3 > 1e-10 and o4 < -1e-10 or o3 < -1e-10 and o4 > 1e-10
    )


def _merge_holes_into_contour_2d(
    contour: List[Dict[str, Any]], holes: List[List[Dict[str, Any]]]
) -> List[Dict[str, Any]]:
    """
    Merges clockwise hole loops into a counter-clockwise outer contour via
    mutually-visible bridge edges so standard 2D ear-clipping triangulates
    polygons with cutouts without inverted diagonals.
    """
    poly = list(contour)
    if not holes:
        return poly

    # Process holes ordered by rightmost vertex (max u) descending
    ordered_holes = sorted(
        holes, key=lambda h: max(pt["u"] for pt in h), reverse=True
    )

    for hole in ordered_holes:
        if len(hole) < 3:
            continue
        # Rightmost vertex of the hole
        h_idx = max(range(len(hole)), key=lambda i: (hole[i]["u"], hole[i]["v"]))
        m = hole[h_idx]
        n = len(poly)

        # Find closest visible outer polygon vertex (preferring u >= m.u)
        candidates = sorted(
            range(n),
            key=lambda i: (
                0 if poly[i]["u"] >= m["u"] - 1e-9 else 1,
                (poly[i]["u"] - m["u"]) ** 2 + (poly[i]["v"] - m["v"]) ** 2,
            ),
        )
        bridge_idx = candidates[0]
        for cand in candidates:
            target = poly[cand]
            blocked = False
            for e in range(n):
                e_next = (e + 1) % n
                if e == cand or e_next == cand:
                    continue
                if _segments_intersect_proper(
                    m["u"], m["v"], target["u"], target["v"],
                    poly[e]["u"], poly[e]["v"], poly[e_next]["u"], poly[e_next]["v"],
                ):
                    blocked = True
                    break
            if not blocked:
                bridge_idx = cand
                break

        rotated_hole = hole[h_idx:] + hole[:h_idx]
        poly = (
            poly[: bridge_idx + 1]
            + rotated_hole
            + [hole[h_idx], poly[bridge_idx]]
            + poly[bridge_idx + 1 :]
        )

    return poly


def _ear_clip_2d(poly: List[Dict[str, Any]]) -> List[Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]]:
    """2D ear-clipping triangulation for CCW simple/bridged polygons."""
    work = list(poly)
    tris: List[Tuple[Dict[str, Any], Dict[str, Any], Dict[str, Any]]] = []
    guard = len(work) * len(work) + 16
    steps = 0

    while len(work) > 3 and steps < guard:
        steps += 1
        n = len(work)
        ear_found = False

        for i in range(n):
            a = work[(i - 1) % n]
            b = work[i]
            c = work[(i + 1) % n]
            cross = (b["u"] - a["u"]) * (c["v"] - a["v"]) - (b["v"] - a["v"]) * (c["u"] - a["u"])
            if cross <= 1e-10:
                continue

            contains_pt = False
            for j in range(n):
                if j == (i - 1) % n or j == i or j == (i + 1) % n:
                    continue
                p = work[j]
                if (
                    p["pos_key"] == a["pos_key"]
                    or p["pos_key"] == b["pos_key"]
                    or p["pos_key"] == c["pos_key"]
                ):
                    continue
                if _point_in_tri_2d(
                    p["u"], p["v"], a["u"], a["v"], b["u"], b["v"], c["u"], c["v"]
                ):
                    contains_pt = True
                    break

            if not contains_pt:
                tris.append((a, b, c))
                work.pop(i)
                ear_found = True
                break

        if not ear_found:
            # Relax collinear/sliver ear to avoid stalling on degenerate bridges
            for i in range(n):
                a = work[(i - 1) % n]
                b = work[i]
                c = work[(i + 1) % n]
                cross = (b["u"] - a["u"]) * (c["v"] - a["v"]) - (b["v"] - a["v"]) * (c["u"] - a["u"])
                if cross >= -1e-10:
                    tris.append((a, b, c))
                    work.pop(i)
                    ear_found = True
                    break
            if not ear_found:
                break

    if len(work) == 3:
        tris.append((work[0], work[1], work[2]))

    return tris


def triangulate_obj_ngons(obj_text: str) -> str:
    """
    Pre-triangulates concave N-gons (> 3 vertices) and keyhole-bridged polygons
    with holes in Wavefront `.obj` text using Newell's normal, 2D orthonormal
    projection, keyhole loop splitting, and 2D ear-clipping triangulation.
    Preserves original `v/vt/vn` face tokens and consistent Newell-normal winding.
    """
    if not obj_text:
        return obj_text

    lines = obj_text.splitlines()
    vertices: List[Tuple[float, float, float]] = []
    out_lines: List[str] = []

    for raw_line in lines:
        trimmed = raw_line.strip()
        if not trimmed or trimmed.startswith("#"):
            out_lines.append(raw_line)
            continue

        if trimmed.startswith(("v ", "v\t")):
            parts = trimmed.split()
            if len(parts) >= 4:
                try:
                    vertices.append((float(parts[1]), float(parts[2]), float(parts[3])))
                except ValueError:
                    vertices.append((0.0, 0.0, 0.0))
            out_lines.append(raw_line)
            continue

        if not trimmed.startswith(("f ", "f\t")):
            out_lines.append(raw_line)
            continue

        tokens = trimmed.split()[1:]
        if len(tokens) <= 3:
            out_lines.append(raw_line)
            continue

        face_items: List[Dict[str, Any]] = []
        valid_face = True
        for tok in tokens:
            try:
                raw_v = int(tok.split("/")[0])
            except ValueError:
                valid_face = False
                break
            if raw_v == 0:
                valid_face = False
                break
            v_idx = raw_v - 1 if raw_v > 0 else len(vertices) + raw_v
            if v_idx < 0 or v_idx >= len(vertices):
                valid_face = False
                break
            vx, vy, vz = vertices[v_idx]
            face_items.append({"token": tok, "x": vx, "y": vy, "z": vz})

        if not valid_face or len(face_items) < 3:
            out_lines.append(raw_line)
            continue

        # Newell normal across all vertices
        nx = ny = nz = 0.0
        xs = [it["x"] for it in face_items]
        ys = [it["y"] for it in face_items]
        zs = [it["z"] for it in face_items]
        poly_span = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs), 1e-4)

        n_pts = len(face_items)
        for i in range(n_pts):
            p1 = face_items[i]
            p2 = face_items[(i + 1) % n_pts]
            nx += (p1["y"] - p2["y"]) * (p1["z"] + p2["z"])
            ny += (p1["z"] - p2["z"]) * (p1["x"] + p2["x"])
            nz += (p1["x"] - p2["x"]) * (p1["y"] + p2["y"])

        n_len = math.sqrt(nx * nx + ny * ny + nz * nz)
        if n_len < 1e-10 * poly_span * poly_span:
            best_len = 0.0
            p0 = face_items[0]
            for i in range(1, n_pts - 1):
                pa = face_items[i]
                pb = face_items[i + 1]
                ax, ay, az = pa["x"] - p0["x"], pa["y"] - p0["y"], pa["z"] - p0["z"]
                bx, by, bz = pb["x"] - p0["x"], pb["y"] - p0["y"], pb["z"] - p0["z"]
                cx, cy, cz = ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx
                cl = math.sqrt(cx * cx + cy * cy + cz * cz)
                if cl > best_len:
                    best_len = cl
                    nx, ny, nz = cx, cy, cz
            n_len = best_len

        if n_len < 1e-12:
            continue

        nx /= n_len
        ny /= n_len
        nz /= n_len

        # Right-handed orthonormal basis (u_axis, v_axis) perpendicular to Newell normal
        rx, ry, rz = (1.0, 0.0, 0.0) if abs(nx) < 0.9 else (0.0, 1.0, 0.0)
        ux, uy, uz = ry * nz - rz * ny, rz * nx - rx * nz, rx * ny - ry * nx
        u_len = math.sqrt(ux * ux + uy * uy + uz * uz) or 1.0
        ux, uy, uz = ux / u_len, uy / u_len, uz / u_len
        vx_a, vy_a, vz_a = ny * uz - nz * uy, nz * ux - nx * uz, nx * uy - ny * ux

        ox, oy, oz = face_items[0]["x"], face_items[0]["y"], face_items[0]["z"]
        snap_scale = 1.0 / max(1e-6, poly_span * 1e-5)
        projected = []
        for it in face_items:
            dx, dy, dz = it["x"] - ox, it["y"] - oy, it["z"] - oz
            u = dx * ux + dy * uy + dz * uz
            v = dx * vx_a + dy * vy_a + dz * vz_a
            projected.append(
                {
                    **it,
                    "u": u,
                    "v": v,
                    "pos_key": f"{round(u * snap_scale)},{round(v * snap_scale)}",
                }
            )

        min_loop_area = 1e-9 * poly_span * poly_span
        raw_loops = _split_keyhole_loops(projected)
        valid_loops = sorted(
            [
                (lp, _signed_area_2d(lp))
                for lp in raw_loops
                if len(lp) >= 3 and abs(_signed_area_2d(lp)) > min_loop_area
            ],
            key=lambda pair: abs(pair[1]),
            reverse=True,
        )

        if not valid_loops:
            continue

        poly_sets: List[Dict[str, Any]] = []
        for lp, _area in valid_loops:
            parent_set = None
            for pset in poly_sets:
                outer_keys = pset["key_set"]
                test_pt = next((pt for pt in lp if pt["pos_key"] not in outer_keys), None)
                if test_pt is None:
                    test_pt = {
                        "u": sum(pt["u"] for pt in lp) / len(lp),
                        "v": sum(pt["v"] for pt in lp) / len(lp),
                    }
                if _point_in_polygon_2d(test_pt["u"], test_pt["v"], pset["contour"]):
                    parent_set = pset
                    break
            if parent_set is not None:
                parent_set["holes"].append(lp)
            else:
                poly_sets.append(
                    {
                        "contour": lp,
                        "key_set": {pt["pos_key"] for pt in lp},
                        "holes": [],
                    }
                )

        emitted: List[str] = []
        min_tri_double_area = 1e-10 * poly_span * poly_span
        for pset in poly_sets:
            contour = (
                list(pset["contour"])
                if _signed_area_2d(pset["contour"]) >= 0
                else list(reversed(pset["contour"]))
            )
            holes = [
                list(h) if _signed_area_2d(h) <= 0 else list(reversed(h))
                for h in pset["holes"]
            ]
            merged_poly = _merge_holes_into_contour_2d(contour, holes)
            for p_a, p_b, p_c in _ear_clip_2d(merged_poly):
                if (
                    p_a["pos_key"] == p_b["pos_key"]
                    or p_b["pos_key"] == p_c["pos_key"]
                    or p_a["pos_key"] == p_c["pos_key"]
                ):
                    continue
                e1x, e1y, e1z = p_b["x"] - p_a["x"], p_b["y"] - p_a["y"], p_b["z"] - p_a["z"]
                e2x, e2y, e2z = p_c["x"] - p_a["x"], p_c["y"] - p_a["y"], p_c["z"] - p_a["z"]
                cx = e1y * e2z - e1z * e2y
                cy = e1z * e2x - e1x * e2z
                cz = e1x * e2y - e1y * e2x
                double_area = math.sqrt(cx * cx + cy * cy + cz * cz)
                if double_area < min_tri_double_area:
                    continue
                if cx * nx + cy * ny + cz * nz < 0.0:
                    emitted.append(f"f {p_a['token']} {p_c['token']} {p_b['token']}")
                else:
                    emitted.append(f"f {p_a['token']} {p_b['token']} {p_c['token']}")

        if emitted:
            out_lines.extend(emitted)
        else:
            out_lines.append(raw_line)

    return "\n".join(out_lines)


def sanitize_and_extract_part(
    raw_comp: Dict[str, Any], index: int = 1, project_id: str = "Job #1"
) -> Dict[str, Any]:
    """
    Validates a single CAD component's bounding-box geometry and returns a
    canonical Part Entity Schema dictionary. Raises ValueError if geometry is
    non-manifold or has non-positive dimensions.
    """
    l_val = float(raw_comp.get("l", raw_comp.get("length", 0.0)))
    w_val = float(raw_comp.get("w", raw_comp.get("width", 0.0)))
    h_val = float(raw_comp.get("h", raw_comp.get("thickness", 0.0)))

    if l_val <= 0.0 or w_val <= 0.0 or h_val <= 0.0:
        raise ValueError(
            f"Pre-check geometry sanitizer halted parsing: component #{index} "
            f"has invalid/non-positive dimensions ({l_val} x {w_val} x {h_val})."
        )

    if raw_comp.get("corrupted_normals") or raw_comp.get("non_manifold"):
        raise ValueError(
            f"Pre-check geometry sanitizer halted parsing: component #{index} "
            f"contains non-manifold mesh topology."
        )

    # Sort bounding box dimensions so Length >= Width >= Thickness
    dims = sorted([l_val, w_val, h_val], reverse=True)
    part_name = str(raw_comp.get("part", raw_comp.get("part_name", f"Panel_{index}")))
    qty = int(raw_comp.get("qty", raw_comp.get("quantity", 1)))
    material = str(raw_comp.get("material", "18mm Marine Plywood"))
    corner = str(raw_comp.get("corner", raw_comp.get("corner_cut", "None")))

    return {
        "id": str(raw_comp.get("id", f"part-{uuid.uuid4().hex[:8]}")),
        "num": f"#{index}",
        "project_id": str(raw_comp.get("project_id", project_id)),
        "part": part_name,
        "part_name": part_name,
        "qty": qty,
        "quantity": qty,
        "l": round(dims[0], 2),
        "w": round(dims[1], 2),
        "h": round(dims[2], 2),
        "length": round(dims[0], 2),
        "width": round(dims[1], 2),
        "thickness": round(dims[2], 2),
        "material": material,
        "corner": corner,
        "corner_cut": corner,
        "source": "CAD",
        "source_jobs": list(raw_comp.get("source_jobs", [project_id])),
        "remarks": str(raw_comp.get("remarks", "Allocate to Stock Sheet #1")),
    }


def decompose_compound_cad_component(
    raw_comp: Dict[str, Any], default_thickness: float = 18.0
) -> List[Dict[str, Any]]:
    """
    Decomposes a compound 3D bounding-box component (min_dim > 25 mm) into
    discrete flat rectangular panels (Top/Bottom/Shelf, Left/Right/Divider,
    Back/Front) and suppresses redundant stacked top faces.
    """
    l_val = float(raw_comp.get("l", raw_comp.get("length", 0.0)))
    w_val = float(raw_comp.get("w", raw_comp.get("width", 0.0)))
    h_val = float(raw_comp.get("h", raw_comp.get("thickness", 0.0)))
    min_dim = min(l_val, w_val, h_val)
    if min_dim <= 25.0:
        return [raw_comp]

    dims = sorted([l_val, w_val, h_val], reverse=True)
    span_l, span_w, span_d = dims[0], dims[1], dims[2]
    is_cubby = bool(raw_comp.get("flush_beneath_top") or span_d <= 120.0)

    if is_cubby:
        # Retain only vertical dividers (side legs) for upper cubby flush beneath Top Panel
        return [
            {
                **raw_comp,
                "part": "Divider L",
                "l": span_w,
                "w": span_d,
                "h": default_thickness,
            },
            {
                **raw_comp,
                "part": "Divider R",
                "l": span_w,
                "w": span_d,
                "h": default_thickness,
            },
        ]

    return [
        {
            **raw_comp,
            "part": "Back Panel",
            "l": span_l,
            "w": span_w,
            "h": default_thickness,
        },
        {
            **raw_comp,
            "part": "Left Side Panel",
            "l": span_w,
            "w": span_d,
            "h": default_thickness,
        },
        {
            **raw_comp,
            "part": "Right Side Panel",
            "l": span_w,
            "w": span_d,
            "h": default_thickness,
        },
        {
            **raw_comp,
            "part": "Bottom Panel",
            "l": span_l,
            "w": span_d,
            "h": default_thickness,
        },
    ]


def parse_cad_payload(payload: Dict[str, Any], project_id: str = "Job #1") -> List[Dict[str, Any]]:
    """
    Parses a structured CAD payload containing a list of mesh components.
    """
    if not isinstance(payload, dict) or "components" not in payload:
        raise ValueError("Malformed CAD payload: missing 'components' root node.")

    components = payload["components"]
    if not isinstance(components, list) or len(components) == 0:
        raise ValueError("Malformed CAD payload: empty component list.")

    return [
        sanitize_and_extract_part(comp, index=idx, project_id=project_id)
        for idx, comp in enumerate(components, start=1)
    ]
