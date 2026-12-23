import PDFDocument from 'pdfkit';
import { GeneratedChartArtifact } from './reports.charts';
import { prepareRenderContext, sanitizeRenderText } from './reports.renderer.common';
import { CanonicalReportDocument } from './reports.types';

const PAGE_MARGIN = 54;
const NAVY = '#1e3a8a';
const SLATE = '#334155';
const MUTED = '#64748b';
const BORDER = '#cbd5e1';
const LIGHT_BG = '#f8fafc';
const WARN_BG = '#fef3c7';
const WARN_TEXT = '#92400e';

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 24;
  if (doc.y + neededHeight > bottomLimit) {
    doc.addPage();
  }
}

function drawTable(
  doc: PDFKit.PDFDocument,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const usableWidth = doc.page.width - PAGE_MARGIN * 2;
  const colCount = Math.max(1, headers.length);
  const colWidth = usableWidth / colCount;
  const rowHeight = 22;

  const drawHeaderRow = () => {
    ensureSpace(doc, rowHeight * 2);
    const startY = doc.y;
    doc.save();
    doc.rect(PAGE_MARGIN, startY, usableWidth, rowHeight).fill(NAVY);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9);
    headers.forEach((h, i) => {
      doc.text(sanitizeRenderText(h), PAGE_MARGIN + i * colWidth + 6, startY + 6, {
        width: colWidth - 12,
        ellipsis: true,
        lineBreak: false,
      });
    });
    doc.restore();
    doc.y = startY + rowHeight;
  };

  drawHeaderRow();

  rows.forEach((row, rIdx) => {
    const bottomLimit = doc.page.height - doc.page.margins.bottom - 28;
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      drawHeaderRow();
    }
    const y = doc.y;
    doc.save();
    if (rIdx % 2 === 1) {
      doc.rect(PAGE_MARGIN, y, usableWidth, rowHeight).fill(LIGHT_BG);
    }
    doc.rect(PAGE_MARGIN, y, usableWidth, rowHeight).strokeColor(BORDER).lineWidth(0.5).stroke();
    doc.fillColor('#0f172a').font('Helvetica').fontSize(9);
    headers.forEach((_h, cIdx) => {
      const cellVal = row[cIdx] !== undefined ? sanitizeRenderText(row[cIdx]) : '';
      doc.text(cellVal, PAGE_MARGIN + cIdx * colWidth + 6, y + 6, {
        width: colWidth - 12,
        ellipsis: true,
        lineBreak: false,
      });
    });
    doc.restore();
    doc.y = y + rowHeight;
  });

  doc.moveDown(0.6);
}

export async function renderCanonicalDocumentToPdf(
  document: CanonicalReportDocument,
  charts: GeneratedChartArtifact[] = []
): Promise<Buffer> {
  const ctx = prepareRenderContext(document, charts);
  const { metadata } = ctx.document;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE_MARGIN,
      bufferPages: true,
      info: {
        Title: sanitizeRenderText(metadata.title),
        Author: 'CommandCenter Report Intelligence',
        Subject: `${metadata.scopeType} report (${metadata.periodStart} to ${metadata.periodEnd})`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const usableWidth = doc.page.width - PAGE_MARGIN * 2;

    // 1. Title Page
    doc.rect(0, 0, doc.page.width, 110).fill(NAVY);
    doc
      .fillColor('#ffffff')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text('COMMANDCENTER • REPORT INTELLIGENCE', PAGE_MARGIN, 42);
    doc
      .font('Helvetica')
      .fontSize(10)
      .text('Evidence-Backed Academic & Project Execution Report', PAGE_MARGIN, 62);

    doc.y = 150;
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(22).text(sanitizeRenderText(metadata.title), {
      width: usableWidth,
    });
    doc.moveDown(0.6);
    doc
      .fillColor(MUTED)
      .font('Helvetica')
      .fontSize(11)
      .text(
        `Scope: ${metadata.scopeType.toUpperCase()}  |  Team / Unit: ${sanitizeRenderText(metadata.teamName)}`,
        { width: usableWidth }
      );
    doc.moveDown(0.3);
    doc.text(`Reporting Period: ${metadata.periodStart} to ${metadata.periodEnd}  |  Snapshot v${metadata.snapshotVersion}`);

    if (ctx.requiresReview) {
      doc.moveDown(1);
      const warnY = doc.y;
      doc.rect(PAGE_MARGIN, warnY, usableWidth, 42).fill(WARN_BG);
      doc
        .fillColor(WARN_TEXT)
        .font('Helvetica-Bold')
        .fontSize(10)
        .text('INTERNAL PREVIEW — REQUIRES HUMAN REVIEW', PAGE_MARGIN + 12, warnY + 8);
      doc
        .font('Helvetica')
        .fontSize(9)
        .text(
          'One or more AI-synthesized sections failed verification and fell back to deterministic facts.',
          PAGE_MARGIN + 12,
          warnY + 23
        );
      doc.y = warnY + 54;
    }

    doc.moveDown(1.2);
    doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(11).text('Authors & Contributors');
    doc.moveDown(0.3);
    if (metadata.authors && metadata.authors.length > 0) {
      metadata.authors.forEach((a) => {
        doc.font('Helvetica').fontSize(10).fillColor(SLATE).text(`• ${sanitizeRenderText(a.fullName)} (${a.role})`);
      });
    } else {
      doc.font('Helvetica').fontSize(10).fillColor(MUTED).text('• No team authors recorded in snapshot.');
    }

    // 2. Table of Contents Page (for 5+ sections)
    if (ctx.sections.length >= 5) {
      doc.addPage();
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(16).text('Table of Contents');
      doc.moveDown(0.6);
      ctx.sections.forEach((sec) => {
        const badge = sec.verificationStatus === 'requires_review' ? '[Requires Review]' : '[Verified]';
        doc
          .font('Helvetica')
          .fontSize(11)
          .fillColor('#0f172a')
          .text(`${sec.title}   `, { continued: true })
          .fillColor(MUTED)
          .fontSize(9)
          .text(badge);
        doc.moveDown(0.35);
      });
    }

    // 3. Nine-Section Body
    doc.addPage();
    ctx.sections.forEach((sec, idx) => {
      if (idx > 0) {
        ensureSpace(doc, 70);
        doc.moveDown(0.6);
      }

      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(14).text(sec.title, { width: usableWidth });
      const ruleY = doc.y + 2;
      doc.moveTo(PAGE_MARGIN, ruleY).lineTo(PAGE_MARGIN + usableWidth, ruleY).strokeColor(BORDER).lineWidth(0.75).stroke();
      doc.y = ruleY + 8;

      const provenanceLabel = sec.isAiGenerated
        ? 'Source: AI-Synthesized (Evidence-Verified)'
        : sec.verificationStatus === 'requires_review'
        ? 'Source: Deterministic Fallback (Requires Review)'
        : 'Source: Deterministic System Record';
      doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(8.5).text(provenanceLabel);
      doc.moveDown(0.4);

      for (const block of sec.blocks) {
        if (block.type === 'heading') {
          ensureSpace(doc, 26);
          doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(11.5).text(sanitizeRenderText(block.text));
          doc.moveDown(0.3);
        } else if (block.type === 'paragraph') {
          ensureSpace(doc, 30);
          doc
            .fillColor('#1e293b')
            .font('Helvetica')
            .fontSize(10)
            .text(sanitizeRenderText(block.text), { width: usableWidth, lineGap: 3.5 });
          doc.moveDown(0.5);
        } else if (block.type === 'list') {
          block.items.forEach((item, iIdx) => {
            ensureSpace(doc, 20);
            const prefix = block.ordered ? `${iIdx + 1}. ` : '• ';
            doc
              .fillColor('#1e293b')
              .font('Helvetica')
              .fontSize(9.5)
              .text(`${prefix}${sanitizeRenderText(item)}`, { width: usableWidth - 10, indent: 8, lineGap: 2.5 });
          });
          doc.moveDown(0.4);
        } else if (block.type === 'callout') {
          ensureSpace(doc, 32);
          doc
            .fillColor(block.tone === 'warning' ? WARN_TEXT : SLATE)
            .font('Helvetica-Oblique')
            .fontSize(9.5)
            .text(`Note: ${sanitizeRenderText(block.text)}`, { width: usableWidth - 12, indent: 8 });
          doc.moveDown(0.4);
        } else if (block.type === 'table') {
          drawTable(doc, block.headers, block.rows);
        } else if (block.type === 'figure') {
          const chart = block.storageKey ? ctx.chartsByKey.get(block.storageKey) : undefined;
          if (chart && chart.pngBuffer.length > 0) {
            ensureSpace(doc, 220);
            const imgY = doc.y;
            doc.image(chart.pngBuffer, PAGE_MARGIN + 20, imgY, {
              fit: [usableWidth - 40, 190],
              align: 'center',
            });
            doc.y = imgY + 195;
            doc
              .fillColor(MUTED)
              .font('Helvetica-Oblique')
              .fontSize(8.5)
              .text(`Figure ${block.figureNumber}: ${sanitizeRenderText(block.caption)}`, {
                width: usableWidth,
                align: 'center',
              });
            doc.moveDown(0.6);
          }
        }
      }

      if (sec.claims && sec.claims.length > 0) {
        ensureSpace(doc, 24);
        doc
          .fillColor(MUTED)
          .font('Helvetica')
          .fontSize(8)
          .text(`Verified Claims: ${sec.claims.length} (backed by saved snapshot evidence)`);
        doc.moveDown(0.4);
      }
    });

    // 4. Stamp Headers, Footers & Page Numbers across all pages after title page
    const range = doc.bufferedPageRange();
    for (let i = 1; i < range.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor(MUTED)
        .font('Helvetica')
        .fontSize(8)
        .text(`CommandCenter • ${sanitizeRenderText(metadata.title).slice(0, 60)}`, PAGE_MARGIN, 24, {
          width: usableWidth,
          lineBreak: false,
        });
      const statusTag = ctx.requiresReview ? 'Internal Preview (Requires Review)' : 'Verified Snapshot';
      doc.text(
        `Page ${i + 1} of ${range.count}  •  Snapshot v${metadata.snapshotVersion}  •  ${statusTag}`,
        PAGE_MARGIN,
        doc.page.height - 34,
        { width: usableWidth, align: 'right', lineBreak: false }
      );
    }

    doc.end();
  });
}
