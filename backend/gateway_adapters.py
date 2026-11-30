"""
backend/gateway_adapters.py
Thin adapters between the API gateway (backend/main.py) and the partner modules.

main.py was importing four functions that do not exist
(parse_cad_file, aggregate_projects, get_inventory_stock, match_remnants), so the
API could not start (diagnostics: gateway LED RED, RC-501). The partner modules
keep their own names; these adapters translate file paths / project ids into
what those modules expect and return PartEntity-shaped dicts.
"""
from __future__ import annotations

import csv
import os
import re
import xml.etree.ElementTree as ET
from typing import Any, Dict, List

from backend.aggregator import DEFAULT_PROJECT_SCHEDULES, aggregate_project_schedules
from backend.cad_parser import parse_cad_payload
from backend.inventory_db import get_inventory_items, match_remnant_scrap


# ----------------------------------------------------------------- CAD ------
def _bbox(points: List[tuple]) -> tuple:
    xs, ys, zs = zip(*points)
    return (max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs))


def _components_from_csv(path: str) -> List[Dict[str, Any]]:
    unit_multipliers = {
        "mm": 1.0,
        "cm": 10.0,
        "m": 1000.0,
        "in": 25.4,
        "ft": 304.8,
    }
    aliases = {
        "id": {"id"},
        "project_id": {"project_id", "project", "job"},
        "part": {"designation", "part", "part_name", "part name", "description", "name", "item"},
        "qty": {"quantity", "qty", "count", "pcs", "pieces"},
        "l": {"length", "l", "len"},
        "w": {"width", "w", "wid"},
        "h": {"thickness", "thk", "thick", "h", "height"},
        "corner": {"edgeband", "edge band", "edge", "corner", "corner_cut", "corner cut"},
        "groove": {"groove", "groove 18-6-9"},
        "material": {"material", "mat", "board", "sheet"},
    }

    def _detect_header(cells: List[str]):
        cols: Dict[str, int] = {}
        unit_mults: Dict[str, float] = {"l": 1.0, "w": 1.0, "h": 1.0}
        for idx, raw_cell in enumerate(cells):
            if not raw_cell:
                continue
            collapsed = re.sub(r"\s+", " ", raw_cell.strip().lower())
            if not collapsed:
                continue
            unit_match = re.search(r"\s*\((mm|cm|in|m|ft)\)\s*$", collapsed, re.IGNORECASE)
            mult = unit_multipliers[unit_match.group(1).lower()] if unit_match else 1.0
            norm = re.sub(r"\s*\((mm|cm|in|m|ft)\)\s*$", "", collapsed, flags=re.IGNORECASE).strip()
            if not norm:
                continue

            if "part" not in cols and norm in aliases["part"]:
                cols["part"] = idx
            elif "qty" not in cols and norm in aliases["qty"]:
                cols["qty"] = idx
            elif "l" not in cols and norm in aliases["l"]:
                cols["l"] = idx
                unit_mults["l"] = mult
            elif "w" not in cols and norm in aliases["w"]:
                cols["w"] = idx
                unit_mults["w"] = mult
            elif "h" not in cols and norm in aliases["h"]:
                cols["h"] = idx
                unit_mults["h"] = mult
            elif "corner" not in cols and norm in aliases["corner"]:
                cols["corner"] = idx
            elif "groove" not in cols and (norm in aliases["groove"] or norm.startswith("groove")):
                cols["groove"] = idx
            elif "material" not in cols and norm in aliases["material"]:
                cols["material"] = idx
            elif "project_id" not in cols and norm in aliases["project_id"]:
                cols["project_id"] = idx
            elif "id" not in cols and norm in aliases["id"]:
                cols["id"] = idx

        if "part" in cols and "l" in cols and "w" in cols:
            return cols, unit_mults
        return None

    def _cell(cells: List[str], idx: int | None) -> str:
        if idx is None or idx >= len(cells):
            return ""
        return cells[idx].strip()

    def _parse_num(val: str) -> float | None:
        cleaned = re.sub(r"[^0-9.-]", "", val or "")
        if not cleaned or cleaned in ("-", ".", "-."):
            return None
        try:
            return float(cleaned)
        except ValueError:
            return None

    comps: List[Dict[str, Any]] = []
    active_header = None

    with open(path, newline="", encoding="utf-8-sig") as f:
        for raw_row in csv.reader(f):
            cells = [c.strip() for c in raw_row]
            if not any(cells):
                continue

            detected = _detect_header(cells)
            if detected is not None:
                active_header = detected
                continue

            if active_header is None:
                continue

            non_empty = [c for c in cells if c]
            if not non_empty:
                continue
            if re.match(r"^follow\s+grain\b", non_empty[0], re.IGNORECASE):
                continue

            cols, unit_mults = active_header
            part_name = _cell(cells, cols.get("part"))
            raw_l = _cell(cells, cols.get("l"))
            raw_w = _cell(cells, cols.get("w"))

            if not part_name or (not raw_l and not raw_w):
                continue

            l_num = _parse_num(raw_l)
            w_num = _parse_num(raw_w)
            if l_num is None or w_num is None:
                continue

            l_val = round(l_num * unit_mults["l"], 4) if unit_mults["l"] != 1.0 else l_num
            w_val = round(w_num * unit_mults["w"], 4) if unit_mults["w"] != 1.0 else w_num

            raw_material = _cell(cells, cols.get("material"))
            if "h" in cols:
                raw_h = _cell(cells, cols["h"])
                h_num = _parse_num(raw_h)
                if h_num is not None:
                    h_val: Any = round(h_num * unit_mults["h"], 4) if unit_mults["h"] != 1.0 else h_num
                else:
                    h_val = raw_h if raw_h else 0.0
            else:
                mat_match = re.search(r"(?:^|\b)(\d+(?:\.\d+)?)\s*mm\b", raw_material, re.IGNORECASE)
                extracted_thk = float(mat_match.group(1)) if mat_match else 0.0
                h_val = extracted_thk if extracted_thk > 0 else 18.0

            raw_qty = _cell(cells, cols.get("qty"))
            qty_num = _parse_num(raw_qty)
            qty_val = max(1, int(round(qty_num))) if (qty_num is not None and qty_num > 0) else 1

            raw_corner = _cell(cells, cols.get("corner"))
            corner_val = (
                "None"
                if (not raw_corner or raw_corner == "-" or raw_corner.lower() == "none")
                else raw_corner
            )

            raw_groove = _cell(cells, cols.get("groove"))
            material_val = raw_material or "18mm Marine Plywood"

            comp: Dict[str, Any] = {
                "id": _cell(cells, cols.get("id")) or None,
                "project_id": _cell(cells, cols.get("project_id")) or None,
                "part": part_name,
                "qty": qty_val,
                "l": l_val,
                "w": w_val,
                "h": h_val,
                "material": material_val,
                "corner": corner_val,
            }
            if raw_groove:
                comp["groove"] = raw_groove
            comps.append({k: v for k, v in comp.items() if v is not None})

    if not comps:
        raise ValueError("Malformed CAD payload: empty component list.")
    return comps


def _components_from_obj(path: str) -> List[Dict[str, Any]]:
    """One component per `o` object: its axis-aligned bounding box."""
    groups: Dict[str, List[tuple]] = {}
    verts: List[tuple] = []
    current = "Panel_1"
    with open(path, encoding="utf-8") as f:
        for line in f:
            tok = line.split()
            if not tok or tok[0].startswith("#"):
                continue
            if tok[0] == "o" and len(tok) > 1:
                current = tok[1]
                groups.setdefault(current, [])
            elif tok[0] == "v" and len(tok) >= 4:
                p = (float(tok[1]), float(tok[2]), float(tok[3]))
                groups.setdefault(current, []).append(p)
                verts.append(p)
    comps = []
    for name, pts in groups.items():
        if not pts:
            continue
        l, w, h = _bbox(pts)
        comps.append({"part": name, "l": l, "w": w, "h": h})
    if not comps:
        raise ValueError("Malformed CAD payload: empty component list.")
    return comps


def _components_from_dae(path: str) -> List[Dict[str, Any]]:
    """One component per <geometry>: bbox of its position float_array."""
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError as e:
        raise ValueError(f"Malformed CAD payload: invalid Collada XML ({e}).")
    comps = []
    for geom in root.iter():
        if not geom.tag.endswith("geometry"):
            continue
        arr = next((e for e in geom.iter() if e.tag.endswith("float_array")), None)
        if arr is None or not (arr.text or "").strip():
            continue
        nums = [float(x) for x in re.split(r"\s+", arr.text.strip())]
        pts = [tuple(nums[i:i + 3]) for i in range(0, len(nums) - 2, 3)]
        if pts:
            l, w, h = _bbox(pts)
            comps.append({"part": geom.get("name") or geom.get("id") or "Panel", "l": l, "w": w, "h": h})
    if not comps:
        raise ValueError("Malformed CAD payload: empty component list.")
    return comps


def parse_cad_file(path: str, project_id: str = "job-cad-default") -> List[Dict[str, Any]]:
    """Read .csv/.obj/.dae and return canonical parts (runs the geometry sanitizer)."""
    ext = os.path.splitext(path)[1].lower()
    readers = {".csv": _components_from_csv, ".obj": _components_from_obj, ".dae": _components_from_dae}
    if ext not in readers:
        raise ValueError(f"Unsupported CAD format: {ext}")
    return parse_cad_payload({"components": readers[ext](path)}, project_id=project_id)


# ----------------------------------------------------------- aggregation ----
def _to_entity(part: Dict[str, Any]) -> Dict[str, Any]:
    jobs = part.get("source_jobs") or []
    return {
        **part,
        "project_id": str(part.get("project_id") or (jobs[0] if jobs else "aggregated")),
        "part_name": part.get("part_name") or part.get("part", ""),
        "quantity": int(part.get("quantity", part.get("qty", 1))),
        "length": float(part.get("length", part.get("l", 0.0))),
        "width": float(part.get("width", part.get("w", 0.0))),
        "thickness": float(part.get("thickness", part.get("h", 18.0))),
        "corner_cut": part.get("corner_cut") or part.get("corner") or "None",
        "source": part.get("source", "CAD"),
    }


def aggregate_projects(project_ids: List[str]) -> List[Dict[str, Any]]:
    known = [p for p in project_ids if p in DEFAULT_PROJECT_SCHEDULES]
    if not known:
        raise ValueError("None of the requested project ids exist: " + ", ".join(project_ids))
    result = aggregate_project_schedules(DEFAULT_PROJECT_SCHEDULES, selected_jobs=known)
    return [_to_entity(p) for p in result["parts"]]


# -------------------------------------------------------------- inventory ---
def get_inventory_stock() -> List[Dict[str, Any]]:
    return get_inventory_items()


def match_remnants(parts: List[Dict[str, Any]], min_utilization: float = 0.70) -> List[Dict[str, Any]]:
    """min_utilization arrives as a fraction (0.70); the matcher wants percent."""
    pct = min_utilization * 100.0 if min_utilization <= 1.0 else float(min_utilization)
    out = []
    for p in parts:
        res = match_remnant_scrap(p, min_utilization_pct=pct)
        out.append({"part_id": p.get("id"), "part_name": p.get("part_name"), **res})
    return out
