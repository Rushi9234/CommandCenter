import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { teamsRepository } from '../modules/teams/teams.repository';
import { realtimeProvider } from './inMemoryRealtimeProvider';

export const connectRealtime = async (req: AuthRequest, res: Response) => {
  const teams = await teamsRepository.getUserTeams(req.user!.userId);
  const teamIds = teams.map((team: any) => team.team_id);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  res.write(': connected\n\n');

  const writeEvent = (event: any) => {
    if (!res.writableEnded) {
      res.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    }
  };

  const unsubscribe = realtimeProvider.subscribe(req.user!.userId, teamIds, writeEvent);

  const lastEventIdHeader = req.headers['last-event-id'];
  const lastEventId = typeof lastEventIdHeader === 'string' ? lastEventIdHeader.trim() : '';
  if (lastEventId && typeof (realtimeProvider as any).replaySince === 'function') {
    void (realtimeProvider as any).replaySince(lastEventId, req.user!.userId, teamIds, writeEvent);
  }
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(': heartbeat\n\n');
  }, 25000);

  // Serverless execution timeout safety: close stream gracefully after 45s on Vercel
  // EventSource in browser auto-reconnects seamlessly without client error
  const maxLifetimeMs = process.env.VERCEL ? 45000 : 240000;
  const maxLifetimeTimer = setTimeout(() => {
    if (!res.writableEnded) {
      res.write(': reconnect\n\n');
      res.end();
    }
  }, maxLifetimeMs);

  const cleanup = () => {
    clearTimeout(maxLifetimeTimer);
    clearInterval(heartbeat);
    unsubscribe();
  };
  req.once('close', cleanup);
  res.once('close', cleanup);
};
