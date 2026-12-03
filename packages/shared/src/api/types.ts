import type {
  AdvisoryRuleSettings,
  AdvisoryState,
  ActivityLog,
  AlertItem,
  AlertResponse,
  AuditLog,
  CalibrationLog,
  DashboardUser,
  DateRange,
  DeviceCommand,
  DeviceCommandType,
  DeviceStatus,
  ManualEntry,
  MeasuredParameter,
  Reading,
  Tank,
  Threshold,
  ValidationRow,
  ValidationTolerance,
} from '../types';

export interface ReadingQuery extends Partial<DateRange> {
  tankId?: string;
  parameter?: MeasuredParameter | 'all';
  limit?: number;
}

export interface AcknowledgeAlertInput {
  note: string;
  user: string;
}

export interface CreateCalibrationInput extends Omit<CalibrationLog, 'id' | 'completedAt' | 'completedBy'> {}

export interface SaveReportInput {
  id: string;
  reportType: 'pdf' | 'csv' | 'xlsx';
  tankIds: string[];
  rangeFrom: string | null;
  rangeTo: string | null;
}

export interface HardwareDevice {
  deviceId: string;
  name: string;
  available: boolean;
}

export interface HydroSenseApi {
  listHardwareDevices(): Promise<HardwareDevice[]>;
  registerHardware(device: Pick<HardwareDevice, 'deviceId' | 'name'>): Promise<HardwareDevice>;
  listTanks(): Promise<Tank[]>;
  createTank(tank: Omit<Tank, 'id'>, changedBy: string): Promise<Tank>;
  updateMonitoringPeriod(tankId: string, startDate: string, endDate: string): Promise<Tank>;
  deleteTank(tankId: string, changedBy: string): Promise<void>;
  listReadings(query?: ReadingQuery, options?: { signal?: AbortSignal }): Promise<Reading[]>;
  getLatestReading(tankId: string): Promise<Reading | null>;
  listDeviceStatuses(): Promise<DeviceStatus[]>;
  listAlerts(tankId?: string): Promise<AlertItem[]>;
  listAlertResponses(alertId: string): Promise<AlertResponse[]>;
  acknowledgeAlert(alertId: string, input: AcknowledgeAlertInput): Promise<AlertItem>;
  resolveAlert(alertId: string, input: AcknowledgeAlertInput): Promise<AlertItem>;
  listManualEntries(tankId?: string): Promise<ManualEntry[]>;
  createManualEntry(entry: Omit<ManualEntry, 'id' | 'timestamp'>): Promise<ManualEntry>;
  listActivityLogs(tankId?: string): Promise<ActivityLog[]>;
  createActivityLog(entry: Omit<ActivityLog, 'id' | 'occurredAt'>): Promise<ActivityLog>;
  listThresholds(): Promise<Threshold[]>;
  updateThresholds(thresholds: Threshold[], changedBy: string): Promise<Threshold[]>;
  getAdvisorySettings(): Promise<AdvisoryRuleSettings>;
  updateAdvisorySettings(settings: AdvisoryRuleSettings, changedBy: string): Promise<AdvisoryRuleSettings>;
  listAdvisories(tankId: string): Promise<AdvisoryState[]>;
  listCalibrationLogs(tankId?: string): Promise<CalibrationLog[]>;
  createCalibrationLog(log: CreateCalibrationInput): Promise<CalibrationLog>;
  completeCalibrationLog(id: string, changedBy: string): Promise<CalibrationLog>;
  listDeviceCommands(tankId: string): Promise<DeviceCommand[]>;
  sendDeviceCommand(command: { tankId: string; type: DeviceCommandType; value?: number }): Promise<DeviceCommand>;
  listValidationRows(tankId?: string): Promise<ValidationRow[]>;
  getValidationTolerances(): Promise<ValidationTolerance>;
  updateValidationTolerances(tolerances: ValidationTolerance, changedBy: string): Promise<ValidationTolerance>;
  listUsers(): Promise<DashboardUser[]>;
  updateUserRole(userId: string, role: Exclude<DashboardUser['role'], 'admin'>, changedBy: string): Promise<DashboardUser>;
  listAuditLogs(): Promise<AuditLog[]>;
  saveReport(report: SaveReportInput): Promise<void>;
}
