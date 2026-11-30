import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Esp32Setup } from './Esp32Setup';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ESP32 setup', () => {
  it('shows the setup steps and selected Hardware ID by default', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { container, rerender } = render(<Esp32Setup deviceId="HS-001" />);
    expect(screen.getByRole('heading', { name: 'ESP32 Setup' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ESP32 Setup' })).not.toBeInTheDocument();
    const steps = screen.getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(within(steps[1]).getByText(/Hardware ID:/)).toHaveTextContent('HS-001');
    const copyButton = within(steps[1]).getByRole('button', { name: 'Copy Hardware ID' });
    expect(copyButton.querySelector('svg')).toBeInTheDocument();
    expect(copyButton).not.toHaveTextContent('Copy');
    expect(container.querySelector('.esp32-hardware-chip')).not.toBeInTheDocument();
    expect(within(steps[2]).getByRole('button', { name: 'Open ESP32 Setup Page' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open ESP32 Setup Page' })).toBeInTheDocument();
    rerender(<Esp32Setup deviceId="HS-002" />);
    expect(screen.getByText('HS-002')).toBeInTheDocument();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
  });

  it('announces copy feedback, restarts its timer, and clears it on unmount', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { unmount } = render(<Esp32Setup deviceId="HS-001" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' })); });
    expect(writeText).toHaveBeenCalledWith('HS-001');
    const copiedButton = screen.getByRole('button', { name: 'Copy Hardware ID' });
    const copiedFeedback = screen.getByText('Copied!');
    expect(copiedButton.querySelector('svg')).toBeInTheDocument();
    expect(copiedFeedback.querySelector('svg')).toBeInTheDocument();
    expect(copiedFeedback.previousElementSibling).toBe(copiedButton);
    expect(copiedFeedback).toHaveAttribute('aria-live', 'polite');
    act(() => vi.advanceTimersByTime(1_000));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' })); });
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByText('Copied!')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(800));
    expect(screen.getByRole('button', { name: 'Copy Hardware ID' })).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' })); });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards feedback from an earlier hardware selection', async () => {
    let finishCopy!: () => void;
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn(() => new Promise<void>((resolve) => { finishCopy = resolve; })) } });
    const { rerender } = render(<Esp32Setup deviceId="HS-001" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' }));
    rerender(<Esp32Setup deviceId="HS-002" />);
    await act(async () => { finishCopy(); });
    expect(screen.getByRole('button', { name: 'Copy Hardware ID' })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it('does not restore old feedback when returning to a previous hardware selection', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    const { rerender } = render(<Esp32Setup deviceId="HS-001" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' })); });
    rerender(<Esp32Setup deviceId="HS-002" />);
    rerender(<Esp32Setup deviceId="HS-001" />);
    expect(screen.getByRole('button', { name: 'Copy Hardware ID' })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
  });

  it('opens the setup page without a Hardware ID', () => {
    const page = { opener: window } as Window;
    const open = vi.spyOn(window, 'open').mockReturnValue(page);
    const { container } = render(<Esp32Setup />);
    expect(screen.queryByRole('button', { name: 'Copy Hardware ID' })).not.toBeInTheDocument();
    expect(container.querySelector('.esp32-setup-panel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open ESP32 Setup Page' }));
    expect(open).toHaveBeenCalledWith('http://192.168.4.1', '_blank');
    expect(page.opener).toBeNull();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('opens the local page and reports failures to open or copy', async () => {
    vi.useFakeTimers();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<Esp32Setup deviceId="HS-001" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open ESP32 Setup Page' }));
    expect(open).toHaveBeenCalledWith('http://192.168.4.1', '_blank');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not open the setup page.');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy Hardware ID' })); });
    expect(screen.getByRole('button', { name: 'Copy Hardware ID' })).toBeInTheDocument();
    expect(screen.getByText('Copy Failed')).toHaveAttribute('aria-live', 'polite');
    act(() => vi.advanceTimersByTime(1_800));
    expect(screen.getByRole('button', { name: 'Copy Hardware ID' })).toBeInTheDocument();
  });
});
