# 02 — Feasibility Assessment (Phase 0.1 Revised)

## 1. Feasibility Matrix (Verified Against Repository)

| Area | Investigation & Repository Evidence | Classification |
|---|---|---|
| **Data Availability** | `tasks`, `projects`, `goals`, `daily_logs`, `daily_work_submissions`, `blockers`, `guidance`, `work_state_history`, `member_check_ins` exist in Neon PostgreSQL (44 migrations). | **Fully feasible** |
| **Data Accuracy & Verification** | Task approvals (`review` → `done`), `work_state_history`, `daily_work_submissions`, and `guidance` provide server-verified audit trails. GitHub commit/PR verification is **not** yet built. | **Feasible with limitations** |
| **AI Feasibility** | `GroqProvider` (`qwen/qwen3.8-27b`, 15s timeout) and `GeminiProvider` exist. Section-scoped structured prompting with claim-level `[E-...]` traceability and numeric cross-checks is reliable. | **Feasible with limitations** |
| **Template Parsing (DOCX vs PDF)** | `multer` + `@vercel/blob` exist. `.docx` (`jszip` + `fast-xml-parser` + `docxtemplater`) preserves headings, paragraphs, simple tables, headers/footers, and `{{placeholders}}`. Arbitrary `.pdf` layout reproduction is not reliable. | **Feasible with limitations** |
| **Document Generation (IEEE + Custom)** | `CanonicalReportDocument` JSON → `docx` (IEEE DOCX), `docxtemplater` (custom DOCX), and `@react-pdf/renderer` (PDF). Pixel-identical LibreOffice `.docx`→`.pdf` conversion cannot run inside Vercel Serverless. | **Fully feasible** (IEEE DOCX/PDF & Custom DOCX); **Requires additional infrastructure** (LibreOffice Custom DOCX→PDF) |
| **GitHub Integration** | No GitHub OAuth/App or webhook ingestion exists yet. | **Requires additional infrastructure** |
| **Screenshot Collection** | User-uploaded screenshots (`multer` + `@vercel/blob`) work immediately. Automated headless-browser capture requires an external Playwright worker. | **Feasible with limitations** |
| **Database & Async Jobs** | Neon PostgreSQL supports `report_snapshots`, `report_generation_jobs` (`FOR UPDATE SKIP LOCKED` + lease expiry), and `report_audit_logs`. | **Fully feasible** |
| **Security, Scalability & Cost** | Existing RBAC, rate limiters, and `@vercel/blob` scale cleanly within \$0–\$20/month MVP cost. | **Fully feasible** |

## 2. DOCX Template Fidelity Boundaries
- **Preserved:** Document margins, page size, headers/footers, `Heading 1–3` styles, paragraph fonts, standard tables (including repeating row loops `{#tasks}...{/tasks}`), and `{{placeholder}}` tokens.
- **Unsupported / Degraded (Rejected or Flagged at Parse Time):** Macro-enabled `.docm` files (rejected for security), floating absolute-positioned textboxes, SmartArt/WordArt, embedded OLE/ActiveX objects, and arbitrary `.pdf` layout cloning.
