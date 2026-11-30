import type { Role } from './types';

export function chatContactsForDisplay<T extends { id: string; name: string; role: Role }>(contacts: T[], role: Role | null): T[] {
  if (role === 'admin') return contacts;
  let teamAdded = false;
  return contacts.flatMap((contact) => {
    if (contact.role !== 'admin') return [contact];
    if (teamAdded) return [];
    teamAdded = true;
    return [{ ...contact, name: 'HydroSense Team' }];
  });
}
