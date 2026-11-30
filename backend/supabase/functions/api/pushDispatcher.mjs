const PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const RETRYABLE_STATUS = (status) => status === 429 || status >= 500;
const MAX_ATTEMPTS = 6;

async function updateJob(admin, job, status, changes) {
  const { error } = await admin.from('push_alert_queue')
    .update({ status, claim_id: null, ...changes })
    .eq('id', job.id).eq('claim_id', job.claim_id)
    .eq('status', job.ticket_id ? 'checking' : 'sending');
  if (error) throw error;
}

async function deactivateDevice(admin, job) {
  const { error } = await admin.from('push_devices').update({ active: false })
    .eq('id', job.device_id).eq('token', job.token);
  if (error) throw error;
}

function nextRetry(attempts) {
  return new Date(Date.now() + Math.min(300, 2 ** attempts * 5) * 1000).toISOString();
}

async function retrySending(admin, jobs, reason, retryable) {
  for (const job of jobs) {
    const retry = retryable && job.attempts < MAX_ATTEMPTS;
    await updateJob(admin, job, retry ? 'pending' : 'failed', {
      error: reason, next_attempt_at: retry ? nextRetry(job.attempts) : new Date().toISOString(),
    });
  }
}

async function postJson(fetcher, url, body) {
  const response = await fetcher(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return { status: response.status, body: null };
  return { status: response.status, body: await response.json() };
}

async function sendJobs(admin, jobs, fetcher) {
  if (!jobs.length) return;
  const { data, error } = await admin.from('alerts')
    .select('id,parameter,value,severity,delayed,created_at,tanks(name)')
    .in('id', [...new Set(jobs.map((job) => job.alert_id))]);
  if (error) {
    console.error('Could not load alerts for push notifications:', error);
    await retrySending(admin, jobs, 'Could not load alert details', true);
    return;
  }
  const alerts = new Map((data ?? []).map((alert) => [alert.id, alert]));
  for (let i = 0; i < jobs.length; i += 5) {
    await Promise.all(jobs.slice(i, i + 5).map((job) => {
      const alert = alerts.get(job.alert_id);
      if (!alert) return retrySending(admin, [job], 'Alert details unavailable', true);
      return sendJob(admin, job, alert, fetcher);
    }));
  }
}

async function sendJob(admin, job, alert, fetcher) {
  const parameter = { temperature: 'Temperature', do: 'Dissolved oxygen', ph: 'pH' }[alert.parameter] ?? alert.parameter;
  const unit = { temperature: ' °C', do: ' mg/L', ph: '' }[alert.parameter] ?? '';
  const value = Number.isFinite(alert.value) ? `: ${Number(alert.value.toFixed(2))}${unit}` : '';
  const tank = alert.tanks?.name ? `${alert.tanks.name} · ` : '';
  let response;
  try {
    response = await postJson(fetcher, PUSH_URL, [{
      to: job.token,
      title: alert.delayed ? 'Delayed water-quality alert' : alert.severity === 'critical' ? 'Critical water-quality alert' : 'Water-quality alert',
      body: `${tank}${parameter}${value}${alert.delayed ? ` · occurred ${alert.created_at}` : ''}`,
      sound: 'default',
      channelId: 'alerts',
      data: { alertId: job.alert_id },
    }]);
  } catch (error) {
    console.error('Push submission failed:', error instanceof Error ? error.name : 'unknown error');
    await retrySending(admin, [job], 'Push service unavailable', true);
    return;
  }
  if (response.status < 200 || response.status >= 300) {
    await retrySending(admin, [job], `Push service returned HTTP ${response.status}`, RETRYABLE_STATUS(response.status));
    return;
  }
  const tickets = response.body?.data;
  if (!Array.isArray(tickets) || tickets.length !== 1) {
    await retrySending(admin, [job], 'Invalid push service response', true);
    return;
  }
  const ticket = tickets[0];
  if (ticket?.status === 'ok' && typeof ticket.id === 'string') {
    await updateJob(admin, job, 'accepted', {
      ticket_id: ticket.id, error: null, next_attempt_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    });
  } else if (ticket?.status === 'error') {
    if (ticket.details?.error === 'DeviceNotRegistered') await deactivateDevice(admin, job);
    if (ticket.details?.error === 'MessageRateExceeded') {
      await retrySending(admin, [job], 'Push service rate limit exceeded', true);
    } else {
      await updateJob(admin, job, 'failed', { error: 'Push service rejected notification' });
    }
  } else {
    await retrySending(admin, [job], 'Invalid push ticket', true);
  }
}

async function checkReceipts(admin, jobs, fetcher) {
  if (!jobs.length) return;
  let response;
  try {
    response = await postJson(fetcher, RECEIPTS_URL, { ids: jobs.map((job) => job.ticket_id) });
  } catch (error) {
    console.error('Push receipt lookup failed:', error instanceof Error ? error.name : 'unknown error');
    response = { status: 503, body: null };
  }
  const receipts = response.body?.data;
  const usable = response.status >= 200 && response.status < 300 && receipts && typeof receipts === 'object';
  for (const job of jobs) {
    const receipt = usable ? receipts[job.ticket_id] : null;
    if (receipt?.status === 'ok') {
      await updateJob(admin, job, 'provider_accepted', { error: null });
    } else if (receipt?.status === 'error') {
      if (receipt.details?.error === 'DeviceNotRegistered') await deactivateDevice(admin, job);
      if (receipt.details?.error === 'MessageRateExceeded' && job.attempts < MAX_ATTEMPTS) {
        await updateJob(admin, job, 'pending', {
          ticket_id: null, error: 'Push provider rate limit exceeded', next_attempt_at: nextRetry(job.attempts),
        });
      } else {
        await updateJob(admin, job, 'failed', { error: 'Push provider rejected notification' });
      }
    } else if (Date.now() - Date.parse(job.created_at) >= 24 * 60 * 60 * 1000 ||
               (response.status >= 400 && response.status < 500 && !RETRYABLE_STATUS(response.status))) {
      await updateJob(admin, job, 'failed', { error: 'Push receipt unavailable' });
    } else {
      await updateJob(admin, job, 'accepted', {
        error: 'Push receipt pending', next_attempt_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });
    }
  }
}

export async function dispatchPushAlerts(admin, fetcher = fetch) {
  const sending = await admin.rpc('claim_push_jobs', { p_receipts: false });
  if (sending.error) throw sending.error;
  await sendJobs(admin, sending.data ?? [], fetcher);
  const receipts = await admin.rpc('claim_push_jobs', { p_receipts: true });
  if (receipts.error) throw receipts.error;
  await checkReceipts(admin, receipts.data ?? [], fetcher);
  return { sending: sending.data?.length ?? 0, checking: receipts.data?.length ?? 0 };
}
