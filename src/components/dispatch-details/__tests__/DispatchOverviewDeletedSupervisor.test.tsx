/**
 * WH-493: the Overview tab of a dispatch and of a GRN names a deleted supervisor "Deleted user", with no number and no
 * Call button, by the server's `is_deleted` flag as well as by a DEL mobile. A customer account is sent no mobile and no
 * role (API_CONTRACT, WH-493), so for it the flag is the only sign.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { DispatchOverviewTab } from '../DispatchOverviewTab';
import { GRNOverviewTab } from '@/components/grn-details/GRNOverviewTab';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));

afterEach(() => setLanguage('en'));

const customer = { name: 'Fictional Traders', mobile: '9000000101' };
const liveSupervisor = { name: 'Fictional Supervisor', mobile: '9000000102' };
// What a customer account is sent: the keys id, name, display_name and is_deleted only; no mobile, no role.
const customerView = { id: 'sup-1', name: 'Deleted User', display_name: 'Deleted User', is_deleted: true };
// A staff view of a supervisor deleted: the server's flag with a number that still looks live.
const flaggedWithNumber = { id: 'sup-1', name: 'Old Name', display_name: 'Old Name', mobile: '9000000103', role: 'supervisor' as const, is_deleted: true };

describe('Dispatch Overview: a deleted supervisor', () => {
  it('shows Deleted user and no Call button, for a DEL mobile (older server)', async () => {
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" customer_details={customer} supervisor_details={{ name: 'Old Name', mobile: 'DEL0123456789ab' }} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Old Name')).not.toBeOnTheScreen();
    expect(screen.queryByText(/DEL0123456789ab/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call Deleted user/ })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Call / })).toHaveLength(1); // the customer's only
    expect(screen.getByRole('button', { name: /^Call Fictional Traders/ })).toBeOnTheScreen();
  });

  it('shows Deleted user and no Call button, by the flag alone with a live-looking number', async () => {
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" customer_details={customer} supervisor_details={flaggedWithNumber} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Old Name')).not.toBeOnTheScreen();
    expect(screen.queryByText(/9000000103/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call Old Name/ })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Call / })).toHaveLength(1);
  });

  it('says it in Gujarati', async () => {
    setLanguage('gu');
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" supervisor_details={flaggedWithNumber} />);

    expect(screen.getByText('ડિલીટ થયેલ યુઝર')).toBeOnTheScreen();
    expect(screen.queryByText('Old Name')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^(Call|કૉલ)/ })).not.toBeOnTheScreen();
  });

  it('keeps a live supervisor\'s name and Call button (flag false)', async () => {
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" supervisor_details={{ ...liveSupervisor, is_deleted: false }} />);

    expect(screen.getByText('Fictional Supervisor')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted user')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Call Fictional Supervisor/ })).toBeOnTheScreen();
  });

  it('keeps a live supervisor\'s name and Call button (flag absent, older server)', async () => {
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" supervisor_details={liveSupervisor} />);

    expect(screen.getByText('Fictional Supervisor')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Call Fictional Supervisor/ })).toBeOnTheScreen();
  });
});

describe('the customer view (no mobile, no role, is_deleted true)', () => {
  it('Dispatch Overview shows Deleted user and no Call button', async () => {
    await render(<DispatchOverviewTab dispatch_id="d1" disp_no="D0301" supervisor_details={customerView} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted User')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call / })).not.toBeOnTheScreen();
  });

  it('GRN Overview shows Deleted user and no Call button', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" supervisor_details={customerView} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted User')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call / })).not.toBeOnTheScreen();
  });

  it('GRN Overview says it in Gujarati', async () => {
    setLanguage('gu');
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" supervisor_details={customerView} />);

    expect(screen.getByText('ડિલીટ થયેલ યુઝર')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^(Call|કૉલ)/ })).not.toBeOnTheScreen();
  });
});

describe('GRN Overview: the flag alone', () => {
  it('shows Deleted user and no Call button when the flag is true with a live-looking number', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customer} supervisor_details={flaggedWithNumber} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Old Name')).not.toBeOnTheScreen();
    expect(screen.queryByText(/9000000103/)).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Call / })).toHaveLength(1);
  });
});
