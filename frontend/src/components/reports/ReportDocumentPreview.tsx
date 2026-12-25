import React from 'react';
import {
  CanonicalBlock,
  CanonicalReportDocument,
  ReportEvidenceRow,
  ReportSnapshotRow,
} from '../../types/reports';
import StatusBadge from '../common/StatusBadge';

interface ReportDocumentPreviewProps {
  snapshot: ReportSnapshotRow | null;
  evidence: ReportEvidenceRow[];
  missingFields: string[];
}

function renderBlock(block: CanonicalBlock, idx: number) {
  switch (block.type) {
    case 'heading': {
      if (block.level === 1) {
        return (
          <h3 key={idx} className="text-base font-bold text-gray-900 pt-2">
            {block.text}
          </h3>
        );
      }
      if (block.level === 2) {
        return (
          <h4 key={idx} className="text-sm font-semibold text-gray-900 pt-1">
            {block.text}
          </h4>
        );
      }
      return (
        <h5 key={idx} className="text-xs font-semibold uppercase tracking-wider text-gray-600 pt-1">
          {block.text}
        </h5>
      );
    }
    case 'paragraph':
      return (
        <p key={idx} className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
          {block.text}
        </p>
      );
    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      return (
        <ListTag
          key={idx}
          className={`text-sm text-gray-700 space-y-1 pl-5 ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ListTag>
      );
    }
    case 'table':
      return (
        <div key={idx} className="overflow-x-auto border border-gray-200 rounded-lg">
          <table className="min-w-full divide-y divide-gray-200 text-xs">
            <thead className="bg-gray-50">
              <tr>
                {block.headers.map((h, i) => (
                  <th
                    key={i}
                    className="px-3 py-2 text-left font-semibold text-gray-700 uppercase tracking-wider"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="bg-white divide-y divide-gray-100">
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-gray-700 whitespace-nowrap">
                      {String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'figure':
      return (
        <figure
          key={idx}
          className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700"
        >
          <div className="font-semibold text-slate-900">Figure {block.figureNumber}</div>
          <figcaption className="mt-1">{block.caption}</figcaption>
        </figure>
      );
    case 'callout':
      return (
        <div
          key={idx}
          className={`p-3 rounded-lg border text-xs ${
            block.tone === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-800'
              : 'bg-indigo-50 border-indigo-200 text-indigo-800'
          }`}
        >
          {block.text}
        </div>
      );
    default:
      return null;
  }
}

function summarizeEvidencePayload(ev: ReportEvidenceRow): string {
  const payload = ev.snapshot_payload || {};
  const label = payload.title || payload.label || payload.summary || payload.log_date || payload.submission_date;
  if (typeof label === 'string' && label.trim().length > 0) {
    return label.slice(0, 140);
  }
  return `${ev.source_type} (${ev.source_id.slice(0, 24)})`;
}

export const ReportDocumentPreview: React.FC<ReportDocumentPreviewProps> = ({
  snapshot,
  evidence,
  missingFields,
}) => {
  const doc: CanonicalReportDocument | undefined = snapshot?.canonical_document;
  const sections = [...(doc?.sections || [])].sort((a, b) => a.order - b.order);
  const metrics = snapshot?.metrics_json;
  const unverifiedCount = evidence.filter((e) => !e.verified).length;
  const requiresReviewSections = sections.filter((s) => s.verificationStatus === 'requires_review');

  return (
    <div className="space-y-6">
      {(missingFields.length > 0 || unverifiedCount > 0 || requiresReviewSections.length > 0) && (
        <div
          role="status"
          className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1.5"
        >
          <p className="font-semibold">Attention Required Before Final Approval</p>
          {missingFields.length > 0 && (
            <p>Missing inputs: {missingFields.join(', ')}</p>
          )}
          {unverifiedCount > 0 && (
            <p>{unverifiedCount} user-uploaded evidence item(s) are marked unverified.</p>
          )}
          {requiresReviewSections.length > 0 && (
            <p>
              {requiresReviewSections.length} section(s) require human review (
              {requiresReviewSections.map((s) => s.title).join(', ')}).
            </p>
          )}
        </div>
      )}

      {/* Deterministic Metrics Summary */}
      {metrics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="pro-card p-3.5">
            <p className="text-[11px] font-medium text-gray-500">Tasks Completed</p>
            <p className="text-lg font-bold text-gray-900 mt-0.5">
              {metrics.tasksCompleted} / {metrics.tasksTotal} ({metrics.tasksCompletionPct}%)
            </p>
          </div>
          <div className="pro-card p-3.5">
            <p className="text-[11px] font-medium text-gray-500">Goals Avg Progress</p>
            <p className="text-lg font-bold text-indigo-700 mt-0.5">{metrics.goalsAvgProgress}%</p>
          </div>
          <div className="pro-card p-3.5">
            <p className="text-[11px] font-medium text-gray-500">Open Blockers</p>
            <p className="text-lg font-bold text-amber-700 mt-0.5">{metrics.openBlockersCount}</p>
          </div>
          <div className="pro-card p-3.5">
            <p className="text-[11px] font-medium text-gray-500">Critical Blockers</p>
            <p className="text-lg font-bold text-rose-700 mt-0.5">{metrics.criticalBlockersCount}</p>
          </div>
        </div>
      )}

      {/* Canonical Document Sections */}
      {!doc || sections.length === 0 ? (
        <div className="pro-card p-8 text-center text-sm text-gray-500">
          No generated document content is available for this snapshot yet. Generate the report to render all sections.
        </div>
      ) : (
        <div className="space-y-4">
          {doc.metadata?.aiSynthesis && (
            <div className="pro-card p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
              <span>
                Synthesis: <strong className="text-gray-900">{doc.metadata.aiSynthesis.status}</strong>{' '}
                ({doc.metadata.aiSynthesis.provider} · {doc.metadata.aiSynthesis.model})
              </span>
              {doc.metadata.aiSynthesis.fallbackReason && (
                <span className="text-amber-700">{doc.metadata.aiSynthesis.fallbackReason}</span>
              )}
            </div>
          )}

          {sections.map((section) => (
            <section key={section.sectionKey} className="pro-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2.5">
                <h3 className="text-base font-bold text-gray-900">{section.title}</h3>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    {section.isAiGenerated ? 'AI Synthesized' : 'Deterministic'}
                  </span>
                  {section.verificationStatus === 'requires_review' && (
                    <StatusBadge status="changes_requested" />
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {section.blocks.map((block, idx) => renderBlock(block, idx))}
              </div>

              {section.claims.length > 0 && (
                <div className="pt-3 border-t border-gray-100 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                    Evidence-Backed Claims ({section.claims.length})
                  </p>
                  <ul className="space-y-1">
                    {section.claims.map((c) => (
                      <li
                        key={c.claimId}
                        className="text-xs text-gray-700 flex items-start justify-between gap-2"
                      >
                        <span>• {c.text}</span>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            c.verified
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {c.verified ? `Verified (${c.evidenceIds.length})` : 'Unverified'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          ))}

          {doc.references && doc.references.length > 0 && (
            <section className="pro-card p-5 space-y-2">
              <h3 className="text-sm font-bold text-gray-900">References</h3>
              <ul className="text-xs text-gray-600 space-y-1">
                {doc.references.map((ref) => (
                  <li key={ref.refId}>
                    [{ref.refId}] {ref.label} ({ref.sourceType})
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Evidence Provenance */}
      <div className="pro-card p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-gray-900">
            Snapshot Evidence ({evidence.length})
          </h3>
          {snapshot && (
            <span className="text-xs text-gray-500">
              Snapshot v{snapshot.snapshot_version} ·{' '}
              {snapshot.include_private_logs ? 'Private logs opted in' : 'Private logs excluded'}
            </span>
          )}
        </div>

        {evidence.length === 0 ? (
          <p className="text-xs text-gray-500">No evidence records captured in this snapshot.</p>
        ) : (
          <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
            {evidence.map((ev) => (
              <div key={ev.evidence_id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 truncate">{summarizeEvidencePayload(ev)}</p>
                  <p className="text-[11px] text-gray-500">
                    {ev.source_type} · {ev.evidence_origin}
                  </p>
                </div>
                <span
                  className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                    ev.verified
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {ev.verified ? 'Verified' : 'Unverified'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default ReportDocumentPreview;
