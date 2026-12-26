/**
 * Group A -- personal daily logs are private to their author.
 * Mocked unit tests: no database, no network, no .env (see jest.unit.config.js).
 */
jest.mock('../../src/db/client', () => ({
  query: jest.fn(),
  queryOne: jest.fn(),
  withTransaction: jest.fn(),
}));
jest.mock('../../src/modules/teams/teams.repository', () => ({
  teamsRepository: { getTeam: jest.fn(), getMemberRole: jest.fn() },
}));

import { query, withTransaction } from '../../src/db/client';
import { teamsRepository } from '../../src/modules/teams/teams.repository';
import { BadRequestError } from '../../src/common/errors';
import { assertCanCreateReport } from '../../src/modules/reports/reports.security';
import { reportsRepository } from '../../src/modules/reports/reports.repository';
import { buildDeterministicReport, computeDeterministicSnapshotMetrics } from '../../src/modules/reports/reports.pipeline';
import { buildSynthesisPromptMessages } from '../../src/modules/reports/reports.prompts';
import logsRouter from '../../src/modules/logs/logs.routes';
import { logsService } from '../../src/modules/logs/logs.service';
import { logsRepository } from '../../src/modules/logs/logs.repository';
import * as logsController from '../../src/modules/logs/logs.controller';
import * as aiService from '../../src/modules/ai/ai.service';

const mockedQuery = query as jest.Mock;
const mockedGetTeam = teamsRepository.getTeam as jest.Mock;
const mockedGetRole = teamsRepository.getMemberRole as jest.Mock;
const SECRET = 'MY-PRIVATE-DIARY-TEXT';

beforeEach(() => {
  jest.clearAllMocks();
  mockedGetTeam.mockResolvedValue({ team_id: 't1', team_type: 'team', parent_team_id: null });
  mockedGetRole.mockResolvedValue('member');
});

describe('reports: private-log opt-in is rejected on the server', () => {
  const base = { callerUserId: 'u1', teamId: 't1' };

  it.each([
    ['individual (self)', { scopeType: 'individual' as const, subjectUserId: 'u1' }],
    ['individual (another user)', { scopeType: 'individual' as const, subjectUserId: 'u2' }],
    ['team', { scopeType: 'team' as const }],
    ['classroom', { scopeType: 'classroom' as const }],
  ])('%s scope with includePrivateLogs=true -> 400 BadRequestError', async (_n, extra) => {
    await expect(assertCanCreateReport({ ...base, ...extra, includePrivateLogs: true })).rejects.toBeInstanceOf(
      BadRequestError
    );
  });

  it('rejects before any team lookup (no information leak about team access)', async () => {
    await expect(
      assertCanCreateReport({ ...base, scopeType: 'individual', subjectUserId: 'u1', includePrivateLogs: true })
    ).rejects.toThrow(/disabled/i);
    expect(mockedGetTeam).not.toHaveBeenCalled();
  });

  it('includePrivateLogs=false still works for a normal member (self individual report)', async () => {
    await expect(
      assertCanCreateReport({ ...base, scopeType: 'individual', subjectUserId: 'u1', includePrivateLogs: false })
    ).resolves.toBeDefined();
  });
});

describe('reports: snapshots never read daily_logs', () => {
  it('snapshotWorkspaceData(individual, includePrivateLogs=true) issues no daily_logs SQL and returns no logs', async () => {
    mockedQuery.mockResolvedValue([]);
    const snap = await reportsRepository.snapshotWorkspaceData({
      scopeType: 'individual',
      teamId: 't1',
      subjectUserId: 'u1',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-15',
      includePrivateLogs: true,
    });
    const allSql = mockedQuery.mock.calls.map((c) => String(c[0])).join('\n');
    expect(allSql).not.toMatch(/daily_logs/);
    expect(snap.privateLogs).toEqual([]);
  });
});

describe('reports: revising never carries personal-log content forward', () => {
  it('clones the previous snapshot without private_daily_logs section, without daily_log evidence, flag=false', async () => {
    const calls: Array<{ sql: string; params: any[] }> = [];
    const prevDoc = {
      metadata: { snapshotVersion: 1 },
      sections: [
        { sectionKey: 'executive_metrics', title: 'm', blocks: [] },
        { sectionKey: 'private_daily_logs', title: 'logs', blocks: [{ type: 'list', items: [SECRET] }] },
      ],
    };
    const fakeClient = {
      query: jest.fn(async (sql: string, params: any[] = []) => {
        calls.push({ sql, params });
        if (/FROM reports WHERE report_id/.test(sql)) {
          return { rows: [{ report_id: 'r1', status: 'ready', current_snapshot_version: 1 }] };
        }
        if (/FROM report_generation_jobs/.test(sql)) return { rows: [] };
        if (/SELECT \* FROM report_snapshots/.test(sql)) {
          return {
            rows: [{ canonical_document: prevDoc, metrics_json: {}, include_private_logs: true, snapshot_version: 1 }],
          };
        }
        return { rows: [{ report_id: 'r1', status: 'draft' }] };
      }),
    };
    (withTransaction as jest.Mock).mockImplementation(async (fn: any) => fn(fakeClient));

    await reportsRepository.reviseReport({ reportId: 'r1', actorId: 'u1' } as any);

    const snapInsert = calls.find((c) => /INSERT INTO report_snapshots/.test(c.sql))!;
    expect(snapInsert).toBeDefined();
    expect(snapInsert.params[2]).not.toContain(SECRET);
    expect(snapInsert.params[2]).not.toContain('private_daily_logs');
    expect(snapInsert.params[4]).toBe(false);
    const evInsert = calls.find((c) => /INSERT INTO report_evidence/.test(c.sql))!;
    expect(evInsert.sql).toMatch(/source_type <> 'daily_log'/);
  });
});

describe('reports: legacy daily_log evidence is excluded from (re)generation', () => {
  const report: any = {
    report_id: 'r1', scope_type: 'individual', team_id: 't1', subject_user_id: 'u1', created_by: 'u1',
    title: 'T', period_start: '2026-12-01', period_end: '2026-12-15', missing_fields: [], current_snapshot_version: 1,
  };
  const snapshot: any = { snapshot_version: 1, include_private_logs: true, canonical_document: { metadata: { authors: [] }, sections: [] } };
  const logEvidence: any = {
    evidence_id: 'e-log', report_id: 'r1', snapshot_version: 1, evidence_origin: 'system_record', source_type: 'daily_log',
    source_id: 'l1', verified: true, snapshot_payload: { summary: SECRET, entry_summary: SECRET },
  };
  const taskEvidence: any = {
    evidence_id: 'e-task', report_id: 'r1', snapshot_version: 1, evidence_origin: 'system_record', source_type: 'task',
    source_id: 't1', verified: true, snapshot_payload: { title: 'Ship it', status: 'done', completed_at: '2026-12-05' },
  };

  it('metrics ignore daily_log evidence', () => {
    const m = computeDeterministicSnapshotMetrics({ report, snapshot, evidence: [taskEvidence, logEvidence] });
    expect(m.privateLogsCount).toBe(0);
  });

  it('buildDeterministicReport output never contains daily_log text or references', async () => {
    const out = await buildDeterministicReport({ report, snapshot, evidence: [taskEvidence, logEvidence] });
    const json = JSON.stringify(out.canonicalDocument);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain('daily_log');
    expect(out.deterministicMetrics.privateLogsCount).toBe(0);
  });

  it('AI prompt never includes daily_log evidence even when the old snapshot says include_private_logs=true', () => {
    const msgs = buildSynthesisPromptMessages({
      report,
      snapshot,
      evidence: [taskEvidence, logEvidence],
      metrics: { privateLogsCount: 1 } as any,
    });
    expect(JSON.stringify(msgs)).not.toContain(SECRET);
  });
});

describe('standup endpoint is removed', () => {
  it('no /logs/standup route is registered', () => {
    const paths = (logsRouter as any).stack.filter((l: any) => l.route).map((l: any) => l.route.path);
    expect(paths).toContain('/logs/my');
    expect(paths).not.toContain('/logs/standup');
  });

  it('service, controller, repository and AI module expose no standup/team-wide log reader', () => {
    expect((logsService as any).getStandup).toBeUndefined();
    expect((logsController as any).getStandup).toBeUndefined();
    expect((logsRepository as any).getTodaysLogsForUsers).toBeUndefined();
    expect((aiService as any).generateStandup).toBeUndefined();
  });
});
