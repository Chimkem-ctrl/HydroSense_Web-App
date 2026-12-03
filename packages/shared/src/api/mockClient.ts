import type { ActivityLog, AdvisoryRuleSettings, AlertItem, CalibrationLog, DashboardUser, DeviceCommand, DeviceCommandType, ManualEntry, Tank, Threshold, ValidationTolerance } from '../types';
import { mapManualEntryToActivityLog } from '../activity';
import { DEFAULT_ADVISORY_RULES, getAmmoniaAdvisory, getSalinityAdvisory } from '../rules/advisory';
import { isValidMeasurement } from '../rules/reading';
import { activityInHatchery, hatcheryId } from '../hatcheries';
import { DEFAULT_VALIDATION_TOLERANCES } from '../validation';
import { formatTankName, isValidManilaDateRange } from '../format';
import {
  mockAdvisoryStates,
  mockAlertResponses,
  mockAlerts,
  mockAuditLogs,
  mockCalibrationLogs,
  mockDevices,
  mockManualEntries,
  mockReadings,
  mockTanks,
  mockThresholds,
  mockUsers,
  mockValidationRows,
} from '../mock/data';
import type { AcknowledgeAlertInput, CreateCalibrationInput, HardwareDevice, HydroSenseApi, ReadingQuery, SaveReportInput } from './types';

const clone = <T>(value: T): T => structuredClone(value);

export class MockApiClient implements HydroSenseApi {
  private tanks: Tank[] = clone(mockTanks);
  private devices = clone(mockDevices);
  private hardware = mockTanks.map((tank) => ({ deviceId: tank.deviceId, name: tank.deviceId }));
  private readings = clone(mockReadings);
  private advisories = clone(mockAdvisoryStates);
  private alerts = clone(mockAlerts);
  private responses = clone(mockAlertResponses);
  private entries = clone(mockManualEntries);
  private activityLogs = clone(mockManualEntries.map(mapManualEntryToActivityLog));
  private calibrations = clone(mockCalibrationLogs);
  private deviceCommands: DeviceCommand[] = [];
  private thresholds = clone(mockThresholds);
  private advisorySettings = clone(DEFAULT_ADVISORY_RULES);
  private tolerances = clone(DEFAULT_VALIDATION_TOLERANCES);
  private users = clone(mockUsers);
  private auditLogs = clone(mockAuditLogs);
  private reports: SaveReportInput[] = [];
  private auditSequence = 0;

  async listHardwareDevices() {
    return clone(this.hardware.map((device) => ({
      ...device, available: !this.tanks.some((tank) => tank.deviceId.toLowerCase() === device.deviceId.toLowerCase()),
    })));
  }
  async registerHardware(input: Pick<HardwareDevice, 'deviceId' | 'name'>) {
    if (!input.deviceId.trim() || !input.name.trim()) throw new Error('Enter a hardware name and ID.');
    if (this.hardware.some((device) => device.deviceId.toLowerCase() === input.deviceId.trim().toLowerCase())) throw new Error('This hardware ID is already registered.');
    const device = { deviceId: input.deviceId.trim(), name: input.name.trim() };
    this.hardware.push(device);
    return { ...device, available: true };
  }
  async listTanks() { return clone(this.tanks.map((tank) => ({ ...tank, name: formatTankName(tank.name) }))); }
  async updateMonitoringPeriod(tankId: string, startDate: string, endDate: string) {
    if (!isValidManilaDateRange(startDate, endDate)) throw new Error('Enter a valid monitoring period.');
    const tank = this.tanks.find((item) => item.id === tankId);
    if (!tank) throw new Error('Tank not found.');
    tank.monitoringStartDate = startDate;
    tank.monitoringEndDate = endDate;
    return clone({ ...tank, name: formatTankName(tank.name) });
  }
  async createTank(input: Omit<Tank, 'id'>, changedBy: string) {
    if (!input.name.trim() || !input.site.trim() || !input.deviceId.trim() || Number.isNaN(Date.parse(`${input.rearingStartDate}T00:00:00+08:00`))) {
      throw new Error('Tank name, site, rearing date and hardware ID are required.');
    }
    if (this.tanks.some((tank) => tank.deviceId.toLowerCase() === input.deviceId.trim().toLowerCase())) {
      throw new Error(`Hardware ID ${input.deviceId} is already assigned to a tank.`);
    }
    const tank = { ...input, name: input.name.trim(), site: input.site.trim(), deviceId: input.deviceId.trim(), id: `tank-${Date.now()}-${this.tanks.length}` };
    this.tanks.push(tank);
    this.devices.push({
      deviceId: tank.deviceId,
      online: true,
      lastSeen: new Date().toISOString(),
      batteryPct: 100,
      powerSource: 'grid',
      wifiRssi: -60,
      pendingSyncCount: 0,
    });
    const timestamp = new Date().toISOString();
    this.readings.push({
      id: `${tank.id}-initial`,
      tankId: tank.id,
      timestamp,
      temperature: 30,
      doMgL: 6,
      ph: 7.2,
    });
    this.advisories[tank.id] = [
      getSalinityAdvisory({ temperatureC: 30, rainEvent: false, freshwaterDosing: false }, this.advisorySettings, timestamp),
      getAmmoniaAdvisory({ temperatureC: 30, ph: 7.2, feedingLoad: 'usual' }, this.advisorySettings, timestamp),
    ];
    this.recordAudit(changedBy, 'Tank registered', `${tank.name} · hardware ${tank.deviceId}`);
    return clone({ ...tank, name: formatTankName(tank.name) });
  }
  async deleteTank(tankId: string, changedBy: string) {
    if (this.tanks.length <= 1) throw new Error('At least one tank must remain registered.');
    const index = this.tanks.findIndex((tank) => tank.id === tankId);
    if (index < 0) throw new Error(`Tank ${tankId} was not found.`);
    const [tank] = this.tanks.splice(index, 1);
    this.devices = this.devices.filter((device) => device.deviceId !== tank.deviceId);
    this.readings = this.readings.filter((reading) => reading.tankId !== tankId);
    this.alerts = this.alerts.filter((alert) => alert.tankId !== tankId);
    const alertIds = new Set(this.alerts.map((alert) => alert.id));
    this.responses = this.responses.filter((response) => alertIds.has(response.alertId));
    this.entries = this.entries.filter((entry) => entry.tankId !== tankId);
    this.activityLogs = this.activityLogs.filter((log) => log.tankId !== tankId);
    this.calibrations = this.calibrations.filter((log) => log.tankId !== tankId);
    delete this.advisories[tankId];
    this.recordAudit(changedBy, 'Tank removed', `${tank.name} · hardware ${tank.deviceId}`);
  }

  async listReadings(query: ReadingQuery = {}, _options?: { signal?: AbortSignal }) {
    const from = query.from === undefined ? undefined : Date.parse(query.from);
    const to = query.to === undefined ? undefined : Date.parse(query.to);
    let rows = this.readings.filter((row) =>
      (!query.tankId || row.tankId === query.tankId) &&
      (from === undefined || Date.parse(row.timestamp) >= from) &&
      (to === undefined || Date.parse(row.timestamp) <= to));
    if (query.parameter && query.parameter !== 'all') {
      rows = rows.map((row) => ({
        ...row,
        ...(query.parameter !== 'temperature' && { temperature: Number.NaN }),
        ...(query.parameter !== 'do' && { doMgL: Number.NaN }),
        ...(query.parameter !== 'ph' && { ph: Number.NaN }),
      }));
    }
    return clone(query.limit ? rows.slice(-query.limit) : rows);
  }

  async getLatestReading(tankId: string) {
    const rows = this.readings.filter((row) => row.tankId === tankId);
    return clone(rows[rows.length - 1] ?? null);
  }

  async listDeviceStatuses() {
    return clone(this.devices.map((device) => {
      const tank = this.tanks.find((item) => item.deviceId === device.deviceId);
      const latest = this.readings.filter((reading) => reading.tankId === tank?.id)
        .reduce<typeof this.readings[number] | undefined>((current, reading) =>
          !current || reading.timestamp > current.timestamp ? reading : current, undefined);
      if (!latest) return device;
      const invalidParameters = (['temperature', 'do', 'ph'] as const).filter((parameter) =>
        !isValidMeasurement(parameter, parameter === 'do' ? latest.doMgL : latest[parameter]));
      return { ...device, invalidParameters, probeCheckedAt: latest.timestamp };
    }));
  }
  async listAlerts(tankId?: string) { return clone(this.alerts.filter((alert) => !tankId || alert.tankId === tankId)); }
  async listAlertResponses(alertId: string) { return clone(this.responses.filter((response) => response.alertId === alertId)); }

  private setAlertStatus(alertId: string, status: AlertItem['status'], input: AcknowledgeAlertInput) {
    const index = this.alerts.findIndex((alert) => alert.id === alertId);
    if (index < 0) throw new Error(`Alert ${alertId} was not found.`);
    const current = this.alerts[index];
    const timestamp = new Date().toISOString();
    const updated: AlertItem = {
      ...current,
      status,
      ...(status !== 'open' && { acknowledgedBy: input.user, acknowledgedAt: timestamp, note: input.note }),
    };
    this.alerts[index] = updated;
    this.responses.push({
      id: `response-${Date.now()}`,
      alertId,
      status,
      note: input.note,
      createdAt: timestamp,
      createdBy: input.user,
    });
    this.recordAudit(input.user, `Alert ${status}`, `${current.parameter} · ${current.tankId}`);
    return clone(updated);
  }

  async acknowledgeAlert(alertId: string, input: AcknowledgeAlertInput) {
    return this.setAlertStatus(alertId, 'acknowledged', input);
  }
  async resolveAlert(alertId: string, input: AcknowledgeAlertInput) {
    return this.setAlertStatus(alertId, 'resolved', input);
  }

  async listManualEntries(tankId?: string) { return clone(this.entries.filter((entry) => !tankId || entry.tankId === tankId)); }
  async createManualEntry(entry: Omit<ManualEntry, 'id' | 'timestamp'>) {
    const created = { ...entry, id: `entry-${Date.now()}`, timestamp: new Date().toISOString() };
    this.entries.unshift(created);
    this.refreshAdvisories(created.tankId, created.timestamp);
    this.recordAudit(created.enteredBy, 'Manual entry created', `${created.type} · ${created.tankId}`);
    return clone(created);
  }
  async listActivityLogs(tankId?: string) {
    const tank = this.tanks.find((item) => item.id === tankId);
    return clone(this.activityLogs
      .filter((log) => !tankId || log.tankId === tankId || (log.tankId === 'hatchery' && Boolean(tank && activityInHatchery(log, this.tanks, hatcheryId(tank.site)))))
      .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)));
  }
  async createActivityLog(entry: Omit<ActivityLog, 'id' | 'occurredAt'>) {
    const created: ActivityLog = {
      ...entry,
      id: `activity-${crypto.randomUUID()}`,
      occurredAt: new Date().toISOString(),
    };
    this.activityLogs.unshift(created);
    const advisoryEntries: ManualEntry[] = [];
    const manual = created.manualReadings;
    if (manual?.salinity !== undefined) {
      advisoryEntries.push({
        id: `activity-${created.id}-salinity`,
        tankId: created.tankId,
        type: 'refractometer_salinity',
        value: manual.salinity,
        unit: 'ppt',
        timestamp: created.occurredAt,
        enteredBy: created.operator,
        note: created.notes,
      });
    }
    if (manual?.ammonia !== undefined) {
      advisoryEntries.push({
        id: `activity-${created.id}-ammonia`,
        tankId: created.tankId,
        type: 'ammonia_test_kit',
        value: manual.ammonia,
        unit: 'mg/L',
        timestamp: created.occurredAt,
        enteredBy: created.operator,
        note: created.notes,
      });
    }
    if (created.kind === 'ENVIRONMENT' && created.type === 'Rainfall') {
      advisoryEntries.push({
        id: `activity-${created.id}-rain`,
        tankId: created.tankId,
        type: 'rain_event',
        timestamp: created.occurredAt,
        enteredBy: created.operator,
        note: created.notes,
      });
    }
    if (created.kind === 'OPERATION' && created.type === 'Freshwater dosing (log only)') {
      advisoryEntries.push({
        id: `activity-${created.id}-freshwater`,
        tankId: created.tankId,
        type: 'freshwater_dosing',
        timestamp: created.occurredAt,
        enteredBy: created.operator,
        note: created.notes,
      });
    }
    for (const entry of advisoryEntries) {
      if (entry.tankId === 'hatchery') {
        this.entries.unshift(...this.tanks.filter((tank) => activityInHatchery(created, this.tanks, hatcheryId(tank.site))).map((tank) => ({
          ...entry,
          id: `${entry.id}-${tank.id}`,
          tankId: tank.id,
        })));
      } else {
        this.entries.unshift(entry);
      }
    }
    if (created.tankId !== 'hatchery') this.refreshAdvisories(created.tankId, created.occurredAt);
    for (const tank of this.tanks) {
      if (created.tankId === 'hatchery' && advisoryEntries.length > 0 && activityInHatchery(created, this.tanks, hatcheryId(tank.site))) {
        this.refreshAdvisories(tank.id, created.occurredAt);
      }
    }
    this.recordAudit(created.operator, 'Activity log created', `${created.kind} · ${created.type} · ${created.tankId}`);
    return clone(created);
  }
  async listThresholds() { return clone(this.thresholds); }
  async updateThresholds(thresholds: Threshold[], changedBy: string) {
    this.thresholds = clone(thresholds);
    this.recordAudit(changedBy, 'Thresholds updated', 'Measured parameter limits changed');
    return clone(this.thresholds);
  }
  async getAdvisorySettings() { return clone(this.advisorySettings); }
  async updateAdvisorySettings(settings: AdvisoryRuleSettings, changedBy: string) {
    this.advisorySettings = clone(settings);
    for (const tank of this.tanks) this.refreshAdvisories(tank.id);
    this.recordAudit(changedBy, 'Advisory rules updated', 'Salinity and ammonia rules changed');
    return clone(this.advisorySettings);
  }
  async listAdvisories(tankId: string) { return clone(this.advisories[tankId] ?? []); }
  async listCalibrationLogs(tankId?: string) { return clone(this.calibrations.filter((log) => !tankId || log.tankId === tankId)); }
  async createCalibrationLog(log: CreateCalibrationInput) {
    const created: CalibrationLog = { ...log, id: `cal-${Date.now()}` };
    this.calibrations.unshift(created);
    this.recordAudit(created.user, 'Calibration recorded', `${created.parameter.toUpperCase()} · ${created.tankId}`);
    return clone(created);
  }
  async completeCalibrationLog(id: string, changedBy: string) {
    const log = this.calibrations.find((item) => item.id === id);
    if (!log) throw new Error('Calibration schedule not found.');
    if (log.completedAt) throw new Error('Calibration schedule is already complete.');
    log.completedAt = new Date().toISOString();
    log.completedBy = changedBy;
    this.recordAudit(changedBy, 'Calibration schedule completed', id);
    return clone(log);
  }
  async listDeviceCommands(tankId: string) { return clone(this.deviceCommands.filter((item) => item.tankId === tankId)); }
  async sendDeviceCommand(command: { tankId: string; type: DeviceCommandType; value?: number }) {
    const created: DeviceCommand = {
      id: `cmd-${Date.now()}`, tankId: command.tankId, type: command.type, value: command.value ?? null,
      status: 'done', message: 'Simulated command completed.', requestedBy: 'Mock user',
      createdAt: new Date().toISOString(), completedAt: new Date().toISOString(),
    };
    this.deviceCommands.unshift(created);
    return clone(created);
  }
  async listValidationRows() { return clone(mockValidationRows); }
  async getValidationTolerances() { return clone(this.tolerances); }
  async updateValidationTolerances(tolerances: ValidationTolerance, changedBy: string) {
    this.tolerances = clone(tolerances);
    this.recordAudit(changedBy, 'Validation tolerances updated', 'Sensor-reference comparison limits changed');
    return clone(this.tolerances);
  }
  async listUsers() { return clone(this.users); }
  async updateUserRole(userId: string, role: Exclude<DashboardUser['role'], 'admin'>, changedBy: string) {
    if (role !== 'operator' && role !== 'manager') {
      throw new Error('Users may only be assigned the Operator or Manager role.');
    }
    const index = this.users.findIndex((user) => user.id === userId);
    if (index < 0) throw new Error(`User ${userId} was not found.`);
    this.users[index] = { ...this.users[index], role };
    this.recordAudit(changedBy, 'User role updated', `${userId} role set to ${role}`);
    return clone(this.users[index]);
  }
  async listAuditLogs() { return clone(this.auditLogs); }
  async saveReport(report: SaveReportInput) {
    if (!this.reports.some((existing) => existing.id === report.id)) this.reports.push(clone(report));
  }

  private refreshAdvisories(tankId: string, updatedAt = new Date().toISOString()) {
    const readings = this.readings.filter((reading) => reading.tankId === tankId);
    const latest = readings[readings.length - 1];
    if (!latest) return;
    const entries = this.entries.filter((entry) => entry.tankId === tankId);
    const tank = this.tanks.find((item) => item.id === tankId);
    const events = this.activityLogs
      .filter((event) => event.tankId === tankId || (event.tankId === 'hatchery' && Boolean(tank && activityInHatchery(event, this.tanks, hatcheryId(tank.site)))))
      .map(({ type, tankId: scope }) => ({ type, scope }));
    const previousAmmonia = this.advisories[tankId]?.find((item) => item.kind === 'ammonia');
    this.advisories[tankId] = [
      getSalinityAdvisory({
        temperatureC: latest.temperature,
        rainEvent: entries.some((entry) => entry.type === 'rain_event'),
        freshwaterDosing: entries.some((entry) => entry.type === 'freshwater_dosing'),
        events,
      }, this.advisorySettings, updatedAt),
      getAmmoniaAdvisory({
        temperatureC: latest.temperature,
        ph: latest.ph,
        feedingLoad: previousAmmonia?.inputs.feedingLoad === 'high' ? 'high' : 'usual',
        events,
      }, this.advisorySettings, updatedAt),
    ];
  }

  private recordAudit(user: string, action: string, detail: string) {
    this.auditSequence += 1;
    this.auditLogs.unshift({
      id: `audit-${Date.now()}-${this.auditSequence}`,
      timestamp: new Date().toISOString(),
      user,
      action,
      detail,
    });
  }
}
