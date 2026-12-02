import { randomUUID } from 'crypto';
import { closeTestPool, testPool } from './utils/db';
import { PostgresRealtimeProvider } from '../src/realtime/postgresRealtimeProvider';
import { createRealtimeEvent } from '../src/realtime/inMemoryRealtimeProvider';
import { RealtimeEvent } from '../src/realtime/realtime.types';

describe('BUG-05: Cross-instance realtime (SSE) delivery via PostgreSQL', () => {
  let providerA: PostgresRealtimeProvider;
  let providerB: PostgresRealtimeProvider;

  beforeEach(async () => {
    providerA = new PostgresRealtimeProvider(60000);
    providerB = new PostgresRealtimeProvider(60000);
    await testPool.query('DELETE FROM realtime_events');
  });

  afterEach(() => {
    providerA.reset();
    providerB.reset();
  });

  afterAll(async () => {
    await testPool.query('DELETE FROM realtime_events');
    await closeTestPool();
  });

  it('delivers an event published on Instance A to a subscriber on Instance B', async () => {
    const teamId = randomUUID();
    const userB = randomUUID();
    const unrelatedUser = randomUUID();

    const receivedByB: RealtimeEvent[] = [];
    const receivedByUnrelated: RealtimeEvent[] = [];

    // Instance B subscribes userB and an unrelated user
    const unsubB = providerB.subscribe(userB, [teamId], (ev) => receivedByB.push(ev));
    const unsubOther = providerB.subscribe(unrelatedUser, [randomUUID()], (ev) => receivedByUnrelated.push(ev));

    // Initialize Instance B's sequence cursor at current tip
    await providerB.pollOnce();

    // Instance A publishes an event for teamId (has NO subscribers on Instance A)
    const event = createRealtimeEvent('task.created', { teamId, taskId: randomUUID() });
    await providerA.publishAsync(event);

    // Instance B polls and delivers to its matching subscriber
    await providerB.pollOnce();

    expect(receivedByB).toHaveLength(1);
    expect(receivedByB[0].id).toBe(event.id);
    expect(receivedByB[0].type).toBe('task.created');
    expect(receivedByB[0].teamId).toBe(teamId);
    expect(receivedByUnrelated).toHaveLength(0);

    // Polling again must not duplicate delivery
    await providerB.pollOnce();
    expect(receivedByB).toHaveLength(1);

    unsubB();
    unsubOther();
  });

  it('replays missed events since Last-Event-ID on SSE reconnect', async () => {
    const recipientUserId = randomUUID();
    const replayed: RealtimeEvent[] = [];

    const event1 = createRealtimeEvent('notification.created', { recipientUserId });
    const event2 = createRealtimeEvent('notification.created', { recipientUserId });
    const otherUserEvent = createRealtimeEvent('notification.created', { recipientUserId: randomUUID() });

    await providerA.publishAsync(event1);
    await providerA.publishAsync(event2);
    await providerA.publishAsync(otherUserEvent);

    await providerB.replaySince(event1.id, recipientUserId, [], (ev) => replayed.push(ev));

    expect(replayed).toHaveLength(1);
    expect(replayed[0].id).toBe(event2.id);
  });
});
