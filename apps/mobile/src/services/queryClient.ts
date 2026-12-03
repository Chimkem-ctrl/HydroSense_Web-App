import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { shareLatestReading } from '@hydrosense/shared';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 24 * 60 * 60 * 1000,
      retry: 1,
      refetchOnReconnect: true,
      refetchInterval: 30_000,
    },
  },
});

queryClient.setQueryDefaults(['latest-reading'], { structuralSharing: shareLatestReading });
queryClient.setQueryDefaults(['alerts'], { refetchOnWindowFocus: 'always' });

export const queryPersister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: 'hydrosense.mobile.query-cache.v1',
});

export async function clearMobileQueryCache() {
  queryClient.clear();
  await queryPersister.removeClient();
}
