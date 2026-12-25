import api from './api';
import {
  CreateReportRequest,
  GenerateReportResponse,
  ListReportsParams,
  ReportDetailResponse,
  ReportReviewRow,
  ReportReviewsResponse,
  ReportRow,
  ReportStatusSummary,
  ReviewQueueParams,
  ReviewReportRequest,
  ReviseReportRequest,
  SubmitReportRequest,
  UpdateReportInputsRequest,
} from '../types/reports';

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  replayed?: boolean;
  message?: string;
}

const ARTIFACT_MIME_TYPES: Record<'pdf' | 'docx', string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function parseFilenameFromDisposition(header: string | undefined, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;\s]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/[/\\]/g, '_');
    } catch {
      return fallback;
    }
  }
  const quotedMatch = header.match(/filename="?([^";]+)"?/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1].trim().replace(/[/\\]/g, '_');
  }
  return fallback;
}

function ensureExtension(filename: string, format: 'pdf' | 'docx'): string {
  const ext = `.${format}`;
  return filename.toLowerCase().endsWith(ext) ? filename : `${filename}${ext}`;
}

export async function listReports(params?: ListReportsParams): Promise<ReportRow[]> {
  const res = await api.get<ApiEnvelope<ReportRow[]>>('/reports', { params });
  return res.data.data;
}

export async function createReport(payload: CreateReportRequest): Promise<ReportRow> {
  const res = await api.post<ApiEnvelope<ReportRow>>('/reports', payload);
  return res.data.data;
}

export async function getReport(reportId: string): Promise<ReportDetailResponse> {
  const res = await api.get<ApiEnvelope<ReportDetailResponse>>(`/reports/${reportId}`);
  return res.data.data;
}

export async function updateReportInputs(
  reportId: string,
  payload: UpdateReportInputsRequest
): Promise<ReportRow> {
  const res = await api.patch<ApiEnvelope<ReportRow>>(`/reports/${reportId}/inputs`, payload);
  return res.data.data;
}

export async function generateReport(
  reportId: string,
  idempotencyKey?: string
): Promise<GenerateReportResponse> {
  const key = idempotencyKey || createIdempotencyKey();
  const res = await api.post<ApiEnvelope<GenerateReportResponse>>(
    `/reports/${reportId}/generate`,
    {},
    { headers: { 'Idempotency-Key': key } }
  );
  return res.data.data;
}

export async function getReportStatus(reportId: string): Promise<ReportStatusSummary> {
  const res = await api.get<ApiEnvelope<ReportStatusSummary>>(`/reports/${reportId}/status`);
  return res.data.data;
}

export async function downloadReport(
  reportId: string,
  format: 'pdf' | 'docx',
  preferredFilename?: string
): Promise<{ filename: string; sizeBytes: number }> {
  let res;
  try {
    res = await api.get<Blob>(`/reports/${reportId}/download`, {
      params: { format },
      responseType: 'blob',
      timeout: 60000,
    });
  } catch (err: any) {
    const blobData = err?.response?.data;
    if (blobData && typeof blobData.text === 'function') {
      try {
        const text = await blobData.text();
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          err.response.data = parsed;
        }
      } catch {
        // Non-JSON blob error body; preserve original error
      }
    }
    throw err;
  }

  const fallbackName = ensureExtension(
    (preferredFilename || `report-${reportId}`).replace(/[^a-zA-Z0-9._-]/g, '_'),
    format
  );
  const disposition =
    (res.headers?.['content-disposition'] as string | undefined) ||
    (res.headers?.['Content-Disposition'] as string | undefined);
  const filename = ensureExtension(parseFilenameFromDisposition(disposition, fallbackName), format);

  const blob =
    res.data instanceof Blob
      ? res.data
      : new Blob([res.data], { type: ARTIFACT_MIME_TYPES[format] });

  const objectUrl = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(objectUrl);
  }

  return { filename, sizeBytes: blob.size };
}

export async function submitReport(
  reportId: string,
  payload: SubmitReportRequest = {},
  idempotencyKey?: string
): Promise<{ report: ReportRow; replayed: boolean }> {
  const key = idempotencyKey || createIdempotencyKey();
  const res = await api.post<ApiEnvelope<ReportRow>>(`/reports/${reportId}/submit`, payload, {
    headers: { 'Idempotency-Key': key },
  });
  return { report: res.data.data, replayed: Boolean(res.data.replayed) };
}

export async function getReviewQueue(params?: ReviewQueueParams): Promise<ReportRow[]> {
  const res = await api.get<ApiEnvelope<ReportRow[]>>('/reports/review-queue', { params });
  return res.data.data;
}

export async function getReportReviews(reportId: string): Promise<ReportReviewsResponse> {
  const res = await api.get<ApiEnvelope<ReportReviewsResponse>>(`/reports/${reportId}/reviews`);
  return res.data.data;
}

export async function reviewReport(
  reportId: string,
  payload: ReviewReportRequest,
  idempotencyKey?: string
): Promise<{ report: ReportRow; review: ReportReviewRow; replayed: boolean }> {
  const key = idempotencyKey || createIdempotencyKey();
  const res = await api.post<ApiEnvelope<{ report: ReportRow; review: ReportReviewRow }>>(
    `/reports/${reportId}/review`,
    payload,
    { headers: { 'Idempotency-Key': key } }
  );
  return {
    report: res.data.data.report,
    review: res.data.data.review,
    replayed: Boolean(res.data.replayed),
  };
}

export async function reviseReport(
  reportId: string,
  payload: ReviseReportRequest = {},
  idempotencyKey?: string
): Promise<{ report: ReportRow; replayed: boolean }> {
  const key = idempotencyKey || createIdempotencyKey();
  const res = await api.post<ApiEnvelope<ReportRow>>(`/reports/${reportId}/revise`, payload, {
    headers: { 'Idempotency-Key': key },
  });
  return { report: res.data.data, replayed: Boolean(res.data.replayed) };
}
