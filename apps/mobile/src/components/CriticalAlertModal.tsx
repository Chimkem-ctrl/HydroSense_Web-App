import { Pressable, Text, View } from 'react-native';
import { AlertTriangle } from 'lucide-react-native';
import { formatManilaDateTime, formatMeasuredParameterLabel, formatTankName } from '@hydrosense/shared';
import type { AlertItem } from '@hydrosense/shared';
import { useTankSelection } from '../state';
import { useTheme } from '../theme';
import { Button } from './ui';

export const CRITICAL_ACK_NOTE = 'Acknowledged from the notification panel.';

export function CriticalAlertModal({ alerts, isPending, error, onAcknowledge, onDismissError }: {
  alerts: AlertItem[];
  isPending: boolean;
  error: Error | null;
  onAcknowledge: (alertId: string) => void;
  onDismissError: () => void;
}) {
  const { colors } = useTheme();
  const { allTanks } = useTankSelection();
  if (!alerts.length && !error) return null;
  return <View style={{ gap: 8 }}>
    {alerts.map((alert) => {
      const tankName = formatTankName(allTanks.find((tank) => tank.id === alert.tankId)?.name ?? 'Unknown tank');
      return <View key={alert.id} accessibilityRole="alert" style={{ padding: 10, gap: 8, borderWidth: 1, borderRadius: 12, borderColor: colors.critical, backgroundColor: colors.surface }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <AlertTriangle size={19} color={colors.critical} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.critical, fontWeight: '800' }}>Critical Alert · {formatMeasuredParameterLabel(alert.parameter)} {alert.value}</Text>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{tankName} · {formatManilaDateTime(alert.createdAt)} PHT</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={`Acknowledge critical alert for ${tankName}`} disabled={isPending} onPress={() => onAcknowledge(alert.id)} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.critical }}>
          <Text style={{ color: colors.critical, fontWeight: '700' }}>{isPending ? 'Saving…' : 'Acknowledge'}</Text>
        </Pressable>
      </View>;
    })}
    {error && <View accessibilityRole="alert" style={{ gap: 6 }}><Text style={{ color: colors.critical }}>Acknowledgement failed: {error.message}</Text><Button label="Dismiss" secondary onPress={onDismissError} /></View>}
  </View>;
}
