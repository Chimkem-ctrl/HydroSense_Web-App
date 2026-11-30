import { createClient } from '@supabase/supabase-js';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import type { LiveEvent } from '../types';
import type { LiveClient } from './LiveClient';

export class SupabaseLiveClient implements LiveClient {
  private readonly client: SupabaseClient;
  private readonly listeners = new Map<string, Set<(event: LiveEvent) => void>>();
  private readonly channels = new Map<string, RealtimeChannel>();
  private readonly connectionListeners = new Set<(state: 'connecting' | 'connected' | 'disconnected') => void>();
  private state: 'connecting' | 'connected' | 'disconnected' = 'disconnected';
  private active = false;
  private authenticated = false;
  private token: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(url: string, key: string, private readonly getToken: () => string | null) {
    this.client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }

  connect() {
    if (this.active) return;
    this.active = true;
    this.setState('connecting');
    void this.refreshToken();
    this.timer = setInterval(() => void this.refreshToken(), 30_000);
  }

  disconnect() {
    this.active = false;
    this.authenticated = false;
    this.token = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const channel of this.channels.values()) void this.client.removeChannel(channel);
    this.channels.clear();
    this.setState('disconnected');
  }

  subscribe(tankId: string, listener: (event: LiveEvent) => void) {
    const listeners = this.listeners.get(tankId) ?? new Set();
    listeners.add(listener);
    this.listeners.set(tankId, listeners);
    if (this.active && this.authenticated) this.join(tankId);
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      this.listeners.delete(tankId);
      const channel = this.channels.get(tankId);
      if (channel) {
        this.channels.delete(tankId);
        void this.client.removeChannel(channel);
      }
    };
  }

  subscribeConnection(listener: (state: 'connecting' | 'connected' | 'disconnected') => void) {
    this.connectionListeners.add(listener);
    listener(this.state);
    return () => { this.connectionListeners.delete(listener); };
  }

  getConnectionState() { return this.state; }

  private async refreshToken() {
    const token = this.getToken();
    if (!this.active) return;
    if (!token) {
      this.disconnect();
      return;
    }
    if (token === this.token) return;
    try {
      await this.client.realtime.setAuth(token);
      if (!this.active || this.getToken() !== token) return;
      this.token = token;
      this.authenticated = true;
      for (const tankId of this.listeners.keys()) this.join(tankId);
    } catch (error) {
      console.error('Could not authenticate the live feed.', error);
      this.setState('disconnected');
    }
  }

  private join(tankId: string) {
    if (this.channels.has(tankId)) return;
    const channel = this.client.channel(`monitoring:${tankId}`, { config: { private: true } });
    this.channels.set(tankId, channel);
    channel.on('broadcast', { event: 'reading' }, ({ payload }: { payload: unknown }) => {
      if (!isReadingEvent(payload, tankId)) {
        console.error('Ignored invalid live monitoring data.');
        return;
      }
      this.listeners.get(tankId)?.forEach((listener) => listener(payload));
    }).on('broadcast', { event: 'alert_notification' }, ({ payload }: { payload: unknown }) => {
      if (!isAlertNotificationEvent(payload, tankId)) {
        console.error('Ignored invalid alert notification event.');
        return;
      }
      this.listeners.get(tankId)?.forEach((listener) => listener(payload));
    }).subscribe((status, error) => {
      if (!this.active || this.channels.get(tankId) !== channel) return;
      if (status === 'SUBSCRIBED') this.setState('connected');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        if (error) console.error('Live monitoring connection failed.', error);
        this.setState('disconnected');
      }
    });
  }

  private setState(state: 'connecting' | 'connected' | 'disconnected') {
    this.state = state;
    this.connectionListeners.forEach((listener) => listener(state));
  }
}

function isAlertNotificationEvent(value: unknown, tankId: string): value is Extract<LiveEvent, { type: 'alert_notification' }> {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<Extract<LiveEvent, { type: 'alert_notification' }>>;
  return event.type === 'alert_notification' && event.tankId === tankId &&
    typeof event.emittedAt === 'string' && Number.isFinite(Date.parse(event.emittedAt));
}

function isReadingEvent(value: unknown, tankId: string): value is Extract<LiveEvent, { type: 'reading' }> {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<Extract<LiveEvent, { type: 'reading' }>>;
  const reading = event.reading;
  return event.type === 'reading' && event.tankId === tankId &&
    typeof event.emittedAt === 'string' && Number.isFinite(Date.parse(event.emittedAt)) &&
    !!reading && reading.tankId === tankId && typeof reading.id === 'string' &&
    typeof reading.timestamp === 'string' && Number.isFinite(Date.parse(reading.timestamp)) &&
    [reading.temperature, reading.doMgL, reading.ph].every((item) => typeof item === 'number' && Number.isFinite(item)) &&
    (event.persisted === undefined || typeof event.persisted === 'boolean') &&
    (event.alertChanged === undefined || typeof event.alertChanged === 'boolean');
}
