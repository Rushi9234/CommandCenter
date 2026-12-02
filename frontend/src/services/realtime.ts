export interface RealtimeEvent {
  id: string;
  type: string;
  occurredAt: string;
  teamId?: string;
  recipientUserId?: string;
  // Chat V1 Task 4/6 -- an identifier only, never message content (see
  // the backend's realtime.types.ts for the full rationale). Optional
  // like every other field here since only chat.message_created sets it.
  conversationId?: string;
}

interface RealtimeClientOptions {
  onEvent: (event: RealtimeEvent) => void;
  onStatusChange?: (connected: boolean) => void;
}

const getRealtimeUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    const base = import.meta.env.VITE_API_URL.replace(/\/$/, '');
    const apiBase = base.endsWith('/api') ? base : `${base}/api`;
    return `${apiBase}/realtime/events`;
  }
  return import.meta.env.PROD
    ? 'https://commandcenter-backend.vercel.app/api/realtime/events'
    : '/api/realtime/events';
};

const REALTIME_URL = getRealtimeUrl();

export class RealtimeClient {
  private stopped = true;
  private reconnectTimer: number | undefined;
  private abortController: AbortController | null = null;
  private reconnectAttempt = 0;
  private activeToken: string | null = null;
  private lastEventId: string | null = null;
  private readonly seenEventIds = new Set<string>();

  constructor(private readonly options: RealtimeClientOptions) {}

  start() {
    const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null;
    if (!this.stopped && this.activeToken === token) return;
    this.stop();
    this.stopped = false;
    void this.connect();
  }

  ensureToken(token: string | null) {
    if (this.activeToken !== token) {
      this.stop();
      if (token && !document.hidden) {
        this.start();
      }
    }
  }

  stop() {
    this.stopped = true;
    this.activeToken = null;
    if (this.reconnectTimer !== undefined) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.abortController?.abort();
    this.abortController = null;
    this.options.onStatusChange?.(false);
  }

  private async connect() {
    if (this.stopped || document.hidden) return;
    this.abortController = new AbortController();
    try {
      const token = localStorage.getItem('token');
      this.activeToken = token;
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (this.lastEventId) headers['Last-Event-ID'] = this.lastEventId;

      const response = await fetch(REALTIME_URL, {
        headers,
        signal: this.abortController.signal,
      });
      if (!response.ok || !response.body) throw new Error(`Realtime connection failed: ${response.status}`);

      this.reconnectAttempt = 0;
      this.options.onStatusChange?.(true);
      await this.readStream(response.body);
      this.options.onStatusChange?.(false);
      this.scheduleReconnect();
    } catch (error: any) {
      if (!this.stopped && error.name !== 'AbortError') {
        this.options.onStatusChange?.(false);
        this.scheduleReconnect();
      }
    }
  }

  private async readStream(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (!this.stopped && !document.hidden) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split('\n\n');
      buffer = chunks.pop() || '';
      for (const chunk of chunks) this.handleChunk(chunk);
    }
    reader.cancel().catch(() => undefined);
  }

  private handleChunk(chunk: string) {
    const data = chunk.split('\n').find((line) => line.startsWith('data: '))?.slice(6);
    if (!data) return;
    const event = JSON.parse(data) as RealtimeEvent;
    this.lastEventId = event.id;
    if (this.seenEventIds.has(event.id)) return;
    this.seenEventIds.add(event.id);
    if (this.seenEventIds.size > 100) {
      const oldest = this.seenEventIds.values().next().value;
      if (oldest) this.seenEventIds.delete(oldest);
    }
    this.options.onEvent(event);
  }

  private scheduleReconnect() {
    if (this.stopped || document.hidden || this.reconnectTimer !== undefined) return;
    const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 30000);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = undefined;
      void this.connect();
    }, delay);
  }
}
