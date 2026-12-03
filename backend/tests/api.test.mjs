import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import { reportedDeviceFields } from '../supabase/functions/api/reportedFields.mjs';
import { timingSafeEqual, webcrypto } from 'node:crypto';

const source = await readFile(new URL('../supabase/functions/api/index.ts', import.meta.url), 'utf8');
const javascript = stripTypeScriptTypes(source.replace(/^import .*;\r?\n/gm, ''), { mode: 'strip' });

function setup(role = 'admin', status = 'approved') {
  const profiles = [
    { id: 'actor', first_name: 'Admin', last_name: 'User', email: 'admin@example.test', role, status, site: 'camiguin-sagay', active: true },
    { id: 'pending', first_name: 'Jane', last_name: 'Smith', email: 'jane@example.test', role: null, status: 'pending', requested_role: null },
    { id: 'member', first_name: 'John', last_name: 'Smith', email: 'john@example.test', role: 'operator', status: 'approved', site: 'site', active: true, last_active: 'today' },
    { id: 'other-admin', first_name: 'Other', last_name: 'Admin', email: 'other@example.test', role: 'admin', status: 'approved', active: true },
  ];
  const tables = { profiles, tanks: [{ id: 'tank', device_id: 'node', site: 'Camiguin, Sagay Multispecies Hatchery' }], hardware_inventory: [], push_devices: [], thresholds: [{ parameter: 'temperature', min_value: 26, max_value: 30 }, { parameter: 'do', min_value: 4, max_value: null }, { parameter: 'ph', min_value: 6, max_value: 8 }], alerts: [], web_alert_notifications: [], alert_responses: [], device_statuses: [], device_commands: [], audit_logs: [], manual_entries: [], activity_logs: [], calibration_logs: [], validation_rows: [], readings: [], reports: [], advisory_settings: [{ id: true, salinity_watch_temperature_c: 31, salinity_high_temperature_c: 32, ammonia_watch_temperature_c: 31, ammonia_high_ph: 7.8 }] };
  const failures = {};
  const uploads = [];
  const inserts = [];
  const authUsers = profiles.map(({ id, email }) => ({ id, email }));
  let nextUserId = 0;
  let signupRequest;
  const rpcRequests = [];
  const broadcasts = [];
  const db = {
    channel(topic, options) {
      return { httpSend: async (event, payload) => {
        broadcasts.push({ topic, options, event, payload });
        return failures.broadcast ? { success: false, error: 'unavailable' } : { success: true };
      } };
    },
    storage: {
      from(bucket) {
        return {
          createSignedUrl: async (path) => ({ data: { signedUrl: `https://storage.example/${bucket}/${path}` }, error: null }),
          upload: async (path, file, options) => {
            uploads.push({ bucket, path, size: file.byteLength, options });
            return { error: null };
          },
          remove: async () => ({ error: null }),
        };
      },
    },
    auth: { admin: { deleteUser: async (id) => {
      if (failures.auth) return { error: { message: failures.auth } };
      const index = authUsers.findIndex((user) => user.id === id);
      if (index < 0) return { error: { status: 404, message: 'User not found' } };
      authUsers.splice(index, 1);
      tables.profiles = tables.profiles.filter((user) => user.id !== id);
      return { error: null };
    } } },
    async rpc(name, args) {
      if (name === 'process_monitoring_sample') {
        rpcRequests.push({ name, args });
        if (failures[name]) return { data: null, error: { message: failures[name] } };
        return { data: failures.liveResult ?? { saved: args.p_scheduled, alertChanged: false }, error: null };
      }
      if (name === 'register_push_device') {
        if (failures[name]) return { data: null, error: { message: failures[name] } };
        tables.push_devices = tables.push_devices.filter((item) => item.token !== args.p_token);
        tables.push_devices.push({ user_id: args.p_user_id, token: args.p_token, active: true });
        return { data: null, error: null };
      }
      if (name === 'latest_tank_readings') {
        if (failures.readings) return { data: null, error: { message: failures.readings } };
        const latest = new Map();
        for (const row of tables.readings) {
          if (!latest.has(row.tank_id) || row.timestamp > latest.get(row.tank_id).timestamp) latest.set(row.tank_id, row);
        }
        return { data: [...latest.values()], error: null };
      }
      throw new Error(`Unexpected RPC: ${name}`);
    },
    from(table) {
      if (table === 'api_activity_logs') table = 'activity_logs';
      let rows = tables[table];
      let updates;
      let insertError;
      let deleting = false;
      const query = {
        select() { return this; },
        order(field, options = {}) {
          rows = [...rows].sort((a, b) => {
            if (a[field] === b[field]) return 0;
            const result = a[field] < b[field] ? -1 : 1;
            return options.ascending === false ? -result : result;
          });
          return this;
        },
        limit(count) { rows = rows.slice(0, count); return this; },
        eq(field, value) { rows = rows.filter((row) => row[field] === value); return this; },
        is(field, value) { rows = rows.filter((row) => value === null ? row[field] == null : row[field] === value); return this; },
        in(field, values) { rows = rows.filter((row) => values.includes(row[field])); return this; },
        gte(field, value) { rows = rows.filter((row) => row[field] >= value); return this; },
        lt(field, value) { rows = rows.filter((row) => row[field] < value); return this; },
        lte(field, value) { rows = rows.filter((row) => row[field] <= value); return this; },
        not(field, operator, value) { assert.equal(operator, 'is'); rows = rows.filter((row) => row[field] !== value && row[field] !== undefined); return this; },
        delete() { deleting = true; return this; },
        update(value) { updates = value; return this; },
        insert(value) {
          inserts.push({ table, value: Array.isArray(value) ? value.map((item) => ({ ...item })) : { ...value } });
          if (table === 'alerts' && failures.alertInsert) {
            insertError = failures.alertInsert;
            rows = [];
          } else if (failures[table]) {
            rows = [];
          } else if (table === 'readings' && value.source_id && tables.readings.some((row) => row.tank_id === value.tank_id && row.source_id === value.source_id)) {
            insertError = { code: '23505', message: 'duplicate reading' };
            rows = [];
          } else {
            if (table === 'readings') value = { id: `reading-${tables.readings.length}`, timestamp: new Date().toISOString(), ...value };
            if (table === 'activity_logs' && !value.occurred_at) value = { occurred_at: new Date().toISOString(), ...value };
            tables[table].push(value);
            rows = [value];
          }
          return this;
        },
        upsert(value, options = {}) {
          if (!failures[table]) {
            rows = Array.isArray(value) ? value : [value];
            for (const item of rows) {
              const conflictField = table === 'thresholds' ? 'parameter' : table === 'reports' ? 'id' : 'device_id';
              const existing = tables[table].find((row) => row[conflictField] === item[conflictField]);
              if (existing) {
                if (!options.ignoreDuplicates) Object.assign(existing, item);
              } else tables[table].push(item);
            }
          }
          return this;
        },
        result() {
          if (failures[table]) return { data: null, error: { message: failures[table] } };
          if (updates) rows.forEach((row) => Object.assign(row, updates));
          if (deleting) tables[table] = tables[table].filter((row) => !rows.includes(row));
          return { data: rows, error: insertError ?? null };
        },
        async maybeSingle() { const result = this.result(); return { ...result, data: result.data?.[0] ?? null }; },
        async single() { return this.maybeSingle(); },
        then(resolve, reject) { return Promise.resolve(this.result()).then(resolve, reject); },
      };
      return query;
    },
  };
  let handler;
  const context = {
    Deno: { env: { get: (name) => ({
      SUPABASE_SERVICE_ROLE_KEY: 'service',
      SUPABASE_URL: 'https://supabase.test',
      SUPABASE_ANON_KEY: 'anon',
      SITE_URL: 'https://hydrosense.test',
      HARDWARE_INGEST_API_KEY: 'hardware-key',
      PUSH_DISPATCH_KEY: 'dispatch-key',
    })[name] }, serve: (fn) => { handler = fn; } },
    createClient: (_url, key) => key === 'service' ? db : {
      rpc: async (name, args) => {
        rpcRequests.push({ name, args });
        if (failures[name]) return { data: null, error: failures[name] };
        return { data: name === 'chat_open_direct' || name === 'chat_send_message' ? 'result-id' : [], error: null };
      },
      auth: {
        getUser: async () => ({ data: { user: { id: 'actor' } }, error: null }),
        signInWithPassword: async () => ({ data: { user: { id: 'actor' }, session: { access_token: 'access', refresh_token: 'refresh' } }, error: null }),
        signUp: async (body) => {
          signupRequest = body;
          if (failures.trackSignups) {
            if (authUsers.some((user) => user.email.toLowerCase() === body.email.toLowerCase())) {
              return { data: null, error: { message: 'Email already registered' } };
            }
            const user = { id: `new-${++nextUserId}`, email: body.email };
            authUsers.push(user);
            tables.profiles.push({ ...user, role: null, status: 'pending', first_name: body.options.data.firstName, last_name: body.options.data.lastName, requested_role: body.options.data.requestedRole, site: body.options.data.hatcheryId });
            return { data: { user }, error: null };
          }
          return { data: { user: { id: 'new', email: body.email } }, error: null };
        },
      },
    },
    getAddressByBarangayCode: (code) => code === 'barangay' ? {
      barangay: { name: 'Alangilan' }, municipality: { psgcCode: 'city', provinceCode: 'province', name: 'Sagay' },
      province: { psgcCode: 'province', name: 'Camiguin' }, region: { psgcCode: 'region', name: 'Region X' },
    } : undefined,
    Request, Response, URL, console, crypto: webcrypto, timingSafeEqual, TextEncoder, reportedDeviceFields,
    dispatchPushAlerts: async () => ({ sending: 0, checking: 0 }),
  };
  runInNewContext(javascript, context);
  return {
    tables,
    authUsers,
    failures,
    uploads,
    inserts,
    rpcRequests,
    broadcasts,
    get signupRequest() { return signupRequest; },
    raw: (request) => handler(request),
    hardwareRequest: (path, body, key = 'hardware-key') => handler(new Request(`https://example.test/functions/v1/api${path}`, {
      method: 'POST', headers: { 'X-Hardware-Api-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })),
    request: (path, method = 'GET', body) => handler(new Request(`https://example.test/functions/v1/api${path}`, {
      method, headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })),
    upload: (path, contentType, bytes) => handler(new Request(`https://example.test/functions/v1/api${path}`, {
      method: 'PUT',
      headers: { Authorization: 'Bearer test', 'Content-Type': contentType },
      body: bytes,
    })),
    ingest: (body) => handler(new Request('https://example.test/functions/v1/api/v1/ingest/readings', {
      method: 'POST', headers: { 'x-hardware-api-key': 'hardware-key', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })),
  };
}

test('monitoring periods persist separately and validate roles, dates and manager scope', async () => {
  for (const role of ['operator', 'manager', 'admin']) {
    const app = setup(role);
    app.tables.tanks[0].rearing_start_date = '2025-01-01';
    const response = await app.request('/v1/tanks/tank/monitoring-period', 'PUT', { startDate: '2026-11-10', endDate: '2026-11-30' });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).monitoringEndDate, '2026-11-30');
    assert.equal(app.tables.tanks[0].rearing_start_date, '2025-01-01');
    const list = await app.request('/v1/tanks');
    assert.equal((await list.json())[0].monitoringStartDate, '2026-11-10');
    assert.equal((await app.request('/v1/tanks/tank/monitoring-period', 'PUT', { startDate: '2026-11-30', endDate: '2026-11-10' })).status, 400);
    assert.equal((await app.request('/v1/tanks/tank/monitoring-period', 'PUT', { startDate: '2026-02-30', endDate: '2026-03-01' })).status, 400);
  }
  const manager = setup('manager');
  manager.tables.tanks[0].site = 'other hatchery';
  assert.equal((await manager.request('/v1/tanks/tank/monitoring-period', 'PUT', { startDate: '2026-11-10', endDate: '2026-11-30' })).status, 403);
  for (const app of [setup('operator', 'pending'), setup('viewer')]) {
    assert.equal((await app.request('/v1/tanks/tank/monitoring-period', 'PUT', { startDate: '2026-11-10', endDate: '2026-11-30' })).status, 403);
  }
});

test('device command history is limited to the manager hatchery', async () => {
  const app = setup('manager');
  app.tables.tanks.push({ id: 'other', device_id: 'other-node', site: 'Benoni' });
  app.tables.device_commands.push({ id: 'command', tank_id: 'tank', type: 'do_calibrate_zero', status: 'done' });
  assert.equal((await app.request('/v1/device-commands?tank_id=other')).status, 403);
  assert.equal((await app.request('/v1/device-commands?tank_id=missing')).status, 404);
  const response = await app.request('/v1/device-commands?tank_id=tank');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).length, 1);
});

test('device command polling reports expiration failures', async () => {
  const app = setup();
  app.failures.device_commands = 'database unavailable';
  const response = await app.hardwareRequest('/v1/hardware/commands', { deviceId: 'node' });
  assert.equal(response.status, 500);
});

test('live samples authenticate, broadcast, and preserve transaction decisions', async () => {
  const app = setup();
  const sample = {
    deviceId: 'node', sourceId: '11111111-1111-4111-8111-111111111111',
    recordedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    historical: false, scheduled: false, temperature: 28, doMgL: 6, ph: 7,
  };
  assert.equal((await app.hardwareRequest('/v1/ingest/live', sample, 'wrong')).status, 401);
  let response = await app.hardwareRequest('/v1/ingest/live', sample);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).saved, false);
  assert.equal(app.broadcasts.at(-1).payload.persisted, false);
  assert.equal(app.rpcRequests.at(-1).args.p_scheduled, false);
  response = await app.hardwareRequest('/v1/ingest/live', { ...sample, scheduled: true });
  assert.equal((await response.json()).saved, true);
  app.failures.liveResult = { saved: true, alertChanged: true, readingId: 'reading' };
  response = await app.hardwareRequest('/v1/ingest/live', sample);
  assert.equal((await response.json()).saved, true);
  assert.equal(app.broadcasts.at(-1).payload.alertChanged, true);
  app.failures.broadcast = true;
  assert.equal((await app.hardwareRequest('/v1/ingest/live', sample)).status, 503);
  assert.equal((await app.hardwareRequest('/v1/ingest/live', { ...sample, historical: true })).status, 400);
  const limits = { temperature: { min: 26, max: 32 }, do: { min: 4, max: null }, ph: { min: 7, max: 8 } };
  app.failures.broadcast = false;
  assert.equal((await app.hardwareRequest('/v1/ingest/live', { ...sample, historical: true, thresholds: limits })).status, 201);
  assert.equal(app.rpcRequests.at(-1).args.p_historical, true);
  assert.equal(app.broadcasts.at(-1).event, 'alert_notification');
});

test('web alert notifications are user- and hatchery-scoped and remain until dismissed', async () => {
  const app = setup('operator');
  app.tables.tanks.push({ id: 'foreign', device_id: 'other', site: 'camiguin-benoni' });
  app.tables.web_alert_notifications.push(
    { id: 'mine', user_id: 'actor', alert_id: 'a', tank_id: 'tank', parameter: 'ph', value: 9, threshold: '<8', severity: 'warning', delayed: true, observed_at: '2026-01-01T00:00:00Z', created_at: '2026-01-02T00:00:00Z', read_at: null },
    { id: 'other-user', user_id: 'member', alert_id: 'a', tank_id: 'tank', read_at: null },
    { id: 'foreign-site', user_id: 'actor', alert_id: 'b', tank_id: 'foreign', read_at: null },
  );
  const notifications = await (await app.request('/v1/alert-notifications')).json();
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].id, 'mine');
  assert.equal(notifications[0].delayed, true);
  assert.equal((await app.request('/v1/alert-notifications/other-user/read', 'POST')).status, 404);
  assert.equal((await app.request('/v1/alert-notifications/foreign-site/read', 'POST')).status, 404);
  assert.equal((await app.request('/v1/alert-notifications/mine/read', 'POST')).status, 204);
  assert.deepEqual(await (await app.request('/v1/alert-notifications')).json(), []);
  assert.equal((await app.request('/v1/alert-notifications/mine/read', 'POST')).status, 204);
});

test('alert responses and actions are restricted to the user hatchery', async () => {
  const app = setup('manager');
  app.tables.tanks.push({ id: 'foreign', device_id: 'other', site: 'camiguin-benoni' });
  app.tables.alerts.push({ id: 'foreign-alert', tank_id: 'foreign', status: 'open' });
  assert.equal((await app.request('/v1/alerts/foreign-alert/responses')).status, 404);
  assert.equal((await app.request('/v1/alerts/foreign-alert/acknowledge', 'POST', { note: '' })).status, 404);
  assert.equal((await app.request('/v1/alerts/foreign-alert/resolve', 'POST', { note: 'resolved' })).status, 404);
  assert.deepEqual(await (await app.request('/v1/alerts')).json(), []);
});

test('report metadata is validated, export-role authorized, and inserted idempotently', async () => {
  const app = setup('operator');
  const report = {
    id: 'RPT-20261124-ABC234',
    reportType: 'pdf',
    tankIds: ['tank'],
    rangeFrom: '2026-11-01T16:00:00.000Z',
    rangeTo: '2026-11-02T15:59:59.999Z',
  };
  assert.equal((await app.request('/v1/reports', 'POST', report)).status, 204);
  assert.equal(app.tables.reports.length, 1);
  assert.equal(app.tables.reports[0].generated_by, 'actor');
  assert.equal((await app.request('/v1/reports', 'POST', report)).status, 204);
  assert.equal(app.tables.reports.length, 1);
  assert.equal((await app.request('/v1/reports', 'POST', { ...report, id: 'report-tank' })).status, 400);
  assert.equal((await setup('operator', 'pending').request('/v1/reports', 'POST', report)).status, 403);
});

test('chat API validates messages, enforces admin controls, and propagates database access checks', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const app = setup('operator');
  assert.equal((await app.request(`/v1/chat/threads/${id}/messages`, 'POST', { body: '  ' })).status, 400);
  assert.equal((await app.request(`/v1/chat/threads/${id}/messages`, 'POST', { body: 'a'.repeat(601) })).status, 400);
  assert.equal((await app.request(`/v1/chat/threads/${id}/messages`, 'POST', { body: 'a'.repeat(600) })).status, 201);
  assert.equal(app.rpcRequests.at(-1).name, 'chat_send_message');
  app.failures.chat_send_message = { code: 'P0001', message: 'Message rate limit exceeded.' };
  assert.equal((await app.request(`/v1/chat/threads/${id}/messages`, 'POST', { body: 'hello' })).status, 429);
  app.failures.chat_list_messages = { code: '42501', message: 'Conversation not found.' };
  assert.equal((await app.request(`/v1/chat/threads/${id}/messages`)).status, 403);
  assert.equal((await app.request(`/v1/chat/threads/${id}/read`, 'POST', { messageId: id })).status, 200);
  assert.equal(app.rpcRequests.at(-1).name, 'chat_mark_read');
  assert.equal((await app.request('/v1/chat/threads', 'POST', { userId: 'not-a-uuid' })).status, 400);
  assert.equal((await app.request(`/v1/admin/users/${id}/chat`, 'PATCH', { enabled: false })).status, 403);
  const admin = setup();
  assert.equal((await admin.request(`/v1/admin/users/${id}/chat`, 'PATCH', { enabled: false })).status, 200);
  assert.equal(admin.rpcRequests.at(-1).name, 'chat_set_enabled');
  assert.equal((await setup('operator', 'pending').request('/v1/chat/contacts')).status, 403);
});

test('buffered readings preserve time, deduplicate retries, and never alert for historical samples', async () => {
  const app = setup();
  app.tables.tanks.push({ id: 'tank-a', device_id: 'device-a' });
  app.tables.thresholds.push({ parameter: 'do', min_value: 5, max_value: null });
  const sourceId = '11111111-1111-4111-8111-111111111111';
  const timestamp = new Date(Date.now() - 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const reading = { deviceId: 'device-a', sourceId, recordedAt: timestamp, historical: true, temperature: 29, ph: 8, doMgL: 2 };
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', reading)).status, 201);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', reading)).status, 201);
  assert.equal(app.tables.readings.length, 1);
  assert.equal(app.tables.readings[0].timestamp, timestamp);
  assert.equal(app.tables.alerts.length, 0);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, recordedAt: null })).status, 400);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, sourceId: 'invalid' })).status, 400);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, historical: 'false' })).status, 400);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, recordedAt: '2026-02-31T00:00:00Z' })).status, 400);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, sourceId: '33333333-3333-4333-8333-333333333333', historical: false })).status, 201);
  assert.equal(app.tables.alerts.length, 0);
  assert.equal((await app.hardwareRequest('/v1/ingest/readings', { ...reading, sourceId: '22222222-2222-4222-8222-222222222222', recordedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), historical: false })).status, 201);
  assert.equal(app.tables.alerts.length, 1);
  assert.equal((await app.hardwareRequest('/v1/hardware/thresholds', { deviceId: 'device-a' })).status, 200);
  assert.equal((await app.hardwareRequest('/v1/hardware/thresholds', { deviceId: 'unknown' })).status, 404);
  assert.equal((await app.hardwareRequest('/v1/hardware/thresholds', { deviceId: 'device-a' }, 'wrong')).status, 401);
});

test('heartbeats update only the registered device connection without readings', async () => {
  const app = setup();
  app.tables.device_statuses.push({ device_id: 'node', online: false, last_seen: '2020-01-01T00:00:00Z', wifi_rssi: -65, pending_sync_count: 7 });
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'node' }, 'wrong')).status, 401);
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'unknown' })).status, 404);
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', {})).status, 400);
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'node' })).status, 200);
  assert.equal(app.tables.readings.length, 0);
  assert.equal(app.tables.device_statuses[0].wifi_rssi, -65);
  assert.equal(app.tables.device_statuses[0].pending_sync_count, 7);
  const statuses = await (await app.request('/v1/devices/status')).json();
  assert.equal(statuses[0].deviceId, 'node');
  assert.equal(statuses[0].online, true);
  app.failures.device_statuses = 'database unavailable';
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'node' })).status, 500);
});

test('heartbeats expose only current, valid device telemetry', async () => {
  const app = setup();
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', {
    deviceId: 'node', wifiRssi: -62, pendingSyncCount: 3, storageAvailable: true,
  })).status, 200);
  let [device] = await (await app.request('/v1/devices/status')).json();
  assert.equal(device.wifiRssi, -62);
  assert.equal(device.pendingSyncCount, 3);
  assert.deepEqual(device.reportedFields, ['wifiRssi', 'pendingSyncCount']);
  assert.equal(device.storageAvailable, true);

  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'node' })).status, 200);
  [device] = await (await app.request('/v1/devices/status')).json();
  assert.deepEqual(device.reportedFields, ['wifiRssi', 'pendingSyncCount']);

  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', {
    deviceId: 'node', wifiRssi: -70, pendingSyncCount: null, storageAvailable: false,
  })).status, 200);
  [device] = await (await app.request('/v1/devices/status')).json();
  assert.equal(device.wifiRssi, -70);
  assert.equal(device.storageAvailable, false);
  assert.deepEqual(device.reportedFields, ['wifiRssi']);
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', {
    deviceId: 'node', wifiRssi: -200, pendingSyncCount: 0, storageAvailable: true,
  })).status, 400);
  assert.equal((await app.hardwareRequest('/v1/hardware/heartbeat', {
    deviceId: 'node', wifiRssi: -70, pendingSyncCount: 1, storageAvailable: false,
  })).status, 400);
});

test('historical reading replay does not replace live device telemetry', async () => {
  const app = setup();
  await app.hardwareRequest('/v1/hardware/heartbeat', { deviceId: 'node', wifiRssi: -62, pendingSyncCount: 3, storageAvailable: true });
  const response = await app.hardwareRequest('/v1/ingest/readings', {
    deviceId: 'node', sourceId: '11111111-1111-4111-8111-111111111111',
    recordedAt: new Date(Date.now() - 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    historical: true, temperature: 29, ph: 7, doMgL: 5, wifiRssi: -90, pendingSyncCount: 20,
  });
  assert.equal(response.status, 201);
  const [device] = await (await app.request('/v1/devices/status')).json();
  assert.equal(device.wifiRssi, -62);
  assert.equal(device.pendingSyncCount, 3);
  assert.deepEqual(device.reportedFields, ['wifiRssi', 'pendingSyncCount']);
});

test('push dispatch requires its separate dispatcher key', async () => {
  const app = setup();
  const dispatch = (key) => app.raw(new Request('https://example.test/functions/v1/api/v1/internal/push/dispatch', {
    method: 'POST', headers: { 'x-push-dispatch-key': key },
  }));
  assert.equal((await dispatch('wrong')).status, 401);
  assert.equal((await dispatch('dispatch-key')).status, 200);
});

test('signup requests email verification and stores profile metadata for the auth trigger', async () => {
  const app = setup();
  const signupBody = {
    firstName: 'Jane', lastName: 'Smith', email: 'jane@example.test', password: 'password123',
    phone: '+639123456789',
    hatcheryId: 'camiguin-sagay', requestedRole: 'manager', address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
  };
  const response = await app.request('/v1/auth/signup', 'POST', signupBody);

  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { status: 'verify-email', email: 'jane@example.test' });
  assert.equal(app.signupRequest.email, 'jane@example.test');
  assert.equal(app.signupRequest.password, 'password123');
  assert.equal(app.signupRequest.options.emailRedirectTo, 'https://hydrosense.test/signin?verified=1');
  assert.deepEqual(JSON.parse(JSON.stringify(app.signupRequest.options.data)), {
    firstName: 'Jane',
    lastName: 'Smith',
    phone: '+639123456789',
    address: 'Main St, Alangilan, Sagay, Camiguin, Philippines',
    hatcheryId: 'camiguin-sagay',
    requestedRole: 'manager',
  });
  const benoniResponse = await app.request('/v1/auth/signup', 'POST', { ...signupBody, hatcheryId: 'camiguin-benoni' });
  assert.equal(benoniResponse.status, 201);
  assert.equal(app.signupRequest.options.data.hatcheryId, 'camiguin-benoni');
  for (const role of ['operator', 'manager', 'admin']) {
    assert.equal((await app.request('/v1/auth/signup', 'POST', { ...signupBody, requestedRole: role })).status, 201);
    assert.equal(app.signupRequest.options.data.requestedRole, role);
  }
  for (const role of [undefined, '', 'superuser']) {
    assert.equal((await app.request('/v1/auth/signup', 'POST', { ...signupBody, requestedRole: role })).status, 400);
  }
  for (const phone of ['+639175550100', '09175550100']) {
    assert.equal((await app.request('/v1/auth/signup', 'POST', { ...signupBody, phone, password: '12345678' })).status, 201);
  }
  for (const fields of [{ phone: '' }, { phone: '123' }, { phone: '-------' }, { phone: '12+3456789' }, { password: '1234567' }, { firstName: ' ' }]) {
    assert.equal((await app.request('/v1/auth/signup', 'POST', { ...signupBody, ...fields })).status, 400);
  }
  assert.equal((await app.request('/v1/auth/signup', 'POST', {})).status, 400);
});

test('signup role and hatchery appear in pending requests without granting a role', async () => {
  const app = setup();
  app.failures.trackSignups = true;
  for (const requestedRole of ['operator', 'manager', 'admin']) {
    const response = await app.request('/v1/auth/signup', 'POST', {
      firstName: 'New', lastName: 'User', email: `applicant-${requestedRole}@example.test`, password: 'password123', employeeId: '123',
      phone: '+639123456789', emergencyContactName: 'John', emergencyContactPhone: '+639123456789',
      hatcheryId: 'camiguin-benoni', requestedRole,
      address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
    });
    assert.equal(response.status, 201);
    const requests = await (await app.request('/v1/admin/pending-requests')).json();
    const request = requests.find((item) => item.email === `applicant-${requestedRole}@example.test`);
    assert.equal(request.requestedRole, requestedRole);
    assert.equal(request.site, 'camiguin-benoni');
    assert.equal(request.role, null);
    assert.equal(request.status, 'pending');
  }
});

test('signup accepts Benoni', async () => {
  const app = setup();
  const response = await app.request('/v1/auth/signup', 'POST', {
    firstName: 'Jane', lastName: 'Smith', email: 'jane@example.test', password: 'password123', employeeId: '123',
    phone: '+639123456789', emergencyContactName: 'John', emergencyContactPhone: '+639123456789',
    hatcheryId: 'camiguin-benoni', requestedRole: 'operator', address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
  });
  assert.equal(response.status, 201);
  assert.equal(app.signupRequest.options.data.hatcheryId, 'camiguin-benoni');
});

test('CORS preflight permits settings and role updates', async () => {
  const response = await setup().request('/v1/settings/thresholds', 'OPTIONS');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('access-control-allow-methods'), /\bPUT\b/);
});

test('only approved admins can review pending requests and assign roles', async () => {
  for (const role of ['operator', 'manager', 'admin']) {
    const app = setup();
    const pending = await app.request('/v1/admin/pending-requests');
    assert.equal((await pending.json()).length, 1);
    const approved = await app.request('/v1/admin/pending-requests/pending/approve', 'PUT', { role });
    assert.equal(approved.status, 200);
    assert.equal(app.tables.profiles[1].role, role);
    assert.equal(app.tables.profiles[1].requested_role, null);
    assert.equal((await app.request('/v1/admin/pending-requests/pending/reject', 'PUT')).status, 404);
  }
  assert.equal((await setup('manager').request('/v1/admin/pending-requests')).status, 403);
  assert.equal((await setup('admin', 'pending').request('/v1/admin/pending-requests')).status, 403);
  assert.equal((await setup('manager').request('/v1/admin/pending-requests/pending/approve', 'PUT', { role: 'admin' })).status, 403);
  assert.equal((await setup('admin', 'pending').request('/v1/admin/users/pending', 'PATCH', { status: 'approved', role: 'admin' })).status, 403);
  const app = setup();
  assert.equal((await app.request('/v1/admin/pending-requests/pending/approve', 'PUT', { role: 'invalid' })).status, 400);
  assert.equal((await app.request('/v1/admin/pending-requests/pending/reject', 'PUT')).status, 200);
  const legacy = setup();
  assert.equal((await legacy.request('/v1/admin/users/pending', 'PATCH', { status: 'approved', role: 'admin' })).status, 200);
  assert.equal(legacy.tables.profiles[1].role, 'admin');
});

test('profile endpoint returns the signed-in profile and hatchery details', async () => {
  const app = setup('manager');
  Object.assign(app.tables.profiles[0], { site: 'site', phone: '123', employee_id: 'EMP-1', avatar_path: 'actor/avatar' });
  const response = await app.request('/v1/profile');
  assert.equal(response.status, 200);
  const profile = await response.json();
  assert.equal(profile.id, 'actor');
  assert.equal(profile.site, 'site');
  assert.equal(profile.phone, '123');
  assert.equal(profile.employeeId, 'EMP-1');
  assert.equal(profile.avatarUrl, 'https://storage.example/profile-avatars/actor/avatar');
  assert.equal((await setup('manager', 'pending').request('/v1/profile')).status, 403);
});

test('only admins register hardware and assigned hardware is not available', async () => {
  const app = setup();
  app.tables.hardware_inventory.push({ device_id: 'node', name: 'Existing sensor' });
  const created = await app.request('/v1/hardware-inventory', 'POST', { deviceId: 'new-node', name: 'New sensor' });
  assert.equal(created.status, 201);
  const inventory = await (await app.request('/v1/hardware-inventory')).json();
  assert.equal(inventory.find((device) => device.deviceId === 'node').available, false);
  assert.equal(inventory.find((device) => device.deviceId === 'new-node').available, true);
  assert.equal((await setup('manager').request('/v1/hardware-inventory', 'POST', { deviceId: 'x', name: 'Sensor' })).status, 403);
  assert.equal((await app.request('/v1/hardware-inventory', 'POST', { deviceId: '', name: 'Sensor' })).status, 400);
});

test('push device registration validates tokens and scopes updates to the signed-in user', async () => {
  const app = setup('manager');
  const token = 'ExponentPushToken[test-device]';
  assert.equal((await app.request('/v1/profile/push-device', 'PUT', { token: 'invalid' })).status, 400);
  assert.equal((await app.request('/v1/profile/push-device', 'PUT', { token })).status, 200);
  assert.equal(app.tables.push_devices[0].user_id, 'actor');
  assert.equal((await app.request('/v1/profile/push-device', 'DELETE', { token })).status, 200);
  assert.equal(app.tables.push_devices[0].active, false);
  assert.equal((await setup('operator', 'pending').request('/v1/profile/push-device', 'PUT', { token })).status, 403);
});

test('profile avatar uploads are validated and exposed only through signed links', async () => {
  const app = setup();
  const unsupported = await app.upload('/v1/profile/avatar', 'text/plain', new Uint8Array([1]));
  assert.equal(unsupported.status, 415);
  const tooLarge = await app.upload('/v1/profile/avatar', 'image/png', new Uint8Array(2 * 1024 * 1024 + 1));
  assert.equal(tooLarge.status, 413);
  const uploaded = await app.upload('/v1/profile/avatar', 'image/png', new Uint8Array([1, 2, 3]));
  assert.equal(uploaded.status, 201);
  assert.equal(app.uploads.length, 1);
  assert.equal(app.uploads[0].bucket, 'profile-avatars');
  const firstPath = app.uploads[0].path;
  assert.match(firstPath, /^actor\/[0-9a-f-]+$/);
  assert.equal(app.tables.profiles[0].avatar_path, firstPath);
  assert.equal((await uploaded.json()).avatarUrl, `https://storage.example/profile-avatars/${firstPath}`);
  const updated = await app.upload('/v1/profile/avatar', 'image/png', new Uint8Array([4, 5, 6]));
  assert.equal(updated.status, 201);
  assert.notEqual(app.uploads[1].path, firstPath);
  assert.equal(app.tables.profiles[0].avatar_path, app.uploads[1].path);

  app.tables.profiles[2].avatar_path = 'member/avatar';
  const userList = await app.request('/v1/admin/users');
  const users = await userList.json();
  assert.equal(users.find((user) => user.id === 'member').avatarUrl, 'https://storage.example/profile-avatars/member/avatar');
});

test('manager account list is restricted to approved non-admin users at their assigned site', async () => {
  const app = setup('manager');
  app.tables.profiles[0].site = 'site';
  app.tables.profiles.push(
    { id: 'outside', first_name: 'Outside', last_name: 'User', email: 'outside@example.test', role: 'operator', status: 'approved', site: 'other' },
    { id: 'same-admin', first_name: 'Admin', last_name: 'User', email: 'same@example.test', role: 'admin', status: 'approved', site: 'site' },
  );
  const response = await app.request('/v1/admin/users');
  const users = await response.json();
  assert.deepEqual(users.map((user) => user.id).sort(), ['actor', 'member']);
  app.tables.profiles[0].site = '';
  assert.deepEqual(await (await app.request('/v1/admin/users')).json(), []);
  assert.equal((await app.request('/v1/admin/users?status=pending')).status, 403);
});

test('approved-user role changes exclude admins and pending accounts', async () => {
  const app = setup();
  assert.equal((await app.request('/v1/admin/users/member/role', 'PUT', { role: 'manager' })).status, 200);
  assert.equal(app.tables.profiles[2].role, 'manager');
  assert.equal(app.tables.audit_logs.length, 1);
  assert.equal((await app.request('/v1/admin/users/other-admin/role', 'PUT', { role: 'operator' })).status, 404);
  assert.equal((await app.request('/v1/admin/users/pending/role', 'PUT', { role: 'operator' })).status, 404);
  assert.equal((await app.request('/v1/admin/users/member/role', 'PUT', { role: 'admin' })).status, 400);
  assert.equal((await setup('operator').request('/v1/admin/users/member/role', 'PUT', { role: 'manager' })).status, 403);
});

test('rejects new salinity and ammonia measurements without removing historical records or advisories', async () => {
  const app = setup();
  app.tables.manual_entries.push({ tank_id: 'tank', type: 'refractometer_salinity', value: 30, timestamp: '2026-01-01T00:00:00Z' });
  app.tables.activity_logs.push({ tank_id: 'tank', kind: 'OPERATION', type: 'Manual water quality check', manual_readings: { ammonia: 0.1 }, occurred_at: '2026-01-01T00:00:00Z' });
  for (const type of ['refractometer_salinity', 'ammonia_test_kit']) {
    const response = await app.request('/v1/manual-entries', 'POST', { tankId: 'tank', type, value: 1 });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /no longer accepted/);
  }
  for (const manualReadings of [{ salinity: 0 }, { ammonia: 0 }]) {
    const response = await app.request('/v1/activity-logs', 'POST', { tankId: 'tank', kind: 'OPERATION', type: 'Manual water quality check', manualReadings });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /no longer accepted/);
  }
  for (const field of ['salinity', 'ammonia']) {
    const response = await app.ingest({ deviceId: 'node', temperature: 28, doMgL: 5, ph: 7, [field]: 0 });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /no longer accepted/);
  }
  assert.equal(app.tables.manual_entries.length, 1);
  assert.equal(app.tables.activity_logs.length, 1);
  assert.equal(app.tables.readings.length, 0);
  assert.equal((await (await app.request('/v1/manual-entries?tank_id=tank')).json())[0].value, 30);
  assert.equal((await (await app.request('/v1/activity-logs?tank_id=tank')).json())[0].manualReadings.ammonia, 0.1);
  assert.equal((await app.request('/v1/settings/advisory-rules')).status, 200);
  assert.equal((await app.request('/v1/activity-logs', 'POST', { tankId: 'tank', kind: 'OPERATION', type: 'Manual water quality check', manualReadings: { ph: 7 } })).status, 201);
  assert.equal((await app.ingest({ deviceId: 'node', temperature: 28, doMgL: 5, ph: 7 })).status, 201);
  assert.equal('salinity_ppm' in app.tables.readings[0], false);
});

test('operational routes use database timestamps and include hatchery-wide activity', async () => {
  const app = setup();
  await app.request('/v1/manual-entries', 'POST', { tankId: 'tank', type: 'rain_event', enteredBy: 'Jane' });
  await app.request('/v1/activity-logs', 'POST', { tankId: 'hatchery', kind: 'ENVIRONMENT', type: 'Rainfall', operator: 'Jane' });
  assert.equal('timestamp' in app.tables.manual_entries[0], false);
  assert.equal('occurred_at' in app.inserts.find((entry) => entry.table === 'activity_logs').value, false);
  assert.equal((await (await app.request('/v1/manual-entries?tank_id=tank')).json()).length, 1);
  assert.equal((await (await app.request('/v1/activity-logs?tank_id=tank')).json()).length, 1);
  assert.equal((await app.request('/v1/validation')).status, 200);
  assert.deepEqual(await (await app.request('/v1/tanks/tank/advisories')).json(), []);
});

test('hatchery-wide activity is stored and queried for the correct location', async () => {
  const app = setup();
  app.tables.tanks.push({ id: 'benoni-tank', site: 'Camiguin, Benoni Experimental Station', device_id: 'benoni-node' });
  assert.equal((await app.request('/v1/activity-logs', 'POST', { tankId: 'hatchery', hatcheryId: 'camiguin-benoni', kind: 'ENVIRONMENT', type: 'Rainfall', operator: 'Jane' })).status, 201);
  assert.equal((await app.request('/v1/activity-logs', 'POST', { tankId: 'hatchery', kind: 'ENVIRONMENT', type: 'Power interruption', operator: 'Jane' })).status, 201);
  assert.equal(app.tables.activity_logs[0].hatchery_id, 'camiguin-benoni');
  const manager = setup('manager');
  assert.equal((await manager.request('/v1/activity-logs', 'POST', { tankId: 'hatchery', hatcheryId: 'camiguin-benoni', kind: 'ENVIRONMENT', type: 'Rainfall' })).status, 403);
  const sagay = await (await app.request('/v1/activity-logs?tank_id=tank')).json();
  const benoni = await (await app.request('/v1/activity-logs?tank_id=benoni-tank')).json();
  const all = await (await app.request('/v1/activity-logs')).json();
  assert.deepEqual(sagay.map((row) => row.type), ['Power interruption']);
  assert.deepEqual(benoni.map((row) => row.type), ['Rainfall']);
  assert.deepEqual(all.map((row) => row.type).sort(), ['Power interruption', 'Rainfall']);
  app.tables.readings.push(
    { tank_id: 'tank', timestamp: '2026-01-01T00:00:00Z', temperature: 33, ph: 7 },
    { tank_id: 'benoni-tank', timestamp: '2026-01-01T00:00:00Z', temperature: 33, ph: 7 },
  );
  assert.equal((await (await app.request('/v1/tanks/tank/advisories')).json())[0].level, 'high');
  assert.equal((await (await app.request('/v1/tanks/benoni-tank/advisories')).json())[0].level, 'watch');
});

test('operators cannot resolve alerts or access validation', async () => {
  const app = setup('operator');
  assert.equal((await app.request('/v1/alerts/example/resolve', 'POST', { user: 'Operator', note: 'Resolved' })).status, 403);
  assert.equal((await app.request('/v1/validation')).status, 403);
  assert.equal((await app.request('/v1/validation/tolerances')).status, 403);
});

test('operators cannot read or create calibration records', async () => {
  const app = setup('operator');
  assert.equal((await app.request('/v1/calibrations')).status, 403);
  assert.equal((await app.request('/v1/calibrations', 'POST', {})).status, 403);
});

test('calibration completion is authorized, persistent, and does not create another schedule', async () => {
  const id = 'a1111111-1111-1111-1111-111111111111';
  const path = `/v1/calibrations/${id}/complete`;
  const record = { id, tank_id: 'tank', parameter: 'ph', standard: '7', before_value: 6.8, after_value: 7, date: '2026-01-01', next_due: '2026-02-01', user_name: 'Technician', completed_at: null, completed_by: null };
  const manager = setup('manager');
  manager.tables.calibration_logs.push(record);
  const response = await manager.request(path, 'POST', { changedBy: 'Imposter' });
  assert.equal(response.status, 200);
  const completed = await response.json();
  assert.equal(completed.completedBy, 'Admin User');
  assert.ok(completed.completedAt);
  assert.equal(manager.tables.calibration_logs.length, 1);
  const listed = await (await manager.request('/v1/calibrations')).json();
  assert.equal(listed[0].completedAt, completed.completedAt);
  assert.equal((await manager.request(path, 'POST')).status, 409);
  assert.equal(manager.tables.calibration_logs[0].completed_at, completed.completedAt);
  assert.equal((await setup('operator').request(path, 'POST')).status, 403);
  assert.equal((await setup('admin').request(path, 'POST')).status, 404);
  assert.equal((await manager.request('/v1/calibrations/not-an-id/complete', 'POST')).status, 400);

  const otherSite = setup('manager');
  otherSite.tables.calibration_logs.push({ ...record, completed_at: null, completed_by: null });
  otherSite.tables.tanks[0].site = 'camiguin-benoni';
  assert.equal((await otherSite.request(path, 'POST')).status, 403);
  assert.equal(otherSite.tables.calibration_logs[0].completed_at, null);
  const failed = setup('admin');
  failed.failures.calibration_logs = 'database unavailable';
  assert.equal((await failed.request(path, 'POST')).status, 500);
});

test('calibration creation accepts ordered calendar dates and rejects invalid schedules', async () => {
  const app = setup('manager');
  const payload = { tankId: 'tank', parameter: 'ph', standard: '7', before: 7, after: 7, date: '2026-01-01', nextDue: '2026-02-01' };
  assert.equal((await app.request('/v1/calibrations', 'POST', payload)).status, 201);
  for (const nextDue of ['2026-01-01', '2025-12-31', '2026-02-30', '2026-02-01T04:00:00.000Z']) {
    assert.equal((await app.request('/v1/calibrations', 'POST', { ...payload, nextDue })).status, 400);
  }
});

test('role restrictions also apply to tank and settings mutations', async () => {
  const operator = setup('operator');
  for (const [path, method, body] of [
    ['/v1/tanks', 'POST', {}],
    ['/v1/tanks/tank', 'DELETE', undefined],
    ['/v1/settings/thresholds', 'PUT', {}],
    ['/v1/settings/advisory-rules', 'PUT', {}],
    ['/v1/validation/tolerances', 'PUT', {}],
    ['/v1/admin/logs', 'GET', undefined],
  ]) {
    assert.equal((await operator.request(path, method, body)).status, 403, `${method} ${path}`);
  }
  assert.equal((await setup('manager').request('/v1/admin/logs')).status, 403);
  assert.equal((await setup('admin').request('/v1/admin/logs')).status, 200);
});

test('alert note validation is enforced by the API', async () => {
  const app = setup('manager');
  for (const note of ['', 'ab', 'x'.repeat(501)]) {
    assert.equal((await app.request('/v1/alerts/example/resolve', 'POST', { user: 'Manager', note })).status, 400);
  }
  for (const note of ['a', 'x'.repeat(501)]) {
    assert.equal((await app.request('/v1/alerts/example/acknowledge', 'POST', { user: 'Manager', note })).status, 400);
  }
  app.tables.alerts.push({ id: 'example', tank_id: 'tank', status: 'open', parameter: 'ph', value: 8, severity: 'warning' });
  assert.equal((await app.request('/v1/alerts/example/acknowledge', 'POST', { user: 'Manager', note: '' })).status, 200);
  assert.equal((await app.request('/v1/alerts/example/resolve', 'POST', { user: 'Manager', note: 'Checked' })).status, 200);
});

test('alert response history failures are reported after the status was saved', async () => {
  const app = setup('manager');
  app.tables.alerts.push({ id: 'example', tank_id: 'tank', status: 'open', parameter: 'ph', value: 8, severity: 'warning' });
  app.failures.alert_responses = 'database unavailable';
  const response = await app.request('/v1/alerts/example/acknowledge', 'POST', { user: 'Manager', note: '' });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /was acknowledged.*history could not be saved/);
  assert.equal(app.tables.alerts[0].status, 'acknowledged');
});

test('operators cannot list user accounts', async () => {
  assert.equal((await setup('operator').request('/v1/admin/users')).status, 403);
  assert.equal((await setup('admin').request('/v1/admin/users')).status, 200);
});

test('invalid probe readings do not create water-quality alerts', async () => {
  const app = setup();
  const result = await app.ingest({ deviceId: 'node', temperature: 126, doMgL: -1, ph: 15 });
  assert.equal(result.status, 201);
  assert.deepEqual((await result.json()).invalidParameters, ['temperature', 'do', 'ph']);
  assert.equal(app.tables.readings.length, 1);
  assert.equal(app.tables.alerts.length, 0);
  const valid = await app.ingest({ deviceId: 'node', temperature: 31, doMgL: 0, ph: 7 });
  assert.equal(valid.status, 201);
  assert.deepEqual(app.tables.alerts.map((alert) => alert.parameter).sort(), ['do', 'temperature']);
});

test('ingest rejects missing numeric values and surfaces device status failures', async () => {
  const app = setup();
  for (const value of [null, '', '  ', false]) {
    assert.equal((await app.ingest({ deviceId: 'node', temperature: value, doMgL: 5, ph: 7 })).status, 400);
  }
  assert.equal(app.tables.readings.length, 0);
  app.failures.device_statuses = 'database unavailable';
  const response = await app.ingest({ deviceId: 'node', temperature: 28, doMgL: 5, ph: 7 });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /Reading was stored/);
  assert.equal(app.tables.readings.length, 1);
});

test('device warnings reflect each tank latest persisted reading and clear after a valid reading', async () => {
  const app = setup();
  app.tables.device_statuses.push({ device_id: 'node', last_seen: '2026-01-02T00:00:00Z' });
  app.tables.readings.push(
    { tank_id: 'tank', timestamp: '2026-01-01T00:00:00Z', temperature: 28, do_mg_l: 4, ph: 7 },
    { tank_id: 'tank', timestamp: '2026-01-02T00:00:00Z', temperature: 126, do_mg_l: -1, ph: 15 },
  );
  const invalid = await (await app.request('/v1/devices/status')).json();
  assert.equal(invalid[0].batteryPct, null);
  assert.equal(invalid[0].powerSource, 'grid');
  assert.deepEqual(invalid[0].invalidParameters, ['temperature', 'do', 'ph']);
  assert.equal(invalid[0].probeCheckedAt, '2026-01-02T00:00:00Z');
  app.tables.readings.push({ tank_id: 'tank', timestamp: '2026-01-03T00:00:00Z', temperature: -55, do_mg_l: 0, ph: 14 });
  const valid = await (await app.request('/v1/devices/status')).json();
  assert.deepEqual(valid[0].invalidParameters, []);
  app.tables.readings[2].temperature = 125;
  app.tables.readings[2].ph = 0;
  assert.deepEqual((await (await app.request('/v1/devices/status')).json())[0].invalidParameters, []);
});

test('device status reports errors loading the latest probe reading', async () => {
  const app = setup();
  app.failures.readings = 'readings unavailable';
  const response = await app.request('/v1/devices/status');
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, 'Internal server error.');
});

test('device warning physical limits match the shared inclusive boundaries', async () => {
  const app = setup();
  const row = { tank_id: 'tank', timestamp: '2026-01-03T00:00:00Z', temperature: 28, do_mg_l: 4, ph: 7 };
  app.tables.readings.push(row);
  for (const [field, values, parameter] of [
    ['temperature', [[-56, false], [-55, true], [125, true], [126, false]], 'temperature'],
    ['do_mg_l', [[-1, false], [0, true], [5, true]], 'do'],
    ['ph', [[-1, false], [0, true], [14, true], [15, false]], 'ph'],
  ]) {
    const original = row[field];
    for (const [value, valid] of values) {
      row[field] = value;
      const response = await (await app.request('/v1/devices/status')).json();
      assert.equal(response[0].invalidParameters.includes(parameter), !valid, `${parameter} ${value}`);
    }
    row[field] = original;
  }
});

test('advisories do not use invalid sensor values', async () => {
  const app = setup();
  app.tables.readings.push({ tank_id: 'tank', timestamp: '2026-01-01T00:00:00Z', temperature: 126, ph: 7 });
  const response = await app.request('/v1/tanks/tank/advisories');
  assert.equal(response.status, 422);
  assert.match((await response.json()).error, /Check probe/);
});

test('advisories use configured thresholds and recorded water events', async () => {
  const app = setup();
  app.tables.readings.push({ tank_id: 'tank', timestamp: '2026-01-01T00:00:00Z', temperature: 33, ph: 8 });
  let result = await (await app.request('/v1/tanks/tank/advisories')).json();
  assert.equal(result[0].level, 'high');
  assert.equal(result[1].level, 'watch');
  assert.equal(result[0].inputs.temperatureC, 33);
  app.tables.activity_logs.push({ tank_id: 'hatchery', hatchery_id: 'camiguin-sagay', kind: 'ENVIRONMENT', type: 'Rainfall', occurred_at: new Date().toISOString() });
  result = await (await app.request('/v1/tanks/tank/advisories')).json();
  assert.equal(result[0].level, 'watch');
  assert.equal(result[0].inputs.recentRainEvent, 'yes');
  app.tables.readings[0].temperature = 25;
  app.tables.readings[0].ph = 7;
  app.tables.activity_logs.length = 0;
  result = await (await app.request('/v1/tanks/tank/advisories')).json();
  assert.equal(result[0].level, 'low');
  assert.equal(result[1].level, 'low');
});

test('advisories apply event impacts to salinity and ammonia', async () => {
  const app = setup();
  app.tables.readings.push({ tank_id: 'tank', timestamp: '2026-01-01T00:00:00Z', temperature: 25, ph: 7 });
  app.tables.activity_logs.push(
    { tank_id: 'tank', kind: 'OPERATION', type: 'Water change / exchange', occurred_at: new Date().toISOString() },
    { tank_id: 'hatchery', hatchery_id: 'camiguin-sagay', kind: 'ENVIRONMENT', type: 'Power interruption', occurred_at: new Date().toISOString() },
  );
  const result = await (await app.request('/v1/tanks/tank/advisories')).json();
  assert.equal(result[0].level, 'watch');
  assert.match(result[0].firedRule, /Salinity check recommended/);
  assert.equal(result[1].level, 'high');
  assert.match(result[1].firedRule, /Monitor TAN levels/);
});

test('advisories ignore stale events and retain high impact above a watch base', async () => {
  const app = setup();
  const recent = new Date(Date.now() - 3600000).toISOString();
  const old = new Date(Date.now() - 49 * 3600000).toISOString();
  app.tables.readings.push({ tank_id: 'tank', timestamp: recent, temperature: 33, ph: 8 });
  app.tables.manual_entries.push({ tank_id: 'tank', type: 'rain_event', timestamp: old });
  app.tables.activity_logs.push(
    { tank_id: 'hatchery', kind: 'ENVIRONMENT', type: 'Rainfall', occurred_at: old },
    { tank_id: 'tank', kind: 'ENVIRONMENT', type: 'Power interruption', occurred_at: recent },
  );
  const result = await (await app.request('/v1/tanks/tank/advisories')).json();
  assert.equal(result[0].level, 'high');
  assert.equal(result[0].inputs.recentRainEvent, 'no');
  assert.equal(result[1].level, 'high');
  assert.doesNotMatch(result[1].firedRule, /high feeding load/);
});

test('continuing readings create one new open alert after acknowledgement, but retries do not', async () => {
  const app = setup();
  app.tables.alerts.push({ tank_id: 'tank', parameter: 'temperature', status: 'acknowledged' });
  const reading = {
    deviceId: 'node', temperature: 33, doMgL: 5, ph: 7,
    sourceId: '11111111-1111-4111-8111-111111111111',
    recordedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), historical: false,
  };
  assert.equal((await app.ingest(reading)).status, 201);
  assert.equal(app.tables.alerts.length, 2);
  assert.equal(app.tables.alerts[1].status, 'open');
  assert.equal((await app.ingest({ ...reading, sourceId: '22222222-2222-4222-8222-222222222222' })).status, 201);
  assert.equal(app.tables.alerts.length, 2);
  app.tables.alerts[1].status = 'acknowledged';
  assert.equal((await app.ingest(reading)).status, 201);
  assert.equal(app.tables.alerts.length, 2);
  assert.equal((await app.ingest({ ...reading, sourceId: '33333333-3333-4333-8333-333333333333' })).status, 201);
  assert.equal(app.tables.alerts.length, 3);
  assert.equal(app.tables.alerts[2].status, 'open');
  app.failures.alertInsert = { code: '23505', message: 'duplicate' };
  assert.equal((await app.ingest({ deviceId: 'node', temperature: 28, doMgL: 2, ph: 7 })).status, 201);
  assert.equal(app.tables.device_statuses.length, 1);
});

test('alert and threshold failures do not prevent device status updates', async () => {
  for (const failure of ['alerts', 'thresholds']) {
    const app = setup();
    app.failures[failure] = 'private database detail';
    const response = await app.ingest({ deviceId: 'node', temperature: 33, doMgL: 5, ph: 7 });
    assert.equal(response.status, 201);
    assert.equal(app.tables.readings.length, 1);
    assert.equal(app.tables.device_statuses.length, 1);
  }
});

test('severity uses the violated bound and parameter-specific critical margins', async () => {
  for (const [parameter, reading, severity] of [
    ['temperature', { temperature: 31 }, 'warning'],
    ['temperature', { temperature: 32 }, 'critical'],
    ['temperature', { temperature: 25.9 }, 'critical'],
    ['do', { doMgL: 3.5 }, 'warning'],
    ['do', { doMgL: 3 }, 'critical'],
    ['ph', { ph: 8.3 }, 'warning'],
    ['ph', { ph: 8.5 }, 'critical'],
    ['ph', { ph: 5.5 }, 'critical'],
  ]) {
    const app = setup();
    await app.ingest({ deviceId: 'node', temperature: 28, doMgL: 5, ph: 7, ...reading });
    assert.equal(app.tables.alerts.find((alert) => alert.parameter === parameter)?.severity, severity, JSON.stringify(reading));
  }
});

test('authenticated routes and signin reject inactive profiles', async () => {
  const app = setup();
  app.tables.profiles[0].active = false;
  assert.equal((await app.request('/v1/profile')).status, 403);
  assert.equal((await app.request('/v1/auth/signin', 'POST', { email: 'admin@example.test', password: 'pass' })).status, 403);
});

test('alert actions enforce transitions and use the authenticated actor', async () => {
  const app = setup();
  app.tables.alerts.push({ id: 'a', status: 'open', tank_id: 'tank', parameter: 'ph' });
  assert.equal((await app.request('/v1/alerts/a/acknowledge', 'POST', { user: 'Imposter', note: '' })).status, 200);
  assert.equal(app.tables.alerts[0].acknowledged_by, 'Admin User');
  assert.equal(app.tables.alert_responses[0].created_by, 'Admin User');
  assert.equal((await app.request('/v1/alerts/a/acknowledge', 'POST', { user: 'Imposter', note: '' })).status, 409);
  assert.equal((await app.request('/v1/alerts/a/resolve', 'POST', { note: 'Done' })).status, 200);
  assert.equal((await app.request('/v1/alerts/a/resolve', 'POST', { note: 'Done' })).status, 409);
});

test('manager tank operations are scoped to mapped site aliases', async () => {
  const app = setup('manager');
  app.tables.profiles[0].site = 'camiguin-sagay';
  app.tables.tanks.push(
    { id: 'same', name: 'Same', site: 'Camiguin, Sagay Multispecies Hatchery', device_id: 'same' },
    { id: 'other', name: 'Other', site: 'Camiguin, Benoni Experimental Station', device_id: 'other' },
  );
  assert.deepEqual((await (await app.request('/v1/tanks')).json()).map((tank) => tank.id), ['tank', 'same']);
  const tank = { name: 'New', site: 'Camiguin, Benoni Experimental Station', deviceId: 'new', rearingStartDate: '2026-01-01', changedBy: 'Imposter' };
  assert.equal((await app.request('/v1/tanks', 'POST', tank)).status, 403);
  assert.equal((await app.request('/v1/tanks', 'POST', { ...tank, site: ' camiguin-sagay ' })).status, 201);
  assert.equal(app.tables.tanks.at(-1).site, 'camiguin-sagay');
  assert.equal(app.tables.audit_logs[0].user_name, 'Admin User');
  assert.equal((await app.request('/v1/tanks/other', 'DELETE')).status, 404);
  assert.equal((await app.request('/v1/tanks/same', 'DELETE')).status, 204);
  assert.equal(app.tables.audit_logs[1].action, 'Tank deleted');
});

test('readings validate parameters and clamp limits without changing response shape', async () => {
  const app = setup();
  for (let i = 0; i < 510; i++) app.tables.readings.push({ id: String(i), tank_id: 'tank', timestamp: String(i).padStart(4, '0'), temperature: i, do_mg_l: 5, ph: 7 });
  assert.equal((await app.request('/v1/readings?parameter=unknown')).status, 400);
  assert.equal((await (await app.request('/v1/readings?parameter=do&limit=NaN')).json()).length, 500);
  assert.equal((await (await app.request('/v1/readings?limit=0')).json()).length, 1);
  assert.equal((await (await app.request('/v1/readings?limit=3000')).json()).length, 510);
  app.tables.readings[509].do_mg_l = null;
  assert.equal((await (await app.request('/v1/readings?parameter=do&limit=2000')).json()).length, 509);
});

test('settings validate inputs and surface database errors', async () => {
  const app = setup();
  const cases = [
    ['/v1/settings/thresholds', { thresholds: [{ parameter: 'ph', min: 8, max: 7 }] }, 'thresholds', { thresholds: [{ parameter: 'ph', min: 7, max: 8 }] }],
    ['/v1/settings/advisory-rules', { settings: {} }, 'advisory_settings', { settings: { salinityWatchTemperatureC: 31, salinityHighTemperatureC: 33, ammoniaWatchTemperatureC: 30, ammoniaHighPh: 8 } }],
    ['/v1/validation/tolerances', { tolerances: { temperature: -1, do: 1, ph: 1 } }, 'validation_tolerances', { tolerances: { temperature: 1, do: 1, ph: 1 } }],
  ];
  app.tables.validation_tolerances = [{ id: true }];
  for (const [path, invalid, table, valid] of cases) {
    assert.equal((await app.request(path, 'PUT', invalid)).status, 400);
    app.failures[table] = 'sensitive detail';
    const response = await app.request(path, 'PUT', valid);
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error, 'Internal server error.');
    delete app.failures[table];
  }
  assert.equal((await app.request('/v1/settings/thresholds', 'PUT', { thresholds: [{ parameter: ['ph'], min: 7 }] })).status, 400);
});

test('operational mutations validate input and use the authenticated actor', async () => {
  const app = setup();
  for (const path of ['/v1/tanks', '/v1/calibrations', '/v1/manual-entries', '/v1/activity-logs']) {
    assert.equal((await app.request(path, 'POST', {})).status, 400, path);
  }
  assert.equal((await app.request('/v1/manual-entries', 'POST', { tankId: 'tank', type: 'rain_event', enteredBy: 'Imposter' })).status, 201);
  assert.equal((await app.request('/v1/activity-logs', 'POST', { tankId: 'tank', kind: 'OPERATION', type: 'Feeding', operator: 'Imposter' })).status, 201);
  assert.equal((await app.request('/v1/calibrations', 'POST', { tankId: 'tank', parameter: 'ph', standard: '7', before: 7, after: 7, date: '2026-01-01', nextDue: '2026-02-01', user: 'Imposter' })).status, 201);
  assert.equal(app.tables.manual_entries[0].entered_by, 'Admin User');
  assert.equal(app.tables.activity_logs[0].operator, 'Admin User');
  assert.equal(app.tables.calibration_logs[0].user_name, 'Admin User');
});

test('failed auth deletion preserves the profile and reviews retain their existing role', async () => {
  const app = setup();
  app.failures.auth = 'sensitive detail';
  const deleted = await app.request('/v1/admin/users/member', 'DELETE');
  assert.equal(deleted.status, 500);
  assert.doesNotMatch((await deleted.json()).error, /sensitive detail/);
  assert.equal(app.tables.profiles.some((user) => user.id === 'member'), true);
  assert.equal(app.authUsers.some((user) => user.id === 'member'), true);
  assert.equal(app.tables.audit_logs.length, 0);
  app.tables.profiles.find((user) => user.id === 'pending').role = 'operator';
  assert.equal((await app.request('/v1/admin/pending-requests/pending/reject', 'PUT')).status, 200);
  assert.equal(app.tables.profiles.find((user) => user.id === 'pending').role, 'operator');
  assert.equal(app.tables.audit_logs[0].action, 'Request rejected');
});

test('deleting an approved user frees the email for a new pending signup', async () => {
  const app = setup();
  app.failures.trackSignups = true;
  const body = {
    firstName: 'New', lastName: 'User', email: 'reuse@example.test', password: 'password123', employeeId: '123',
    phone: '+639123456789', emergencyContactName: 'John', emergencyContactPhone: '+639123456789',
    hatcheryId: 'camiguin-sagay', requestedRole: 'operator', address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
  };
  assert.equal((await app.request('/v1/auth/signup', 'POST', body)).status, 201);
  const originalId = app.authUsers.find((user) => user.email === body.email).id;
  assert.equal((await app.request(`/v1/admin/pending-requests/${originalId}/approve`, 'PUT', { role: 'operator' })).status, 200);
  assert.equal((await app.request(`/v1/admin/users/${originalId}`, 'DELETE')).status, 200);
  assert.equal(app.tables.profiles.some((user) => user.id === originalId), false);
  assert.equal(app.tables.audit_logs.at(-1).action, 'User deleted');
  const response = await app.request('/v1/auth/signup', 'POST', body);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).status, 'verify-email');
  assert.notEqual(app.authUsers.find((user) => user.email === body.email).id, originalId);
  assert.equal(app.tables.profiles.find((user) => user.email === body.email).status, 'pending');
});

test('signing up again with a rejected email replaces the rejected account', async () => {
  const app = setup();
  app.failures.trackSignups = true;
  const body = {
    firstName: 'New', lastName: 'User', email: 'retry@example.test', password: 'password123',
    phone: '+639123456789', hatcheryId: 'camiguin-sagay', requestedRole: 'operator',
    address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
  };
  assert.equal((await app.request('/v1/auth/signup', 'POST', body)).status, 201);
  const rejectedId = app.authUsers.find((user) => user.email === body.email).id;
  assert.equal((await app.request(`/v1/admin/pending-requests/${rejectedId}/reject`, 'PUT')).status, 200);
  assert.equal((await app.request('/v1/auth/signup', 'POST', body)).status, 201);
  assert.notEqual(app.authUsers.find((user) => user.email === body.email).id, rejectedId);
  assert.equal(app.tables.profiles.find((user) => user.email === body.email).status, 'pending');
});

test('deletes an orphaned auth user and reports a missing user', async () => {
  const app = setup();
  app.tables.profiles = app.tables.profiles.filter((user) => user.id !== 'member');
  assert.equal((await app.request('/v1/admin/users/member', 'DELETE')).status, 200);
  assert.equal(app.authUsers.some((user) => user.id === 'member'), false);
  assert.equal(app.tables.audit_logs.at(-1).action, 'User deleted');
  assert.equal((await app.request('/v1/admin/users/member', 'DELETE')).status, 404);
});

test('malformed JSON returns 400 and signup trims email', async () => {
  const app = setup();
  const malformed = new Request('https://example.test/functions/v1/api/v1/auth/signup', { method: 'POST', body: '{' });
  assert.equal((await app.raw(malformed)).status, 400);
  const body = {
    firstName: 'Jane', lastName: 'Smith', email: ' jane@example.test ', password: 'password123', employeeId: '123',
    phone: '+639123456789', emergencyContactName: 'John', emergencyContactPhone: '+639123456789',
    hatcheryId: 'camiguin-sagay', requestedRole: 'operator', address: { country: 'PH', province: 'province', city: 'city', barangay: 'barangay', street: 'Main St' },
  };
  assert.equal((await (await app.request('/v1/auth/signup', 'POST', body)).json()).email, 'jane@example.test');
  assert.equal(app.signupRequest.email, 'jane@example.test');
});
