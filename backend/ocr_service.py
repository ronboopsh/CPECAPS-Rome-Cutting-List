"""
Vision OCR pipeline for photographed paper cutting lists (Rome Cabinets).

Pipeline stages:
  1. Dual-track preprocessing:
     - `norm_gray`: shadow-normalized, CLAHE-enhanced grayscale (preserves thin strokes).
     - `grid_bin`: adaptive-threshold binary mask strictly for black table borders.
  2. Automatic perspective straightening (`straighten_table`):
     - Detects table border lines + optional title box above the header,
       computes 4 projective corners, and warps both buffers flat while cropping
       outside clutter (3D sketches, timestamps).
  3. Morphological table grid segmentation & dynamic header mapping:
     - Extracts horizontal/vertical line coordinates (`y_lines`, `x_lines`).
     - Detects merged title banner (`project_title`) and header row columns.
     - Skips thin spacer rows and bottom instruction banners.
     - Falls back cleanly to whole-image `group_rows` + `parse_row` on upscaled
       `norm_gray` for borderless handwritten/plain-paper sheets.
  4. Per-cell cropping, border shaving, blank/dash fast-path, upscaling, white
     quiet-zone padding, and column-specific OCR with RapidOCR (primary),
     EasyOCR (fallback), and Tesseract (fallback).
  5. Column-aware cleanup, thickness extraction from material text, and sanity checks.

It never fabricates data: if nothing can be read, it returns zero rows.
"""
from __future__ import annotations

import base64
import ctypes
import gc
import importlib.util
import os
import re
import threading
from typing import Any, Dict, List, Optional, Tuple

# Force single-threaded BLAS / OpenMP / ONNX before any native libs load
os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

# Lazy-loaded vision libraries so server boot stays < 80 MB idle RSS on Render
cv2 = None  # type: ignore
np = None  # type: ignore

# --------------------------------------------------------------------------
# 0. OCR engine detection (priority: RapidOCR -> EasyOCR -> Tesseract)
# --------------------------------------------------------------------------
# Detect RapidOCR & EasyOCR lazily via find_spec so neither onnxruntime (~50 MB)
# nor PyTorch (~250 MB) is loaded at FastAPI startup until the first OCR scan.
RapidOCR = None
HAS_RAPIDOCR = importlib.util.find_spec("rapidocr_onnxruntime") is not None

easyocr = None
HAS_EASYOCR = importlib.util.find_spec("easyocr") is not None

pytesseract = None
HAS_TESSERACT = importlib.util.find_spec("pytesseract") is not None

CONFIDENCE_THRESHOLD = 0.80
VALID_THICKNESSES = (3, 4, 6, 9, 12, 15, 16, 18, 20, 25, 30, 32, 36)
MAX_OCR_IMAGE_DIM = 1050

# Serializes OCR pipeline execution and lazy ONNX/reader initialization so
# concurrent uploads or double-taps never allocate two pipelines at once.
_OCR_LOCK = threading.RLock()
_ORT_PATCHED = False

_RAPID_READER = None
_EASY_READER = None

MATERIALS = [
    (r"marine|mar\.?\s*ply", "18mm Marine Plywood"),
    (r"ply", "Plywood"),
    (r"mdf", "MDF"),
    (r"melamine|mela", "Melamine"),
    (r"particle|chipboard|pb\b", "Particle Board"),
    (r"hdf", "HDF"),
]

HEADER_WORDS = {
    "part", "name", "qty", "quantity", "length", "width", "thk",
    "thickness", "material", "no", "item", "description", "pcs",
    "designation", "edgeband", "edge", "groove", "remarks", "corner",
}

BANNER_SKIP_PHRASES = (
    "follow grain",
    "please include",
    "edgeband thickness",
)

NUMERIC_ROLES = {"quantity", "length", "width", "thickness"}
DIGIT_TRANSLATION = str.maketrans({
    "O": "0", "o": "0",
    "I": "1", "l": "1", "|": "1",
    "S": "5", "s": "5",
    "B": "8",
    "Z": "2",
    "g": "9", "q": "9",
})


def _ensure_vision_libs() -> None:
    """Lazy-import OpenCV and NumPy on first OCR invocation (single-threaded)."""
    global cv2, np
    if cv2 is None:
        import cv2 as _cv2  # type: ignore
        try:
            _cv2.setNumThreads(1)
        except Exception:  # pragma: no cover
            pass
        cv2 = _cv2
    if np is None:
        import numpy as _np  # type: ignore
        np = _np


def _get_rss_mb() -> float:
    """Read current process RSS in MB (/proc/self/status on Linux, psutil fallback)."""
    try:
        with open("/proc/self/status", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("VmRSS:"):
                    return float(line.split()[1]) / 1024.0
    except Exception:
        pass
    try:
        import psutil  # type: ignore
        return psutil.Process(os.getpid()).memory_info().rss / (1024.0 * 1024.0)
    except Exception:
        return -1.0


def _log_rss(stage: str) -> float:
    """Emit structured stage-by-stage RSS telemetry to Render logs."""
    rss = _get_rss_mb()
    if rss >= 0.0:
        print(f"[ocr-mem] {stage}: {rss:.1f} MB", flush=True)
    return rss


def _release_memory() -> None:
    """Force Python GC and return freed glibc heap arenas to Linux (Render 512 MB cap)."""
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:
        pass


def _patch_onnxruntime_low_memory() -> None:
    """Force-disable ONNX Runtime CPU memory arenas, memory patterns, multi-threading,
    and weight-duplicating extended graph optimizations for EVERY session created by
    `rapidocr_onnxruntime`.
    """
    global _ORT_PATCHED
    if _ORT_PATCHED:
        return
    try:
        import onnxruntime as ort  # type: ignore

        _orig_init = ort.InferenceSession.__init__

        def _low_mem_inference_session_init(
            self, path_or_bytes, sess_options=None, *args, **kwargs
        ):
            if sess_options is None:
                sess_options = ort.SessionOptions()
            sess_options.enable_cpu_mem_arena = False
            sess_options.enable_mem_pattern = False
            sess_options.enable_mem_reuse = True
            sess_options.intra_op_num_threads = 1
            sess_options.inter_op_num_threads = 1
            sess_options.graph_optimization_level = (
                ort.GraphOptimizationLevel.ORT_ENABLE_BASIC
            )
            return _orig_init(self, path_or_bytes, sess_options, *args, **kwargs)

        ort.InferenceSession.__init__ = _low_mem_inference_session_init
        _ORT_PATCHED = True
    except Exception:  # pragma: no cover
        pass


def _cap_image_dim(img: np.ndarray, max_dim: int = MAX_OCR_IMAGE_DIM) -> np.ndarray:
    """Strictly cap decoded image dimensions so high-res phone photos never spike RAM."""
    _ensure_vision_libs()
    h, w = img.shape[:2]
    longest = max(h, w)
    if longest > max_dim:
        scale = max_dim / float(longest)
        return cv2.resize(
            img,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    return img


def _get_rapid_reader():
    global RapidOCR, _RAPID_READER
    if _RAPID_READER is not None:
        return _RAPID_READER
    with _OCR_LOCK:
        if _RAPID_READER is None:
            _ensure_vision_libs()
            _patch_onnxruntime_low_memory()

            import rapidocr_onnxruntime.main as _rapid_main  # type: ignore

            if RapidOCR is None:
                RapidOCR = _rapid_main.RapidOCR

            # RapidOCR.__init__ unconditionally loads TextClassifier even when
            # use_cls=False; stub it out while constructing with use_cls=False
            # so the 3rd angle-classification ONNX model is never loaded into RAM.
            orig_text_cls = getattr(_rapid_main, "TextClassifier", None)
            try:
                if orig_text_cls is not None:
                    _rapid_main.TextClassifier = lambda _cfg: None
                _RAPID_READER = RapidOCR(
                    intra_op_num_threads=1,
                    inter_op_num_threads=1,
                    det_limit_side_len=736,
                    use_cls=False,
                    rec_batch_num=1,
                )
            finally:
                if orig_text_cls is not None:
                    _rapid_main.TextClassifier = orig_text_cls
    return _RAPID_READER


def _get_easy_reader():
    global easyocr, _EASY_READER
    if _EASY_READER is not None:
        return _EASY_READER
    with _OCR_LOCK:
        _ensure_vision_libs()
        if easyocr is None:
            import easyocr as _easyocr_mod  # type: ignore
            easyocr = _easyocr_mod
        if _EASY_READER is None:
            _EASY_READER = easyocr.Reader(["en"], gpu=False, verbose=False)
    return _EASY_READER


def _get_pytesseract():
    global pytesseract
    if pytesseract is None:
        import pytesseract as _pt  # type: ignore
        pytesseract = _pt
    return pytesseract


def _active_engine_name() -> str:
    if HAS_RAPIDOCR:
        return "rapidocr"
    if HAS_EASYOCR:
        return "easyocr"
    if HAS_TESSERACT:
        return "tesseract"
    raise RuntimeError(
        "No OCR engine available. Install rapidocr-onnxruntime, easyocr, or pytesseract."
    )


# --------------------------------------------------------------------------
# 1. Dual-track preprocessing & perspective straightening
# --------------------------------------------------------------------------
def preprocess_dual(img: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Build two separate buffers (strictly capped at 1050px, never upscaled):
    - norm_gray: softly shadow-normalized CLAHE grayscale for neural OCR
    - grid_bin: adaptive binary mask strictly for detecting black table borders
    """
    _ensure_vision_libs()
    capped = _cap_image_dim(img, max_dim=MAX_OCR_IMAGE_DIM)
    gray = cv2.cvtColor(capped, cv2.COLOR_BGR2GRAY) if capped.ndim == 3 else capped.copy()
    if capped is not img:
        del capped
    bg = cv2.medianBlur(gray, 51)
    norm = cv2.divide(gray, bg, scale=255)
    del gray, bg
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    norm_gray = clahe.apply(norm)
    del norm
    grid_bin = cv2.adaptiveThreshold(
        norm_gray,
        255,
        cv2.ADAPTIVE_THRESH_MEAN_C,
        cv2.THRESH_BINARY_INV,
        25,
        10,
    )
    return norm_gray, grid_bin


def preprocess(img: np.ndarray) -> np.ndarray:
    """Whole-image grayscale preprocessing for borderless fallback sheets (no full-page upscaling)."""
    norm_gray, grid_bin = preprocess_dual(img)
    del grid_bin
    return norm_gray


def _order_quad_points(pts: np.ndarray) -> np.ndarray:
    """Order 4 points as (TL, TR, BR, BL)."""
    pts = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).ravel()
    tl = pts[int(np.argmin(s))]
    br = pts[int(np.argmax(s))]
    tr = pts[int(np.argmin(d))]
    bl = pts[int(np.argmax(d))]
    return np.array([tl, tr, br, bl], dtype=np.float32)


def _intersect_lines(
    line1: Tuple[float, float, float, float],
    line2: Tuple[float, float, float, float],
) -> Optional[Tuple[float, float]]:
    """Intersect two infinite lines defined by cv2.fitLine (vx, vy, x0, y0)."""
    vx1, vy1, x1, y1 = line1
    vx2, vy2, x2, y2 = line2
    denom = vx1 * vy2 - vy1 * vx2
    if abs(denom) < 1e-6:
        return None
    dx = x2 - x1
    dy = y2 - y1
    t = (dx * vy2 - dy * vx2) / denom
    return (float(x1 + t * vx1), float(y1 + t * vy1))


def _quad_from_outer_lines(
    h_lines: np.ndarray,
    v_lines: np.ndarray,
    region_mask: np.ndarray,
    img_shape: Tuple[int, int],
) -> Optional[np.ndarray]:
    """Fit the 4 outer border lines of the table and intersect them.

    This handles both perspective distortion AND notched corners (e.g. a blank
    top-left cell above the row-index column or a detached title box above the
    table header).
    """
    h, w = img_shape
    mh = cv2.bitwise_and(h_lines, region_mask)
    mv = cv2.bitwise_and(v_lines, region_mask)

    ry, rx = np.where(region_mask > 0)
    if len(rx) == 0:
        return None
    reg_w = int(rx.max() - rx.min() + 1)
    reg_h = int(ry.max() - ry.min() + 1)

    # Collect long horizontal components
    num_h, labels_h, stats_h, _ = cv2.connectedComponentsWithStats(mh, connectivity=8)
    h_cands: List[Tuple[float, int]] = []
    for idx in range(1, num_h):
        comp_w = stats_h[idx, cv2.CC_STAT_WIDTH]
        if comp_w >= max(60, int(reg_w * 0.40)):
            ys = np.where(labels_h == idx)[0]
            h_cands.append((float(np.mean(ys)), idx))

    # Collect long vertical components
    num_v, labels_v, stats_v, _ = cv2.connectedComponentsWithStats(mv, connectivity=8)
    v_cands: List[Tuple[float, int]] = []
    for idx in range(1, num_v):
        comp_h = stats_v[idx, cv2.CC_STAT_HEIGHT]
        if comp_h >= max(50, int(reg_h * 0.35)):
            xs = np.where(labels_v == idx)[1]
            v_cands.append((float(np.mean(xs)), idx))

    if len(h_cands) < 2 or len(v_cands) < 2:
        return None

    h_cands.sort(key=lambda t: t[0])
    v_cands.sort(key=lambda t: t[0])

    def _fit_comp(labels_img: np.ndarray, comp_idx: int) -> Tuple[float, float, float, float]:
        ys, xs = np.where(labels_img == comp_idx)
        pts = np.column_stack([xs, ys]).astype(np.float32)
        ln = cv2.fitLine(pts, cv2.DIST_L2, 0, 0.01, 0.01).ravel()
        return (float(ln[0]), float(ln[1]), float(ln[2]), float(ln[3]))

    top_line = _fit_comp(labels_h, h_cands[0][1])
    bot_line = _fit_comp(labels_h, h_cands[-1][1])
    left_line = _fit_comp(labels_v, v_cands[0][1])
    right_line = _fit_comp(labels_v, v_cands[-1][1])

    tl = _intersect_lines(top_line, left_line)
    tr = _intersect_lines(top_line, right_line)
    br = _intersect_lines(bot_line, right_line)
    bl = _intersect_lines(bot_line, left_line)
    if not (tl and tr and br and bl):
        return None

    quad = np.array([tl, tr, br, bl], dtype=np.float32)
    # Sanity-check bounds and area
    pad_x = w * 0.08
    pad_y = h * 0.08
    if (
        np.any(quad[:, 0] < -pad_x)
        or np.any(quad[:, 0] > w + pad_x)
        or np.any(quad[:, 1] < -pad_y)
        or np.any(quad[:, 1] > h + pad_y)
    ):
        return None
    area = abs(cv2.contourArea(quad))
    if area < 0.15 * (h * w):
        return None
    return _order_quad_points(quad)


def straighten_table(
    norm_gray: np.ndarray, grid_bin: np.ndarray
) -> Tuple[np.ndarray, np.ndarray, bool]:
    """Detect the main table quadrilateral and perspective-warp both `norm_gray`
    and `grid_bin` flat with extra vertical headroom (`extra_top`) above the
    table's top edge so detached or unbordered project title banners remain
    intact and deskewed right above the header row.
    """
    _ensure_vision_libs()
    h, w = grid_bin.shape
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(60, w // 18), 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(50, h // 18)))

    h_lines = cv2.morphologyEx(grid_bin, cv2.MORPH_OPEN, h_kernel)
    v_lines = cv2.morphologyEx(grid_bin, cv2.MORPH_OPEN, v_kernel)

    grid_mask = cv2.bitwise_or(h_lines, v_lines)
    dilated = cv2.dilate(
        grid_mask, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1
    )

    contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    del grid_mask, dilated
    if not contours:
        del h_lines, v_lines
        return norm_gray, grid_bin, False

    contours = sorted(contours, key=cv2.contourArea, reverse=True)
    main_cnt = contours[0]
    main_area = cv2.contourArea(main_cnt)
    if main_area < 0.15 * (h * w):
        del h_lines, v_lines
        return norm_gray, grid_bin, False

    region_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.drawContours(region_mask, [main_cnt], -1, 255, thickness=cv2.FILLED)
    region_mask = cv2.dilate(
        region_mask, cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9)), iterations=1
    )

    # 1) Try exact 4-outer-line intersection on the main table first
    quad = _quad_from_outer_lines(h_lines, v_lines, region_mask, (h, w))
    del h_lines, v_lines, region_mask

    # 2) Fallback to approxPolyDP / convex-hull extreme corners
    if quad is None:
        hull = cv2.convexHull(main_cnt)
        peri = cv2.arcLength(hull, True)
        for eps in (0.015, 0.02, 0.03, 0.04, 0.05):
            approx = cv2.approxPolyDP(hull, eps * peri, True)
            if len(approx) == 4:
                quad = _order_quad_points(approx.reshape(4, 2))
                break
        if quad is None:
            pts_2d = hull.reshape(-1, 2).astype(np.float32)
            quad = _order_quad_points(
                np.array(
                    [
                        pts_2d[int(np.argmin(pts_2d.sum(axis=1)))],
                        pts_2d[int(np.argmin(np.diff(pts_2d, axis=1).ravel()))],
                        pts_2d[int(np.argmax(pts_2d.sum(axis=1)))],
                        pts_2d[int(np.argmax(np.diff(pts_2d, axis=1).ravel()))],
                    ],
                    dtype=np.float32,
                )
            )

    tl, tr, br, bl = quad
    dst_w = int(round(max(np.linalg.norm(tr - tl), np.linalg.norm(br - bl))))
    table_h = int(round(max(np.linalg.norm(bl - tl), np.linalg.norm(br - tr))))
    if dst_w < 120 or table_h < 80:
        return norm_gray, grid_bin, False

    # Project the top edge upward along left/right edge vectors (TL - BL) and (TR - BR)
    # by up to 24% of table height (clamped inside image bounds) to capture any
    # detached title banner sitting above the main table grid.
    target_ratio = 0.24
    v_left = tl - bl
    v_right = tr - br

    def _max_ratio_in_bounds(pt: np.ndarray, vec: np.ndarray, cap: float) -> float:
        r = cap
        px, py = float(pt[0]), float(pt[1])
        vx, vy = float(vec[0]), float(vec[1])
        if vy < -1e-6:
            r = min(r, max(0.0, py / (-vy)))
        elif vy > 1e-6:
            r = min(r, max(0.0, (h - 1 - py) / vy))
        if vx < -1e-6:
            r = min(r, max(0.0, px / (-vx)))
        elif vx > 1e-6:
            r = min(r, max(0.0, (w - 1 - px) / vx))
        return max(0.0, r)

    eff_ratio = min(
        _max_ratio_in_bounds(tl, v_left, target_ratio),
        _max_ratio_in_bounds(tr, v_right, target_ratio),
    )
    extra_top = int(round(table_h * eff_ratio))

    margin = 12
    y_table_top = margin + extra_top
    dst_pts = np.array(
        [
            [margin, y_table_top],
            [dst_w + margin, y_table_top],
            [dst_w + margin, y_table_top + table_h],
            [margin, y_table_top + table_h],
        ],
        dtype=np.float32,
    )
    out_w = dst_w + 2 * margin
    out_h = table_h + extra_top + 2 * margin

    M = cv2.getPerspectiveTransform(quad, dst_pts)
    warped_gray = cv2.warpPerspective(
        norm_gray,
        M,
        (out_w, out_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=255,
    )
    warped_bin = cv2.warpPerspective(
        grid_bin,
        M,
        (out_w, out_h),
        flags=cv2.INTER_NEAREST,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=0,
    )
    return warped_gray, warped_bin, True


# --------------------------------------------------------------------------
# 2. Morphological table grid segmentation & header column mapping
# --------------------------------------------------------------------------
def _cluster_line_positions(indices: np.ndarray, min_gap: int = 15) -> List[int]:
    """Cluster contiguous/nearby 1D projection indices into line centers."""
    if indices.size == 0:
        return []
    clusters: List[List[int]] = [[int(indices[0])]]
    for pos in indices[1:]:
        p = int(pos)
        if p - clusters[-1][-1] < min_gap:
            clusters[-1].append(p)
        else:
            clusters.append([p])
    return [int(round(sum(c) / len(c))) for c in clusters]


def detect_table_grid(
    warped_bin: np.ndarray,
) -> Tuple[List[int], List[int], np.ndarray, np.ndarray]:
    """Extract sorted `x_lines` and `y_lines` from a straightened binary grid."""
    _ensure_vision_libs()
    wh, ww = warped_bin.shape
    h_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, ww // 15), 1))
    v_kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(35, wh // 15)))

    h_lines = cv2.morphologyEx(warped_bin, cv2.MORPH_OPEN, h_kernel)
    v_lines = cv2.morphologyEx(warped_bin, cv2.MORPH_OPEN, v_kernel)

    h_proj = np.sum(h_lines > 0, axis=1)
    v_proj = np.sum(v_lines > 0, axis=0)

    y_idx = np.where(h_proj >= max(30, int(ww * 0.25)))[0]
    x_idx = np.where(v_proj >= max(25, int(wh * 0.20)))[0]

    y_lines = _cluster_line_positions(y_idx, min_gap=15)
    x_lines = _cluster_line_positions(x_idx, min_gap=15)

    # Guarantee outermost left/right borders are present even if low contrast
    if x_lines:
        margin = 12
        if x_lines[0] > margin + 25:
            x_lines = [margin] + x_lines
        if x_lines[-1] < ww - margin - 25:
            x_lines = x_lines + [ww - margin]

    return x_lines, y_lines, h_lines, v_lines


def _count_interior_vlines(
    v_lines: np.ndarray, x_lines: List[int], y1: int, y2: int
) -> int:
    """Count how many interior vertical column dividers cross the band [y1, y2]."""
    bh = y2 - y1
    if bh <= 8 or len(x_lines) < 3:
        return 0
    sy1 = y1 + max(2, bh // 10)
    sy2 = y2 - max(2, bh // 10)
    span_h = max(1, sy2 - sy1)
    w = v_lines.shape[1]
    count = 0
    for x in x_lines[1:-1]:
        x_lo = max(0, x - 4)
        x_hi = min(w, x + 5)
        band_slice = v_lines[sy1:sy2, x_lo:x_hi]
        cov = np.count_nonzero(np.any(band_slice > 0, axis=1)) / float(span_h)
        if cov >= 0.35:
            count += 1
    return count


def _classify_header_cell(text: str) -> Optional[str]:
    """Map a header cell string to its semantic field role."""
    cleaned = re.sub(r"[^a-z0-9#./\s-]", " ", text.lower()).strip()
    if not cleaned:
        return "index"
    if re.fullmatch(r"(#|no\.?|item|item\s*no\.?)", cleaned):
        return "index"
    if re.search(r"designation|\bpart\b|description|\bname\b", cleaned):
        return "part_name"
    if re.search(r"quantity|\bqty\b|\bpcs\b|\bcount\b", cleaned):
        return "quantity"
    if re.search(r"edge\s*band|\bedge\b|corner", cleaned):
        return "edgeband"
    if re.search(r"groove", cleaned):
        return "groove"
    if re.search(r"material|\bmat\b", cleaned):
        return "material"
    if re.search(r"thickness|\bthk\b", cleaned) or re.fullmatch(r"[th]", cleaned):
        return "thickness"
    if re.search(r"length|\blen\b", cleaned) or re.fullmatch(r"l", cleaned):
        return "length"
    if re.search(r"width|\bwid\b", cleaned) or re.fullmatch(r"w", cleaned):
        return "width"
    return None


# --------------------------------------------------------------------------
# 3. Per-cell cropping, upscaling, quiet-zone padding & column-specific OCR
# --------------------------------------------------------------------------
def _shave_cell_crop(
    norm_gray: np.ndarray, x1: int, y1: int, x2: int, y2: int
) -> np.ndarray:
    """Inset a cell crop inward so zero black grid border pixels leak in."""
    h_img, w_img = norm_gray.shape
    x1, x2 = max(0, int(x1)), min(w_img, int(x2))
    y1, y2 = max(0, int(y1)), min(h_img, int(y2))
    cw, ch = x2 - x1, y2 - y1
    if cw <= 6 or ch <= 6:
        return np.empty((0, 0), dtype=np.uint8)

    pad_x = max(4, int(cw * 0.03))
    pad_y = max(4, int(ch * 0.06)) if ch >= 32 else max(2, ch // 8)
    if 2 * pad_x >= cw:
        pad_x = max(1, cw // 6)
    if 2 * pad_y >= ch:
        pad_y = max(1, ch // 6)

    crop = norm_gray[y1 + pad_y : y2 - pad_y, x1 + pad_x : x2 - pad_x]
    # Trim any stray 1-2 px border rule still touching the exact outer edge
    for _ in range(3):
        if crop.shape[0] <= 6 or crop.shape[1] <= 6:
            break
        trimmed = False
        if float(np.mean(crop[0, :])) < 140:
            crop = crop[1:, :]
            trimmed = True
        if crop.shape[0] > 6 and float(np.mean(crop[-1, :])) < 140:
            crop = crop[:-1, :]
            trimmed = True
        if crop.shape[1] > 6 and float(np.mean(crop[:, 0])) < 140:
            crop = crop[:, 1:]
            trimmed = True
        if crop.shape[1] > 6 and float(np.mean(crop[:, -1])) < 140:
            crop = crop[:, :-1]
            trimmed = True
        if not trimmed:
            break
    return crop


def _detect_blank_or_dash(crop: np.ndarray) -> Optional[Tuple[str, float]]:
    """Fast-path for empty cells and centered horizontal dashes ('-').
    Thresholds are scaled for 1050px max-dim images so short 6-8px digits are
    never misclassified as horizontal dashes.
    """
    if crop.size == 0:
        return ("", 1.0)
    ink = crop < 170
    ink_count = int(ink.sum())
    if ink_count < 8:
        # Check whether a very thin small dash has 3-7 dark pixels
        if ink_count >= 3:
            ys, xs = np.where(ink)
            iw = int(xs.max() - xs.min() + 1)
            ih = int(ys.max() - ys.min() + 1)
            if iw <= 18 and ih <= 4 and (iw / max(ih, 1)) >= 2.0:
                return ("-", 0.98)
        return ("", 1.0)

    ys, xs = np.where(ink)
    ink_w = int(xs.max() - xs.min() + 1)
    ink_h = int(ys.max() - ys.min() + 1)
    if ink_w <= 18 and ink_h <= 4 and (ink_w / max(ink_h, 1)) >= 2.2:
        return ("-", 0.98)
    return None


def _upscale_and_pad(
    patch: np.ndarray,
    min_height: int = 120,
    pad: int = 18,
    pad_y: Optional[int] = None,
) -> np.ndarray:
    """Upscale grayscale patch with INTER_CUBIC and add pure-white quiet zone."""
    ph = max(patch.shape[0], 1)
    scale = min(4.0, max(2.5, float(min_height) / float(ph)))
    up = cv2.resize(patch, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    py = pad if pad_y is None else pad_y
    return cv2.copyMakeBorder(
        up, py, py, pad, pad, cv2.BORDER_CONSTANT, value=255
    )


def _split_ink_line_patches(crop: np.ndarray, col_role: str) -> List[np.ndarray]:
    """Split a cell crop into tight single-line grayscale patches (top to bottom).

    - Multi-line text roles (`part_name`, `material`, `title`, `header`) split on
      blank horizontal gaps so wrapped lines become separate crisp patches.
    - Numeric / short roles keep a single tight ink patch so isolated digits
      like `8` or `1` are framed cleanly without splitting strokes.
    """
    ink = crop < 175
    if not np.any(ink):
        return [crop]

    ch, cw = crop.shape
    ys_all, xs_all = np.where(ink)

    if col_role in NUMERIC_ROLES or col_role in {"edgeband", "groove", "index"}:
        y0 = max(0, int(ys_all.min()) - 2)
        y1 = min(ch, int(ys_all.max()) + 3)
        x0 = max(0, int(xs_all.min()) - 3)
        x1 = min(cw, int(xs_all.max()) + 4)
        return [crop[y0:y1, x0:x1]]

    # Horizontal projection to detect 1 or more wrapped text lines
    row_has_ink = np.any(ink, axis=1)
    bands: List[Tuple[int, int]] = []
    in_band = False
    start = 0
    for y, flag in enumerate(row_has_ink):
        if flag and not in_band:
            start = y
            in_band = True
        elif not flag and in_band:
            bands.append((start, y))
            in_band = False
    if in_band:
        bands.append((start, ch))

    # Merge bands separated by 1 px gap (e.g. dotted 'i' or thin ascenders)
    merged: List[Tuple[int, int]] = []
    for b0, b1 in bands:
        if merged and b0 - merged[-1][1] <= 1:
            merged[-1] = (merged[-1][0], b1)
        else:
            merged.append((b0, b1))

    # Discard tiny 1-2 px dust flecks if a real text band exists
    real_bands = [b for b in merged if (b[1] - b[0]) >= 4]
    if real_bands:
        merged = real_bands

    patches: List[np.ndarray] = []
    for b0, b1 in merged:
        sub_ink = ink[b0:b1, :]
        _, sxs = np.where(sub_ink)
        if sxs.size == 0:
            continue
        y0 = max(0, b0 - 2)
        y1 = min(ch, b1 + 2)
        x0 = max(0, int(sxs.min()) - 3)
        x1 = min(cw, int(sxs.max()) + 4)
        patches.append(crop[y0:y1, x0:x1])

    return patches or [crop]


def _parse_rapid_det_output(res: Any) -> Tuple[str, float]:
    """Parse RapidOCR det+rec output sorted top-to-bottom, left-to-right."""
    if not res:
        return ("", 0.0)
    lines: List[Tuple[float, float, str, float]] = []
    for item in res:
        if len(item) >= 3:
            box, text, score = item[0], str(item[1]).strip(), float(item[2])
            if text:
                ys = [p[1] for p in box]
                xs = [p[0] for p in box]
                lines.append((float(np.mean(ys)), float(min(xs)), text, score))
        elif len(item) == 2:
            text, score = str(item[0]).strip(), float(item[1])
            if text:
                lines.append((0.0, 0.0, text, score))
    if not lines:
        return ("", 0.0)
    # Sort top-to-bottom into line rows, then left-to-right
    lines.sort(key=lambda t: (round(t[0] / 20.0), t[1]))
    joined = " ".join(t[2] for t in lines)
    avg_conf = float(np.mean([t[3] for t in lines]))
    return (joined, avg_conf)


def _prep_rec_line_bgr(patch_gray: np.ndarray) -> np.ndarray:
    """Prepare a tight single-line crop for RapidOCR's 48px-height recognizer
    with crisp cubic upscaling and slim vertical quiet zone so word spaces stay
    wide and readable."""
    padded = _upscale_and_pad(patch_gray, min_height=48, pad=14, pad_y=5)
    return cv2.cvtColor(padded, cv2.COLOR_GRAY2BGR)


def _rapid_rec_single(reader: Any, patch_gray: np.ndarray) -> Tuple[str, float]:
    """Run RapidOCR recognition-only (`use_det=False`) on a tight white-padded patch."""
    bgr = _prep_rec_line_bgr(patch_gray)
    res, _ = reader(bgr, use_det=False, use_cls=False, use_rec=True)
    if res and len(res) > 0:
        item = res[0]
        if len(item) >= 2:
            return (str(item[0]).strip(), float(item[1]))
    return ("", 0.0)


def read_cell(
    norm_gray: np.ndarray,
    x1: int,
    y1: int,
    x2: int,
    y2: int,
    col_role: str = "text",
) -> Tuple[str, float]:
    """Crop, shave borders, upscale, quiet-zone pad, and OCR a single table cell."""
    _ensure_vision_libs()
    crop = _shave_cell_crop(norm_gray, x1, y1, x2, y2)
    fast = _detect_blank_or_dash(crop)
    if fast is not None:
        return fast

    # Primary: RapidOCR
    if HAS_RAPIDOCR:
        reader = _get_rapid_reader()
        line_patches = _split_ink_line_patches(crop, col_role)
        # Fast recognition-only path on tight ink-band crops
        line_texts: List[str] = []
        line_confs: List[float] = []
        for lp in line_patches:
            txt, conf = _rapid_rec_single(reader, lp)
            if txt:
                line_texts.append(txt)
                line_confs.append(conf)

        if line_texts:
            return (" ".join(line_texts), float(np.mean(line_confs)))

        # Fallback: full det+rec on upscaled full cell + single-digit rescue
        padded = _upscale_and_pad(crop, min_height=120, pad=18)
        padded_bgr = cv2.cvtColor(padded, cv2.COLOR_GRAY2BGR)
        res, _ = reader(padded_bgr)
        txt, conf = _parse_rapid_det_output(res)
        if txt:
            return (txt, conf)

        if col_role in NUMERIC_ROLES:
            ink = crop < 175
            if np.any(ink):
                ys, xs = np.where(ink)
                tight = crop[
                    max(0, int(ys.min()) - 2) : min(crop.shape[0], int(ys.max()) + 3),
                    max(0, int(xs.min()) - 2) : min(crop.shape[1], int(xs.max()) + 3),
                ]
                return _rapid_rec_single(reader, tight)
        return ("", 0.0)

    padded = _upscale_and_pad(crop, min_height=120, pad=18)

    # Secondary: EasyOCR
    if HAS_EASYOCR:
        reader = _get_easy_reader()
        allowlist = None
        if col_role in NUMERIC_ROLES:
            allowlist = "0123456789."
        elif col_role == "edgeband":
            allowlist = "0123456789LWlwallsides,- "

        kwargs: Dict[str, Any] = {}
        if allowlist:
            kwargs["allowlist"] = allowlist
        results = reader.readtext(padded, **kwargs)
        if results:
            # Sort top-to-bottom then left-to-right
            items = []
            for box, text, conf in results:
                t = str(text).strip()
                if t:
                    ys = [p[1] for p in box]
                    xs = [p[0] for p in box]
                    items.append((float(np.mean(ys)), float(min(xs)), t, float(conf)))
            if items:
                items.sort(key=lambda it: (round(it[0] / 20.0), it[1]))
                return (
                    " ".join(it[2] for it in items),
                    float(np.mean([it[3] for it in items])),
                )
        # Single-digit rescue: bypass CRAFT detection via recognize()
        if col_role in NUMERIC_ROLES:
            rec_res = reader.recognize(padded, allowlist="0123456789.")
            if rec_res:
                _, text, conf = rec_res[0]
                return (str(text).strip(), float(conf))
        return ("", 0.0)

    # Tertiary: Tesseract
    if HAS_TESSERACT:
        pt = _get_pytesseract()
        if col_role in NUMERIC_ROLES:
            cfg = "--psm 7 -c tessedit_char_whitelist=0123456789."
        elif col_role in {"edgeband", "groove", "index"}:
            cfg = "--psm 7"
        else:
            cfg = "--psm 6"
        data = pt.image_to_data(
            padded, config=cfg, output_type=pt.Output.DICT
        )
        toks: List[str] = []
        confs: List[float] = []
        for i, t in enumerate(data["text"]):
            t = t.strip()
            c = float(data["conf"][i])
            if t and c >= 0:
                toks.append(t)
                confs.append(c / 100.0)
        if toks:
            return (" ".join(toks), float(np.mean(confs)))
        return ("", 0.0)

    raise RuntimeError(
        "No OCR engine available. Install rapidocr-onnxruntime, easyocr, or pytesseract."
    )


def _batch_read_cells_rapid(
    norm_gray: np.ndarray,
    cell_specs: List[Tuple[int, int, int, int, str]],
) -> List[Tuple[str, float]]:
    """Stream-read table grid cells one line-crop at a time with `use_det=False,
    use_cls=False, use_rec=True` (`rec_batch_num=1`) so the heavy text-detection
    CNN is not re-run per cell and only one ~48px crop tensor lives in RAM at once.
    """
    _ensure_vision_libs()
    reader = _get_rapid_reader()
    text_rec = getattr(reader, "text_rec", None)
    results: List[Tuple[str, float]] = [("", 0.0)] * len(cell_specs)

    for idx, (x1, y1, x2, y2, role) in enumerate(cell_specs):
        crop = _shave_cell_crop(norm_gray, x1, y1, x2, y2)
        fast = _detect_blank_or_dash(crop)
        if fast is not None:
            results[idx] = fast
            del crop
            continue

        line_patches = _split_ink_line_patches(crop, role)
        entries: List[Tuple[str, float]] = []
        for lp in line_patches:
            bgr = _prep_rec_line_bgr(lp)
            if callable(text_rec):
                rec_out, _ = text_rec([bgr])
                if rec_out and rec_out[0]:
                    txt = str(rec_out[0][0]).strip()
                    conf = float(rec_out[0][1]) if len(rec_out[0]) >= 2 else 0.0
                    if txt:
                        entries.append((txt, conf))
            else:
                r_single, _ = reader(bgr, use_det=False, use_cls=False, use_rec=True)
                if r_single and len(r_single[0]) >= 2:
                    txt = str(r_single[0][0]).strip()
                    if txt:
                        entries.append((txt, float(r_single[0][1])))
            del bgr
        del line_patches

        if entries:
            results[idx] = (
                " ".join(t for t, _ in entries),
                float(np.mean([c for _, c in entries])),
            )
        elif crop.size > 0:
            # Rare rescue only when non-blank cell returned empty on rec-only path
            padded = _upscale_and_pad(crop, min_height=84, pad=14)
            padded_bgr = cv2.cvtColor(padded, cv2.COLOR_GRAY2BGR)
            res_det, _ = reader(padded_bgr, use_det=True, use_cls=False, use_rec=True)
            results[idx] = _parse_rapid_det_output(res_det)
            del padded, padded_bgr

        del crop

    return results


def _read_cells(
    norm_gray: np.ndarray,
    cell_specs: List[Tuple[int, int, int, int, str]],
) -> List[Tuple[str, float]]:
    if not cell_specs:
        return []
    if HAS_RAPIDOCR:
        return _batch_read_cells_rapid(norm_gray, cell_specs)
    return [read_cell(norm_gray, x1, y1, x2, y2, role) for x1, y1, x2, y2, role in cell_specs]


# --------------------------------------------------------------------------
# 4. Column-aware cleanup, thickness extraction & sanity checks
# --------------------------------------------------------------------------
def _parse_numeric_cell(text: str, conf: float) -> Tuple[Optional[float], float]:
    """Clean digit OCR confusions and extract a numeric value."""
    raw = str(text or "").strip()
    if not raw or raw in {"-", "–", "—"}:
        return (None, conf)
    cleaned = raw.translate(DIGIT_TRANSLATION)
    cleaned = cleaned.replace(",", ".")
    m = re.search(r"\d+(?:\.\d+)?", cleaned)
    if not m:
        return (None, min(conf, 0.4))
    val = float(m.group(0))
    return (val, conf)


def _clean_edgeband(text: str) -> str:
    """Normalize edgeband codes (`1L`, `2L`, `1W`, `2W`, `all sides`, `None`)."""
    raw = re.sub(r"\s+", " ", str(text or "")).strip()
    if not raw or re.fullmatch(r"[-–—_.·•,~=:?]+", raw):
        return "None"
    if re.search(r"all\s*sides?", raw, re.I):
        return "all sides"
    # Fix common single/double-edge OCR mixups (IL/iL/1l/1I -> 1L, ZL/2l/2I -> 2L, etc.)
    compact = raw.replace(" ", "")
    if re.fullmatch(r"[1Il|i][LlI|1]", compact):
        return "1L"
    if re.fullmatch(r"[2Zz][LlI|1]", compact):
        return "2L"
    if re.fullmatch(r"[1Il|i][Ww]", compact):
        return "1W"
    if re.fullmatch(r"[2Zz][Ww]", compact):
        return "2W"
    # Normalize compound codes like "1L,2W" or "Edge 1x"
    m_edge = re.fullmatch(r"edge\s*([124])x", raw, re.I)
    if m_edge:
        return f"Edge {m_edge.group(1)}x"
    return raw


def _clean_material(text: str) -> str:
    """Clean common OCR artifacts in cabinet material descriptions."""
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if not s:
        return ""
    # Fix thickness-prefix artifacts
    s = re.sub(r"\b(?:IB|1B|1e|l8)\s*mm\b", "18mm", s, flags=re.I)
    s = re.sub(r"\b18m\b", "18mm", s, flags=re.I)
    s = re.sub(r"\b36m\b", "36mm", s, flags=re.I)
    # Fix common board/finish OCR artifacts
    s = re.sub(r"\bMOF\b", "MDF", s)
    s = re.sub(r"\bMD\)", "MDF", s)
    s = re.sub(r"\bMDF([a-z])", r"MDF \1", s)
    s = re.sub(r"\b(2F)(highgloss)", r"\1 \2", s, flags=re.I)
    s = re.sub(r"\bwte\b", "white", s, flags=re.I)
    s = re.sub(r"hihgloss", "highgloss", s, flags=re.I)
    # Collapse accidental space between thickness number and 'mm' (e.g. "18 mm" -> "18mm")
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s+mm\b", r"\1mm", s, flags=re.I)
    return re.sub(r"\s+", " ", s).strip()


def _extract_thickness_from_material(material_text: str) -> Optional[float]:
    m = re.search(r"\b(\d+(?:\.\d+)?)\s*mm\b", material_text, re.I)
    if m:
        val = float(m.group(1))
        return int(val) if val.is_integer() else val
    return None


def _fmt_dim(v: float) -> Any:
    return int(v) if float(v).is_integer() else round(float(v), 2)


def _clean_project_title(text: str) -> str:
    """Clean OCR output for a sheet title banner and reject non-title artifacts."""
    raw = str(text or "")
    # Strip stray box/border artifacts
    s = re.sub(r"[|_\[\]{}<>~`\\]+", " ", raw)
    # Remove camera date/time stamps (e.g. 28/11/2026, 2026-11-28, 14:32:05)
    s = re.sub(r"\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b", " ", s)
    s = re.sub(r"\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:am|pm)?\b", " ", s, flags=re.I)
    s = re.sub(r"\s+", " ", s).strip(" -–—:.,;/")
    if len(s) < 3:
        return ""
    if len(re.findall(r"[A-Za-z]", s)) < 2:
        return ""
    lower = s.lower()
    if any(phrase in lower for phrase in BANNER_SKIP_PHRASES):
        return ""
    alpha_words = re.findall(r"[a-z]+", lower)
    if alpha_words and all(w in HEADER_WORDS for w in alpha_words):
        return ""
    return s


def _remove_grid_lines_from_strip(
    crop_gray: np.ndarray, crop_bin: Optional[np.ndarray] = None
) -> np.ndarray:
    """Paint over long horizontal and vertical box border lines inside a title
    crop so detached box edges (e.g. a left border offset from column 0) never
    inflate the text bounding box or inject '|' artifacts.
    """
    if crop_gray is None or crop_gray.size == 0:
        return crop_gray
    sh, sw = crop_gray.shape
    if sh < 8 or sw < 16:
        return crop_gray
    cleaned = crop_gray.copy()
    if crop_bin is None or crop_bin.shape != crop_gray.shape:
        bin_mask = (crop_gray < 175).astype(np.uint8) * 255
    else:
        bin_mask = crop_bin
    hk = cv2.getStructuringElement(cv2.MORPH_RECT, (max(40, sw // 10), 1))
    vk = cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(16, min(32, int(sh * 0.65)))))
    h_mask = cv2.morphologyEx(bin_mask, cv2.MORPH_OPEN, hk)
    v_mask = cv2.morphologyEx(bin_mask, cv2.MORPH_OPEN, vk)
    line_mask = cv2.dilate(
        cv2.bitwise_or(h_mask, v_mask),
        cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)),
        iterations=1,
    )
    cleaned[line_mask > 0] = 255
    return cleaned


def _trim_isolated_border_specks(crop_gray: np.ndarray) -> np.ndarray:
    """Drop narrow isolated ink fragments (e.g. a leftover 1-10px vertical
    box border segment) separated by a wide blank gap (>= 40px) from the main
    title text, while preserving all multi-character text clusters.
    """
    ink = crop_gray < 175
    if not np.any(ink):
        return crop_gray
    col_has_ink = np.any(ink, axis=0)
    cw = crop_gray.shape[1]
    runs: List[Tuple[int, int]] = []
    in_run = False
    start = 0
    for x, flag in enumerate(col_has_ink):
        if flag and not in_run:
            start = x
            in_run = True
        elif not flag and in_run:
            runs.append((start, x))
            in_run = False
    if in_run:
        runs.append((start, cw))
    if len(runs) <= 1:
        return crop_gray

    # Group runs separated by < 40px into horizontal clusters
    clusters: List[Tuple[int, int]] = [runs[0]]
    for r0, r1 in runs[1:]:
        if r0 - clusters[-1][1] < 40:
            clusters[-1] = (clusters[-1][0], r1)
        else:
            clusters.append((r0, r1))
    if len(clusters) <= 1:
        return crop_gray

    # Drop only narrow stray vertical border/speck clusters (< 14px wide)
    real_clusters = [c for c in clusters if (c[1] - c[0]) >= 14]
    if not real_clusters:
        return crop_gray
    x0 = max(0, real_clusters[0][0] - 4)
    x1 = min(cw, real_clusters[-1][1] + 5)
    return crop_gray[:, x0:x1]


def _ocr_title_crop(crop_gray: np.ndarray) -> str:
    """Upscale a grayscale title crop (2.5x with 16px white padding) and run the
    active OCR engine on it.
    """
    if crop_gray is None or crop_gray.size == 0:
        return ""
    if crop_gray.shape[0] < 6 or crop_gray.shape[1] < 12:
        return ""
    if _detect_blank_or_dash(crop_gray) is not None:
        return ""

    crop_gray = _trim_isolated_border_specks(crop_gray)

    # Trim excess blank horizontal/vertical margins around ink before upscaling
    ink = crop_gray < 175
    if not np.any(ink):
        return ""
    ys, xs = np.where(ink)
    ch, cw = crop_gray.shape
    y0 = max(0, int(ys.min()) - 4)
    y1 = min(ch, int(ys.max()) + 5)
    x0 = max(0, int(xs.min()) - 6)
    x1 = min(cw, int(xs.max()) + 7)
    tight = crop_gray[y0:y1, x0:x1]
    if tight.shape[0] < 6 or tight.shape[1] < 12:
        return ""

    scale = 2.5
    if tight.shape[1] * scale > 1800:
        scale = max(1.0, 1800.0 / float(tight.shape[1]))
    up = cv2.resize(tight, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    # Guarantee enough vertical height for text detectors (RapidOCR rounds to /32)
    pad_y = max(16, (48 - up.shape[0]) // 2) if up.shape[0] < 48 else 16
    padded = cv2.copyMakeBorder(
        up, pad_y, pad_y, 16, 16, cv2.BORDER_CONSTANT, value=255
    )

    if HAS_RAPIDOCR:
        reader = _get_rapid_reader()
        # Primary: tight single-line patches through RapidOCR's recognizer so
        # word spacing (e.g. "ONEMARK RECEPTION TABLE") stays crisp and intact.
        line_patches = _split_ink_line_patches(tight, "title")
        pieces = []
        text_rec = getattr(reader, "text_rec", None)
        for lp in line_patches:
            if lp.shape[0] < 4 or lp.shape[1] < 4:
                continue
            lp_padded = _upscale_and_pad(lp, min_height=48, pad=16, pad_y=6)
            lp_bgr = cv2.cvtColor(lp_padded, cv2.COLOR_GRAY2BGR)
            try:
                if callable(text_rec):
                    rec_out, _ = text_rec([lp_bgr])
                    if rec_out and rec_out[0] and str(rec_out[0][0]).strip():
                        pieces.append(str(rec_out[0][0]).strip())
                else:
                    t_rec, _ = _rapid_rec_single(reader, lp)
                    if t_rec:
                        pieces.append(t_rec)
            except Exception:
                continue
        if pieces:
            return " ".join(pieces)

        # Fallback: full det+rec on 2.5x upscaled crop with 16px white padding
        bgr = cv2.cvtColor(padded, cv2.COLOR_GRAY2BGR)
        try:
            res, _ = reader(bgr)
            txt, _ = _parse_rapid_det_output(res)
            if txt:
                return txt
        except Exception:
            pass
        return ""

    if HAS_EASYOCR:
        reader = _get_easy_reader()
        results = reader.readtext(padded)
        if results:
            items = []
            for box, text, conf in results:
                t = str(text).strip()
                if t:
                    ys = [p[1] for p in box]
                    xs = [p[0] for p in box]
                    items.append((float(np.mean(ys)), float(min(xs)), t, float(conf)))
            if items:
                items.sort(key=lambda it: (round(it[0] / 20.0), it[1]))
                return " ".join(it[2] for it in items)
        return ""

    if HAS_TESSERACT:
        pt = _get_pytesseract()
        data = pt.image_to_data(
            padded, config="--psm 6", output_type=pt.Output.DICT
        )
        toks = [
            t.strip()
            for t, c in zip(data["text"], data["conf"])
            if t.strip() and float(c) >= 0
        ]
        return " ".join(toks)

    return ""


def _extract_project_title_above_header(
    warped_gray: np.ndarray,
    warped_bin: np.ndarray,
    header_y_top: int,
    x_lines: List[int],
    title_bands: List[Tuple[int, int]],
) -> str:
    """Extract and clean the project title banner from the warped strip above
    `header_y_top`.
    """
    strip_bottom = max(0, int(header_y_top) - 4)
    if strip_bottom < 14:
        return ""

    h_img, w_img = warped_gray.shape
    x_lo = max(0, x_lines[0]) if x_lines else 0
    x_hi = min(w_img, x_lines[-1]) if x_lines else w_img
    table_w = max(1, x_hi - x_lo)

    candidate_crops: List[np.ndarray] = []

    # 1) Detected wide merged title band(s) from horizontal grid lines above header
    for ty1, ty2 in reversed(title_bands):
        if ty2 <= header_y_top + 2 and (ty2 - ty1) >= 18:
            crop = _shave_cell_crop(warped_gray, x_lo, ty1, x_hi, ty2)
            crop = _remove_grid_lines_from_strip(crop)
            if crop.size > 0 and _detect_blank_or_dash(crop) is None:
                candidate_crops.append(crop)

    # 2) Widest rectangular bordered title box inside the top strip [0 : header_y_top - 4]
    strip_bin = warped_bin[:strip_bottom, :]
    if strip_bin.size > 0:
        dil = cv2.dilate(
            strip_bin, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1
        )
        cnts, _ = cv2.findContours(dil, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        box_cands: List[Tuple[int, int, int, int]] = []
        for c in cnts:
            bx, by, bw, bh = cv2.boundingRect(c)
            if bw >= int(table_w * 0.30) and 22 <= bh <= strip_bottom:
                box_cands.append((bx, by, bw, bh))
        box_cands.sort(key=lambda b: b[2], reverse=True)
        for bx, by, bw, bh in box_cands[:2]:
            inset_x = min(6, max(4, bw // 40))
            inset_y = min(6, max(4, bh // 10))
            x1 = max(0, bx + inset_x)
            y1 = max(0, by + inset_y)
            x2 = min(w_img, bx + bw - inset_x)
            y2 = min(strip_bottom, by + bh - inset_y)
            if x2 - x1 > 12 and y2 - y1 > 10:
                box_crop = _shave_cell_crop(warped_gray, x1, y1, x2, y2)
                box_crop = _remove_grid_lines_from_strip(box_crop)
                if box_crop.size > 0 and _detect_blank_or_dash(box_crop) is None:
                    candidate_crops.append(box_crop)

    # 3) Full top strip with horizontal & vertical box border lines removed
    strip_gray = warped_gray[:strip_bottom, x_lo:x_hi]
    strip_sub_bin = warped_bin[:strip_bottom, x_lo:x_hi]
    if strip_gray.size > 0 and strip_gray.shape[0] >= 12 and strip_gray.shape[1] >= 24:
        clean_strip = _remove_grid_lines_from_strip(strip_gray, strip_sub_bin)
        if _detect_blank_or_dash(clean_strip) is None:
            candidate_crops.append(clean_strip)

    for crop in candidate_crops:
        raw_txt = _ocr_title_crop(crop)
        cleaned = _clean_project_title(raw_txt)
        if cleaned:
            return cleaned

    return ""


def _extract_table_parts(
    warped_gray: np.ndarray,
    warped_bin: np.ndarray,
    x_lines: List[int],
    y_lines: List[int],
    v_lines: np.ndarray,
) -> Tuple[List[Dict[str, Any]], str]:
    """Run the Grid-Cell OCR Pipeline on a segmented table."""
    num_cols = len(x_lines) - 1
    num_bands = len(y_lines) - 1
    if num_cols < 3 or num_bands < 2:
        return ([], "")

    # 1) Inspect top row bands (first 6 bands) to find header row and optional title
    header_band_idx: Optional[int] = None
    col_map: Dict[int, str] = {}
    title_bands: List[Tuple[int, int]] = []

    max_probe = min(6, num_bands)
    for b_idx in range(max_probe):
        y1, y2 = y_lines[b_idx], y_lines[b_idx + 1]
        bh = y2 - y1
        if bh < 14:
            continue

        interior_v = _count_interior_vlines(v_lines, x_lines, y1, y2)
        if interior_v < 2:
            # Wide merged band sitting above the header row (potential title box)
            crop_full = _shave_cell_crop(warped_gray, x_lines[0], y1, x_lines[-1], y2)
            if _detect_blank_or_dash(crop_full) is None:
                title_bands.append((y1, y2))
            continue

        # Multi-column band: read all cells and check header keywords
        specs = [
            (x_lines[c], y1, x_lines[c + 1], y2, "header")
            for c in range(num_cols)
        ]
        hdr_reads = _read_cells(warped_gray, specs)
        cand_map: Dict[int, str] = {}
        matched_roles = set()
        for c, (txt, _) in enumerate(hdr_reads):
            role = _classify_header_cell(txt)
            if role:
                cand_map[c] = role
                if role != "index":
                    matched_roles.add(role)
        if len(matched_roles) >= 3:
            header_band_idx = b_idx
            col_map = cand_map
            break

    if header_band_idx is None:
        return ([], "")

    # 2) Extract project_title from the warped region above header_y_top
    header_y_top = y_lines[header_band_idx]
    project_title = _extract_project_title_above_header(
        warped_gray, warped_bin, header_y_top, x_lines, title_bands
    )

    # 3) Identify candidate data bands after header_band_idx
    post_bands = [
        (b_idx, y_lines[b_idx], y_lines[b_idx + 1])
        for b_idx in range(header_band_idx + 1, num_bands)
    ]
    if not post_bands:
        return ([], project_title)

    # Compute median height of multi-column data rows (excludes thin spacers)
    multi_col_heights = [
        (y2 - y1)
        for _, y1, y2 in post_bands
        if (y2 - y1) >= 16 and _count_interior_vlines(v_lines, x_lines, y1, y2) >= 2
    ]
    all_heights = [(y2 - y1) for _, y1, y2 in post_bands if (y2 - y1) >= 16]
    median_data_row_h = float(
        np.median(multi_col_heights or all_heights or [40.0])
    )

    data_bands: List[Tuple[int, int]] = []
    for _, y1, y2 in post_bands:
        bh = y2 - y1
        if bh < 0.55 * median_data_row_h:
            continue  # Skip thin spacer bands
        if _count_interior_vlines(v_lines, x_lines, y1, y2) < 2:
            continue  # Skip merged bottom note banners
        data_bands.append((y1, y2))

    if not data_bands:
        return ([], project_title)

    # 4) Batch-OCR all relevant columns for all candidate data rows in one shot
    read_cols = [
        (c, role)
        for c, role in sorted(col_map.items())
        if role != "index"
    ]
    batch_specs: List[Tuple[int, int, int, int, str]] = []
    for y1, y2 in data_bands:
        for c, role in read_cols:
            batch_specs.append((x_lines[c], y1, x_lines[c + 1], y2, role))

    batch_reads = _read_cells(warped_gray, batch_specs)
    stride = len(read_cols)

    parts: List[Dict[str, Any]] = []
    for r_idx in range(len(data_bands)):
        row_cells: Dict[str, Tuple[str, float]] = {}
        row_slice = batch_reads[r_idx * stride : (r_idx + 1) * stride]
        for (_, role), (txt, conf) in zip(read_cols, row_slice):
            row_cells[role] = (txt, conf)

        # Skip bottom note banners if any slipped through with vertical rules
        full_row_lower = " ".join(t for t, _ in row_cells.values()).lower()
        if any(phrase in full_row_lower for phrase in BANNER_SKIP_PHRASES):
            continue

        # Parse Length and Width (required for a valid data row)
        l_raw, lc = row_cells.get("length", ("", 0.0))
        w_raw, wc = row_cells.get("width", ("", 0.0))
        L, lc = _parse_numeric_cell(l_raw, lc)
        W, wc = _parse_numeric_cell(w_raw, wc)
        if L is None and W is None:
            continue
        if L is None:
            L, lc = 0.0, 0.4
        if W is None:
            W, wc = 0.0, 0.4

        # Part name
        pn_raw, nc = row_cells.get("part_name", ("", 0.5))
        part_name = re.sub(r"\s+", " ", pn_raw).strip().rstrip(".,;:")
        if not part_name:
            part_name = f"Panel {len(parts) + 1}"
            nc = min(nc, 0.5)

        # Quantity
        q_raw, qc = row_cells.get("quantity", ("", 0.6))
        qty_val, qc = _parse_numeric_cell(q_raw, qc)
        if qty_val is None:
            qty_val, qc = 1.0, 0.6

        # Material
        m_raw, mc = row_cells.get("material", ("", 0.6))
        material_clean = _clean_material(m_raw)
        if not material_clean:
            material_clean = "18mm Marine Plywood"
            mc = 0.6

        # Thickness: explicit column if present and numeric, else from material text
        if "thickness" in row_cells and row_cells["thickness"][0].strip():
            t_val, tc = _parse_numeric_cell(*row_cells["thickness"])
            if t_val is None:
                t_val = _extract_thickness_from_material(material_clean)
                tc = mc if t_val is not None else 0.6
                if t_val is None:
                    t_val = 18.0
        else:
            t_ext = _extract_thickness_from_material(material_clean)
            if t_ext is not None:
                t_val, tc = float(t_ext), mc
            else:
                t_val, tc = 18.0, 0.6

        # Edgeband & Groove
        eb_raw, _ = row_cells.get("edgeband", ("", 1.0))
        corner_val = _clean_edgeband(eb_raw)

        gr_raw, _ = row_cells.get("groove", ("-", 1.0))
        groove_clean = re.sub(r"\s+", " ", gr_raw).strip() or "-"

        # Sanity bounds -> flag suspicious cells below CONFIDENCE_THRESHOLD
        if qty_val != int(qty_val) or not (1 <= qty_val <= 200):
            qc = min(qc, 0.5)
        if not (20 <= L <= 3600):
            lc = min(lc, 0.5)
        if not (20 <= W <= 3600):
            wc = min(wc, 0.5)
        if t_val not in VALID_THICKNESSES:
            tc = min(tc, 0.5)

        qty_int = max(1, int(round(qty_val)))
        L_out = _fmt_dim(L)
        W_out = _fmt_dim(W)
        T_out = _fmt_dim(t_val)

        conf = {
            "part_name": float(nc),
            "quantity": float(qc),
            "length": float(lc),
            "width": float(wc),
            "thickness": float(tc),
            "material": float(mc),
        }

        parts.append(
            {
                "id": f"ocr-{len(parts) + 1}",
                "part_name": part_name,
                "part": part_name,
                "quantity": qty_int,
                "qty": qty_int,
                "length": L_out,
                "l": L_out,
                "width": W_out,
                "w": W_out,
                "thickness": T_out,
                "h": T_out,
                "corner": corner_val,
                "groove": groove_clean,
                "material": material_clean,
                "source_jobs": ["OCR Scan"],
                "confidence": round(min(conf.values()), 3),
                **{f"{k}_confidence": round(v, 3) for k, v in conf.items()},
            }
        )

    return (parts, project_title)


# --------------------------------------------------------------------------
# 5. Whole-image fallback pipeline (for borderless / plain-paper lists)
# --------------------------------------------------------------------------
def read_words(img: np.ndarray) -> Tuple[List[Dict[str, Any]], str]:
    """Read words with bounding boxes from a whole grayscale/BGR image."""
    _ensure_vision_libs()
    if HAS_RAPIDOCR:
        reader = _get_rapid_reader()
        bgr = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR) if img.ndim == 2 else img
        res, _ = reader(bgr, use_det=True, use_cls=False, use_rec=True)
        if bgr is not img:
            del bgr
        words: List[Dict[str, Any]] = []
        for item in res or []:
            if len(item) >= 3:
                box, text, conf = item[0], str(item[1]).strip(), float(item[2])
                if text:
                    xs = [p[0] for p in box]
                    ys = [p[1] for p in box]
                    words.append(
                        {
                            "text": text,
                            "conf": conf,
                            "x": float(min(xs)),
                            "y": float(min(ys)),
                            "w": float(max(xs) - min(xs)),
                            "h": float(max(ys) - min(ys)),
                        }
                    )
        return words, "rapidocr"

    if HAS_EASYOCR:
        reader = _get_easy_reader()
        words = []
        for box, text, conf in reader.readtext(img):
            xs = [p[0] for p in box]
            ys = [p[1] for p in box]
            words.append(
                {
                    "text": text,
                    "conf": float(conf),
                    "x": float(min(xs)),
                    "y": float(min(ys)),
                    "w": float(max(xs) - min(xs)),
                    "h": float(max(ys) - min(ys)),
                }
            )
        return words, "easyocr"

    if HAS_TESSERACT:
        pt = _get_pytesseract()
        d = pt.image_to_data(
            img, config="--psm 6", output_type=pt.Output.DICT
        )
        words = []
        for i, t in enumerate(d["text"]):
            t = t.strip()
            if t and float(d["conf"][i]) >= 0:
                words.append(
                    {
                        "text": t,
                        "conf": float(d["conf"][i]) / 100.0,
                        "x": d["left"][i],
                        "y": d["top"][i],
                        "w": d["width"][i],
                        "h": d["height"][i],
                    }
                )
        return words, "tesseract"

    raise RuntimeError(
        "No OCR engine available. Install rapidocr-onnxruntime, easyocr, or pytesseract."
    )


def group_rows(words: List[Dict[str, Any]]) -> List[List[Dict[str, Any]]]:
    if not words:
        return []
    _ensure_vision_libs()
    med_h = float(np.median([w["h"] for w in words])) or 10.0
    rows: List[List[Dict[str, Any]]] = []
    for w in sorted(words, key=lambda w: w["y"] + w["h"] / 2):
        cy = w["y"] + w["h"] / 2
        if (
            rows
            and abs(cy - np.mean([r["y"] + r["h"] / 2 for r in rows[-1]]))
            < med_h * 0.6
        ):
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w["x"]) for r in rows]


_NUM = re.compile(r"\d+(?:[.,]\d+)?")
_EDGEBAND_TOKEN = re.compile(
    r"^(?:[12][LW](?:,[12][LW])?|edge\s*[124]x|all\s*sides?)$", re.I
)
_MM_THICK_TOKEN = re.compile(r"^(\d+(?:\.\d+)?)mm$", re.I)


def _fix_digits(t: str) -> str:
    """Common OCR mix-ups inside number-like tokens (O->0, l->1, S->5 ...)."""
    if re.fullmatch(r"[0-9OolI|SsBZgq.,xX*×]+", t) and re.search(r"\d", t):
        return t.translate(DIGIT_TRANSLATION)
    return t


def parse_row(row: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    toks = []
    for w in row:
        for sub in str(w["text"]).split():
            fixed = _fix_digits(sub)
            if re.search(r"\d\s*[xX×*]\s*\d", fixed):
                pieces = re.split(r"[xX×*]", fixed)
            else:
                pieces = [fixed]
            for piece in pieces:
                if piece.strip():
                    toks.append((piece.strip(), w["conf"]))
    if (
        not toks
        or {t.lower().strip(":.") for t, _ in toks} & HEADER_WORDS
        and not any(_NUM.fullmatch(t) for t, _ in toks)
    ):
        return None

    # Strip leading sequential row-index token (e.g. "1", "#1", "1.")
    if (
        len(toks) >= 2
        and re.fullmatch(r"#?\d{1,2}\.?", toks[0][0])
        and re.search(r"[A-Za-z]", toks[1][0])
    ):
        lead_num = int(re.sub(r"[^0-9]", "", toks[0][0]))
        if 1 <= lead_num <= 99:
            toks = toks[1:]

    name_parts, nums, mat_text, name_conf = [], [], [], []
    corner_val: Optional[str] = None
    mat_thickness: Optional[Tuple[float, float]] = None

    i = 0
    while i < len(toks):
        t, c = toks[i]
        if nums and i + 1 < len(toks):
            pair_text = f"{t} {toks[i + 1][0]}"
            if re.fullmatch(r"all\s+sides?", pair_text, re.I):
                corner_val = "all sides"
                i += 2
                continue
            if re.fullmatch(r"edge\s+[124]x", pair_text, re.I):
                corner_val = f"Edge {toks[i + 1][0].lower()}"
                i += 2
                continue

        if nums and re.fullmatch(r"[-–—]+", t):
            i += 1
            continue

        mm_match = _MM_THICK_TOKEN.fullmatch(t)
        if nums and mm_match:
            if mat_thickness is None:
                mat_thickness = (float(mm_match.group(1)), c)
            mat_text.append((t, c))
            i += 1
            continue

        if nums and _EDGEBAND_TOKEN.fullmatch(t):
            corner_val = _clean_edgeband(t)
            i += 1
            continue

        if _NUM.fullmatch(t) and not mat_text:
            nums.append((float(t.replace(",", ".")), c))
        elif any(re.search(p, t, re.I) for p, _ in MATERIALS):
            mat_text.append((t, c))
        elif not nums and re.search(r"[A-Za-z]", t):
            name_parts.append(t)
            name_conf.append(c)
        elif nums and re.fullmatch(r"(mm|pcs|pc)\.?", t, re.I):
            i += 1
            continue
        elif mat_text and re.search(r"[A-Za-z0-9]", t):
            mat_text.append((t, c))
        elif nums and re.search(r"[A-Za-z]", t) and len(nums) >= 2:
            mat_text.append((t, c))
        i += 1

    if len(nums) < 2 or not name_parts:
        return None

    vals = [v for v, _ in nums]
    cfs = [c for _, c in nums]
    if len(vals) >= 4:
        qi, li, wi, ti = 0, 1, 2, 3
    elif len(vals) == 3 and vals[0] <= 50 and vals[1] > 50:
        qi, li, wi, ti = 0, 1, 2, None
    elif len(vals) == 3:
        qi, li, wi, ti = None, 0, 1, 2
    else:
        qi, li, wi, ti = None, 0, 1, None

    get = lambda idx, d: (vals[idx], cfs[idx]) if idx is not None else (d, 0.6)
    qty, qc = get(qi, 1)
    L, lc = get(li, 0)
    W, wc = get(wi, 0)
    if ti is not None:
        T, tc = vals[ti], cfs[ti]
    elif mat_thickness is not None:
        T, tc = mat_thickness
    else:
        T, tc = 18, 0.6

    material = None
    mtext = _clean_material(" ".join(t for t, _ in mat_text))
    if mtext:
        matched_canonical = None
        for pat, name in MATERIALS:
            if re.search(pat, mtext, re.I):
                matched_canonical = name
                break
        if matched_canonical and (len(mat_text) > 1 or _MM_THICK_TOKEN.search(mtext)):
            material = mtext
        else:
            material = matched_canonical or mtext
    mc = float(np.mean([c for _, c in mat_text])) if mat_text else 0.6

    # Sanity checks
    if qty != int(qty) or not (1 <= qty <= 200):
        qc = min(qc, 0.5)
    if not (20 <= L <= 3600):
        lc = min(lc, 0.5)
    if not (20 <= W <= 3600):
        wc = min(wc, 0.5)
    if T not in VALID_THICKNESSES:
        tc = min(tc, 0.5)

    nc = float(np.mean(name_conf)) if name_conf else 0.5
    conf = {
        "part_name": nc,
        "quantity": qc,
        "length": lc,
        "width": wc,
        "thickness": tc,
        "material": mc,
    }
    return {
        "part_name": " ".join(name_parts),
        "part": " ".join(name_parts),
        "quantity": int(qty),
        "qty": int(qty),
        "length": _fmt_dim(L),
        "l": _fmt_dim(L),
        "width": _fmt_dim(W),
        "w": _fmt_dim(W),
        "thickness": _fmt_dim(T),
        "h": _fmt_dim(T),
        "material": material or "18mm Marine Plywood",
        "corner": corner_val or "None",
        "groove": "-",
        "source_jobs": ["OCR Scan"],
        "confidence": round(min(conf.values()), 3),
        **{f"{k}_confidence": round(v, 3) for k, v in conf.items()},
    }


# --------------------------------------------------------------------------
# 6. Public entry points
# --------------------------------------------------------------------------
def process_ocr_sheet(
    image_path: str, project_id: str = "job-ocr-default"
) -> Dict[str, Any]:
    with _OCR_LOCK:
        _log_rss("request_start")
        _ensure_vision_libs()
        img = None
        norm_gray = None
        grid_bin = None
        warped_gray = None
        warped_bin = None
        h_lines = None
        v_lines = None
        try:
            img = cv2.imread(image_path)
            if img is None:
                raise ValueError("Could not read the image file.")

            # Enforce strict 1050px decoded resolution cap before any preprocessing
            img = _cap_image_dim(img, max_dim=MAX_OCR_IMAGE_DIM)

            # Encode compact review preview early so full 3-channel `img` can be freed
            # immediately before perspective warping & ONNX inference.
            ok, buf = cv2.imencode(
                ".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 80]
            )
            preview = (
                "data:image/jpeg;base64," + base64.b64encode(buf).decode()
                if ok
                else None
            )
            del buf

            engine = _active_engine_name()
            norm_gray, grid_bin = preprocess_dual(img)
            del img
            img = None
            _log_rss("after_decode_resize")

            warped_gray, warped_bin, warped_ok = straighten_table(norm_gray, grid_bin)
            del grid_bin
            grid_bin = None

            x_lines: List[int] = []
            y_lines: List[int] = []
            if warped_ok:
                x_lines, y_lines, h_lines, v_lines = detect_table_grid(warped_bin)
                del h_lines
                h_lines = None
            _log_rss("after_grid_detect")

            # Ensure OCR engine is lazily initialized before running inference
            if HAS_RAPIDOCR:
                _get_rapid_reader()
            elif HAS_EASYOCR:
                _get_easy_reader()
            _log_rss("after_engine_init")

            parts: List[Dict[str, Any]] = []
            project_title: str = ""

            if warped_ok and len(y_lines) >= 4 and len(x_lines) >= 4 and v_lines is not None:
                parts, project_title = _extract_table_parts(
                    warped_gray, warped_bin, x_lines, y_lines, v_lines
                )

            if v_lines is not None:
                del v_lines
                v_lines = None
            if warped_gray is not norm_gray:
                del warped_gray
            warped_gray = None
            del warped_bin
            warped_bin = None

            # Borderless / fallback path if no grid table was extracted (never upscale full page)
            if not parts:
                words, engine = read_words(norm_gray)
                grouped = group_rows(words)
                for row in grouped:
                    p = parse_row(row)
                    if p:
                        p["id"] = f"ocr-{len(parts) + 1}"
                        parts.append(p)
                    elif not parts and not project_title:
                        row_txt = " ".join(
                            str(w.get("text", "")).strip() for w in row
                        )
                        cand_title = _clean_project_title(row_txt)
                        if cand_title:
                            project_title = cand_title

            _log_rss("after_inference")

            del norm_gray
            norm_gray = None

            flagged = sum(
                1
                for p in parts
                for k in ("part_name", "quantity", "length", "width", "thickness")
                if p[f"{k}_confidence"] < CONFIDENCE_THRESHOLD
            )
            return {
                "status": "ok",
                "engine": engine,
                "project_id": project_id,
                "project_title": project_title or "",
                "parts": parts,
                "rows": parts,
                "flagged_cells": flagged,
                "imageUrl": preview,
            }
        finally:
            del img, norm_gray, grid_bin, warped_gray, warped_bin, h_lines, v_lines
            _release_memory()
            _log_rss("after_cleanup")


# Backwards-compatible name used by tests/benchmark_suite.py
def extract_cutlist_from_image(image_path: str, *_, **__) -> Dict[str, Any]:
    return process_ocr_sheet(image_path)
