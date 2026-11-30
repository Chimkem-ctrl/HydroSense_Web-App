import type { QueryClient } from '@tanstack/react-query';
import type { LiveClient, Reading, Tank } from '@hydrosense/shared';
import { newerReading } from '@hydrosense/shared';
import type { AccountProfile } from './client';

function monitoringSiteKey(site: string | null): string | null {
  // Match the database's monitoring_site_key rather than the UI's looser hatchery aliases.
  const value = site?.trim().toLowerCase();
  if (!value) return null;
  if (value === 'camiguin, sagay multispecies hatchery') return 'camiguin-sagay';
  if (value === 'camiguin, benoni experimental station') return 'camiguin-benoni';
  return value;
}

export function subscribeToAuthorizedTanks(
  client: LiveClient,
  tanks: Tank[],
  profile: AccountProfile,
  queryClient: QueryClient,
): () => void {
  if (profile.status !== 'approved') return () => {};
  const site = monitoringSiteKey(profile.site);
  const subscriptions = tanks
    .filter((tank) => profile.role === 'admin' || (site !== null && site === monitoringSiteKey(tank.site)))
    .map((tank) => client.subscribe(tank.id, (event) => {
      if (event.type === 'reading') {
        queryClient.setQueryData<Reading | null>(['latest-reading', tank.id], (current) => newerReading(current, event.reading));
        if (event.persisted !== false) {
          void queryClient.invalidateQueries({ queryKey: ['mobile-trends', tank.id] });
          void queryClient.invalidateQueries({ queryKey: ['history', tank.id] });
        }
        if (event.alertChanged !== false) void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      } else if (event.type === 'alert_notification') {
        void queryClient.invalidateQueries({ queryKey: ['alerts'] });
      } else if (event.type === 'device_status') {
        void queryClient.invalidateQueries({ queryKey: ['device-statuses'] });
      }
    }));
  return () => subscriptions.forEach((unsubscribe) => unsubscribe());
}
