import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { getManilaDateString, isValidManilaDateRange } from '@hydrosense/shared';
import type { Tank } from '@hydrosense/shared';
import { addDays, monitoringPeriod, periodDays } from '../monitoringPeriod';
import { uiScale, useTheme } from '../theme';
import { Button, CenteredModal, primaryButtonGradient } from './ui';

export function MonitoringPeriodSheet({ tank, pending, error, onCancel, onApply }: {
  tank: Tank;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onApply: (start: string, end: string) => void;
}) {
  const { colors } = useTheme();
  const initial = monitoringPeriod(tank);
  const [start, setStart] = useState(initial?.start ?? getManilaDateString());
  const [end, setEnd] = useState(initial?.end ?? '');
  const [active, setActive] = useState<'start' | 'end'>('start');
  const [preset, setPreset] = useState<number | null>(null);
  const [month, setMonth] = useState(() => (initial?.start ?? getManilaDateString()).slice(0, 7));
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, monthNumber - 1, 1));
  const leading = first.getUTCDay();
  const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const valid = isValidManilaDateRange(start, end);
  const total = periodDays(start, end);
  const reversed = isValidManilaDateRange(start, start) && isValidManilaDateRange(end, end) && end < start;
  const moveMonth = (offset: number) => {
    const date = new Date(Date.UTC(year, monthNumber - 1 + offset, 1));
    setMonth(date.toISOString().slice(0, 7));
  };
  const choose = (date: string) => {
    setPreset(null);
    if (active === 'start') {
      setStart(date);
      setEnd('');
      setActive('end');
    } else {
      setEnd(date);
      setActive('start');
    }
  };
  const choosePreset = (days: number) => {
    const base = isValidManilaDateRange(start, start) ? start : getManilaDateString();
    setStart(base);
    setEnd(addDays(base, days - 1));
    setMonth(base.slice(0, 7));
    setPreset(days);
  };
  return <CenteredModal visible onRequestClose={() => { if (!pending) onCancel(); }} backdropLabel="Close monitoring period" backdropDisabled={pending} onBackdropPress={onCancel}>
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.muted }} />
          <View style={{ gap: 8 }}><Text accessibilityRole="header" style={{ color: colors.ink, fontSize: 20, fontWeight: '700' }}>Monitoring period</Text><Text style={{ color: colors.muted, fontSize: 14 }}>{tank.name} · {tank.deviceId}</Text></View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['start', 'end'] as const).map((field) => <View key={field} style={{ flex: 1, gap: 8 }}>
              <Text style={{ color: colors.muted, fontSize: 14, fontWeight: '600' }}>{field === 'start' ? 'Start date' : 'End date'}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: active === field ? colors.teal : colors.border, borderRadius: uiScale.radius.card, paddingHorizontal: 8 }}>
                <TextInput accessibilityLabel={field === 'start' ? 'Start date' : 'End date'} value={field === 'start' ? start : end} onFocus={() => setActive(field)} onChangeText={(value) => { setPreset(null); field === 'start' ? setStart(value) : setEnd(value); }} placeholder="YYYY-MM-DD" placeholderTextColor={colors.muted} style={{ color: colors.ink, fontSize: 14, minWidth: 0, minHeight: 48, flex: 1 }} />
                <CalendarDays size={18} color={colors.teal} />
              </View>
            </View>)}
          </View>
          {reversed && <Text accessibilityRole="alert" style={{ color: colors.critical, fontSize: 14 }}>End date must not be before start date.</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {([7, 14, 21, null] as const).map((days) => {
              const selected = preset === days;
              return <Pressable key={days ?? 'custom'} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => {
                if (days === null) { setPreset(null); setActive('start'); }
                else choosePreset(days);
              }} style={{ minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: selected ? colors.teal : colors.border, borderRadius: uiScale.radius.card, backgroundColor: selected ? colors.selected : 'transparent', paddingHorizontal: 12 }}>
                <Text style={{ color: selected ? colors.teal : colors.ink, fontSize: 14, fontWeight: '600' }}>{days === null ? 'Custom' : `${days} days`}</Text>
              </Pressable>;
            })}
          </View>
          <View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => moveMonth(-1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><ChevronLeft size={20} color={colors.ink} /></Pressable>
              <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '700' }}>{first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => moveMonth(1)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><ChevronRight size={20} color={colors.ink} /></Pressable>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <Text key={day} style={{ width: `${100 / 7}%`, color: colors.muted, fontSize: 14, textAlign: 'center', paddingVertical: 8 }}>{day.slice(0, 1)}</Text>)}
              {Array.from({ length: leading }, (_, index) => <View key={`empty-${index}`} style={{ width: `${100 / 7}%`, height: 44 }} />)}
              {Array.from({ length: count }, (_, index) => {
                const date = `${month}-${String(index + 1).padStart(2, '0')}`;
                const selected = date === start || date === end;
                const inRange = valid && start !== end && date >= start && date <= end;
                return <Pressable key={date} accessibilityRole="button" accessibilityLabel={date} accessibilityState={{ selected }} onPress={() => choose(date)} style={{ width: `${100 / 7}%`, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: inRange ? colors.selected : 'transparent' }}>
                  <View style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: selected ? primaryButtonGradient[0] : 'transparent' }}><Text style={{ color: selected ? colors.onPrimary : colors.ink, fontSize: 14 }}>{index + 1}</Text></View>
                </Pressable>;
              })}
            </View>
          </View>
          <Text style={{ color: colors.muted, fontSize: 14 }}>{valid ? `Rearing day 1 to ${total} · ${total} days total` : 'Select a valid date range.'}</Text>
          {error && <Text accessibilityRole="alert" style={{ color: colors.critical, fontSize: 14 }}>{error}</Text>}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button label="Cancel" secondary disabled={pending} onPress={onCancel} style={{ flex: 1 }} />
            <Button label={pending ? 'Saving…' : 'Apply'} disabled={!valid || pending} onPress={() => onApply(start, end)} style={{ flex: 1 }} />
          </View>
  </CenteredModal>;
}
