import { HttpApiClient, MockApiClient, MockLiveClient, SupabaseLiveClient, WebSocketLiveClient } from '@hydrosense/shared';
import type { LiveClient } from '@hydrosense/shared';
import { DATA_MODE, tierConfig } from './config';
import { getApiAccessToken, signOutIfTokenMatches } from '../services/authService';

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? 'https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api';
const wsUrl = import.meta.env.VITE_WS_URL;
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL ?? apiBaseUrl.match(/^(https?:\/\/[^/]+)\/functions\/v1\/api\/?$/)?.[1];

const apiKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  (supabaseUrl === 'https://iafooterjwbihuzwakoc.supabase.co' ? 'sb_publishable_Dagoxgq2hOU3RFsE8RJGaA_jUtn8oJn' : undefined);
export const notificationsApi = DATA_MODE === 'api'
  ? new HttpApiClient(apiBaseUrl, getApiAccessToken, apiKey, signOutIfTokenMatches)
  : null;
export const api = notificationsApi ?? new MockApiClient();
export const liveClient: LiveClient = DATA_MODE === 'api'
  ? wsUrl ? new WebSocketLiveClient(wsUrl)
    : supabaseUrl && apiKey ? new SupabaseLiveClient(supabaseUrl, apiKey, getApiAccessToken)
      : new WebSocketLiveClient(`${apiBaseUrl.replace(/^http/, 'ws').replace(/\/$/, '')}/ws/v1/stream`)
  : new MockLiveClient(tierConfig.refreshIntervalMs);
