import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react-native';
import { formatManilaDateTime, formatMeasuredParameterLabel } from '@hydrosense/shared';
import { api } from '../services/client';
import { useSession, useTankSelection } from '../state';
import { useTheme } from '../theme';
import { Button, Card } from './ui';

export const CRITICAL_ACK_NOTE = 'Acknowledged from the critical alert banner.';

export function CriticalAlertModal() {
  const { colors } = useTheme();
  const { user } = useSession();
  const { allTanks, isLoading: tanksLoading, error: tanksError } = useTankSelection();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ['alerts', 'all'], queryFn: () => api.listAlerts(), enabled: Boolean(user), refetchInterval: 5000 });
  const openAlerts = (query.data ?? [])
    .filter((alert) => alert.status === 'open')
    .sort((a, b) => (a.severity === b.severity ? b.createdAt.localeCompare(a.createdAt) : a.severity === 'critical' ? -1 : 1));
  const alert = openAlerts[0];
  const mutation = useMutation({
    mutationFn: (alertId: string) => api.acknowledgeAlert(alertId, { note: alert?.severity === 'critical' ? CRITICAL_ACK_NOTE : 'Acknowledged from the warning alert banner.', user: user?.name ?? 'Mobile user' }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['alerts'] }),
        queryClient.invalidateQueries({ queryKey: ['alert-detail'] }),
        queryClient.invalidateQueries({ queryKey: ['alert-responses'] }),
      ]);
    },
    onError: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['alerts'] }),
        queryClient.invalidateQueries({ queryKey: ['alert-detail'] }),
        queryClient.invalidateQueries({ queryKey: ['alert-responses'] }),
      ]);
    },
  });
  if (!alert) return mutation.isError ? <View accessibilityRole="alert" style={{ padding: 12, gap: 6, backgroundColor: colors.surface }}><Text style={{ color: colors.critical }}>Acknowledgement failed: {mutation.error.message}</Text><Button label="Dismiss" secondary onPress={() => mutation.reset()} /></View> : null;
  const tankName = tanksLoading ? 'Loading tank…' : tanksError ? 'Tank unavailable' : allTanks.find((tank) => tank.id === alert.tankId)?.name ?? 'Unknown tank';
  const color = alert.severity === 'critical' ? colors.critical : colors.warning;
  const label = alert.severity === 'critical' ? 'Critical' : 'Warning';
  return <View accessibilityRole="alert"><Card toneColor={color} radius={16} style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4, borderColor: `${color}80`, boxShadow: '0px 2px 8px rgba(0,0,0,0.12)' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <AlertTriangle size={19} color={color} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color, fontSize: 14, lineHeight: 18, fontWeight: '800' }}>{label} Alert · {formatMeasuredParameterLabel(alert.parameter)} {alert.value}</Text>
        <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 17 }}>{tankName} · {formatManilaDateTime(alert.createdAt)} PHT{openAlerts.length > 1 ? ` · ${openAlerts.length - 1} more` : ''}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Acknowledge ${label.toLowerCase()} alert`} disabled={mutation.isPending} onPress={() => mutation.mutate(alert.id)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: color }}>
        <Text style={{ color, fontWeight: '700' }}>{mutation.isPending ? 'Saving…' : 'Acknowledge'}</Text>
      </Pressable>
    </View>
    {mutation.isError && <Text accessibilityRole="alert" style={{ color: colors.critical }}>{mutation.error.message}</Text>}
  </Card></View>;
}
