import type { ActivityLog, AdvisoryRuleSettings, AlertItem, CalibrationLog, DashboardUser, ManualEntry, Reading, Tank, Threshold, ValidationRow, ValidationTolerance } from '../types';
import type { AcknowledgeAlertInput, CreateCalibrationInput, HydroSenseApi, ReadingQuery, SaveReportInput } from './types';
import { formatTankName } from '../format';

export class HttpApiClient implements HydroSenseApi {
  constructor(
    private readonly baseUrl: string,
    private readonly getAccessToken?: () => string | null | Promise<string | null>,
    private readonly apiKey?: string,
    private readonly onUnauthorized?: (token: string) => void,
  ) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const token = await this.getAccessToken?.();
    const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { apikey: this.apiKey } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...init?.headers,
      },
    });
    if (!response.ok) {
      if (response.status === 401 && token) this.onUnauthorized?.(token);
      const body = await response.text();
      const requestPath = path.split('?')[0];
      throw new Error(`HydroSense API ${response.status}${response.statusText ? ` ${response.statusText}` : ''} (${requestPath}): ${body || 'Request failed.'}`);
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  private async requestList<T>(path: string): Promise<T[]> {
    const result = await this.request<unknown>(path);
    if (result === null || result === undefined) return [];
    if (!Array.isArray(result)) throw new Error(`HydroSense API returned an invalid list for ${path}.`);
    return result as T[];
  }

  async listTanks() { return (await this.requestList<Tank>('/v1/tanks')).map((tank) => ({ ...tank, name: formatTankName(tank.name) })); }
  async createTank(tank: Omit<Tank, 'id'>, changedBy: string) {
    const created = await this.request<Tank>('/v1/tanks', { method: 'POST', body: JSON.stringify({ ...tank, changedBy }) });
    return { ...created, name: formatTankName(created.name) };
  }
  deleteTank(tankId: string, changedBy: string) {
    const params = new URLSearchParams({ changed_by: changedBy });
    return this.request<void>(`/v1/tanks/${encodeURIComponent(tankId)}?${params}`, { method: 'DELETE' });
  }
  listReadings(query: ReadingQuery = {}) {
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    return this.requestList<Reading>(`/v1/readings${params.size ? `?${params}` : ''}`);
  }
  getLatestReading(tankId: string) { return this.request<Reading | null>(`/v1/tanks/${encodeURIComponent(tankId)}/readings/latest`); }
  listDeviceStatuses() { return this.requestList<import('../types').DeviceStatus>('/v1/devices/status'); }
  listAlerts(tankId?: string) { return this.requestList<AlertItem>(`/v1/alerts${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  listAlertResponses(alertId: string) { return this.requestList<import('../types').AlertResponse>(`/v1/alerts/${encodeURIComponent(alertId)}/responses`); }
  acknowledgeAlert(alertId: string, input: AcknowledgeAlertInput) {
    return this.request<AlertItem>(`/v1/alerts/${encodeURIComponent(alertId)}/acknowledge`, { method: 'POST', body: JSON.stringify(input) });
  }
  resolveAlert(alertId: string, input: AcknowledgeAlertInput) {
    return this.request<AlertItem>(`/v1/alerts/${encodeURIComponent(alertId)}/resolve`, { method: 'POST', body: JSON.stringify(input) });
  }
  listManualEntries(tankId?: string) { return this.requestList<ManualEntry>(`/v1/manual-entries${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  createManualEntry(entry: Omit<ManualEntry, 'id' | 'timestamp'>) {
    return this.request<ManualEntry>('/v1/manual-entries', { method: 'POST', body: JSON.stringify(entry) });
  }
  listActivityLogs(tankId?: string) { return this.requestList<ActivityLog>(`/v1/activity-logs${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  createActivityLog(entry: Omit<ActivityLog, 'id' | 'occurredAt'>) {
    return this.request<ActivityLog>('/v1/activity-logs', { method: 'POST', body: JSON.stringify(entry) });
  }
  listThresholds() { return this.requestList<Threshold>('/v1/settings/thresholds'); }
  updateThresholds(thresholds: Threshold[], changedBy: string) {
    return this.request<Threshold[]>('/v1/settings/thresholds', { method: 'PUT', body: JSON.stringify({ thresholds, changedBy }) });
  }
  getAdvisorySettings() { return this.request<AdvisoryRuleSettings>('/v1/settings/advisory-rules'); }
  updateAdvisorySettings(settings: AdvisoryRuleSettings, changedBy: string) {
    return this.request<AdvisoryRuleSettings>('/v1/settings/advisory-rules', { method: 'PUT', body: JSON.stringify({ settings, changedBy }) });
  }
  listAdvisories(tankId: string) { return this.requestList<import('../types').AdvisoryState>(`/v1/tanks/${encodeURIComponent(tankId)}/advisories`); }
  listCalibrationLogs(tankId?: string) { return this.requestList<CalibrationLog>(`/v1/calibrations${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  createCalibrationLog(log: CreateCalibrationInput) {
    return this.request<CalibrationLog>('/v1/calibrations', { method: 'POST', body: JSON.stringify(log) });
  }
  completeCalibrationLog(id: string, _changedBy: string) {
    return this.request<CalibrationLog>(`/v1/calibrations/${encodeURIComponent(id)}/complete`, { method: 'POST' });
  }
  listValidationRows(tankId?: string) { return this.requestList<ValidationRow>(`/v1/validation${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  getValidationTolerances() { return this.request<ValidationTolerance>('/v1/validation/tolerances'); }
  updateValidationTolerances(tolerances: ValidationTolerance, changedBy: string) {
    return this.request<ValidationTolerance>('/v1/validation/tolerances', { method: 'PUT', body: JSON.stringify({ tolerances, changedBy }) });
  }
  listUsers() { return this.requestList<DashboardUser>('/v1/admin/users'); }
  updateUserRole(userId: string, role: Exclude<DashboardUser['role'], 'admin'>, changedBy: string) {
    return this.request<DashboardUser>(`/v1/admin/users/${encodeURIComponent(userId)}/role`, { method: 'PUT', body: JSON.stringify({ role, changedBy }) });
  }
  listAuditLogs() { return this.requestList<import('../types').AuditLog>('/v1/admin/logs'); }
  saveReport(report: SaveReportInput) {
    return this.request<void>('/v1/reports', { method: 'POST', body: JSON.stringify(report) });
  }
}
