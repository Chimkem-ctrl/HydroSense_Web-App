# HydroSense backend and database

This directory contains the HydroSense Supabase PostgreSQL database, authentication configuration, migrations, and REST API Edge Function.

## Architecture

- **Supabase Auth** manages accounts and access tokens.
- **PostgreSQL** stores application data.
- **Row Level Security (RLS)** protects tables accessed directly by Supabase clients.
- **Edge Functions** expose the HydroSense `/v1` REST API.
- **Supabase Realtime** is enabled for readings, device status, and alerts.

## Live monitoring rollout

The mobile Tanks screen stores its monitoring period independently of the
rearing start date. Apply `20261202130000_tank_monitoring_period.sql` before
deploying the API with `PUT /v1/tanks/{id}/monitoring-period`. The endpoint
accepts inclusive `startDate` and `endDate` calendar dates. Administrators,
operators, and managers can update tanks available to their role; managers
remain restricted to their assigned hatchery.

The new hardware endpoint `/v1/ingest/live` evaluates each timestamped sample
transactionally. Ordinary samples are broadcast on private Realtime channels;
scheduled samples and every threshold violation are persisted. New alerts and
escalations queue push notifications for approved users at the affected
hatchery and administrators. Web alerts are retained per user until dismissed,
with a snapshot for each new alert or escalation. Offline samples are replayed
with cached thresholds; delayed alerts are marked in the web inbox, alert list,
and Android push.

Apply both the live-monitoring and monitoring Realtime authorization migrations
before deploying the updated API, then
release configured web and mobile clients and update the firmware. The Realtime
server must support HTTP broadcast and private channel authorization. Configure
the push dispatcher and its scheduler as described below. Samples without a
valid timestamp or cached thresholds cannot be replayed automatically.
Connectivity outages delay delivery, and the 15-second cadence is approximate.

Android push uses the existing Expo/FCM setup. The web inbox is updated by
Realtime and refreshed every five seconds while active, and again on reconnect
or focus; notifications are delivered after sign-in when the browser was
closed. Background Web Push and iOS/APNs are not implemented. Validate Realtime
authorization, replay, and push delivery in a staging environment and on actual
devices before rollout.

Production project:

```text
Project: hydrosense_final
Project reference: iafooterjwbihuzwakoc
Region: ap-south-1
API base URL: https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api
```

The API function is deployed at:

```text
https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api
```

## Repository layout

```text
backend/
├── README.md
├── package.json
├── .env.local              # Local-only credentials; never commit
├── scripts/
│   └── migrate.mjs         # Applies SQL migrations through PostgreSQL
└── supabase/
    ├── config.toml         # Supabase local configuration
    ├── functions/
    │   └── api/
    │       └── index.ts    # REST API Edge Function
    └── migrations/
        └── 20261107210000_hydrosense_schema.sql
```

## Database schema

### Custom types

| Type | Values |
|---|---|
| `hydrosense_role` | `operator`, `manager`, `admin` |
| `account_status` | `pending`, `approved`, `rejected` |

### Tables

| Table | Purpose |
|---|---|
| `profiles` | Approved account, requested role, approval status, and profile fields |
| `tanks` | Tank registration and associated monitoring hardware |
| `hardware_inventory` | Administrator-registered device IDs and display names |
| `readings` | Temperature, dissolved oxygen, and pH measurements |
| `device_statuses` | Device connectivity, battery, power, and synchronization state |
| `thresholds` | Tank water-quality limits |
| `advisory_settings` | Salinity and ammonia advisory rules |
| `alerts` | Active and historical alert records |
| `push_devices` | Registered Android push devices |
| `push_alert_queue` | Per-device push delivery and receipt state |
| `sms_alert_queue`, `sms_preferences`, `sms_tank_subscriptions` | Legacy SMS data; no longer used for new alerts |
| `alert_responses` | Alert acknowledgement and resolution history |
| `manual_entries` | Manual measurements and environmental records |
| `activity_logs` | Hatchery operations and alert/activity records |
| `calibration_logs` | pH and dissolved-oxygen calibration records |
| `validation_rows` | HydroSense/reference comparison rows |
| `validation_tolerances` | Temperature, pH, and dissolved-oxygen tolerances |
| `audit_logs` | Administrative and configuration audit events |

Important relationships:

- Readings belong to a tank.
- Alerts and calibrations belong to a tank.
- Alert responses belong to an alert.
- Deleting a tank cascades to readings, alerts, and calibration records associated with it.
- Every Supabase Auth user is linked to a profile with the same UUID.
- Apply `20261201010000_employee_ids_admin_chat.sql` before deploying the updated API and clients. Approval assigns a role-prefixed sequential ID using a transactional database counter initialized from existing IDs; existing IDs are not rewritten. Administrator chat is always enabled.
- Hatchery-wide activity records carry a hatchery ID. Migration `20261120120000_activity_hatchery.sql` assigns existing unlabelled hatchery-wide records to Sagay; tank-scoped records use the tank's site. Apply this migration before deploying the updated API function.
- Apply `20261130100000_hardware_inventory.sql` before deploying the API and updated clients. It seeds existing tank and device IDs; an admin can register additional IDs and names from the tank registration form, where managers and admins can select unassigned hardware.
- `20261130110000_monitoring_query_indexes.sql` adds indexes for recent readings, alerts, and activity and changes the latest-reading function to an indexed lookup per tank. Regular index creation can block writes: schedule the migration during a maintenance window, or build the same indexes concurrently outside a transaction before applying it. Compare `EXPLAIN (ANALYZE, BUFFERS)` and write overhead on representative data before and after deployment.

## Authentication and authorization

Use Supabase Auth access tokens for protected API routes.

```http
apikey: YOUR_SUPABASE_PUBLISHABLE_KEY
Authorization: Bearer YOUR_ACCESS_TOKEN
Content-Type: application/json
```

Roles:

- `operator`: reads operational monitoring data.
- `manager`: manages tanks, settings, and team information.
- `admin`: receives all manager permissions plus audit-log access and account administration.

Frontend route guards are not security controls. Authorization is enforced by the API and database policies.
Managers can list approved non-admin profiles only for their own assigned site;
administrators can manage profiles across sites. Apply the profile manager-scope
migration alongside the updated API function.

Account deletion removes the Supabase Auth user first; the profile is deleted
by its cascading foreign key. To inspect accounts left without profiles by an
earlier partial deletion, set `SUPABASE_DB_URL` locally and run
`node backend\scripts\cleanup-orphaned-auth.mjs` from the repository root.
Review each result: an absent profile alone does not establish that an account
should be deleted. After confirming an individual UUID, delete it with
`node backend\scripts\cleanup-orphaned-auth.mjs --delete USER_UUID`. This
explicit operation deletes the Auth row and writes an audit entry in one
transaction; it is not run automatically during migration.

The role-matrix profile-access migration restricts direct profile listing to
approved admins while preserving a user's access to their own profile. Profile
changes must go through the API, which applies account-management checks. Apply
the migration and deploy the updated Edge Function for existing installations;
source changes alone do not change a deployed database or API.
Profile pictures are stored in the private `profile-avatars` bucket. Apply the
profile avatar migration and deploy the updated Edge Function; only the signed-in
user can upload their own picture, and approved user lists return expiring signed
image URLs to authorized admins and managers.
The operational-table protection migration disables direct client access to
settings, records, validation and audit tables; the API remains responsible
for role checks. Any external integration using those tables directly must
move to the API before that migration is applied.

Device status includes invalid probe parameters and the sample time when a
latest reading exists. This warning is derived from the latest stored reading,
so it persists until a later valid sample and does not create a water-quality
alert. No extra warning table or migration is required for it.
Hardware ingestion accepts omitted battery readings after the optional-battery
migration. If updating device status fails after a reading is stored, the API
returns an error identifying the partial failure rather than reporting success.
Apply the device reported-fields migration before deploying the updated API.
It records which telemetry fields were actually supplied by a live device;
older status records are unverified until the next live report. The API retains
its existing status fields for compatibility and adds `reportedFields` for
clients that must avoid displaying default values.

Account approval flow:

1. Sign-up creates a Supabase Auth user and a pending profile.
2. No active role is assigned during sign-up.
3. An administrator approves the account and grants `operator` or `manager`.
4. `POST /v1/auth/signin` returns a session only for approved accounts.

### Chat

Web and mobile chat support private direct conversations between individual
approved active accounts, including administrators. Only the two participants
can access a direct conversation. Previous shared HydroSense Team conversations
remain read-only and visible only to their original account owner; their
messages are retained. Empty Team conversations are hidden. Disabled chat
blocks sending only. Pending, rejected and inactive accounts cannot access
chat or appear as contacts. Sending is limited to 20 messages per minute per user.

The chat migration adds `profiles.chat_enabled`, `chat_threads`,
`chat_messages`, and per-user `chat_read_receipts`. Participant and sender
references are set to null on deletion, preserving messages as “Deleted user”.
Thread and message reads are protected by RLS; mutations use authenticated
database functions that enforce access, eligibility, the 600-character limit,
rate limits, and atomic admin audit entries. Both clients poll every ten
seconds. Chat is not available in demo mode.

Apply the chat migrations, including `20261130140000_private_account_chats.sql`,
using the team's normal migration process, then distribute the updated clients.
Older clients cannot start the new private administrator conversations. The
`POST /v1/chat/threads/:id/read` endpoint accepts `{ "messageId": "<uuid>" }`
to mark messages through the last message actually displayed.

To run the isolated SQL/RLS test from the repository root with Docker and the
local Supabase Postgres image:

```powershell
docker run --name hydrosense-chat-test -e POSTGRES_PASSWORD=local-test-only -d public.ecr.aws/supabase/postgres:17.12.0.000
docker exec hydrosense-chat-test pg_isready -U postgres
docker cp backend\supabase\migrations\20261122220000_chat.sql hydrosense-chat-test:/tmp/hydrosense-chat-migration.sql
Get-Content -Raw backend\tests\chat.integration.sql | docker exec -i hydrosense-chat-test psql -U supabase_admin -d postgres
docker stop hydrosense-chat-test
docker rm hydrosense-chat-test
```

The private-chat integration test also loads
`20261130140000_private_account_chats.sql` as
`/tmp/hydrosense-private-chat-migration.sql` before running
`backend/tests/chat-private.integration.sql`. Run it in an isolated database
with a PostgreSQL role allowed to `SET ROLE authenticated`.

Wait until `pg_isready` reports that the new container is accepting connections
before running the test. The test creates temporary fixtures in a transaction
and rolls them back; never point it at an existing project database.

Never expose the service-role/secret key in a browser, mobile application, or repository.

## REST API

Public routes must include the Supabase publishable key.

### Authentication

| Method | Path | Authentication | Purpose |
|---|---|---|---|
| `POST` | `/v1/auth/signup` | Publishable key | Create a pending account |
| `POST` | `/v1/auth/signin` | Publishable key | Sign in an approved account |

Sign-up body:

```json
{
  "email": "operator@example.com",
  "password": "StrongPassword123!",
  "firstName": "Jane",
  "lastName": "Doe",
  "requestedRole": "operator",
  "position": "Hatchery Operator"
}
```

Signups may request `operator`, `manager`, or `admin`. Requests remain pending;
only approved administrators can review and assign these roles. Apply migration
`20261123000000_requested_signup_roles.sql` before deploying the updated signup API.
Existing pending requests can be backfilled only when their authentication metadata
contains the requested role; older signups that omitted it cannot be recovered.

### Tanks and readings

`GET /v1/profile` returns the authenticated approved user's profile details,
including the hatchery/site assignment.

`POST /v1/hardware/heartbeat` uses the hardware API key and a registered
`deviceId` to update connection status without storing a reading. Apply the
heartbeat defaults, reported-fields and device-storage-status migrations before
deploying the API and updated firmware. Current heartbeats report Wi-Fi signal
and report a pending count only when SD storage can be read.

The hardware API accepts timestamped buffered readings with a `sourceId`,
`recordedAt` (UTC), and `historical` flag. The `(tank_id, source_id)` key
deduplicates retries. Historical readings are stored without generating
alerts; only non-historical readings no more than 90 seconds old can trigger
alerts. Untimed SD readings remain on the device. Hardware fetches alert
thresholds with `POST /v1/hardware/thresholds` and the hardware API key.
Deploy the reading replay migration before deploying this API and firmware.

| Method | Path | Required role | Purpose |
|---|---|---|---|
| `GET` | `/v1/tanks` | Approved account | List tanks |
| `POST` | `/v1/tanks` | Manager/admin | Create a tank |
| `DELETE` | `/v1/tanks/{tank_id}` | Manager/admin | Delete a tank |
| `GET` | `/v1/readings?tankId=&from=&to=&parameter=&limit=` | Approved account | Query readings |
| `GET` | `/v1/tanks/{tank_id}/readings/latest` | Approved account | Get the latest reading |
| `GET` | `/v1/devices/status` | Approved account | Get device statuses |

Tank creation body:

```json
{
  "name": "Tank A",
  "site": "Camiguin Sagay Hatchery",
  "rearingStartDate": "2026-11-07",
  "deviceId": "HS-MF-001",
  "changedBy": "Administrator"
}
```

### Alerts

Alerts are deduplicated per tank and parameter while open. After acknowledgement,
another fresh out-of-range reading can create a new open alert; retries of the
same reading do not. Apply the open-alert deduplication migration before
deploying this API.

New alerts queue Android push notifications for registered devices belonging
to active approved accounts. Apply the push migration and deploy the API
together; the migration stops SMS queuing and cancels pending SMS. Previously
claimed SMS may still be sent by older firmware. Existing alerts are not
backfilled. The immediate-dispatch migration requests a worker run when a
new alert has eligible devices. Keep a trusted scheduler running for retries,
receipt checks, and fallback. The worker also needs Expo/FCM configuration and
installed app builds; see the mobile README for setup, reliability, and
sign-out limitations.

| Method | Path | Authentication | Purpose |
|---|---|---|---|
| `GET` | `/v1/alerts?tank_id=` | Approved account | List alerts |
| `GET` | `/v1/alerts/{alert_id}/responses` | Approved account | List alert history |
| `POST` | `/v1/alerts/{alert_id}/acknowledge` | Approved account | Acknowledge an alert |
| `POST` | `/v1/alerts/{alert_id}/resolve` | Approved account | Resolve an alert |

Acknowledgement/resolution body:

```json
{
  "note": "Threshold checked and corrective action recorded.",
  "user": "Jane Doe"
}
```

### Configuration and calibration

| Method | Path | Required role | Purpose |
|---|---|---|---|
| `GET`, `PUT` | `/v1/settings/thresholds` | Read: approved; Write: manager/admin | Threshold settings |
| `GET`, `PUT` | `/v1/settings/advisory-rules` | Read: approved; Write: manager/admin | Advisory settings |
| `GET`, `POST` | `/v1/calibrations?tank_id=` | Manager/admin | List or create calibration records |
| `POST` | `/v1/calibrations/:id/complete` | Manager/admin | Mark a due schedule done; managers are restricted to their hatchery. No new schedule is created. |
| `GET`, `PUT` | `/v1/validation/tolerances` | Read: approved; Write: manager/admin | Validation tolerances |

New databases start with temperature 26–32 °C, dissolved oxygen 4–8 mg/L,
and pH 7.5–8.3. Existing saved thresholds are not changed by updating the
source; a manager or admin can update them if desired.

Threshold update body:

```json
{
  "thresholds": [
    { "parameter": "temperature", "min": 26, "max": 32 },
    { "parameter": "do", "min": 4, "max": 8 },
    { "parameter": "ph", "min": 7.5, "max": 8.3 }
  ],
  "changedBy": "Jane Doe"
}
```

### Administration

| Method | Path | Required role | Purpose |
|---|---|---|---|
| `GET` | `/v1/admin/users` | Manager/admin | List approved users |
| `GET` | `/v1/admin/logs` | Admin | List audit logs |

## Response conventions

- JSON is returned for successful requests and API errors.
- `204 No Content` is returned after successful tank deletion.
- `400` indicates invalid input or a database constraint failure.
- `401` indicates missing or invalid authentication.
- `403` indicates a valid account without sufficient role/access.
- `404` indicates an unknown API route.
- `500` indicates an unexpected server or database failure.

Example error:

```json
{
  "error": "Authentication required."
}
```

## Teammate startup guide

Follow these steps to run the backend and web app against the hosted HydroSense Supabase project. You need Node.js 20+, npm, Git, and an authorized Supabase account. Docker Desktop is only required for the optional local Supabase stack.

### 1. Get the code and install dependencies

From a terminal:

```powershell
git clone --branch backend-hardware https://github.com/Chimkem-ctrl/HydroSense_Web.git
cd HydroSense_Web
npm install
```

If you already have the repository, switch to the branch and pull its latest changes:

```powershell
git switch backend-hardware
git pull
npm install
```

### 2. Configure backend credentials

Create `backend/.env.local` (it is ignored by Git) with the database connection details from the team's approved secrets manager and Supabase project settings:

```dotenv
SUPABASE_PROJECT_REF=iafooterjwbihuzwakoc
SUPABASE_DB_HOST=aws-0-ap-south-1.pooler.supabase.com
SUPABASE_DB_PORT=6543
SUPABASE_DB_NAME=postgres
SUPABASE_DB_USER=postgres.iafooterjwbihuzwakoc
SUPABASE_DB_PASSWORD=RETRIEVE_FROM_APPROVED_SECRETS_MANAGER
```

Replace the password placeholder locally. Do not commit the file or share its contents in chat, tickets, screenshots, or source control. The migration script only needs these database settings; do not add a Supabase secret/service-role key to this file.

### 3. Authenticate and link the Supabase CLI

```powershell
npx supabase login
npx supabase link --project-ref iafooterjwbihuzwakoc --workdir backend/supabase
```

The CLI account must have access to the HydroSense project. Linking is per checkout and does not replace the database password required by the migration script.

### 4. Apply database migrations

From the repository root:

```powershell
npm run db:migrate --workspace @hydrosense/backend
```

This applies SQL files in `backend/supabase/migrations` to the configured hosted database. Never set `RESET_PUBLIC_SCHEMA=true` on the shared or production database; that option drops and recreates the public schema.

Before applying `20261121000000_api_alert_integrity.sql`, check for active duplicates:

```sql
select tank_id, parameter, count(*)
from public.alerts
where status in ('open', 'acknowledged')
group by tank_id, parameter
having count(*) > 1;
```

Review and resolve duplicates through the normal alert workflow before applying the migration; the unique index intentionally fails rather than changing alert history. Apply this migration before deploying the matching API: it also creates the latest-reading RPC and activity-log compatibility view. The view requires PostgreSQL 15 or later.

Critical alert margins are measured beyond the violated configured limit: temperature below minimum is immediately critical, temperature above maximum is critical at 2°C, dissolved oxygen at 1 mg/L, and pH at 0.5. Approval and role-update routes cannot assign the admin role.

### 5. Deploy the API (authorized maintainers only)

The API is a Supabase Edge Function in `backend/supabase/functions/api/index.ts`. Deploying updates the hosted project, so only do this when authorized and after reviewing the changes:

```powershell
npm run deploy:api --workspace @hydrosense/backend
```

The deployed API base URL is `https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api`. Function secrets are managed in Supabase; never put secret/service-role keys in browser environment variables or commit them.

### 6. Run the web app against the hosted API

Create `apps/web/.env.local`:

```dotenv
VITE_DATA_MODE=api
VITE_API_BASE_URL=https://iafooterjwbihuzwakoc.supabase.co/functions/v1/api
VITE_SUPABASE_URL=https://iafooterjwbihuzwakoc.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

Get the publishable key from the Supabase project settings. It is intended for client applications; never use a secret/service-role key here. Start the web app from the repository root:

```powershell
npm run dev
```

Vite prints the local URL, normally `http://localhost:5173`.

### Optional: run local Supabase

Docker Desktop must be running. From the repository root:

```powershell
npm run start --workspace @hydrosense/backend
```

Stop the local stack with:

```powershell
npm run stop --workspace @hydrosense/backend
```

The local Supabase stack is separate from the hosted project. Check the CLI output for local service URLs and keys before configuring a client to use it.

## Realtime

These tables are included in the `supabase_realtime` publication:

- `readings`
- `device_statuses`
- `alerts`

The repository does not yet implement the WebSocket endpoint. Realtime subscribers should connect through the Supabase Realtime client rather than `/ws/v1/stream` until that adapter is implemented.

## Account and operational routes

The API includes these routes:

- `GET`, `POST /v1/manual-entries`
- `GET`, `POST /v1/activity-logs`
- `GET /v1/tanks/{tank_id}/advisories`
- New salinity and ammonia measurements are rejected by the reading-ingest, manual-entry and activity-log endpoints. Existing measurements and advisory settings are retained. Older clients attempting to submit those measurements receive an error and should be updated.
- `GET /v1/validation`
- `PUT /v1/admin/users/{user_id}/role`
- `GET /v1/admin/pending-requests`
- `PUT /v1/admin/pending-requests/{user_id}/approve`
- `PUT /v1/admin/pending-requests/{user_id}/reject`

Pending requests can also be reviewed through `GET /v1/admin/users?status=pending`
and `PATCH /v1/admin/users/{user_id}`, which are used by the web and mobile
apps. Approval requires an explicit `role` of `operator`, `manager`, or `admin`;
rejection does not assign a role. Both review and approved-user role changes
require an approved admin session. Deploy the updated function before using
the updated signup form; deployment requires a Supabase CLI account with project
function-deployment privileges.

## Team security checklist

- Do not commit passwords, secret keys, personal access tokens, or `.env.local`.
- Use the publishable key in clients.
- Rotate a key immediately if it is committed or shared accidentally.
- Use least privilege for database and Edge Function operations.
- Review pending-account approvals before granting roles.
- Test every role restriction before production release.
- Back up the database before destructive migrations.
