import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authService } from '../../services/authService';
import SignUpPage from './SignUpPage';

function LocationProbe() {
  const location = useLocation();
  const state = location.state as { email?: string } | null;
  return <output data-testid="current-location">{`${location.pathname}:${state?.email ?? ''}`}</output>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText('First name'), { target: { value: 'Test' } });
  fireEvent.change(screen.getByLabelText('Last name'), { target: { value: 'User' } });
  fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'test@example.test' } });
  fireEvent.change(screen.getByLabelText('Subscribed hatchery'), { target: { value: 'camiguin-sagay' } });
  fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'PH' } });
  fireEvent.change(screen.getByLabelText('Province / region'), { target: { value: '1001800000' } });
  fireEvent.change(screen.getByLabelText('City / municipality / district'), { target: { value: '1001805000' } });
  fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: '1001805001' } });
  fireEvent.change(screen.getByLabelText('Street address'), { target: { value: 'Test address' } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'TestPass123' } });
  fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'TestPass123' } });
  fireEvent.click(screen.getByLabelText('I have read and agree to the Terms and Conditions'));
}

describe('signup phone fields', () => {
  it('clears dependent address selections', () => {
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    expect(screen.getByLabelText('Requested role')).toHaveValue('operator');
    const requestedRole = screen.getByLabelText('Requested role');
    expect(requestedRole.querySelector('option[value="admin"]')).not.toBeNull();
    expect(requestedRole.querySelector('option[value="manager"]')).not.toBeNull();
    expect(requestedRole.querySelector('option[value="operator"]')).not.toBeNull();
    expect(screen.queryByText('To be removed')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Position')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Subscribed hatchery').querySelector('option[value="camiguin-benoni"]')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Country'), { target: { value: 'PH' } });
    fireEvent.change(screen.getByLabelText('Province / region'), { target: { value: '1001800000' } });
    fireEvent.change(screen.getByLabelText('City / municipality / district'), { target: { value: '1001805000' } });
    fireEvent.change(screen.getByLabelText('Barangay'), { target: { value: '1001805001' } });
    fireEvent.change(screen.getByLabelText('Province / region'), { target: { value: '1300000000' } });
    expect(screen.getByLabelText('City / municipality / district')).toHaveValue('');
    expect(screen.getByLabelText('Barangay')).toHaveValue('');
    expect(screen.getByLabelText('Barangay')).toBeDisabled();
  });
  it('submits the selected country code as an international number', async () => {
    const signUp = vi.spyOn(authService, 'signUp').mockResolvedValue({
      status: 'verify-email',
      redirectPath: '/verify-email',
      email: 'test@example.test',
    });
    render(
      <MemoryRouter initialEntries={['/signup']}>
        <Routes>
          <Route path="/signup" element={<SignUpPage />} />
          <Route path="/verify-email" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number country code'), { target: { value: 'GB' } });
    expect(screen.getByLabelText('Contact number country code').parentElement).toHaveTextContent('+44');
    expect(screen.getByLabelText('Contact number country code').parentElement?.querySelector('img')).toHaveAttribute('src', expect.stringContaining('data:image/svg+xml,'));
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '020 7946 0018' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    await waitFor(() => expect(signUp).toHaveBeenCalledWith(expect.objectContaining({
      phone: '+442079460018', requestedRole: 'operator',
    })));
    expect(await screen.findByTestId('current-location')).toHaveTextContent('/verify-email:test@example.test');
  }, 15000);

  it.each([
    ['User already registered', 'This email is already registered. Sign in, or use a different email.'],
    ['User has already been registered', 'This email is already registered. Sign in, or use a different email.'],
    ['Email rate limit exceeded', 'Too many attempts. Please wait a few minutes and try again.'],
    ['You can only request this after 60 seconds', 'Too many attempts. Please wait a few minutes and try again.'],
    ['Database error saving new user', "We couldn't create the account right now. Please try again later."],
    ['Complete all required fields with valid contact details.', 'Complete all required fields with valid contact details.'],
    ['Unexpected server error', 'Unexpected server error'],
  ])('shows signup failure %s and retains input for retry', async (original, message) => {
    const signUp = vi.spyOn(authService, 'signUp').mockRejectedValue(new Error(original));
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '09175550100' } });
    const button = screen.getByRole('button', { name: 'Sign up' });
    fireEvent.click(button);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent(original);
    expect(button).toBeEnabled();
    expect(screen.getByLabelText('First name')).toHaveValue('Test');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('TestPass123');
    fireEvent.click(button);
    await waitFor(() => expect(signUp).toHaveBeenCalledTimes(2));
  }, 15000);

  it('prevents submission of invalid national numbers', async () => {
    const signUp = vi.spyOn(authService, 'signUp');
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(await screen.findByText('Enter a valid contact number for the selected country.')).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  }, 15000);

  it('submits a pasted international number with an eight-character password', async () => {
    const signUp = vi.spyOn(authService, 'signUp').mockResolvedValue({
      status: 'verify-email', redirectPath: '/verify-email', email: 'test@example.test',
    });
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '+63 917 555 0100' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: '12345678' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    await waitFor(() => expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ phone: '+639175550100', password: '12345678' })));
  }, 15000);

  it('rejects a seven-character password even when the phone is valid', () => {
    const signUp = vi.spyOn(authService, 'signUp');
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '09175550100' } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: '1234567' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: '1234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('renders the terms dialog outside the scrollable auth card', () => {
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Terms and Conditions' }));
    expect(document.body.querySelector('.terms-modal')).toBeInTheDocument();
    expect(screen.getByText(/Your registration details are submitted to HydroSense/)).toBeInTheDocument();
    expect(screen.queryByText(/demonstration application/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(document.body.querySelector('.terms-modal')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeDisabled();
  });

  it('requires explicit agreement and disables signup again when agreement is withdrawn', () => {
    const signUp = vi.spyOn(authService, 'signUp');
    render(<MemoryRouter><SignUpPage /></MemoryRouter>);
    fillRequiredFields();
    fireEvent.change(screen.getByLabelText('Contact number', { exact: true }), { target: { value: '0917 555 0100' } });
    const agreement = screen.getByRole('checkbox', { name: 'I have read and agree to the Terms and Conditions' });
    const submit = screen.getByRole('button', { name: 'Sign up' });
    expect(submit).toBeEnabled();
    fireEvent.click(agreement);
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest('form')!);
    expect(signUp).not.toHaveBeenCalled();
    expect(screen.getByText('You must accept the Terms and Conditions.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Terms and Conditions' }));
    fireEvent.click(screen.getByRole('button', { name: 'I agree' }));
    expect(agreement).toBeChecked();
    expect(submit).toBeEnabled();
  });
});
