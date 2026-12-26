# 12 — Implementation Roadmap (Phase 0.1 Revised — Review Included in MVP)

## Phased Rollout (MVP = Phases 1–2)

| Phase | Scope & Features | Dependencies / DB / APIs | Acceptance Criteria |
|---|---|---|---|
| **Phase 1: Data Snapshot, RBAC & Report Core (MVP Part 1)** | Dedicated `/reports` UI; Individual, Team & Classroom snapshotter; `reports`, `report_snapshots`, `report_evidence`, `report_audit_logs`; Missing-Info detector. | Migration + `/api/reports` CRUD + L1–L4 RBAC. | Zero cross-team or private-log leakage; immutable `report_snapshots` created. |
| **Phase 2: Async IEEE Export, Claim-Validated AI & Basic Teacher Review (MVP Part 2)** | `report_generation_jobs` (`FOR UPDATE SKIP LOCKED` + retry); `CanonicalReportDocument` → IEEE `.docx` + `.pdf` + `sharp` charts; claim-level AI validation; `submit` & Teacher Review Queue (`approved` / `changes_requested`); SHA-256 hashes. | `GroqProvider`, `@vercel/blob`, `docx`, `@react-pdf/renderer`, `report_reviews`. | `202` async generation completes cleanly; fabricated claims blocked; teacher approves & downloads verified PDF/DOCX. |
| **Phase 3: Teacher-Uploaded `.docx` Templates** | Upload `.docx` → OOXML structure extractor → Teacher Schema Approval UI → `docxtemplater` rendering. | `report_templates`, `report_template_versions`, `jszip`, `docxtemplater`. | Teacher approves extracted `.docx` schema and generates layout-preserved `.docx`. |
| **Phase 4: GitHub PR/Commit Proof & Visual Gallery** | GitHub Webhook/App ingestion, PR review attribution, uploaded screenshot/diagram gallery. | New `github` connector module + `report_evidence` linkers. | Merged PRs & commits appear as verified `[E-GH*]` evidence in reports. |
