import { BadRequestError } from '../../common/errors';
import { GeneratedChartArtifact } from './reports.charts';
import { CanonicalReportDocument, CanonicalSection } from './reports.types';

export interface ValidatedRenderContext {
  document: CanonicalReportDocument;
  sections: CanonicalSection[];
  chartsByKey: Map<string, GeneratedChartArtifact>;
  requiresReview: boolean;
}

export function sanitizeRenderText(input: unknown): string {
  return String(input ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim();
}

export function prepareRenderContext(
  document: CanonicalReportDocument,
  charts: GeneratedChartArtifact[] = []
): ValidatedRenderContext {
  if (!document || !document.metadata || !Array.isArray(document.sections) || document.sections.length === 0) {
    throw new BadRequestError('Invalid CanonicalReportDocument: metadata and non-empty sections are required');
  }

  const orderedSections = [...document.sections].sort((a, b) => a.order - b.order);
  const requiresReview = orderedSections.some(
    (s) => s.verificationStatus === 'requires_review' || (s.claims || []).some((c) => !c.verified)
  );

  // Exclude unverified/rejected claims from rendered output
  const sanitizedSections: CanonicalSection[] = orderedSections.map((sec) => ({
    ...sec,
    title: sanitizeRenderText(sec.title || sec.sectionKey),
    claims: (sec.claims || []).filter((c) => c.verified),
  }));

  const chartsByKey = new Map<string, GeneratedChartArtifact>();
  for (const c of charts) {
    chartsByKey.set(`inline:chart:${c.chartType}:${c.sha256}`, c);
  }

  return {
    document,
    sections: sanitizedSections,
    chartsByKey,
    requiresReview,
  };
}
