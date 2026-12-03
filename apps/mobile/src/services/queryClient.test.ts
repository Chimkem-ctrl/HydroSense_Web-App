import { focusManager, QueryObserver } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

import { queryClient } from './queryClient';

it('refetches fresh alert data when the app returns to the foreground', async () => {
  const queryFn = vi.fn(async () => ['alert']);
  const observer = new QueryObserver(queryClient, { queryKey: ['alerts', 'all'], queryFn });
  queryClient.mount();
  const unsubscribe = observer.subscribe(() => {});
  await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(1));
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
  unsubscribe();
  queryClient.unmount();
  queryClient.clear();
  focusManager.setFocused(undefined);
});
