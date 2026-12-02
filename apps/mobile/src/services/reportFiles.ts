import { Workbook } from 'exceljs/dist/exceljs.bare';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatManilaDateTime, formatMeasuredParameterLabel, formatTankName, getManilaDateString, toCsv } from '@hydrosense/shared';
import type { ReportModel } from '@hydrosense/shared';
import { hatcheryLabel } from '../management';

type ReportRow = [string, string, string];
export { reportDatasetRows } from '@hydrosense/shared';
export type { ReportDataset } from '@hydrosense/shared';

export function reportRows(report: ReportModel): ReportRow[] {
  const rows: ReportRow[] = [
    ['Report', 'ID', report.id],
    ['Report', 'Tanks', report.tanks.map((tank) => tank.name).join(', ')],
    ['Report', 'Hatchery', [...new Set(report.tanks.map((tank) => hatcheryLabel(tank.site)))].join(', ')],
    ['Report', 'Period', `${report.range.from} - ${report.range.to}`],
    ['Report', 'Prepared by', `${report.generatedBy.name} (${report.generatedBy.role})`],
  ];
  if (report.sections.includes('summary')) rows.push(['Summary', 'Overview', report.summary]);
  if (report.sections.includes('statistics')) {
    for (const stat of report.statistics) {
      rows.push(['Statistics', formatMeasuredParameterLabel(stat.parameter), `Min: ${stat.min?.toFixed(2) ?? 'N/A'}; max: ${stat.max?.toFixed(2) ?? 'N/A'}; mean: ${stat.mean?.toFixed(2) ?? 'N/A'} ${stat.unit}; standard deviation: ${stat.standardDeviation?.toFixed(2) ?? 'N/A'}; in range: ${stat.percentInRange?.toFixed(1) ?? 'N/A'}%; excursions: ${stat.excursions}; longest excursion: ${stat.longestExcursionHours.toFixed(1)} hours; valid: ${stat.readings}; invalid excluded: ${stat.invalidReadings}`]);
    }
  }
  if (report.sections.includes('alerts')) {
    for (const alert of report.alerts) {
      rows.push(['Alerts', `${alert.createdAt} ${alert.tankId}`, `${formatMeasuredParameterLabel(alert.parameter)}: ${alert.value}; ${alert.severity}; ${alert.status}; ${alert.note ?? ''}`]);
    }
  }
  if (report.sections.includes('raw-readings')) {
    for (const reading of report.rawReadings) {
      rows.push(['Readings', `${reading.timestamp} ${reading.tankId}`, `Temperature: ${reading.temperature} C; DO: ${reading.doMgL} mg/L; pH: ${reading.ph}`]);
    }
  }
  return rows;
}

export async function createReportFile(report: ReportModel): Promise<{ bytes: Uint8Array; mimeType: string; extension: string }> {
  const rows = reportRows(report);
  if (report.format === 'csv') {
    const encoded = encodeURIComponent(toCsv([['Section', 'Item', 'Details'], ...rows])).replace(/%([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    return { bytes: Uint8Array.from(encoded, (character) => character.charCodeAt(0)), mimeType: 'text/csv', extension: 'csv' };
  }
  if (report.format === 'xlsx') {
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet('HydroSense');
    sheet.columns = [{ header: 'Section', key: 'section', width: 18 }, { header: 'Item', key: 'item', width: 38 }, { header: 'Details', key: 'details', width: 85 }];
    rows.forEach((row) => sheet.addRow(row));
    const data = await workbook.xlsx.writeBuffer();
    return { bytes: new Uint8Array(data), mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx' };
  }
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const supportedCharacters = new Set(font.getCharacterSet());
  const accent = { admin: rgb(0.33, 0.28, 0.58), manager: rgb(0.09, 0.36, 0.46), operator: rgb(0.15, 0.31, 0.6) }[report.generatedBy.role];
  const ink = rgb(0.15, 0.21, 0.28);
  const muted = rgb(0.28, 0.33, 0.41);
  const border = rgb(0.82, 0.85, 0.89);
  let page = document.addPage([595.28, 841.89]);
  let y = page.getHeight() - 48;
  const width = page.getWidth() - 96;
  function ensureSpace(height: number) {
    if (y - height < 48) {
      page = document.addPage([595.28, 841.89]);
      y = page.getHeight() - 48;
    }
  }
  function wrap(text: string, maxWidth: number, size: number, textFont = font) {
    text = text.replace(/[\r\n\t]+/g, ' ');
    if ([...text].some((character) => !supportedCharacters.has(character.codePointAt(0)!))) {
      throw new Error('This report contains text that the PDF font cannot display. Choose CSV or XLSX instead.');
    }
    let line = '';
    const lines: string[] = [];
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (textFont.widthOfTextAtSize(next, size) <= maxWidth) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (textFont.widthOfTextAtSize(line + character, size) > maxWidth && line) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    if (line) lines.push(line);
    return lines;
  }
  function text(value: string, size = 10, textFont = font, color = ink) {
    for (const line of wrap(value, width, size, textFont)) {
      ensureSpace(size + 6);
      page.drawText(line, { x: 48, y, size, font: textFont, color });
      y -= size + 5;
    }
  }
  function heading(value: string) {
    ensureSpace(36);
    y -= 12;
    text(value, 12, bold, accent);
    page.drawLine({ start: { x: 48, y: y + 5 }, end: { x: 48 + width, y: y + 5 }, thickness: 0.7, color: border });
    y -= 5;
  }
  function table(headers: string[], rowsToDraw: string[][], widths: number[]) {
    const drawRow = (wrapped: string[][], header: boolean) => {
      const height = Math.max(...wrapped.map((lines) => lines.length), 1) * 11 + 8;
      ensureSpace(height);
      if (header) page.drawRectangle({ x: 48, y: y - height + 5, width, height, color: rgb(0.93, 0.95, 0.97) });
      let x = 48;
      wrapped.forEach((lines, index) => {
        lines.forEach((line, lineIndex) => page.drawText(line, { x: x + 4, y: y - lineIndex * 11 - 5, size: 8, font: header ? bold : font, color: ink }));
        x += widths[index];
      });
      y -= height;
      page.drawLine({ start: { x: 48, y: y + 5 }, end: { x: 48 + width, y: y + 5 }, thickness: 0.5, color: border });
    };
    const header = headers.map((cell, index) => wrap(cell, widths[index] - 8, 8, bold));
    drawRow(header, true);
    for (const row of rowsToDraw) {
      const wrapped = row.map((cell, index) => wrap(cell, widths[index] - 8, 8));
      const lineCount = Math.max(...wrapped.map((lines) => lines.length), 1);
      let offset = 0;
      while (offset < lineCount) {
        let availableLines = Math.floor((y - 48 - 8) / 11);
        if (availableLines < 1) {
          ensureSpace(20);
          drawRow(header, true);
          availableLines = Math.floor((y - 48 - 8) / 11);
        }
        const count = Math.min(availableLines, lineCount - offset);
        drawRow(wrapped.map((lines) => lines.slice(offset, offset + count)), false);
        offset += count;
      }
    }
  }

  text('HYDROSENSE', 10, bold, accent);
  text('Water Quality Report', 22, bold);
  text('Monitoring results and operational overview', 10, font, muted);
  page.drawLine({ start: { x: 48, y: y - 2 }, end: { x: 48 + width, y: y - 2 }, thickness: 2, color: accent });
  y -= 18;
  for (const [label, value] of [
    ['Report ID', report.id],
    ['Hatchery', [...new Set(report.tanks.map((tank) => hatcheryLabel(tank.site)))].join(', ')],
    ['Tanks / period', `${report.tanks.map((tank) => formatTankName(tank.name)).join(', ')} · ${getManilaDateString(new Date(report.range.from))} to ${getManilaDateString(new Date(report.range.to))} PHT`],
    ['Prepared by', `${report.generatedBy.name} (${report.generatedBy.role})`],
    ['Generated', `${formatManilaDateTime(report.generatedAt)} PHT`],
  ]) text(`${label}: ${value}`, 9);
  if (report.sections.includes('summary')) {
    heading('Executive Summary');
    text(report.summary);
  }
  if (report.sections.includes('statistics')) {
    heading('Water Quality Statistics');
    text('Readings in Range', 11, bold);
    text('Percentage of valid readings within the configured thresholds', 9, font, muted);
    for (const stat of report.statistics) {
      ensureSpace(24);
      const label = formatMeasuredParameterLabel(stat.parameter);
      page.drawText(label, { x: 48, y, size: 9, font, color: ink });
      page.drawRectangle({ x: 150, y: y - 2, width: 300, height: 10, color: rgb(0.90, 0.92, 0.94) });
      if (stat.percentInRange !== null && stat.percentInRange > 0) {
        page.drawRectangle({ x: 150, y: y - 2, width: 300 * Math.min(100, stat.percentInRange) / 100, height: 10, color: accent });
      }
      page.drawText(stat.percentInRange === null ? 'No data' : `${stat.percentInRange.toFixed(1)}%`, { x: 462, y, size: 9, font, color: ink });
      y -= 22;
    }
    y -= 6;
    table(['Parameter', 'Min', 'Max', 'Mean', 'Std dev', 'In range', 'Excursions', 'Longest (h)'],
      report.statistics.map((stat) => [formatMeasuredParameterLabel(stat.parameter), stat.min?.toFixed(2) ?? '—', stat.max?.toFixed(2) ?? '—', stat.mean?.toFixed(2) ?? '—', stat.standardDeviation?.toFixed(2) ?? '—', stat.percentInRange === null ? '—' : `${stat.percentInRange.toFixed(1)}%`, String(stat.excursions), stat.longestExcursionHours.toFixed(1)]),
      [80, 48, 48, 48, 55, 62, 70, width - 411]);
  }
  if (report.sections.some((section) => ['alerts', 'data-quality', 'thresholds', 'activity', 'calibration', 'validation'].includes(section))) {
    page = document.addPage([595.28, 841.89]);
    y = page.getHeight() - 48;
    heading('Operations And Data Quality');
    if (report.sections.includes('alerts')) text(`Alerts: ${report.alertCounts.critical} critical · ${report.alertCounts.warning} warning · ${report.alertCounts.open} open · ${report.alertCounts.acknowledged} acknowledged · ${report.alertCounts.resolved} resolved`);
    if (report.sections.includes('data-quality')) text(`Expected readings: Expected ${report.dataQuality.expectedReadings} · Received ${report.dataQuality.receivedReadings} (${report.dataQuality.receivedPercent.toFixed(1)}%)`);
    if (report.sections.includes('thresholds')) text(`Thresholds used: ${report.thresholds.map((threshold) => `${formatMeasuredParameterLabel(threshold.parameter)} ${threshold.min ?? '—'} to ${threshold.max ?? '—'}`).join(' · ')}`);
    if (report.sections.includes('activity')) text(`Activity logs: ${report.activityLogs.length}`);
    if (report.sections.includes('calibration')) text(`Calibration: ${report.calibrationLogs.length}`);
    if (report.sections.includes('validation')) text(`Validation: ${report.validationRows.length}`);
  }
  if (report.sections.includes('raw-readings')) {
    heading('Reading Sample');
    const sample = report.rawReadings.slice(0, 10);
    text(`Showing first ${sample.length} of ${report.rawReadings.length} readings`, 9, font, muted);
    table(['Time', 'Tank', 'Temp (°C)', 'DO (mg/L)', 'pH'], sample.map((reading) => [
      formatManilaDateTime(reading.timestamp, { year: '2-digit', month: 'numeric', day: 'numeric' }),
      formatTankName(report.tanks.find((tank) => tank.id === reading.tankId)?.name ?? reading.tankId),
      Number.isFinite(reading.temperature) ? reading.temperature.toFixed(2) : '—',
      Number.isFinite(reading.doMgL) ? reading.doMgL.toFixed(2) : '—',
      Number.isFinite(reading.ph) ? reading.ph.toFixed(2) : '—',
    ]), [140, 130, 80, 80, width - 430]);
  }
  const pages = document.getPages();
  pages.forEach((current, index) => {
    const pageNumber = `Page ${index + 1} of ${pages.length}`;
    current.drawLine({ start: { x: 48, y: 38 }, end: { x: 48 + width, y: 38 }, thickness: 0.5, color: border });
    current.drawText('HydroSense', { x: 48, y: 24, size: 8, font, color: muted });
    current.drawText(pageNumber, { x: 48 + width - font.widthOfTextAtSize(pageNumber, 8), y: 24, size: 8, font, color: muted });
  });
  return { bytes: await document.save(), mimeType: 'application/pdf', extension: 'pdf' };
}
