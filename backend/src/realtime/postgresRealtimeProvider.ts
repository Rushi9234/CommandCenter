import { query, queryOne } from '../db/client';
import { InMemoryRealtimeProvider } from './inMemoryRealtimeProvider';
import { RealtimeEvent, RealtimeProvider, RealtimeSubscriber } from './realtime.types';

const DEFAULT_POLL_INTERVAL_MS = 1500;
const EVENT_RETENTION_MINUTES = 10;

interface RealtimeEventRow {
  seq: string | number;
  payload: RealtimeEvent;
}

/**
 * Cross-instance realtime provider backed by PostgreSQL (`realtime_events`).
 * Works seamlessly across serverless instances (including PgBouncer-pooled
 * connections where LISTEN/NOTIFY is unavailable) and supports Last-Event-ID
 * replay on SSE reconnect.
 */
export class PostgresRealtimeProvider implements RealtimeProvider {
  private readonly local = new InMemoryRealtimeProvider();
  private readonly pollIntervalMs: number;
  private pollTimer: NodeJS.Timeout | null = null;
  private activePollPromise: Promise<void> | null = null;
  private lastSeq: number | null = null;
  private publishCount = 0;

  constructor(pollIntervalMs: number = DEFAULT_POLL_INTERVAL_MS) {
    this.pollIntervalMs = pollIntervalMs;
  }

  subscribe(userId: string, teamIds: string[], subscriber: RealtimeSubscriber): () => void {
    const unsubscribeLocal = this.local.subscribe(userId, teamIds, subscriber);
    this.ensurePolling();

    return () => {
      unsubscribeLocal();
      if (this.local.getSubscriberCount() === 0) {
        this.stopPolling();
      }
    };
  }

  publish(event: RealtimeEvent): void {
    // Deliver immediately to any local subscribers on this instance
    this.local.publish(event);

    // Persist for cross-instance broadcast and reconnect replay
    void this.persistEvent(event);
  }

  /**
   * Explicitly await persistence (useful in tests and critical flows).
   */
  async publishAsync(event: RealtimeEvent): Promise<void> {
    this.local.publish(event);
    await this.persistEvent(event);
  }

  /**
   * Replays events that occurred after `lastEventId` for a reconnecting SSE client.
   */
  async replaySince(
    lastEventId: string,
    userId: string,
    teamIds: string[],
    subscriber: RealtimeSubscriber
  ): Promise<void> {
    if (!lastEventId) return;
    try {
      const rows = await query<RealtimeEventRow>(
        `SELECT seq, payload
         FROM realtime_events
         WHERE seq > COALESCE(
           (SELECT seq FROM realtime_events WHERE event_id = $1::uuid),
           9223372036854775807
         )
         ORDER BY seq ASC
         LIMIT 50`,
        [lastEventId]
      );
      const teamSet = new Set(teamIds);
      for (const row of rows) {
        const event = row.payload;
        const isRecipient = event.recipientUserId === userId;
        const isTeamMember = event.teamId ? teamSet.has(event.teamId) : false;
        if (isRecipient || isTeamMember) {
          subscriber(event);
        }
      }
    } catch (err: any) {
      console.warn('Realtime replaySince failed:', err?.message || err);
    }
  }

  getSubscriberCount(): number {
    return this.local.getSubscriberCount();
  }

  reset(): void {
    this.stopPolling();
    this.lastSeq = null;
    this.local.reset();
  }

  private async persistEvent(event: RealtimeEvent): Promise<void> {
    try {
      await query(
        `INSERT INTO realtime_events (event_id, event_type, team_id, recipient_user_id, payload)
         VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::jsonb)
         ON CONFLICT (event_id) DO NOTHING`,
        [
          event.id,
          event.type,
          event.teamId || null,
          event.recipientUserId || null,
          JSON.stringify(event),
        ]
      );

      this.publishCount += 1;
      if (this.publishCount % 50 === 0) {
        await query(
          `DELETE FROM realtime_events WHERE created_at < CURRENT_TIMESTAMP - ($1 || ' minutes')::interval`,
          [EVENT_RETENTION_MINUTES]
        );
      }
    } catch (err: any) {
      console.warn('Failed to persist realtime event for cross-instance delivery:', err?.message || err);
    }
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    void this.pollOnce();
    this.pollTimer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async pollOnce(): Promise<void> {
    if (this.local.getSubscriberCount() === 0) return;
    if (this.activePollPromise) return this.activePollPromise;

    this.activePollPromise = (async () => {
      try {
        if (this.lastSeq === null) {
          const head = await queryOne<{ max_seq: string | number }>(
            'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM realtime_events'
          );
          this.lastSeq = head ? Number(head.max_seq) : 0;
          return;
        }

        const rows = await query<RealtimeEventRow>(
          'SELECT seq, payload FROM realtime_events WHERE seq > $1 ORDER BY seq ASC LIMIT 100',
          [this.lastSeq]
        );

        for (const row of rows) {
          this.lastSeq = Number(row.seq);
          if (row.payload) {
            this.local.publish(row.payload);
          }
        }
      } catch (err: any) {
        console.warn('Realtime cross-instance poll error:', err?.message || err);
      } finally {
        this.activePollPromise = null;
      }
    })();

    return this.activePollPromise;
  }
}
