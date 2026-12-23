import { env } from '../../config/env';
import { getLogger } from '../../common/logging/loggerFactory';
import { AIProvider } from '../ai/providers/aiProvider.interface';
import { getAIProvider } from '../ai/providers/aiProviderFactory';
import { DeterministicReportMetrics, toCalendarDateString } from './reports.pipeline';
import {
  buildSynthesisPromptMessages,
  REPORT_SYNTHESIS_PROMPT_VERSION,
  sanitizeGeneratedNarrative,
} from './reports.prompts';
import {
  AISectionResponse,
  aiSynthesisEnvelopeSchema,
  REPORT_SECTION_KEYS,
} from './reports.synthesis.schema';
import {
  CanonicalClaim,
  CanonicalReportDocument,
  CanonicalSection,
  ReportEvidenceRow,
  ReportRow,
  ReportSnapshotRow,
} from './reports.types';

export type SynthesisErrorCategory =
  | 'timeout'
  | 'rate_limit'
  | 'provider_unavailable'
  | 'invalid_json'
  | 'schema_validation'
  | 'claim_validation'
  | 'unconfigured';

export interface SynthesisOptions {
  provider?: AIProvider;
  providerName?: string;
  modelName?: string;
  timeoutMs?: number;
  maxRetries?: number;
}

const ISO_DATE_IN_TEXT_REGEX = /\b\d{4}-\d{2}-\d{2}\b/g;
const NUMBER_TOKEN_REGEX = /\b\d+(?:\.\d+)?%?\b/g;
const ACHIEVEMENT_VERB_REGEX = /\b(completed|shipped|launched|deployed|achieved|resolved|delivered|finished)\b/i;
const PARTICIPANT_PATTERN_REGEX =
  /(?:\b([A-Z][a-z]{2,20})\s+(?:completed|shipped|launched|deployed|contributed|resolved|led|finished|delivered)\b|\bby\s+([A-Z][a-z]{2,20})\b)/g;

const NON_PARTICIPANT_WORDS = new Set([
  'The', 'This', 'That', 'These', 'Those', 'Team', 'Project', 'System', 'Report', 'Goal', 'Task',
  'Blocker', 'Snapshot', 'Summary', 'Overview', 'Conclusion', 'Timeline', 'Work', 'Progress',
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
]);

function resolveProviderDescriptor(opts?: SynthesisOptions): { providerName: string; modelName: string } {
  if (opts?.providerName && opts?.modelName) {
    return { providerName: opts.providerName, modelName: opts.modelName };
  }
  const active = env.aiProvider;
  if (active === 'none') {
    return { providerName: 'none', modelName: 'null-provider' };
  }
  if (active === 'gemini') {
    return { providerName: 'gemini', modelName: 'gemini-2.5-flash' };
  }
  return { providerName: 'groq', modelName: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b' };
}

export function classifySynthesisError(err: unknown): SynthesisErrorCategory {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  if (msg.includes('timeout') || msg.includes('aborted')) return 'timeout';
  if (msg.includes('429') || msg.includes('rate limit')) return 'rate_limit';
  if (msg.includes('not configured') || msg.includes('missing')) return 'unconfigured';
  if (msg.includes('invalid json')) return 'invalid_json';
  if (msg.includes('schema')) return 'schema_validation';
  return 'provider_unavailable';
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

async function callWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`AI synthesis request timeout after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function validateAISectionAgainstSnapshot(params: {
  aiSection: AISectionResponse;
  report: ReportRow;
  evidence: ReportEvidenceRow[];
  metrics: DeterministicReportMetrics;
}): {
  validSectionLevel: boolean;
  claims: CanonicalClaim[];
  verificationStatus: 'verified' | 'requires_review';
  failureReason?: string;
} {
  const { aiSection, report, evidence, metrics } = params;
  const evidenceById = new Map(
    evidence
      .filter((e) => e.report_id === report.report_id && e.snapshot_version === report.current_snapshot_version)
      .map((e) => [e.evidence_id, e])
  );

  const periodStart = toCalendarDateString(report.period_start) || '';
  const periodEnd = toCalendarDateString(report.period_end) || '';

  // 1. Validate section-level evidenceIds belong to this (report_id, snapshot_version) and are verified
  const sectionEvidenceValid = aiSection.evidenceIds.every((id) => {
    const ev = evidenceById.get(id);
    return Boolean(ev && ev.verified);
  });
  if (!sectionEvidenceValid) {
    return {
      validSectionLevel: false,
      claims: [],
      verificationStatus: 'requires_review',
      failureReason: 'section_references_missing_or_unverified_evidence',
    };
  }

  // 2. Validate section-level assertedMetrics against deterministic metrics
  const sectionMetricsValid = aiSection.assertedMetrics.every(
    (m) => Number.isFinite(m.value) && Number((metrics as any)[m.metricKey]) === Number(m.value)
  );
  if (!sectionMetricsValid) {
    return {
      validSectionLevel: false,
      claims: [],
      verificationStatus: 'requires_review',
      failureReason: 'section_metric_mismatch',
    };
  }

  // 3. Validate each typed claim
  const validatedClaims: CanonicalClaim[] = aiSection.claims.map((c) => {
    const hasEvidence = c.evidenceIds.length > 0;
    const evidenceValid = c.evidenceIds.every((id) => {
      const ev = evidenceById.get(id);
      return Boolean(ev && ev.verified);
    });

    const hasMetrics = Array.isArray(c.assertedMetrics) && c.assertedMetrics.length > 0;
    const metricsValid =
      !c.assertedMetrics ||
      c.assertedMetrics.every(
        (m) => Number.isFinite(m.value) && Number((metrics as any)[m.metricKey]) === Number(m.value)
      );

    // Date check: any YYYY-MM-DD mentioned in claim text must be within [periodStart, periodEnd]
    // or present in the cited evidence payloads.
    const datesInText = c.text.match(ISO_DATE_IN_TEXT_REGEX) || [];
    const datesValid = datesInText.every((d) => {
      const parsed = toCalendarDateString(d);
      if (!parsed) return false;
      if (parsed >= periodStart && parsed <= periodEnd) return true;
      return c.evidenceIds.some((id) => {
        const ev = evidenceById.get(id);
        return ev ? JSON.stringify(ev.snapshot_payload).includes(parsed) : false;
      });
    });

    const isSupported = (hasEvidence || hasMetrics) && evidenceValid && metricsValid && datesValid;
    return {
      claimId: c.claimId,
      text: sanitizeGeneratedNarrative(c.text),
      evidenceIds: c.evidenceIds,
      assertedMetrics: c.assertedMetrics as CanonicalClaim['assertedMetrics'],
      verified: isSupported,
    };
  });

  // 4. Prose-to-claim & factual grounding checks on aiSection.content:
  //    Never allow unverified numbers, dates, achievements, or participant names in prose
  //    even if omitted from assertedMetrics.
  const prose = aiSection.content;
  const verifiedClaims = validatedClaims.filter((c) => c.verified);

  // 4a. Every ISO date in prose must fall within [periodStart, periodEnd] or cited verified evidence
  const proseDates = prose.match(ISO_DATE_IN_TEXT_REGEX) || [];
  const allProseDatesValid = proseDates.every((d) => {
    const parsed = toCalendarDateString(d);
    if (!parsed) return false;
    if (parsed >= periodStart && parsed <= periodEnd) return true;
    return aiSection.evidenceIds.some((id) => {
      const ev = evidenceById.get(id);
      return ev ? JSON.stringify(ev.snapshot_payload).includes(parsed) : false;
    });
  });
  if (!allProseDatesValid) {
    return {
      validSectionLevel: false,
      claims: validatedClaims,
      verificationStatus: 'requires_review',
      failureReason: 'unverified_date_in_prose',
    };
  }

  // 4b. Collect allowed numeric values from deterministic metrics, period dates, and cited verified evidence
  const allowedNumbers = new Set<number>([
    metrics.tasksTotal,
    metrics.tasksCompleted,
    metrics.tasksPending,
    metrics.tasksExcluded,
    metrics.tasksCompletionPct,
    metrics.goalsTotal,
    metrics.goalsCompleted,
    metrics.goalsAvgProgress,
    metrics.blockersTotal,
    metrics.openBlockersCount,
    metrics.resolvedBlockersCount,
    metrics.criticalBlockersCount,
    metrics.submissionsCount,
    metrics.privateLogsCount,
    metrics.unverifiedAttachmentsCount,
  ]);
  for (const dStr of [periodStart, periodEnd, ...proseDates]) {
    const parts = dStr.split('-').map((p) => Number(p));
    for (const part of parts) {
      if (Number.isFinite(part)) allowedNumbers.add(part);
    }
  }
  for (const ev of evidenceById.values()) {
    if (!ev.verified) continue;
    const payloadMatches = JSON.stringify(ev.snapshot_payload).match(/\b\d+(?:\.\d+)?\b/g) || [];
    for (const m of payloadMatches) {
      const n = Number(m);
      if (Number.isFinite(n)) allowedNumbers.add(n);
    }
  }

  const proseNumbers = prose.match(NUMBER_TOKEN_REGEX) || [];
  const hasUnbackedNumber = proseNumbers.some((tok) => {
    const num = Number(tok.replace('%', ''));
    return Number.isFinite(num) && !allowedNumbers.has(num);
  });
  if (hasUnbackedNumber) {
    return {
      validSectionLevel: false,
      claims: validatedClaims,
      verificationStatus: 'requires_review',
      failureReason: 'unverified_numeric_claim_in_prose',
    };
  }

  // 4c. Unsupported achievement/milestone assertions when zero verified completions/submissions exist
  if (
    ACHIEVEMENT_VERB_REGEX.test(prose) &&
    metrics.tasksCompleted === 0 &&
    metrics.goalsCompleted === 0 &&
    metrics.resolvedBlockersCount === 0 &&
    metrics.submissionsCount === 0
  ) {
    return {
      validSectionLevel: false,
      claims: validatedClaims,
      verificationStatus: 'requires_review',
      failureReason: 'unsupported_achievement_claim',
    };
  }

  // 4d. Unsupported participant names in prose
  const knownAuthors = new Set(
    (metrics.contributions || [])
      .flatMap((c) => String(c.fullName || '').split(/\s+/))
      .map((w) => w.trim())
      .filter((w) => w.length >= 3)
  );
  const verifiedPayloadText = Array.from(evidenceById.values())
    .filter((ev) => ev.verified)
    .map((ev) => JSON.stringify(ev.snapshot_payload))
    .join(' ');

  let match: RegExpExecArray | null;
  PARTICIPANT_PATTERN_REGEX.lastIndex = 0;
  while ((match = PARTICIPANT_PATTERN_REGEX.exec(prose)) !== null) {
    const candidate = match[1] || match[2];
    if (
      candidate &&
      !NON_PARTICIPANT_WORDS.has(candidate) &&
      !knownAuthors.has(candidate) &&
      !verifiedPayloadText.includes(candidate)
    ) {
      return {
        validSectionLevel: false,
        claims: validatedClaims,
        verificationStatus: 'requires_review',
        failureReason: 'unsupported_participant_claim',
      };
    }
  }

  // 4e. Any factual statement in prose (number, date, or achievement verb) must be backed by >= 1 verified claim
  const hasFactualProse = proseNumbers.length > 0 || proseDates.length > 0 || ACHIEVEMENT_VERB_REGEX.test(prose);
  if (hasFactualProse && verifiedClaims.length === 0) {
    return {
      validSectionLevel: false,
      claims: validatedClaims,
      verificationStatus: 'requires_review',
      failureReason: 'factual_prose_missing_verified_claim',
    };
  }

  const anyUnverifiedClaim = validatedClaims.some((c) => !c.verified);
  return {
    validSectionLevel: !anyUnverifiedClaim,
    claims: validatedClaims,
    verificationStatus: anyUnverifiedClaim ? 'requires_review' : 'verified',
    failureReason: anyUnverifiedClaim ? 'unsupported_claim_detected' : undefined,
  };
}

export async function synthesizeReportWithAI(params: {
  report: ReportRow;
  snapshot: ReportSnapshotRow;
  evidence: ReportEvidenceRow[];
  metrics: DeterministicReportMetrics;
  deterministicDocument: CanonicalReportDocument;
  options?: SynthesisOptions;
}): Promise<CanonicalReportDocument> {
  const { report, snapshot, evidence, metrics, deterministicDocument, options } = params;
  const logger = getLogger();
  const { providerName, modelName } = resolveProviderDescriptor(options);
  const timeoutMs = options?.timeoutMs ?? 15000;
  const maxRetries = options?.maxRetries ?? 2;
  const nowIso = new Date().toISOString();

  const applyFullFallback = (
    reason: string,
    retryCount: number,
    validationResult: 'skipped_fallback' | 'rejected_fallback'
  ): CanonicalReportDocument => ({
    ...deterministicDocument,
    metadata: {
      ...deterministicDocument.metadata,
      aiSynthesis: {
        provider: providerName,
        model: modelName,
        promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
        generatedAt: nowIso,
        status: 'deterministic_fallback',
        retryCount,
        fallbackReason: reason,
      },
    },
    sections: deterministicDocument.sections.map((s) => ({
      ...s,
      verificationStatus: 'verified',
      generationMetadata: {
        provider: providerName,
        model: modelName,
        promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
        generatedAt: nowIso,
        status: 'deterministic_fallback',
        validationResult,
        retryCount,
        fallbackReason: reason,
      },
    })),
  });

  let provider: AIProvider;
  try {
    provider = options?.provider ?? getAIProvider();
  } catch (err) {
    logger.warn('AI provider initialization failed; using deterministic fallback', {
      reportId: report.report_id,
      snapshotVersion: snapshot.snapshot_version,
      errorCategory: classifySynthesisError(err),
    });
    return applyFullFallback('provider_unavailable', 0, 'skipped_fallback');
  }

  const messages = buildSynthesisPromptMessages({ report, snapshot, evidence, metrics });
  let parsedEnvelope: AISectionResponse[] | null = null;
  let lastReason: SynthesisErrorCategory = 'provider_unavailable';
  let retryCount = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const raw = await callWithTimeout(
        provider.generateCompletion(messages, { temperature: 0.2, max_tokens: 3000 }),
        timeoutMs
      );

      if (!raw || raw.trim().length === 0) {
        // NullProvider or empty completion -> immediate safe deterministic fallback
        return applyFullFallback('null_or_empty_provider_response', attempt, 'skipped_fallback');
      }

      let jsonObj: unknown;
      try {
        jsonObj = JSON.parse(extractJsonText(raw));
      } catch {
        throw new Error('AI returned invalid JSON');
      }

      const validated = aiSynthesisEnvelopeSchema.safeParse(jsonObj);
      if (!validated.success) {
        throw new Error(`AI schema validation failed: ${validated.error.issues[0]?.message || 'invalid'}`);
      }

      parsedEnvelope = validated.data.sections;
      retryCount = attempt;
      break;
    } catch (err) {
      lastReason = classifySynthesisError(err);
      retryCount = attempt;
      logger.warn('AI report synthesis attempt failed', {
        reportId: report.report_id,
        snapshotVersion: snapshot.snapshot_version,
        provider: providerName,
        attempt: attempt + 1,
        errorCategory: lastReason,
      });
    }
  }

  if (!parsedEnvelope) {
    return applyFullFallback(lastReason, retryCount, 'rejected_fallback');
  }

  const aiByKey = new Map(parsedEnvelope.map((s) => [s.sectionKey, s]));
  let synthesizedCount = 0;
  let fallbackCount = 0;

  const mergedSections: CanonicalSection[] = deterministicDocument.sections.map((detSection) => {
    const key = detSection.sectionKey as (typeof REPORT_SECTION_KEYS)[number];
    const aiSec = aiByKey.get(key);
    if (!aiSec) {
      fallbackCount++;
      return {
        ...detSection,
        verificationStatus: 'verified',
        generationMetadata: {
          provider: providerName,
          model: modelName,
          promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
          generatedAt: nowIso,
          status: 'deterministic_fallback',
          validationResult: 'skipped_fallback',
          retryCount,
          fallbackReason: 'section_omitted_by_provider',
        },
      };
    }

    const validation = validateAISectionAgainstSnapshot({
      aiSection: aiSec,
      report,
      evidence,
      metrics,
    });

    if (!validation.validSectionLevel) {
      fallbackCount++;
      // Reject unsupported AI narrative completely: keep verified deterministic blocks,
      // and redact any rejected AI claim text so rejected prose cannot remain in canonical_document.
      const sanitizedRejectedClaims: CanonicalClaim[] = validation.claims.map((c) =>
        c.verified ? c : { ...c, text: '[Rejected unverified AI claim excluded]', verified: false }
      );
      return {
        ...detSection,
        claims: sanitizedRejectedClaims.length > 0 ? sanitizedRejectedClaims : detSection.claims,
        verificationStatus: 'requires_review',
        generationMetadata: {
          provider: providerName,
          model: modelName,
          promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
          generatedAt: nowIso,
          status: 'deterministic_fallback',
          validationResult: 'rejected_fallback',
          retryCount,
          fallbackReason: validation.failureReason || 'claim_validation_failed',
        },
      };
    }

    synthesizedCount++;
    const safeContent = sanitizeGeneratedNarrative(aiSec.content);
    const safeTitle = sanitizeGeneratedNarrative(aiSec.title) || detSection.title;

    // Preserve deterministic tables/figures alongside the synthesized narrative paragraph
    const structuredBlocks = detSection.blocks.filter((b) => b.type === 'table' || b.type === 'figure');

    return {
      ...detSection,
      title: safeTitle,
      isAiGenerated: true,
      blocks: [{ type: 'paragraph', text: safeContent }, ...structuredBlocks],
      claims: validation.claims,
      verificationStatus: validation.verificationStatus,
      generationMetadata: {
        provider: providerName,
        model: modelName,
        promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
        generatedAt: nowIso,
        status: 'ai_synthesized',
        validationResult: 'passed',
        retryCount,
      },
    };
  });

  const overallStatus =
    synthesizedCount === 0
      ? 'deterministic_fallback'
      : fallbackCount > 0
      ? 'partial_fallback'
      : 'completed';

  return {
    ...deterministicDocument,
    metadata: {
      ...deterministicDocument.metadata,
      aiSynthesis: {
        provider: providerName,
        model: modelName,
        promptVersion: REPORT_SYNTHESIS_PROMPT_VERSION,
        generatedAt: nowIso,
        status: overallStatus,
        retryCount,
        ...(fallbackCount > 0 ? { fallbackReason: `${fallbackCount} section(s) used deterministic fallback` } : {}),
      },
    },
    sections: mergedSections,
  };
}
