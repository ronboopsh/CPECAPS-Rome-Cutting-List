# Rome Cabinets — Automated Cutting List & Shop-Floor Coordinator

> **Industrial CNC · CAD · OCR Shop-Floor Coordinator (v2.5)**  
> Bespoke cabinetry cutlist automation, multi-project part consolidation, table-saw rip-cut sorting, OpenCV + EasyOCR paper cutlist intake with human-in-the-loop verification, and 70%-utilization remnant scrap matching.

---

## Quick Start — Running the Website Servers

Run both servers from the **project root** directory (`Cutting list app/`) in two separate terminals.

### Prerequisites
- **Node.js** 18+ and **npm** (for the Vite + React frontend)
- **Python 3.11** recommended (for the FastAPI + EasyOCR backend; prebuilt PyTorch/EasyOCR wheels are supported)

---

### 1. Frontend Web Server (Vite + React + Tailwind CSS)

```bash
npm install
npm run dev -- --port 5173
```

- **App URL:** http://localhost:5173
- **Production build:** `npm run build` (preview with `npm run preview`)

### 2. Backend & OCR API Server (FastAPI + Uvicorn + EasyOCR)

Install Python dependencies once:

```bash
python -m pip install -r backend/requirements.txt
```

Start the API/OCR server from the project root:

```bash
python -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload
```

- **API Base URL:** http://localhost:8000
- **Health Check:** http://localhost:8000/api/diagnostics/health (returns `200 OK`; the top-bar status indicator in the web app will turn **GREEN**)
- **Interactive API Docs (Swagger):** http://localhost:8000/docs
- **OCR Endpoint:** `POST http://localhost:8000/api/upload-ocr` (accepts `.png`, `.jpg`, `.jpeg`, `.webp`, `.bmp`)
- *Note:* The first OCR scan downloads and caches EasyOCR's English model weights, so it may take a few extra seconds on first run.

### 3. Capstone Automated Benchmark & Statistical Evaluation Suite (`tests/`)
```bash
python tests/benchmark_suite.py
```
Generates `tests/logs/RESP_Test_BatchRuns.csv` (and root `RESP_Test_BatchRuns.csv`) with 10 Hz `psutil` hardware telemetry and two-tailed Student's $t$-distribution 95% confidence intervals ($\text{CI}_{95\%} = \bar{x} \pm t_{0.025, n-1} \cdot \frac{s}{\sqrt{n}}$).

---

## Core Modules & Team Ownership

| Engineer | Module Ownership | Key Files |
| :--- | :--- | :--- |
| **Ron Galvez** | Computer Vision & OCR Pipeline, Automated Benchmark Suite | `backend/ocr_service.py`, `tests/benchmark_suite.py` |
| **Benjamin Torres** | CAD Parser & Geometry Sanitizer, Multi-Project Aggregator, Inventory DB | `backend/cad_parser.py`, `backend/aggregator.py`, `backend/inventory_db.py` |
| **Rene De Jesus** | Frontend UI Dashboard & Interactivity, User Documentation | `src/components/CuttingListTable.jsx`, `src/components/CabinetWireframe.jsx`, `src/components/ProjectTray.jsx` |
| **Pamela Calma** | FastAPI Gateway Router, Human-in-the-Loop Modal, Document Exporters | `backend/main.py`, `src/components/OcrReviewModal.jsx`, `src/utils/exporter.js` |

For full architectural rules, data schemas, API contracts, and capstone evaluation metrics, see [`PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md) (mirrored at [`AI_CONTEXT.md`](./AI_CONTEXT.md) and [`CLAUDE.md`](./CLAUDE.md)).
