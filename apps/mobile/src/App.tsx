import { useContext, useEffect, useRef, useState } from 'react';
import type { ComponentRef, ReactNode } from 'react';
import { AppState, Image, Keyboard, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Role } from '@hydrosense/shared';
import NetInfo from '@react-native-community/netinfo';
import { DarkTheme as NavigationDarkTheme, DefaultTheme as NavigationLightTheme, NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import type { LinkingOptions } from '@react-navigation/native';
import { BottomTabBarHeightCallbackContext, createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { defaultShouldDehydrateMutation, defaultShouldDehydrateQuery, focusManager, onlineManager, useQuery } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import * as Notifications from 'expo-notifications';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { BlurTargetView } from 'expo-blur';
import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import { Activity, AlertTriangle, LayoutDashboard, MoreHorizontal, Waves } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { enableScreens } from 'react-native-screens';
import { isBottomBarRoute } from './navigation';
import type { BottomBarRoute, MainTabParamList, RootStackParamList } from './navigation';
import {
  ActivityLogsScreen,
  AlertDetailScreen,
  AlertsScreen,
  ConnectionNotice,
  HistoryScreen,
  HomeScreen,
  TanksScreen,
  MoreScreen,
  ReportsScreen,
  StatusScreen,
  TrendsScreen,
} from './screens';
import { LoginScreen, SignUpScreen, PendingApprovalScreen, ForgotPasswordScreen, VerifyEmailScreen } from './authScreens';
import { useSession, useTankSelection } from './state';
import { ThemeProvider, uiScale, useTheme } from './theme';
import { HeaderToolbar } from './components/HeaderToolbar';
import { AppProviders } from './components/AppProviders';
import { AuditLogsScreen, ProfileScreen, UsersScreen } from './managementScreens';
import { CriticalAlertModal } from './components/CriticalAlertModal';
import { BlurTargetContext, TabBarVisibleContext } from './components/ui';
import { SplashGate } from './splashScreen';
import { ChatScreen } from './ChatScreen';
import { getAccountProfile, liveClient } from './services/client';
import { subscribeToAuthorizedTanks } from './services/liveMonitoring';
import { getPushErrorMessage, onPushRegistered, PushDevelopmentBuildRequiredError, registerAndroidPush } from './services/pushNotifications';
import { queryClient, queryPersister } from './services/queryClient';
import { canAccess } from './access';
import type { ThemeMode } from './themePreference';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tabs = createBottomTabNavigator<MainTabParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();
const authenticatedBackgrounds: Record<Role, Record<ThemeMode, { app: number; web: number }>> = {
  admin: {
    dark: { app: require('../../web/public/assets/images/admin bg app (1).png'), web: require('../../web/public/assets/images/admin bg.png') },
    light: { app: require('../../web/public/assets/images/admin bg light app.png'), web: require('../../web/public/assets/images/admin bg light web.png') },
  },
  manager: {
    dark: { app: require('../../web/public/assets/images/manager bg app.png'), web: require('../../web/public/assets/images/manager bg.png') },
    light: { app: require('../../web/public/assets/images/manager bg light app (1).png'), web: require('../../web/public/assets/images/manager bg light web.png') },
  },
  operator: {
    dark: { app: require('../../web/public/assets/images/operator bg app.png'), web: require('../../web/public/assets/images/operator bg.png') },
    light: { app: require('../../web/public/assets/images/operator bg light app.png'), web: require('../../web/public/assets/images/operator bg light web.png') },
  },
};
// Web needs screen detachment to hide inactive transparent tabs.
if (Platform.OS === 'web') enableScreens(true);
onlineManager.setEventListener((setOnline) => NetInfo.addEventListener((state) => {
  setOnline(Boolean(state.isConnected));
}));
if (Platform.OS !== 'web') {
  focusManager.setEventListener((setFocused) => {
    setFocused(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => subscription.remove();
  });
}

if (Platform.OS !== 'web') Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

const linking: LinkingOptions<RootStackParamList> = {
  prefixes: ['hydrosense://'],
  config: { screens: { AlertDetail: 'alerts/:alertId', Login: 'signin' } },
};

function MainTabs() {
  const { user } = useSession();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return <TabBarVisibleContext.Provider value={!keyboardVisible}><Tabs.Navigator tabBar={(props) => keyboardVisible ? null : <MobileTabBar {...props} />} screenOptions={{ sceneStyle: { backgroundColor: 'transparent' }, header: (props) => <HeaderToolbar {...props} /> }}>
    <Tabs.Screen name="Home" component={HomeScreen} />
    <Tabs.Screen name="Tanks" component={TanksScreen} />
    <Tabs.Screen name="Alerts" component={AlertsScreen} />
    <Tabs.Screen name="Trends" component={TrendsScreen} />
    <Tabs.Screen name="More" component={MoreScreen} />
    <Tabs.Screen name="Chat" component={ChatScreen} />
    <Tabs.Screen name="Activity" component={ActivityLogsScreen} />
    <Tabs.Screen name="Reports" component={ReportsScreen} />
    <Tabs.Screen name="Status" component={StatusScreen} />
    {canAccess(user?.role ?? null, 'history') && <Tabs.Screen name="History" component={HistoryScreen} options={{ title: 'History' }} />}
    <Tabs.Screen name="Profile" component={ProfileScreen} options={{ title: 'My Profile' }} />
    {canAccess(user?.role ?? null, 'users') && <Tabs.Screen name="Users" component={UsersScreen} options={{ title: 'Users & Roles' }} />}
    {canAccess(user?.role ?? null, 'admin') && <Tabs.Screen name="AuditLogs" component={AuditLogsScreen} options={{ title: 'Audit & System Logs' }} />}
  </Tabs.Navigator></TabBarVisibleContext.Provider>;
}

const tabIcons = {
  Home: LayoutDashboard,
  Tanks: Waves,
  Alerts: AlertTriangle,
  Trends: Activity,
  More: MoreHorizontal,
} satisfies Record<BottomBarRoute, typeof Activity>;

function MobileTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const onHeightChange = useContext(BottomTabBarHeightCallbackContext);
  return <View onLayout={(event) => onHeightChange?.(event.nativeEvent.layout.height)} style={{ backgroundColor: 'transparent', borderTopWidth: 1, borderTopColor: colors.border, paddingBottom: Math.max(insets.bottom, 8) }}>
    <View style={{ flexDirection: 'row', paddingHorizontal: 8, paddingTop: 6, gap: 2 }}>
      {state.routes.map((route, index) => {
        if (!isBottomBarRoute(route.name)) return null;
        const selected = state.index === index || (route.name === 'More' && !isBottomBarRoute(state.routes[state.index].name));
        const options = descriptors[route.key].options;
        const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : options.title ?? route.name;
        const Icon = tabIcons[route.name];
        return <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
          onPress={() => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (state.index !== index && !event.defaultPrevented) navigation.navigate(route.name, route.params);
          }}
          onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
          style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: uiScale.radius.card, gap: 3, backgroundColor: selected ? colors.selected : 'transparent' }}>
          <Icon size={20} color={selected ? colors.teal : colors.muted} strokeWidth={2} />
          <Text style={{ fontSize: uiScale.type.caption, fontWeight: selected ? '700' : '500', color: selected ? colors.teal : colors.muted }}>{label}</Text>
        </Pressable>;
      })}
    </View>
  </View>;
}

function LiveSync() {
  const { user } = useSession();
  const { allTanks } = useTankSelection();
  const profile = useQuery({
    queryKey: ['profile', user?.id],
    queryFn: () => {
      if (!user) throw new Error('Sign in to load your profile.');
      return getAccountProfile(user.id);
    },
    enabled: Boolean(user),
  });
  useEffect(() => {
    const client = liveClient;
    if (!user || !client) return undefined;
    client.connect();
    return () => client.disconnect();
  }, [user?.id]);
  useEffect(() => {
    if (!user || !liveClient || !profile.data) return undefined;
    return subscribeToAuthorizedTanks(liveClient, allTanks, profile.data, queryClient);
  }, [user?.id, allTanks, profile.data]);
  useEffect(() => {
    if (profile.isError) console.error('Could not load the profile for live monitoring.', profile.error);
  }, [profile.isError, profile.error]);
  return null;
}

function NotificationNavigation({ navigationReady }: { navigationReady: boolean }) {
  const { user } = useSession();
  const [pendingAlertId, setPendingAlertId] = useState<string>();
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const openAlert = (response: Notifications.NotificationResponse | null) => {
      const alertId = response?.notification.request.content.data?.alertId;
      if (typeof alertId !== 'string') return;
      setPendingAlertId(alertId);
    };
    void Notifications.getLastNotificationResponseAsync().then(openAlert).catch((error: unknown) => {
      console.error('Could not read the initial notification response.', error);
    });
    const subscription = Notifications.addNotificationResponseReceivedListener(openAlert);
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!pendingAlertId || !user || !navigationReady || !navigationRef.isReady()) return;
    navigationRef.navigate('AlertDetail', { alertId: pendingAlertId });
    setPendingAlertId(undefined);
    void Notifications.clearLastNotificationResponseAsync().catch((error: unknown) => {
      console.error('Could not clear the notification response.', error);
    });
  }, [pendingAlertId, user, navigationReady]);
  return null;
}

function StackAlertLayout({ children }: { children: ReactNode }) {
  return <View style={{ flex: 1 }}><CriticalAlertModal />{children}</View>;
}

function AppNavigation() {
  const { colors, mode } = useTheme();
  const { user, ready } = useSession();
  const { width, height } = useWindowDimensions();
  const blurTarget = useRef<ComponentRef<typeof View> | null>(null);
  const [online, setOnline] = useState(true);
  const [navigationReady, setNavigationReady] = useState(false);
  const [pushError, setPushError] = useState('');
  const [pushNoticeDismissed, setPushNoticeDismissed] = useState(false);
  const [pushAttempt, setPushAttempt] = useState(0);
  const wasOnline = useRef(online);
  useEffect(() => NetInfo.addEventListener((state) => setOnline(Boolean(state.isConnected))), []);
  useEffect(() => onPushRegistered(() => { setPushError(''); setPushNoticeDismissed(false); }), []);
  useEffect(() => {
    if (!user || Platform.OS !== 'android') { setPushError(''); setPushNoticeDismissed(false); return; }
    let active = true;
    setPushError('');
    void registerAndroidPush(() => active).catch((error: unknown) => {
      if (active) {
        if (!(error instanceof PushDevelopmentBuildRequiredError)) console.error('Could not register this device for push notifications.', error);
        setPushError(getPushErrorMessage(error));
      }
    });
    return () => { active = false; };
  }, [user?.id, pushAttempt]);
  useEffect(() => {
    if (!wasOnline.current && online && pushError) setPushAttempt((value) => value + 1);
    wasOnline.current = online;
  }, [online, pushError]);
  useEffect(() => {
    if (!pushError || Platform.OS !== 'android') return undefined;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setPushAttempt((value) => value + 1);
    });
    return () => subscription.remove();
  }, [pushError]);
  return <SplashGate ready={ready} hasUser={Boolean(user)}><View style={{ flex: 1, width: '100%', height: '100%', backgroundColor: colors.canvas }}>
    <BlurTargetView ref={blurTarget} style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }]} pointerEvents="none">
      {user && <Image source={authenticatedBackgrounds[user?.role ?? 'manager'][mode][height >= width ? 'app' : 'web']} resizeMode="cover" style={StyleSheet.absoluteFill} accessible={false} />}
    </BlurTargetView>
    <BlurTargetContext.Provider value={blurTarget}>
    <NavigationContainer ref={navigationRef} onReady={() => setNavigationReady(true)} linking={linking} theme={{ ...(mode === 'dark' ? NavigationDarkTheme : NavigationLightTheme), colors: { ...(mode === 'dark' ? NavigationDarkTheme : NavigationLightTheme).colors, primary: colors.teal, background: user ? 'transparent' : colors.canvas, card: colors.surface, text: colors.ink, border: colors.border } }}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <LiveSync />
      <NotificationNavigation navigationReady={navigationReady} />
      <Stack.Navigator screenOptions={{ contentStyle: { backgroundColor: user ? 'transparent' : colors.canvas }, headerStyle: { backgroundColor: user ? 'transparent' : colors.canvas }, headerTintColor: colors.ink, headerShadowVisible: false, headerTitleStyle: { fontWeight: '700' } }}>
        {!user ? <>
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
          <Stack.Screen name="SignUp" component={SignUpScreen} options={{ headerShown: false }} />
          <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} options={{ headerShown: false }} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} options={{ headerShown: false }} />
          <Stack.Screen name="PendingApproval" component={PendingApprovalScreen} options={{ headerShown: false }} />
        </> : <>
          <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
          <Stack.Screen name="AlertDetail" component={AlertDetailScreen} layout={StackAlertLayout} options={{ title: 'Alert Detail' }} />
        </>}
      </Stack.Navigator>
    </NavigationContainer>
    <ConnectionNotice online={online} />
    {user && pushError && !pushNoticeDismissed ? <View accessibilityRole="alert" style={{ padding: 10, backgroundColor: colors.surface }}>
      <Text style={{ color: colors.critical }}>{pushError}</Text>
      <Pressable accessibilityRole="button" onPress={() => setPushAttempt((value) => value + 1)}><Text style={{ color: colors.teal }}>Retry notifications</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={() => setPushNoticeDismissed(true)}><Text style={{ color: colors.muted }}>Dismiss</Text></Pressable>
    </View> : null}
    </BlurTargetContext.Provider>
  </View></SplashGate>;
}

export default function App() {
  return <ThemeProvider><ThemedApp /></ThemeProvider>;
}

function ThemedApp() {
  const { colors, mode } = useTheme();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void SystemUI.setBackgroundColorAsync(colors.canvas).catch((error: unknown) => {
      console.error('Could not update the system background color.', error);
    });
  }, [colors.canvas]);
  const paperTheme = mode === 'dark' ? MD3DarkTheme : MD3LightTheme;
  return <PersistQueryClientProvider client={queryClient} persistOptions={{ persister: queryPersister, maxAge: 24 * 60 * 60 * 1000, dehydrateOptions: {
    shouldDehydrateQuery: (query) => query.queryKey[0] !== 'mobile-chat' && defaultShouldDehydrateQuery(query),
    shouldDehydrateMutation: (mutation) => mutation.options.mutationKey?.[0] !== 'mobile-chat' && defaultShouldDehydrateMutation(mutation),
  } }}>
    <AppProviders theme={{ ...paperTheme, colors: { ...paperTheme.colors, primary: colors.teal, background: colors.canvas, surface: colors.surface, onSurface: colors.ink, onSurfaceVariant: colors.muted } }}>
      <AppNavigation />
    </AppProviders>
  </PersistQueryClientProvider>;
}
