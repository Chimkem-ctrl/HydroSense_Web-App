import { toByteArray } from 'base64-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  choice: 'Save to folder',
  alert: vi.fn(),
  permission: vi.fn(),
  create: vi.fn(),
  write: vi.fn(),
  share: vi.fn(),
}));

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  Alert: { alert: (title: string, message: string, buttons?: Array<{ text: string; onPress?: () => void }>) => {
    state.alert(title, message);
    buttons?.find((button) => button.text === state.choice)?.onPress?.();
  } },
}));
vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file://documents/',
  EncodingType: { Base64: 'base64' },
  StorageAccessFramework: { requestDirectoryPermissionsAsync: state.permission, createFileAsync: state.create },
  writeAsStringAsync: state.write,
}));
vi.mock('expo-sharing', () => ({ isAvailableAsync: vi.fn(async () => true), shareAsync: state.share }));

import { exportCsv } from './csvExport';

beforeEach(() => {
  state.choice = 'Save to folder';
  state.alert.mockReset();
  state.permission.mockReset().mockResolvedValue({ granted: true, directoryUri: 'content://folder' });
  state.create.mockReset().mockResolvedValue('content://folder/hydrosense-data.csv');
  state.write.mockReset().mockResolvedValue(undefined);
  state.share.mockReset().mockResolvedValue(undefined);
});

describe('CSV export', () => {
  it('saves UTF-8 data with the HydroSense name in the selected folder', async () => {
    await exportCsv('Temperature °C', 'hydrosense-data.csv', 'Share data');
    expect(state.create).toHaveBeenCalledWith('content://folder', 'hydrosense-data', 'text/csv');
    expect(new TextDecoder().decode(toByteArray(state.write.mock.calls[0][1]))).toBe('Temperature °C');
    expect(state.share).not.toHaveBeenCalled();
    expect(state.alert).toHaveBeenCalledWith('CSV saved', 'Saved hydrosense-data.csv in the selected folder.');
  });

  it('retains sharing and passes the named file to the share provider', async () => {
    state.choice = 'Share';
    await exportCsv('data', 'hydrosense-data.csv', 'Share data');
    expect(state.share).toHaveBeenCalledWith('file://documents/hydrosense-data.csv', { mimeType: 'text/csv', dialogTitle: 'Share data' });
    expect(state.permission).not.toHaveBeenCalled();
  });

  it('does not create a file when the folder picker is cancelled', async () => {
    state.permission.mockResolvedValue({ granted: false });
    expect(await exportCsv('data', 'hydrosense-data.csv', 'Share data')).toBe(false);
    expect(state.create).not.toHaveBeenCalled();
    expect(state.write).not.toHaveBeenCalled();
  });

  it('propagates save failures for the screen to display', async () => {
    state.create.mockRejectedValue(new Error('Cannot save'));
    await expect(exportCsv('data', 'hydrosense-data.csv', 'Share data')).rejects.toThrow('Cannot save');
  });
});
