import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatchPushAlerts } from '../supabase/functions/api/pushDispatcher.mjs';

function database(sending, receipts = []) {
  const updates = [];
  return {
    updates,
    async rpc(_name, args) {
      return { data: args.p_receipts ? receipts : sending, error: null };
    },
    from(table) {
      return {
        select() {
          return {
            in(_column, ids) {
              return Promise.resolve({ data: ids.map((id) => ({
                id, parameter: 'ph', value: 3.573238, severity: 'critical', tanks: { name: 'Tank 01' },
              })), error: null });
            },
          };
        },
        update(values) {
          const filters = {};
          const query = {
            eq(key, value) { filters[key] = value; return query; },
            then(resolve, reject) {
              updates.push({ table, values, filters });
              return Promise.resolve({ error: null }).then(resolve, reject);
            },
          };
          return query;
        },
      };
    },
  };
}

test('push content identifies the tank, parameter, value and severity', async () => {
  const db = database([job('alert')]);
  let message;
  await dispatchPushAlerts(db, async (_url, options) => {
    [message] = JSON.parse(options.body);
    return response(200, [{ status: 'ok', id: 'ticket' }]);
  });
  assert.equal(message.title, 'Critical water-quality alert');
  assert.equal(message.body, 'Tank 01 · pH: 3.57');
  assert.equal(message.data.alertId, 'alert-alert');
});

function job(id, extra = {}) {
  return {
    id, device_id: `device-${id}`, alert_id: `alert-${id}`, token: `ExpoPushToken[mock-${id}]`,
    claim_id: `claim-${id}`, attempts: 1, ticket_id: null, created_at: new Date().toISOString(), ...extra,
  };
}

function response(status, data) {
  return { ok: status >= 200 && status < 300, status, json: async () => ({ data }) };
}

test('one rejected device does not prevent another receiving an Expo ticket', async () => {
  const db = database([job('bad'), job('good')]);
  const fetcher = async (_url, options) => {
    const [message] = JSON.parse(options.body);
    return message.to.includes('bad')
      ? response(200, [{ status: 'error', details: { error: 'DeviceNotRegistered' } }])
      : response(200, [{ status: 'ok', id: 'ticket-good' }]);
  };
  await dispatchPushAlerts(db, fetcher);
  assert.ok(db.updates.some((u) => u.table === 'push_devices' && u.values.active === false && u.filters.id === 'device-bad'));
  assert.ok(db.updates.some((u) => u.filters.id === 'bad' && u.values.status === 'failed'));
  assert.ok(db.updates.some((u) => u.filters.id === 'good' && u.values.status === 'accepted' && u.values.ticket_id === 'ticket-good'));
});

test('transient submission failures retry until the attempt limit', async () => {
  const db = database([job('retry'), job('exhausted', { attempts: 6 })]);
  await dispatchPushAlerts(db, async () => response(503, null));
  assert.equal(db.updates.find((u) => u.filters.id === 'retry').values.status, 'pending');
  assert.equal(db.updates.find((u) => u.filters.id === 'exhausted').values.status, 'failed');
});

test('rate-limit tickets and receipts retry', async () => {
  const db = database([job('send')], [job('receipt', { ticket_id: 'ticket-rate' })]);
  await dispatchPushAlerts(db, async (url) => url.endsWith('/send')
    ? response(200, [{ status: 'error', details: { error: 'MessageRateExceeded' } }])
    : response(200, { 'ticket-rate': { status: 'error', details: { error: 'MessageRateExceeded' } } }));
  assert.equal(db.updates.find((u) => u.filters.id === 'send').values.status, 'pending');
  const receipt = db.updates.find((u) => u.filters.id === 'receipt').values;
  assert.equal(receipt.status, 'pending');
  assert.equal(receipt.ticket_id, null);
});

test('receipts distinguish provider acceptance, invalid devices and pending receipts', async () => {
  const db = database([], [
    job('ok', { ticket_id: 'ticket-ok' }),
    job('invalid', { ticket_id: 'ticket-invalid' }),
    job('pending', { ticket_id: 'ticket-pending' }),
  ]);
  await dispatchPushAlerts(db, async () => response(200, {
    'ticket-ok': { status: 'ok' },
    'ticket-invalid': { status: 'error', details: { error: 'DeviceNotRegistered' } },
  }));
  assert.equal(db.updates.find((u) => u.filters.id === 'ok').values.status, 'provider_accepted');
  assert.equal(db.updates.find((u) => u.filters.id === 'invalid' && u.table === 'push_alert_queue').values.status, 'failed');
  assert.equal(db.updates.find((u) => u.filters.id === 'pending').values.status, 'accepted');
  assert.ok(db.updates.some((u) => u.table === 'push_devices' && u.filters.id === 'device-invalid' && u.values.active === false));
});
