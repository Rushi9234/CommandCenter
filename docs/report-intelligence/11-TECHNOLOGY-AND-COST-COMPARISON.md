# 11 — Technology & Cost Evaluation (Phase 0.2 Final)

| Capability | Final Chosen Technology | Status | Justification |
|---|---|---|---|
| **Job Dispatch & Queue** | **Upstash QStash** + **Neon Postgres (`report_generation_jobs`)** + **Vercel Cron** | Adopted | Serverless-native HTTP push + Postgres source of truth + lease-recovery sweeper. |
| **AI Synthesis** | Existing **`GroqProvider`** + **`GeminiProvider`** | Already in repo | Reuses `aiProviderFactory.ts`, `AbortSignal.timeout(15000)`, zero new AI SDKs. |
| **DOCX Parsing & Custom Fill** | `jszip` + `fast-xml-parser` + `docxtemplater` | Phase 3 add | Pure JS, OOXML-faithful, macro-free. |
| **PDF Outline Extraction** | `pdf-parse` (outline/headings only) | Phase 3 add | Extracts section structure from `.pdf` uploads without layout-cloning claims. |
| **IEEE DOCX & PDF Export** | `docx` + `@react-pdf/renderer` | Phase 2 add | Both consume `CanonicalReportDocument`; runs natively on Vercel Serverless (LibreOffice/Gotenberg deferred). |
| **Chart Rasterization** | **Server-side SVG + `sharp` PNG** | **`sharp` already in repo** | Deterministic, < 100ms per chart, zero headless browser overhead. |
| **Artifact Storage** | **`@vercel/blob`** (private keys + signed/streamed download) | **Already in repo** | Existing dependency (`^0.23.4`), SHA-256 verified. |
| **Future GitHub Proof** | **GitHub App + Webhooks** | Phase 4 | Fine-grained repo permissions + cryptographic webhook verification. |
