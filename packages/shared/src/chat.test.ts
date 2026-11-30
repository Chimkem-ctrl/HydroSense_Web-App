import { expect, it } from 'vitest';
import { chatContactsForDisplay } from './chat';

it('shows administrators as one support contact while retaining other contacts', () => {
  const contacts = [
    { id: 'a', name: 'Admin One', role: 'admin' as const },
    { id: 'b', name: 'Admin Two', role: 'admin' as const },
    { id: 'c', name: 'Operator', role: 'operator' as const },
  ];
  expect(chatContactsForDisplay(contacts, 'operator')).toEqual([
    { id: 'a', name: 'HydroSense Team', role: 'admin' },
    contacts[2],
  ]);
  expect(chatContactsForDisplay(contacts, 'admin')).toEqual(contacts);
});
