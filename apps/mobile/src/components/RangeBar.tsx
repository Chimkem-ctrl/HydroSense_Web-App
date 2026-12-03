import { LinearGradient } from 'expo-linear-gradient';
import { Text, View } from 'react-native';
import { safeRangeGauge } from '@hydrosense/shared';
import { useTheme } from '../theme';

type Gauge = NonNullable<ReturnType<typeof safeRangeGauge>>;

export function RangeBar({ gauge, min, max, accessibilityLabel, markerColor }: {
  gauge: Gauge;
  min?: number;
  max?: number;
  accessibilityLabel: string;
  markerColor: string;
}) {
  const { colors } = useTheme();
  return <View accessibilityRole="image" accessibilityLabel={accessibilityLabel} style={{ gap: 8, marginTop: 4 }}>
    <View style={{ height: 8, marginHorizontal: 24 }}>
      <View style={{ height: 8, borderRadius: 8, overflow: 'hidden', backgroundColor: '#304c6c' }}>
        <LinearGradient
          colors={['#22a861', '#4ade80']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ position: 'absolute', left: `${gauge.safeStart}%`, width: `${gauge.safeEnd - gauge.safeStart}%`, height: 8 }}
        />
      </View>
      <View style={{ position: 'absolute', left: `${gauge.position}%`, top: -4, marginLeft: -8, height: 16, width: 16, borderRadius: 8, borderWidth: 2, borderColor: markerColor, backgroundColor: '#ffffff', shadowColor: markerColor, shadowOpacity: 0.45, shadowRadius: 4, shadowOffset: { width: 0, height: 0 } }} />
    </View>
    <View style={{ height: 18, marginHorizontal: 24 }}>
      {min !== undefined && <Text style={{ position: 'absolute', left: `${gauge.safeStart}%`, width: 48, marginLeft: -24, textAlign: 'center', color: colors.muted, fontSize: 13 }}>{min}</Text>}
      {max !== undefined && <Text style={{ position: 'absolute', left: `${gauge.safeEnd}%`, width: 48, marginLeft: -24, textAlign: 'center', color: colors.muted, fontSize: 13 }}>{max}</Text>}
    </View>
  </View>;
}
