import type { Reading } from '../types';

export function newerReading(previous: Reading | null | undefined, incoming: Reading | null): Reading | null {
  if (!previous) return incoming;
  if (!incoming) return previous;
  return Date.parse(previous.timestamp) > Date.parse(incoming.timestamp) ? previous : incoming;
}

export function shareLatestReading(previous: unknown, incoming: unknown): unknown {
  if (!isReading(previous) || (incoming !== null && !isReading(incoming))) return incoming;
  return newerReading(previous, incoming);
}

function isReading(value: unknown): value is Reading {
  return typeof value === 'object' && value !== null &&
    'id' in value && typeof value.id === 'string' &&
    'tankId' in value && typeof value.tankId === 'string' &&
    'timestamp' in value && typeof value.timestamp === 'string' &&
    'temperature' in value && typeof value.temperature === 'number' &&
    'doMgL' in value && typeof value.doMgL === 'number' &&
    'ph' in value && typeof value.ph === 'number';
}
