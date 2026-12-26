# 13 — Finalized Technical Decisions (Phase 0.2)

All Phase 0.1 open questions are now resolved:

1. **Async Worker Dispatch:** **Upstash QStash** + **Neon PostgreSQL** (`report_generation_jobs` source of truth) + **Vercel Cron** recovery sweeper.
2. **Custom DOCX PDF Output:** Export **`.docx` + standardized `@react-pdf/renderer` PDF** initially; external LibreOffice/Gotenberg deferred.
3. **PDF-Only Template Uploads:** Support **outline extraction (`pdf_outline`)**, not layout cloning.
4. **Future GitHub Verification (Phase 4):** **GitHub App + webhooks**.
5. **Chart Rasterization:** Deterministic **server-side SVG + `sharp` PNG** rasterization.
6. **Job Status Updates (MVP):** **Polling** (`GET /api/reports/:reportId/status` every 2.5s) rather than SSE.
