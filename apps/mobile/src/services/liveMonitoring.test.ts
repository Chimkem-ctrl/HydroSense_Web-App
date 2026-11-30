import { QueryClient } from '@tanstack/react-query';
import type { LiveClient, LiveEvent, Tank } from '@hydrosense/shared';
import { describe, expect, it, vi } from 'vitest';
import type { AccountProfile } from './client';
import { subscribeToAuthorizedTanks } from './liveMonitoring';

const tanks: Tank[] = [
  { id: 'benoni', site: 'Camiguin, Benoni Experimental Station', name: 'B', deviceId: 'b', rearingStartDate: '' },
  { id: 'sagay', site: 'Camiguin, Sagay Multispecies Hatchery', name: 'S', deviceId: 's', rearingStartDate: '' },
];
const profile: AccountProfile = {
  id: 'user', name: 'User', email: 'user@example.test', role: 'operator', status: 'approved',
  site: 'camiguin-sagay', requestedRole: null, createdAt: null, employeeId: null, phone: null,
  position: null, address: null, emergencyContactName: null, emergencyContactPhone: null,
};

function setup() {
  const listeners = new Map<string, (event: LiveEvent) => void>();
  const unsubscribe = vi.fn();
  const client: LiveClient = {
    connect: vi.fn(),
    disconnect: vi.fn(),
    subscribe: vi.fn((id, listener) => { listeners.set(id, listener); return unsubscribe; }),
    subscribeConnection: vi.fn(() => unsubscribe),
    getConnectionState: () => 'connected',
  };
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  return { client, listeners, unsubscribe, queryClient, invalidate };
}

describe('mobile monitoring subscriptions', () => {
  it('subscribes only to the approved user’s hatchery and handles alert events', () => {
    const { client, listeners, unsubscribe, queryClient, invalidate } = setup();
    const cleanup = subscribeToAuthorizedTanks(client, tanks, profile, queryClient);
    expect([...listeners.keys()]).toEqual(['sagay']);
    listeners.get('sagay')?.({ type: 'alert_notification', tankId: 'sagay', emittedAt: '2026-11-30T00:00:00Z' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['alerts'] });
    cleanup();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('allows administrators all tanks but denies unapproved or unassigned accounts', () => {
    const { client, listeners, queryClient } = setup();
    subscribeToAuthorizedTanks(client, tanks, { ...profile, role: 'admin' }, queryClient);
    expect([...listeners.keys()]).toEqual(['benoni', 'sagay']);
    listeners.clear();
    subscribeToAuthorizedTanks(client, tanks, { ...profile, site: null }, queryClient);
    subscribeToAuthorizedTanks(client, tanks, { ...profile, status: 'pending', role: 'admin' }, queryClient);
    expect(listeners.size).toBe(0);
  });

  it('matches sites using the same normalized keys as the Realtime policy', () => {
    const { client, listeners, queryClient } = setup();
    subscribeToAuthorizedTanks(client, tanks, { ...profile, role: 'manager', site: ' CAMIGUIN, BENONI EXPERIMENTAL STATION ' }, queryClient);
    expect([...listeners.keys()]).toEqual(['benoni']);
  });

  it('updates live readings without refreshing history for ephemeral samples', () => {
    const { client, listeners, queryClient, invalidate } = setup();
    subscribeToAuthorizedTanks(client, tanks, profile, queryClient);
    const reading = { id: 'r1', tankId: 'sagay', timestamp: '2026-11-30T00:00:00Z', temperature: 28, doMgL: 6, ph: 7 };
    listeners.get('sagay')?.({
      type: 'reading', tankId: 'sagay', emittedAt: reading.timestamp, reading, persisted: false, alertChanged: false,
    });
    expect(queryClient.getQueryData(['latest-reading', 'sagay'])).toEqual(reading);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
