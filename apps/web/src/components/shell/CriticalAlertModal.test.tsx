import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import type { AlertItem } from '@hydrosense/shared';
import { CriticalAlertModal } from './CriticalAlertModal';

it('keeps dismissed alerts hidden across refetches and displays only new open alerts', () => {
  const alert: AlertItem = { id: 'old', tankId: 'tank', parameter: 'ph', value: 9, threshold: '8', severity: 'critical', status: 'open', createdAt: '2026-01-01T00:00:00Z' };
  const onView = vi.fn();
  const modal = (alerts: AlertItem[]) => <MemoryRouter><CriticalAlertModal alerts={alerts} tanks={[]} onView={onView} /></MemoryRouter>;
  const view = render(modal([alert]));
  fireEvent.click(screen.getByRole('link', { name: 'View on Alerts' }));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  view.rerender(modal([]));
  view.rerender(modal([alert]));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  view.rerender(modal([alert, { ...alert, id: 'new', value: 10 }]));
  const dialog = screen.getByRole('alertdialog', { name: 'Critical Alert' });
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(1);
  expect(dialog).toHaveTextContent('10');
  view.rerender(modal([{ ...alert, id: 'new', status: 'resolved' }]));
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
});
