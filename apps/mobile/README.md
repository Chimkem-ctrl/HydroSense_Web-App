# HydroSense mobile

The Expo workspace lives in `apps/mobile` and imports API contracts, validation,
and calculations from `packages/shared`. From the repository root, install the
workspace dependencies and run `npm run dev:mobile`. For an Android development
build, run `npm run android:mobile`; the Android SDK is required. Run
`npm run typecheck --workspace @hydrosense/mobile` and
`npm run test --workspace @hydrosense/mobile` to validate this package.
To open the app in Expo Go on a physical device, connect the phone and computer
to the same Wi-Fi network, run `npm run dev:mobile -- --go --lan --clear` and
scan the QR code from that running Expo process. If Windows Firewall blocks the
connection, allow Node.js on private networks. If the networks differ or LAN
fails, use a tunnel: from the repository root, sign in once with
`node apps\mobile\scripts\expo.cjs login`, then run
`npm run dev:mobile -- --go --tunnel`. Without logging in, use
`-- --tunnel ngrok` instead. If port 8081 is already occupied, use the QR code
printed by the current process rather than an older Expo session.
The workspace scripts configure Node's module search path so the hoisted Expo
Metro tools can resolve the mobile workspace's Expo installation. Use
`npm run export --workspace @hydrosense/mobile -- --platform android` to export
an Android bundle with the same configuration.
The launcher icon is configured in `app.json` and uses `assets/app-icon.png`.
After changing it, regenerate the native Android resources before building.
The default local Android release build uses the debug signing key; it is for
testing only, not Play Store distribution, and cannot update an app signed
with a different key.
For a browser preview, open `http://localhost:8081` after starting Expo.
To start the browser preview with a fresh Metro cache, run
`npm run dev:mobile -- --web --clear` from the repository root. Stop any
previous Expo server first so the browser connects to the restarted server.
The mobile interface adapts the web app's glass palette, gradients,
branding, and reading cards to touch-friendly phone and tablet layouts. Cards
and signup dialogs use native blur with a solid reduced-transparency fallback;
authentication cards blur the page gradient. iOS system materials can look
different from CSS blur. The native navigation menus and critical alert retain
solid surfaces because Android modal windows cannot blur the underlying screen.
The
same authenticated background covers the window behind the header and
navigation for every role, adapting to the selected appearance. The native
system background uses the appearance's canvas color while the image is
loading. Rebuild native development builds after adding the system UI module.
Appearance is available in My profile and Settings. Choose System,
Light or Dark; the preference is saved on the device and System follows its
current color scheme. The preference remains after signing out.
The dashboard header offers role-filtered navigation, chat, and alert access. Administrators
can choose a hatchery in the account menu; the selection filters tanks, alerts,
activity and reports. Tank selection remains on the relevant screens, and
connection status is in the account menu. The indicator reports a live connection
or a recent reading; a recent reading alone does not imply a WebSocket stream.
Chat is also available from More or the navigation menu and uses the same backend
conversations and sending restrictions as the web app. The header chat icon
shows the total unread count, refreshed every 10 seconds while the app is active.
New conversations are private to the two selected accounts. Previous shared
Team conversations are read-only and visible only to their original owner.
The chat screen adjusts to the on-screen keyboard to keep the message composer
accessible. Form pages also resize and scroll focused fields into view.
Chat data is not saved in the mobile offline query cache.
The hatchery selector combines locations reported by the tank API with Sagay
and Benoni. Activity records show the selected tank and hatchery-wide events
for its hatchery; without a selected tank, hatchery-wide events remain visible
for the selected hatchery. Administrators can share filtered records as CSV.
The Tanks screen saves an inclusive monitoring period per tank. Before a period
is saved, it displays a 21-day period starting on the tank's existing rearing
start date. Changing the monitoring period does not change the rearing date used
by reports or trends. The backend migration and API update must be deployed
before saving periods.
On Android, CSV exports also offer **Save to folder** to save directly with a
HydroSense filename. Choose a writable folder; Android may restrict selecting
the Downloads root, in which case choose a subfolder. Sharing through another
app may still cause that app to rename its copy.

The default is API mode, using the deployed Supabase API and publishable key
also configured in the web app. Mobile sign-in and account requests use the
backend's `/v1/auth/signin` and `/v1/auth/signup` routes. Account requests
remain pending until an administrator chooses an Operator, Manager or Admin
role and approves them. Configure the web app in API mode against the same
Supabase project to use the same accounts. Its default browser-only demo
accounts are not backend accounts and cannot be shared with mobile.

Copy `.env.example` in this directory to `.env.local` to override settings,
and restart Expo after changing it. For another backend set
`EXPO_PUBLIC_API_URL` to the API root (for example
`https://<project>.supabase.co/functions/v1/api`) and
`EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` to that project's publishable key. The
API root is shared by sign-in and all data requests.
`EXPO_PUBLIC_API_BASE_URL` remains supported as a legacy fallback.
The profile screen reads the signed-in user's profile through Supabase REST,
using the same row-level security as the web app. Its project URL is derived
from an API root ending in `/functions/v1/api`; set `EXPO_PUBLIC_SUPABASE_URL`
explicitly when that URL cannot be derived. Non-Supabase API backends without
this setting must provide `GET /v1/profile`.
For a local API use an address reachable from the device: `10.0.2.2` is the
Android emulator host address; a physical device needs the computer's LAN
address. Never put a service-role key or other secret in Expo public variables.
Mobile uses the API only. Remove `EXPO_PUBLIC_DATA_MODE=mock` from existing
configuration; sample monitoring mode is no longer supported.

The web signup page currently contains demo-only terms, which do not describe
backend sign-up. The mobile form shows those same terms with an explicit
warning; production terms and a backend record of consent are not implemented.
Forgot password uses the same Supabase recovery endpoint as the web app and
requires an API root ending in `/functions/v1/api`; reset links follow the
Supabase project's configured redirect settings.
Change password in My profile verifies the current password and updates it
through Supabase Auth. It requires the Supabase project URL and publishable key;
custom API deployments without Supabase Auth cannot use this action.

Access and refresh tokens are stored together in Expo SecureStore; user metadata and the offline
query cache are stored in AsyncStorage and cleared on sign-out or account
changes. Closing the app or removing it from recent apps does not sign out a
restored session. Clearing Android app storage or uninstalling the app removes
the saved session. Cached data may be stale and is not encrypted. Sessions from
older app versions without a saved refresh token require signing in again once
the access token expires. Renewals require connectivity; if the refresh token is
revoked or expires, sign in again. Account role changes are reflected
at the next sign-in; API authorization must remain enforced server-side.
SecureStore is not available on web, so browser preview sessions and tokens are
kept in memory only and require sign-in again after a page reload. Native
notification handling is disabled in the browser preview.
Most API queries refresh every 30 seconds while active; the alert feed, badge,
and pending account requests refresh every 5 seconds in the foreground and on
resume. The badge counts open alerts plus pending requests for admins, matching
the web; it is not a per-user unread count. There is no notification read-state
store. With the Supabase project URL and publishable key configured, the app
uses private Realtime channels for live samples. Set `EXPO_PUBLIC_WS_URL` only
if a compatible alternative live WebSocket service is available.

## Android push alerts

Push replaces SIM900 SMS for new water-quality alerts. Registered Android
devices belonging to approved, active users at the affected hatchery and
administrators receive alerts. Replayed offline alerts are marked delayed.
Sign in and allow notifications; the app shows a dismissible notice if registration
fails and retries temporary Google push service failures, on reconnection, or when
returning to the app. In My Profile, select Enable push notifications to request permission
again or open Android settings when notifications or the Water-quality alerts
channel are disabled. Return to the app after enabling them to register the device.
Expo Go and the browser preview do not support this Android remote-push
setup. In Expo Go, the app displays a build-required notice instead of attempting
channel creation or registration. A development or production build is required.
If registration remains unavailable, check the device's internet connection and
Google Play services, then retry. Push delivery is not guaranteed until registration
and the server-side setup below succeed.

Before deploying, configure an Expo/EAS project and its project ID in
`expo.extra.eas.projectId`, register `com.hydrosense.mobile` in Firebase,
configure its FCM v1 credentials in EAS, and build and install the Android app.
Download the Android app's `google-services.json` from Firebase into
`apps/mobile`; `app.json` references it through `android.googleServicesFile`.
Follow Expo's push notification and FCM credentials documentation for the
current setup. Do not put FCM credentials, service-role keys, or dispatcher
secrets in app configuration or source control.

Apply the push migration and deploy the updated API together. The migration
stops queuing SMS and cancels pending SMS; older firmware may still send an
already-claimed SMS. Until the scheduler, push credentials and registered
devices are ready, alerts remain visible in the app but no push is sent.
Devices register after sign-in; existing alerts are not replayed.

Set a long random `PUSH_DISPATCH_KEY` as an Edge Function secret. Configure a
trusted scheduler to POST once per minute to
`https://<project>.supabase.co/functions/v1/api/v1/internal/push/dispatch`,
with header `x-push-dispatch-key` containing the same secret and JSON body
`{}`. The function must be deployed with JWT verification disabled for this
key-protected internal route; it checks the dispatcher key itself. Keep the
key in the scheduler's secret storage. Monitor scheduler failures and Edge
Function logs. The worker claims up to 30 sends and 30 receipt checks per run;
schedule frequently enough for the expected alert volume.

For example, with Supabase `pg_cron`, `pg_net`, and Vault enabled, create Vault
secrets named `hydrosense_push_dispatch_url` (the full URL above) and
`hydrosense_push_dispatch_key` (the same value as the Edge Function secret),
then schedule this SQL in the Supabase SQL editor:

```sql
select cron.schedule('hydrosense-push-dispatch', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-dispatch-key', (select decrypted_secret from vault.decrypted_secrets where name = 'hydrosense_push_dispatch_key')
    ),
    body := '{}'::jsonb
  );
$$);
```

Check scheduled job runs and `net._http_response` as well as function logs;
an HTTP request being queued by `pg_net` does not mean dispatch succeeded.
After applying the immediate-dispatch migration, each new alert with eligible
devices also queues a dispatcher request through `pg_net` using those same
Vault secrets. The request starts after the alert transaction commits. Keep
the scheduled job enabled for retries, receipt checks, and recovery if the
immediate request fails. Missing Vault secrets or a failure to queue the
request produces a database warning without preventing alert creation.
Delivery time still depends on Expo, Firebase, and the device.

The worker retries transient submission failures, checks Expo receipts and
disables unregistered tokens. A `provider_accepted` receipt means the provider
accepted the message, not that the phone displayed it. Network failures can
cause duplicate pushes on retry. Revoking a device or switching accounts
cancels queued alerts when the worker next checks eligibility; a notification
already submitted cannot be recalled. If sign-out cannot contact the backend,
the app warns that push could not be disabled; notifications can continue
until the device is registered again or an administrator disables it.

Operators can access historical logs; validation is available to managers and
admins. Managers can view approved users in their assigned
hatchery. Admins can review requests, change non-admin roles, remove accounts,
and view audit logs.
Audit logs support detail search, Manila-date, user and action filters, and CSV
sharing for authorized users. Tolerance editing remains on the web. The mobile report builder exports PDF,
CSV or XLSX with tank, date and section selections. It stops rather than
producing incomplete reports when the API reading or alert limit is reached.
Trends supports 24-hour, 7-day, 21-day and custom Manila-date ranges,
latest-value cards, range statistics, charts with safe bands, overnight windows
and offline gaps, expanded statistics, and CSV sharing. Trends and History page through readings;
they warn if the API cannot provide a complete range or reaches the 20,000-row cap.
History offers separate tank, parameter and date filters. Pages opened from
More have a back button to return to the More menu. The profile's change
password control is currently unavailable.
The statistics section includes a chart of valid readings within thresholds in
the mobile preview and PDF. Missing measurements are shown as no data.
UI route restrictions are not a security boundary; the backend must
independently enforce every required permission.

Apply the profile manager-scope migration and deploy the updated Supabase API
function to enforce manager hatchery isolation on both direct database and API
access. The profile screen itself does not require the new API route when
using Supabase REST.
Apply the device reported-fields migration and deploy the updated API to show
hardware-reported Wi-Fi and pending-record values. Power source is
not shown because current firmware sends a fixed value rather than a measurement.
Values from older status records remain unavailable until the device reports
them again. Existing backend seed data must be reviewed separately; removing
mobile sample mode does not delete database records.
Addresses use the Philippine PSGC dataset, including region selections for
independent areas, and are saved as a readable profile address.
