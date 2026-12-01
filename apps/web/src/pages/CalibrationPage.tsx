import { useState } from 'react';
import { Save } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatManilaDateTime, formatMeasuredParameterLabel, getManilaDateString, isValidManilaDateRange } from '@hydrosense/shared';
import type { CalibrationLog, DeviceCommandType } from '@hydrosense/shared';
import { api } from '../app/api';
import { useRole } from '../app/auth/RoleContext';
import { useSelectedTank } from '../app/tank/TankContext';
import { PageHeading } from '../components/common/PageHeading';
import { Select } from '../components/common/Select';
import { ErrorState, LoadingState, StaleQueryState } from '../components/common/States';
import { ThresholdsPanel } from './ThresholdsPage';

const maintenanceItems = [
  'Inspect device enclosure and cable seals',
  'Check sensor probe for fouling or damage',
  'Verify device clock and data transmission status',
  'Review the latest manual reference measurement',
];

const commandLabels: Record<DeviceCommandType, string> = {
  do_calibrate_zero: 'Zero calibration',
  do_calibrate_100: '100% calibration',
  do_salinity: 'Salinity',
};

function DoSensorControl({ tankId }: { tankId: string }) {
  const queryClient = useQueryClient();
  const [salinity, setSalinity] = useState('0');
  const [error, setError] = useState('');
  const query = useQuery({
    queryKey: ['device-commands', tankId],
    queryFn: () => api.listDeviceCommands(tankId),
    enabled: Boolean(tankId),
    refetchInterval: (current) => {
      const latest = current.state.data?.[0];
      return latest && (latest.status === 'pending' || latest.status === 'sent') ? 2000 : false;
    },
  });
  const send = useMutation({
    mutationFn: (command: { type: DeviceCommandType; value?: number }) => api.sendDeviceCommand({ tankId, ...command }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['device-commands', tankId] }),
  });
  const latest = query.data?.[0];
  const open = latest && (latest.status === 'pending' || latest.status === 'sent') &&
    Date.now() - Date.parse(latest.createdAt) < 2 * 60 * 1000;
  const busy = send.isPending || Boolean(open);

  function run(type: DeviceCommandType, value?: number) {
    if (!window.confirm(`Send "${commandLabels[type]}${value !== undefined ? ` ${value} PPM` : ''}" to the DO sensor?`)) return;
    setError('');
    send.mutate({ type, value });
  }

  function submitSalinity() {
    const ppm = Number(salinity);
    if (!salinity.trim() || !Number.isInteger(ppm) || ppm < 0 || ppm > 65535) {
      setError('Salinity must be a whole number from 0 to 65535 PPM.');
      return;
    }
    run('do_salinity', ppm);
  }

  return (
    <section className="card stack dash-card dash-do-control">
      <header className="dash-card-header">
        <h2 className="card-title">DO Sensor Control</h2>
        <p className="small muted dash-subtitle">Commands are delivered through the cloud and run on the device within a few seconds.</p>
      </header>
      {error && <p className="state-error" role="alert">{error}</p>}
      {send.isError && <ErrorState error={send.error} />}
      <div className="dash-do-actions">
        <button type="button" className="button button-soft-action" disabled={!tankId || busy} onClick={() => run('do_calibrate_zero')}>Zero calibration</button>
        <button type="button" className="button button-soft-action" disabled={!tankId || busy} onClick={() => run('do_calibrate_100')}>100% calibration</button>
        <div className="dash-do-salinity">
          <label className="field">Salinity (PPM)<input type="number" min={0} max={65535} step={1} value={salinity} onChange={(event) => setSalinity(event.target.value)} /></label>
          <button type="button" className="button button-soft-action" disabled={!tankId || busy} onClick={submitSalinity}>Set salinity</button>
        </div>
      </div>
      <div className="dash-do-status" role="status">
        {query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !latest ? <p className="small muted">No commands sent yet.</p> : (
          <p className="small">
            {commandLabels[latest.type]}{latest.value !== null ? ` (${latest.value} PPM)` : ''}: <strong>{latest.status}</strong>
            {latest.message ? ` — ${latest.message}` : ''} · {formatManilaDateTime(latest.createdAt)} by {latest.requestedBy}
          </p>
        )}
      </div>
    </section>
  );
}

export default function CalibrationPage() {
  const { tankId } = useSelectedTank();
  const { userName, role } = useRole();
  const queryClient = useQueryClient();
  const isOperator = role === 'operator';
  const [parameter, setParameter] = useState<CalibrationLog['parameter']>('ph');
  const [standard, setStandard] = useState('pH 7.00 buffer');
  const [before, setBefore] = useState('');
  const [after, setAfter] = useState('');
  const [date, setDate] = useState(getManilaDateString());
  const [nextDue, setNextDue] = useState(getManilaDateString(new Date(Date.now() + 30 * 86_400_000)));
  const [checked, setChecked] = useState<string[]>([]);
  const [error, setError] = useState('');
  const query = useQuery({ queryKey: ['calibrations', tankId], queryFn: () => api.listCalibrationLogs(tankId), enabled: Boolean(tankId) && !isOperator });
  const mutation = useMutation({
    mutationFn: () => api.createCalibrationLog({
      tankId,
      parameter,
      standard: standard.trim(),
      before: Number(before),
      after: Number(after),
      date,
      user: userName,
      nextDue,
    }),
    onSuccess: async () => {
      setBefore('');
      setAfter('');
      setError('');
      await queryClient.invalidateQueries({ queryKey: ['calibrations'] });
      await queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
    },
  });
  const completion = useMutation({
    mutationFn: (id: string) => api.completeCalibrationLog(id, userName),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['calibrations'] });
    },
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tankId || !standard.trim() || !Number.isFinite(Number(before)) || !Number.isFinite(Number(after)) ||
        !before || !after || !isValidManilaDateRange(date, nextDue) || nextDue <= date) {
      setError('Enter a calibration standard, valid before/after readings, and a due date after the calibration date.');
      return;
    }
    setError('');
    mutation.mutate();
  }

  const calibrationRecords = (query.data ?? []).filter((log) => !log.completedAt);
  const today = getManilaDateString();
  const soonestDue = calibrationRecords.reduce<CalibrationLog | null>((soonest, log) => (
    !soonest || new Date(log.nextDue).getTime() < new Date(soonest.nextDue).getTime() ? log : soonest
  ), null);
  const hasOverdueCalibration = calibrationRecords.some((log) => getManilaDateString(new Date(log.nextDue)) < today);
  const soonestDueDate = soonestDue ? getManilaDateString(new Date(soonestDue.nextDue)) : null;
  const daysUntilDue = soonestDueDate
    ? Math.round((Date.parse(`${soonestDueDate}T00:00:00Z`) - Date.parse(`${getManilaDateString()}T00:00:00Z`)) / 86_400_000)
    : null;
  const checklistProgress = Math.round((checked.length / maintenanceItems.length) * 100);

  return (
    <div className={`dash-grid dash-calibration compact-page${isOperator ? ' dash-calibration-readonly' : ''}`}>
      <div className="dash-heading">
        <PageHeading title="Calibration & Maintenance" description="Log pH and dissolved-oxygen calibration results and due dates. Checklists are informational only." />
      </div>
      {!isOperator && (
        <>
          <div className="dash-calibration-top">
            <form className="card stack dash-card dash-calibration-form" onSubmit={submit}>
              <header className="dash-card-header">
                <h2 className="card-title">Log Calibration</h2>
                <p className="small muted dash-subtitle">Record reference readings and the next scheduled calibration.</p>
              </header>
              {error && <p className="state-error" role="alert">{error}</p>}
              {mutation.isError && <ErrorState error={mutation.error} />}
              <div className="form-grid dash-calibration-fields">
                <label className="field dash-calibration-field-wide">Parameter<Select value={parameter} onChange={(event) => {
                  const next = event.target.value as CalibrationLog['parameter'];
                  setParameter(next);
                  setStandard(next === 'ph' ? 'pH 7.00 buffer' : 'Air-saturated water');
                }}><option value="ph">pH</option><option value="do">Dissolved oxygen</option></Select></label>
                <label className="field dash-calibration-field-wide">Calibration standard<input value={standard} onChange={(event) => setStandard(event.target.value)} required /></label>
                <label className="field">Before<input type="number" step="0.01" value={before} onChange={(event) => setBefore(event.target.value)} required /></label>
                <label className="field">After<input type="number" step="0.01" value={after} onChange={(event) => setAfter(event.target.value)} required /></label>
                <label className="field">Calibration date<input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
                <label className="field">Next due<input type="date" value={nextDue} onChange={(event) => setNextDue(event.target.value)} required /></label>
                <button className="button button-primary button-soft-action dash-save-button" type="submit" disabled={mutation.isPending}><Save size={18} aria-hidden="true" />Save calibration log</button>
              </div>
            </form>
            <section className="card stack dash-card dash-calibration-due">
              <header className="dash-card-header">
                <h2 className="card-title">Calibration Due Dates</h2>
                <p className="small muted dash-subtitle">Review scheduled calibration dates and overdue records.</p>
              </header>
              {completion.isError && <ErrorState error={completion.error} />}
              {completion.isSuccess && <p role="status">Calibration schedule marked done.</p>}
              <div className="dash-calibration-due-content">
                {query.isLoading ? <LoadingState /> : query.isError ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : !query.data?.length ? <p className="dash-calibration-empty" role="status">No calibration records are available.</p> : (
                  <div className="table-wrap"><table className="dash-calibration-table"><thead><tr><th scope="col">Parameter</th><th scope="col">Standard</th><th className="table-numeric" scope="col">Before</th><th className="table-numeric" scope="col">After</th><th scope="col">Date (PHT)</th><th scope="col">Next due</th><th scope="col">Technician</th><th scope="col">Status</th></tr></thead><tbody>
                    {query.data.map((log) => {
                      const overdue = !log.completedAt && getManilaDateString(new Date(log.nextDue)) < today;
                      return <tr key={log.id}>
                        <td>{formatMeasuredParameterLabel(log.parameter)}</td>
                        <td>{log.standard}</td>
                        <td className="table-numeric">{log.before}</td>
                        <td className="table-numeric">{log.after}</td>
                        <td>{formatManilaDateTime(log.date)}</td>
                        <td className={overdue ? 'row-overdue' : ''}>{formatManilaDateTime(log.nextDue)}{overdue ? ' · OVERDUE' : ''}</td>
                        <td>{log.user}</td>
                        <td>{log.completedAt ? `Done${log.completedBy ? ` by ${log.completedBy}` : ''}` : <button type="button" className="button button-soft-action" disabled={completion.isPending} aria-label={`Mark ${formatMeasuredParameterLabel(log.parameter)} due ${formatManilaDateTime(log.nextDue)} done`} onClick={() => completion.mutate(log.id)}>Mark done</button>}</td>
                      </tr>;
                    })}
                  </tbody></table></div>
                )}
              </div>
            </section>
          </div>
          <section className="card dash-card dash-stat dash-calibration-summary">
            <header className="dash-card-header">
              <h2 className="card-title">Calibration Status</h2>
              <p className="small muted dash-subtitle">Time until the soonest calibration is due.</p>
              <StaleQueryState updatedAt={query.dataUpdatedAt} />
            </header>
            <div className="dash-calibration-status-content">
              <div className="dash-stat-main">
                <strong className="dash-stat-value">
                  {!soonestDue ? '—' : hasOverdueCalibration ? 'Overdue' : daysUntilDue}
                </strong>
                {soonestDue && !hasOverdueCalibration && <span className="dash-stat-unit">days</span>}
              </div>
              <p className="small muted dash-stat-caption">{soonestDueDate ? `Next due ${soonestDueDate}` : 'No pending calibration schedules'}</p>
            </div>
          </section>
          <DoSensorControl tankId={tankId} />
          <div className="dash-after-grid stack">
            <ThresholdsPanel readOnly />
          </div>
          <section className="card stack dash-card dash-calibration-checklist">
            <header className="dash-card-header">
              <h2 className="card-title">Maintenance Checklist</h2>
              <p className="small muted dash-subtitle">Complete these informational maintenance steps.</p>
            </header>
            <div className="dash-list">
              {maintenanceItems.map((item) => <label key={item} className="check-row"><input type="checkbox" checked={checked.includes(item)} onChange={(event) => setChecked((current) => event.target.checked ? [...current, item] : current.filter((value) => value !== item))} /><span>{item}</span></label>)}
            </div>
            <div className="dash-checklist-progress">
              <strong>{checked.length} / {maintenanceItems.length} complete</strong>
              <div className="dash-checklist-meter" role="progressbar" aria-label="Checklist progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={checklistProgress}>
                <span style={{ width: `${checklistProgress}%` }} />
              </div>
            </div>
          </section>
        </>
      )}
      {isOperator && <div className="dash-after-grid stack"><ThresholdsPanel readOnly /></div>}
    </div>
  );
}
