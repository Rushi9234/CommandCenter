# 08 — AI & Evidence-Backed Generation Strategy (Phase 0.2 Final)

## 1. Claim Validation Against Metric Identity, Scope & Reporting Period
Every AI-generated claim in `report_snapshots.canonical_document` must pass a deterministic **4-point Claim Traceability Validator**:
1. **Evidence Existence:** Every `evidenceId` in `claim.evidenceIds` exists in `report_evidence` for that `(report_id, snapshot_version)`.
2. **Metric Identity & Value Parity:** Any `assertedMetrics: [{ metricKey, value }]` (e.g., `tasksCompletionPct`, `tasksCompleted`, `openBlockersCount`) and numeric values in `claim.text` must match `report_snapshots.metrics_json[metricKey]` (computed via `backend/src/common/metrics.ts`).
3. **Scope Binding:** Claims may only cite evidence whose `snapshot_payload.team_id` (and `subject_user_id` for `individual` scope) matches the report's authorized scope.
4. **Reporting-Period Binding:** Claims referencing completed tasks/submissions must match timestamps within `[report.period_start, report.period_end]`.

Claims failing any check are marked `verified: false` (`unverified_claim`), surfaced in `/reports` for human correction, and **block `POST /submit`**.

## 2. Chart Rasterization & Template Handling
- **Charts:** Deterministic server-side SVG builders rasterized to PNG via **`sharp`** (`^0.33.1`, already installed in `backend/package.json`) and embedded into `CanonicalReportDocument` (`FigureBlock`).
- **Custom Templates:** `.docx` uploads export `.docx` (original layout) + standardized `@react-pdf/renderer` PDF initially; `.pdf` uploads support outline extraction only (`source_type = 'pdf_outline'`).
