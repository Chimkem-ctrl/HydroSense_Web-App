import type { ActivityLog, Reading, Tank } from './types';
import type { ReportModel } from './reports';
import type { TrendParameter } from './trends';
import { activityHatcheryName } from './hatcheries';
import { formatManilaDateTime } from './format';
import { isValidMeasurement } from './rules/reading';
import { formatMeasuredParameterLabel } from './rules/status';
import { parameterValue } from './trends';

export type ReportDataset = 'readings' | 'alerts' | 'activity' | 'calibration' | 'validation';

export function trendCsvRows(rows: Reading[], parameter: TrendParameter, tank?: Tank, tankId?: string): unknown[][] {
  return [
    ['Hatchery', 'Timestamp (PHT)', 'Tank', `${parameter.title} (${parameter.unit})`, 'Quality note'],
    ...rows.map((row) => {
      const value = parameterValue(row, parameter.key);
      return [
        tank?.site ?? '', formatManilaDateTime(new Date(row.timestamp)), tank?.name ?? tankId ?? '', value,
        isValidMeasurement(parameter.key, value) ? '' : 'Unavailable or invalid sensor value; excluded from statistics and chart line',
      ];
    }),
  ];
}

function tankLabel(name?: string) {
  if (!name) return 'Unknown tank';
  const number = /^tank\s*0*(\d+)$/i.exec(name.trim())?.[1];
  return number ? number.padStart(2, '0') : name;
}

function activityTimestamp(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Unavailable';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(date);
}

export function activityLogCsvRows(logs: ActivityLog[], tanks: Tank[]): unknown[][] {
  return [
    ['Hatchery', 'Timestamp (PHT)', 'Tank/scope', 'Kind', 'Activity', 'Operator', 'Water change (%)', 'Water source', 'Manual readings', 'Impact', 'Notes'],
    ...logs.map((log) => {
      const readings = log.manualReadings;
      const manual = readings ? [
        ['DO', readings.dissolvedOxygen, 'mg/L'],
        ['Temperature', readings.temperature, '°C'],
        ['pH', readings.ph, ''],
      ].flatMap(([label, value, unit]) => value == null ? [] : [`${label}: ${value}${unit ? ` ${unit}` : ''}`])
        .concat(readings.method ? [`Method: ${readings.method}`] : []).join('; ') : '';
      return [
        activityHatcheryName(log, tanks), activityTimestamp(log.occurredAt),
        log.tankId === 'hatchery' ? 'Hatchery-wide' : tankLabel(tanks.find((tank) => tank.id === log.tankId)?.name),
        log.kind, log.type, log.operator, log.waterChangePercent ?? '', log.waterSource ?? '', manual, log.impact ?? '', log.notes,
      ];
    }),
  ];
}

export function reportDatasetRows(model: ReportModel, dataset: ReportDataset): unknown[][] {
  const site = (id: string) => model.tanks.find((tank) => tank.id === id)?.site ?? '';
  const tank = (id: string) => tankLabel(model.tanks.find((item) => item.id === id)?.name);
  switch (dataset) {
    case 'readings':
      return [['Hatchery', 'Timestamp (ISO)', 'Tank', 'Temperature °C', 'DO mg/L', 'pH'], ...model.rawReadings.map((row) => [site(row.tankId), row.timestamp, tank(row.tankId), row.temperature, row.doMgL, row.ph])];
    case 'alerts':
      return [['Hatchery', 'Created (ISO)', 'Tank', 'Parameter', 'Value', 'Threshold', 'Severity', 'Status', 'Acknowledged by', 'Response note'], ...model.alerts.map((row) => [site(row.tankId), row.createdAt, tank(row.tankId), formatMeasuredParameterLabel(row.parameter), row.value, row.threshold, row.severity, row.status, row.acknowledgedBy ?? '', row.note ?? ''])];
    case 'activity':
      return activityLogCsvRows(model.activityLogs, model.tanks);
    case 'calibration':
      return [['Hatchery', 'Date (ISO)', 'Tank', 'Parameter', 'Standard', 'Before', 'After', 'User', 'Next due (ISO)'], ...model.calibrationLogs.map((row) => [site(row.tankId), row.date, tank(row.tankId), formatMeasuredParameterLabel(row.parameter), row.standard, row.before, row.after, row.user, row.nextDue])];
    case 'validation':
      return [['Hatchery', 'Parameter', 'HydroSense mean', 'Reference', 'Error', '% error', 'Tolerance', 'Result'], ...model.validationRows.map((row) => [row.tankId ? site(row.tankId) : '', formatMeasuredParameterLabel(row.parameter), row.hydrosenseMean, row.reference, row.error, row.pctError, row.tolerance, row.pass ? 'pass' : 'fail'])];
  }
}
