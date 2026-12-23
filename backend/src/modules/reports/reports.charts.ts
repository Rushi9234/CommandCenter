import crypto from 'crypto';
import sharp from 'sharp';
import { BadRequestError } from '../../common/errors';

const MIN_WIDTH = 200;
const MAX_WIDTH = 1600;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 1200;
const MAX_PNG_BYTES = 2 * 1024 * 1024; // 2 MB

export type DeterministicChartType =
  | 'task_completion'
  | 'contributions'
  | 'blocker_distribution'
  | 'timeline_activity';

export interface GeneratedChartArtifact {
  chartType: DeterministicChartType;
  title: string;
  width: number;
  height: number;
  svg: string;
  pngBuffer: Buffer;
  pngBytes: number;
  sha256: string;
}

export function escapeSvgText(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function validateChartDimensions(width: number, height: number): void {
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isInteger(width) || !Number.isInteger(height)) {
    throw new BadRequestError('Chart dimensions must be finite integers');
  }
  if (width < MIN_WIDTH || width > MAX_WIDTH || height < MIN_HEIGHT || height > MAX_HEIGHT) {
    throw new BadRequestError(
      `Chart dimensions out of bounds (allowed width ${MIN_WIDTH}-${MAX_WIDTH}, height ${MIN_HEIGHT}-${MAX_HEIGHT})`
    );
  }
}

export async function renderValidatedSvgChart(params: {
  chartType: DeterministicChartType;
  title: string;
  width: number;
  height: number;
  svgBody: string;
}): Promise<GeneratedChartArtifact> {
  validateChartDimensions(params.width, params.height);

  const safeTitle = escapeSvgText(params.title);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${params.width}" height="${params.height}" viewBox="0 0 ${params.width} ${params.height}">`,
    `<rect width="100%" height="100%" fill="#ffffff"/>`,
    `<text x="20" y="28" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#111827">${safeTitle}</text>`,
    params.svgBody,
    `</svg>`,
  ].join('');

  const pngBuffer = await sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
  if (!pngBuffer || pngBuffer.length === 0 || pngBuffer.length > MAX_PNG_BYTES) {
    throw new BadRequestError('Rendered chart PNG exceeded safe size bounds');
  }
  // Verify PNG signature
  if (
    pngBuffer.length < 8 ||
    pngBuffer[0] !== 0x89 ||
    pngBuffer[1] !== 0x50 ||
    pngBuffer[2] !== 0x4e ||
    pngBuffer[3] !== 0x47
  ) {
    throw new BadRequestError('Rendered chart output is not a valid PNG');
  }

  const sha256 = crypto.createHash('sha256').update(pngBuffer).digest('hex');
  return {
    chartType: params.chartType,
    title: params.title,
    width: params.width,
    height: params.height,
    svg,
    pngBuffer,
    pngBytes: pngBuffer.length,
    sha256,
  };
}

export async function buildHorizontalBarChart(params: {
  chartType: DeterministicChartType;
  title: string;
  bars: Array<{ label: string; value: number; color: string }>;
  width?: number;
  height?: number;
}): Promise<GeneratedChartArtifact> {
  const width = params.width ?? 640;
  const barHeight = 24;
  const gap = 14;
  const computedHeight = Math.max(160, 60 + params.bars.length * (barHeight + gap));
  const height = params.height ?? Math.min(MAX_HEIGHT, computedHeight);
  validateChartDimensions(width, height);

  const maxValue = Math.max(1, ...params.bars.map((b) => Math.max(0, b.value)));
  const chartLeft = 180;
  const maxBarWidth = width - chartLeft - 70;

  const rowsSvg = params.bars
    .map((bar, idx) => {
      const y = 52 + idx * (barHeight + gap);
      const val = Math.max(0, bar.value);
      const barW = Math.round((val / maxValue) * maxBarWidth);
      const label = escapeSvgText(bar.label.slice(0, 26));
      const color = /^#[0-9a-fA-F]{6}$/.test(bar.color) ? bar.color : '#2563eb';
      return [
        `<text x="20" y="${y + 16}" font-family="Arial, sans-serif" font-size="12" fill="#374151">${label}</text>`,
        `<rect x="${chartLeft}" y="${y}" width="${maxBarWidth}" height="${barHeight}" rx="4" fill="#f3f4f6"/>`,
        `<rect x="${chartLeft}" y="${y}" width="${barW}" height="${barHeight}" rx="4" fill="${color}"/>`,
        `<text x="${chartLeft + maxBarWidth + 10}" y="${y + 16}" font-family="Arial, sans-serif" font-size="12" font-weight="bold" fill="#111827">${val}</text>`,
      ].join('');
    })
    .join('');

  return renderValidatedSvgChart({
    chartType: params.chartType,
    title: params.title,
    width,
    height,
    svgBody: rowsSvg,
  });
}
