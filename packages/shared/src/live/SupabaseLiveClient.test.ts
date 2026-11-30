import { afterEach, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  handlers: new Map<string, (message: { payload: unknown }) => void>(),
  removeChannel: vi.fn(),
  setAuth: vi.fn(async () => {}),
  topics: [] as string[],
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    realtime: { setAuth: state.setAuth },
    removeChannel: state.removeChannel,
    channel: (topic: string) => {
      state.topics.push(topic);
      const channel = {
        on: (_type: string, filter: { event: string }, callback: (message: { payload: unknown }) => void) => {
          state.handlers.set(filter.event, callback);
          return channel;
        },
        subscribe: (callback: (status: string) => void) => { callback('SUBSCRIBED'); return channel; },
      };
      return channel;
    },
  }),
}));

import { SupabaseLiveClient } from './SupabaseLiveClient';

afterEach(() => {
  state.handlers.clear();
  state.topics = [];
  vi.clearAllMocks();
  vi.useRealTimers();
});

it('receives valid delayed alert invalidations and rejects other tank events', async () => {
  const client = new SupabaseLiveClient('https://example.test', 'key', () => 'token');
  const listener = vi.fn();
  client.subscribe('tank-1', listener);
  client.connect();
  await vi.waitFor(() => expect(state.handlers.has('alert_notification')).toBe(true));
  const emit = state.handlers.get('alert_notification')!;
  const event = { type: 'alert_notification', tankId: 'tank-1', emittedAt: '2026-01-01T00:00:00Z' };
  emit({ payload: event });
  expect(listener).toHaveBeenCalledWith(event);
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  emit({ payload: { ...event, tankId: 'other' } });
  emit({ payload: { ...event, emittedAt: 'invalid' } });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledTimes(2);
  log.mockRestore();
  client.disconnect();
});
