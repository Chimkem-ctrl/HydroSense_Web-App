import { Alert, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { fromByteArray } from 'base64-js';

export async function exportCsv(csv: string, filename: string, dialogTitle: string) {
  const choice = Platform.OS === 'android' ? await new Promise<'save' | 'share' | 'cancel'>((resolve) => {
    Alert.alert('Export CSV', 'Save directly to a folder or share with another app.', [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve('cancel') },
      { text: 'Share', onPress: () => resolve('share') },
      { text: 'Save to folder', onPress: () => resolve('save') },
    ], { cancelable: true, onDismiss: () => resolve('cancel') });
  }) : 'share';
  if (choice === 'cancel') return false;

  const encoded = encodeURIComponent(csv).replace(/%([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  const content = fromByteArray(Uint8Array.from(encoded, (character) => character.charCodeAt(0)));
  if (choice === 'save') {
    const permission = await FileSystem.StorageAccessFramework.requestDirectoryPermissionsAsync();
    if (!permission.granted) return false;
    const uri = await FileSystem.StorageAccessFramework.createFileAsync(permission.directoryUri, filename.replace(/\.csv$/i, ''), 'text/csv');
    await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.Base64 });
    Alert.alert('CSV saved', `Saved ${filename} in the selected folder.`);
    return true;
  }
  if (!FileSystem.documentDirectory || !(await Sharing.isAvailableAsync())) throw new Error('File sharing is not available on this device.');
  const uri = `${FileSystem.documentDirectory}${filename}`;
  await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.Base64 });
  await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle });
  return true;
}
