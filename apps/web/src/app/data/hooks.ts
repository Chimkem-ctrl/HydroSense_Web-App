import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { DeviceStatus, Reading, Tank } from '@hydrosense/shared';
import { hatcheryId, newerReading, shareLatestReading } from '@hydrosense/shared';
import { api, liveClient, notificationsApi } from '../api';
import { DATA_MODE, tierConfig } from '../config';
import { useAuth } from '../auth/RoleContext';
import { authService } from '../../services/authService';

export function useTanks() {
  return useQuery({ queryKey: ['tanks'], queryFn: () => api.listTanks() });
}

export function useProfileSite(enabled = true) {
  const user = useAuth();
  return useQuery({
    queryKey: ['profile-site', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('Sign in to load your hatchery assignment.');
      return (await authService.getProfileSite(user)) ?? null;
    },
    enabled: Boolean(user) && enabled,
  });
}

export function useLatestReading(tankId: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['latest-reading', tankId],
    queryFn: () => api.getLatestReading(tankId),
    enabled: Boolean(tankId),
    refetchInterval: DATA_MODE === 'api' ? 30_000 : tierConfig.refreshIntervalMs,
    structuralSharing: shareLatestReading,
  });
  useEffect(() => {
    if (!tankId) return undefined;
    return liveClient.subscribe(tankId, (event) => {
      if (event.type === 'reading') {
        queryClient.setQueryData<Reading | null>(['latest-reading', tankId], (current) => newerReading(current, event.reading));
        if (event.alertChanged) void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      }
    });
  }, [queryClient, tankId]);
  return query;
}

export function useDeviceStatuses() {
  const queryClient = useQueryClient();
  const user = useAuth();
  const site = useProfileSite(user?.role !== 'admin');
  const tanks = useTanks();
  const query = useQuery({
    queryKey: ['device-status'],
    queryFn: () => api.listDeviceStatuses(),
    refetchInterval: DATA_MODE === 'api' ? 30_000 : false,
  });
  useEffect(() => {
    if (!tanks.data?.length) return undefined;
    const subscribedTanks = user?.role === 'admin' ? tanks.data : tanks.data.filter((tank) =>
      Boolean(site.data?.trim()) && hatcheryId(tank.site) === hatcheryId(site.data ?? ''));
    const subscriptions = subscribedTanks.map((tank) => liveClient.subscribe(tank.id, (event) => {
      if (event.type === 'reading' && event.alertChanged) {
        void queryClient.invalidateQueries({ queryKey: ['alerts'] });
        void queryClient.invalidateQueries({ queryKey: ['alert-notifications'] });
      } else if (event.type === 'alert_notification') {
        void queryClient.invalidateQueries({ queryKey: ['alerts'] });
        void queryClient.invalidateQueries({ queryKey: ['alert-notifications'] });
      }
      if (event.type !== 'device_status') return;
      queryClient.setQueryData<DeviceStatus[]>(['device-status'], (current = []) => [
        ...current.filter((status) => status.deviceId !== event.status.deviceId),
        event.status,
      ]);
    }));
    return () => subscriptions.forEach((unsubscribe) => unsubscribe());
  }, [queryClient, tanks.data, user?.role, site.data]);
  return query;
}

export function useAlertNotifications() {
  const user = useAuth();
  const queryClient = useQueryClient();
  useEffect(() => liveClient.subscribeConnection((state) => {
    if (state === 'connected') void queryClient.invalidateQueries({ queryKey: ['alert-notifications', user?.id] });
  }), [queryClient, user?.id]);
  return useQuery({
    queryKey: ['alert-notifications', user?.id],
    queryFn: () => {
      if (!notificationsApi) throw new Error('Alert notifications are unavailable.');
      return notificationsApi.listAlertNotifications();
    },
    enabled: Boolean(user && notificationsApi),
    refetchInterval: 5_000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}

export function useOpenAlerts(tankId?: string) {
  const query = useQuery({
    queryKey: ['alerts', tankId ?? 'all'],
    queryFn: () => api.listAlerts(tankId),
    refetchInterval: DATA_MODE === 'api' ? 5_000 : false,
    refetchOnWindowFocus: true,
  });
  return { ...query, allAlerts: query.data, data: query.data?.filter((alert) => alert.status === 'open') };
}

export function usePendingRequests(allowManager = false) {
  const user = useAuth();
  return useQuery({
    queryKey: ['pending-requests', user?.id, user?.role],
    queryFn: () => authService.listPendingRequests(),
    enabled: user?.role === 'admin' || (allowManager && user?.role === 'manager' && Boolean(user.hatcheryId)),
    refetchInterval: tierConfig.refreshIntervalMs,
  });
}

export function getTank(tanks: Tank[] | undefined, tankId: string) {
  return tanks?.find((tank) => tank.id === tankId);
}
