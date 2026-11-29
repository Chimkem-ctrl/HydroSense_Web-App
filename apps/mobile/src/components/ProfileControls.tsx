import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform, Text } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { Role } from '@hydrosense/shared';
import { RotateCcw } from 'lucide-react-native';
import { useTheme } from '../theme';
import { Button } from './ui';
import { PushSettingsRequiredError, registerAndroidPush } from '../services/pushNotifications';

export function AlertPreferenceControls() {
  const { colors } = useTheme();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const active = useRef(true);
  const awaitingSettings = useRef(false);

  useEffect(() => {
    active.current = true;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !awaitingSettings.current) return;
      awaitingSettings.current = false;
      void resumeAfterSettings();
    });
    return () => { active.current = false; subscription.remove(); };
  }, []);

  async function resumeAfterSettings() {
    setPending(true);
    try {
      const permission = await Notifications.getPermissionsAsync();
      if (permission.status !== 'granted') throw new PushSettingsRequiredError();
      await registerAndroidPush(() => active.current);
      if (active.current) setMessage('Push notifications are enabled for this device.');
    } catch (error) {
      if (active.current) setMessage(error instanceof Error ? error.message : 'Could not enable push notifications.');
    } finally {
      if (active.current) setPending(false);
    }
  }

  async function enablePush() {
    setPending(true);
    setMessage('');
    try {
      await registerAndroidPush(() => active.current);
      if (active.current) setMessage('Push notifications are enabled for this device.');
    } catch (error) {
      if (!active.current) return;
      if (error instanceof PushSettingsRequiredError) {
        setMessage('Enable notifications and Water-quality alerts in phone settings, then return to the app.');
        awaitingSettings.current = true;
        try {
          await Linking.openSettings();
        } catch (settingsError) {
          awaitingSettings.current = false;
          if (active.current) setMessage(settingsError instanceof Error ? `Could not open phone settings: ${settingsError.message}` : 'Could not open phone settings.');
        }
      } else {
        setMessage(error instanceof Error ? error.message : 'Could not enable push notifications.');
      }
    } finally {
      if (active.current) setPending(false);
    }
  }

  if (Platform.OS !== 'android') return null;
  return <>
    <Button label={pending ? 'Enabling notifications...' : 'Enable push notifications'} secondary disabled={pending} onPress={() => void enablePush()} />
    {message ? <Text accessibilityLiveRegion="polite" style={{ color: colors.ink }}>{message}</Text> : null}
  </>;
}

export function DeviceMaintenanceControls({ role }: { role: Role }) {
  const { colors } = useTheme();
  return <>
    {role === 'operator' ? <>
      <Button label="Request calibration" secondary disabled onPress={() => {}} />
      <Button label="Request reboot" secondary disabled icon={<RotateCcw size={18} color={colors.ink} />} onPress={() => {}} />
    </> : <Button label="Reboot device" secondary disabled icon={<RotateCcw size={18} color={colors.ink} />} onPress={() => {}} />}
  </>;
}
