import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { GeneratedChartArtifact } from './reports.charts';
import { prepareRenderContext, sanitizeRenderText } from './reports.renderer.common';
import { CanonicalReportDocument } from './reports.types';

const NAVY_HEX = '1E3A8A';
const LIGHT_BG_HEX = 'F8FAFC';
const BORDER_HEX = 'CBD5E1';

function buildWordTable(headers: string[], rows: Array<Array<string | number>>): Table {
  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h) =>
        new TableCell({
          shading: { type: ShadingType.CLEAR, fill: NAVY_HEX },
          children: [
            new Paragraph({
              children: [new TextRun({ text: sanitizeRenderText(h), bold: true, color: 'FFFFFF', size: 18 })],
            }),
          ],
        })
    ),
  });

  const dataRows = rows.map(
    (row, idx) =>
      new TableRow({
        children: headers.map(
          (_h, cIdx) =>
            new TableCell({
              shading: idx % 2 === 1 ? { type: ShadingType.CLEAR, fill: LIGHT_BG_HEX } : undefined,
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: row[cIdx] !== undefined ? sanitizeRenderText(row[cIdx]) : '',
                      size: 18,
                    }),
                  ],
                }),
              ],
            })
        ),
      })
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
      left: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
      right: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
      insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
      insideVertical: { style: BorderStyle.SINGLE, size: 4, color: BORDER_HEX },
    },
    rows: [headerRow, ...dataRows],
  });
}

export async function renderCanonicalDocumentToDocx(
  document: CanonicalReportDocument,
  charts: GeneratedChartArtifact[] = []
): Promise<Buffer> {
  const ctx = prepareRenderContext(document, charts);
  const { metadata } = ctx.document;

  const children: Array<Paragraph | Table> = [];

  // 1. Title Page
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: 'COMMANDCENTER • REPORT INTELLIGENCE',
          bold: true,
          color: NAVY_HEX,
          size: 22,
        }),
      ],
      spacing: { after: 200 },
    }),
    new Paragraph({
      heading: HeadingLevel.TITLE,
      children: [new TextRun({ text: sanitizeRenderText(metadata.title), bold: true, size: 44 })],
      spacing: { after: 240 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: `Scope: ${metadata.scopeType.toUpperCase()}  |  Team: ${sanitizeRenderText(metadata.teamName)}  |  Period: ${metadata.periodStart} to ${metadata.periodEnd}`,
          color: '475569',
          size: 22,
        }),
      ],
      spacing: { after: 300 },
    })
  );

  if (ctx.requiresReview) {
    children.push(
      new Paragraph({
        shading: { type: ShadingType.CLEAR, fill: 'FEF3C7' },
        children: [
          new TextRun({
            text: 'INTERNAL PREVIEW — REQUIRES HUMAN REVIEW: One or more sections failed AI verification and fell back to deterministic data.',
            bold: true,
            color: '92400E',
            size: 20,
          }),
        ],
        spacing: { after: 240 },
      })
    );
  }

  children.push(
    buildWordTable(
      ['Metadata Field', 'Value'],
      [
        ['Report ID', metadata.reportId],
        ['Snapshot Version', `v${metadata.snapshotVersion}`],
        ['Generated At', metadata.generatedAt],
        ['Authors', (metadata.authors || []).map((a) => `${a.fullName} (${a.role})`).join(', ') || 'None recorded'],
      ]
    ),
    new Paragraph({ children: [new PageBreak()] })
  );

  // 2. Nine-Section Body
  for (const sec of ctx.sections) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun({ text: sec.title, bold: true, color: NAVY_HEX, size: 28 })],
        spacing: { before: 240, after: 120 },
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: sec.isAiGenerated
              ? 'Source: AI-Synthesized (Evidence-Verified)'
              : sec.verificationStatus === 'requires_review'
              ? 'Source: Deterministic Fallback (Requires Review)'
              : 'Source: Deterministic System Record',
            italics: true,
            color: '64748B',
            size: 16,
          }),
        ],
        spacing: { after: 120 },
      })
    );

    for (const block of sec.blocks) {
      if (block.type === 'heading') {
        children.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            children: [new TextRun({ text: sanitizeRenderText(block.text), bold: true, size: 24 })],
            spacing: { before: 160, after: 80 },
          })
        );
      } else if (block.type === 'paragraph') {
        children.push(
          new Paragraph({
            children: [new TextRun({ text: sanitizeRenderText(block.text), size: 21 })],
            spacing: { after: 140 },
          })
        );
      } else if (block.type === 'list') {
        block.items.forEach((item, idx) => {
          const prefix = block.ordered ? `${idx + 1}. ` : '• ';
          children.push(
            new Paragraph({
              children: [new TextRun({ text: `${prefix}${sanitizeRenderText(item)}`, size: 20 })],
              indent: { left: 360 },
              spacing: { after: 60 },
            })
          );
        });
      } else if (block.type === 'callout') {
        children.push(
          new Paragraph({
            children: [
              new TextRun({
                text: `Note: ${sanitizeRenderText(block.text)}`,
                italics: true,
                color: block.tone === 'warning' ? '92400E' : '334155',
                size: 20,
              }),
            ],
            indent: { left: 240 },
            spacing: { after: 120 },
          })
        );
      } else if (block.type === 'table') {
        children.push(buildWordTable(block.headers, block.rows));
        children.push(new Paragraph({ text: '', spacing: { after: 120 } }));
      } else if (block.type === 'figure') {
        const chart = block.storageKey ? ctx.chartsByKey.get(block.storageKey) : undefined;
        if (chart && chart.pngBuffer.length > 0) {
          const targetWidth = Math.min(520, chart.width);
          const targetHeight = Math.round((targetWidth / chart.width) * chart.height);
          children.push(
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new ImageRun({
                  type: 'png',
                  data: chart.pngBuffer,
                  transformation: { width: targetWidth, height: targetHeight },
                }),
              ],
              spacing: { before: 120, after: 80 },
            }),
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({
                  text: `Figure ${block.figureNumber}: ${sanitizeRenderText(block.caption)}`,
                  italics: true,
                  color: '64748B',
                  size: 18,
                }),
              ],
              spacing: { after: 160 },
            })
          );
        }
      }
    }
  }

  const doc = new Document({
    title: sanitizeRenderText(metadata.title),
    subject: `${metadata.scopeType} report (${metadata.periodStart} to ${metadata.periodEnd})`,
    creator: 'CommandCenter Report Intelligence',
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                children: [
                  new TextRun({
                    text: `CommandCenter • ${sanitizeRenderText(metadata.title).slice(0, 60)}`,
                    color: '64748B',
                    size: 16,
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({ text: 'Page ', size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '64748B' }),
                  new TextRun({ text: ' of ', size: 16, color: '64748B' }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: '64748B' }),
                  new TextRun({
                    text: `  •  Snapshot v${metadata.snapshotVersion}`,
                    size: 16,
                    color: '64748B',
                  }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(doc);
}
