import type { ActivityLog, AdvisoryRuleSettings, AlertItem, AlertNotification, CalibrationLog, DashboardUser, DeviceCommand, DeviceCommandType, ManualEntry, Reading, Tank, Threshold, ValidationRow, ValidationTolerance } from '../types';
import type { AcknowledgeAlertInput, CreateCalibrationInput, HardwareDevice, HydroSenseApi, ReadingQuery, SaveReportInput } from './types';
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
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { apikey: this.apiKey } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...init?.headers,
        },
      });
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      console.error('HydroSense API connection failed.', error);
      throw new Error('Unable to connect. Check your connection and try again.');
    }
    if (!response.ok) {
      if (response.status === 401 && token) this.onUnauthorized?.(token);
      console.error(`HydroSense API request failed (${response.status}): ${path.split('?')[0]}`);
      if (response.status === 401) throw new Error('Your session has expired. Sign in again.');
      if (response.status === 403) throw new Error('You do not have permission to do this.');
      throw new Error('Unable to complete the request. Please try again.');
    }
    if (response.status === 204) return undefined as T;
    try {
      return await response.json() as T;
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      console.error(`HydroSense API returned invalid JSON: ${path.split('?')[0]}`, error);
      throw new Error('Unable to load data. Please try again.');
    }
  }

  private async requestList<T>(path: string, init?: RequestInit): Promise<T[]> {
    const result = await this.request<unknown>(path, init);
    if (result === null || result === undefined) return [];
    if (!Array.isArray(result)) {
      console.error(`HydroSense API returned an invalid list: ${path.split('?')[0]}`);
      throw new Error('Unable to load data. Please try again.');
    }
    return result as T[];
  }

  listHardwareDevices() { return this.requestList<HardwareDevice>('/v1/hardware-inventory'); }
  registerHardware(device: Pick<HardwareDevice, 'deviceId' | 'name'>) {
    return this.request<HardwareDevice>('/v1/hardware-inventory', { method: 'POST', body: JSON.stringify(device) });
  }
  async listTanks() { return (await this.requestList<Tank>('/v1/tanks')).map((tank) => ({ ...tank, name: formatTankName(tank.name) })); }
  async createTank(tank: Omit<Tank, 'id'>, changedBy: string) {
    const created = await this.request<Tank>('/v1/tanks', { method: 'POST', body: JSON.stringify({ ...tank, changedBy }) });
    return { ...created, name: formatTankName(created.name) };
  }
  updateMonitoringPeriod(tankId: string, startDate: string, endDate: string) {
    return this.request<Tank>(`/v1/tanks/${encodeURIComponent(tankId)}/monitoring-period`, { method: 'PUT', body: JSON.stringify({ startDate, endDate }) });
  }
  deleteTank(tankId: string, changedBy: string) {
    const params = new URLSearchParams({ changed_by: changedBy });
    return this.request<void>(`/v1/tanks/${encodeURIComponent(tankId)}?${params}`, { method: 'DELETE' });
  }
  listReadings(query: ReadingQuery = {}, options?: { signal?: AbortSignal }) {
    const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    return this.requestList<Reading>(`/v1/readings${params.size ? `?${params}` : ''}`, options);
  }
  getLatestReading(tankId: string) { return this.request<Reading | null>(`/v1/tanks/${encodeURIComponent(tankId)}/readings/latest`); }
  listDeviceStatuses() { return this.requestList<import('../types').DeviceStatus>('/v1/devices/status'); }
  listAlerts(tankId?: string) { return this.requestList<AlertItem>(`/v1/alerts${tankId ? `?tank_id=${encodeURIComponent(tankId)}` : ''}`); }
  listAlertNotifications() { return this.requestList<AlertNotification>('/v1/alert-notifications'); }
  markAlertNotificationRead(id: string) { return this.request<void>(`/v1/alert-notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }); }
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
  listDeviceCommands(tankId: string) { return this.requestList<DeviceCommand>(`/v1/device-commands?tank_id=${encodeURIComponent(tankId)}`); }
  sendDeviceCommand(command: { tankId: string; type: DeviceCommandType; value?: number }) {
    return this.request<DeviceCommand>('/v1/device-commands', { method: 'POST', body: JSON.stringify(command) });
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
