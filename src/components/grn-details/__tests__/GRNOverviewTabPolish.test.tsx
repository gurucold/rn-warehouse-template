/**
 * WH-489: the GRN Overview tab names a deleted supervisor "Deleted user" with no number and no Call button, and its
 * second section carries the dispatch page's heading, "Additional information", only while it has a row to show.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { GRNOverviewTab } from '../GRNOverviewTab';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
// The rates card reads the server; this test is about the participants and the heading.
jest.mock('@/features/grn/rates/GrnItemRates', () => ({ GrnItemRates: () => null }));

afterEach(() => setLanguage('en'));

const customer = { name: 'Fictional Traders', mobile: '9000000101' };

describe('GRN Overview participants', () => {
  it('names a deleted supervisor "Deleted user", with no DEL code, no number and no Call button', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customer} supervisor_details={{ name: 'Old Name', mobile: 'DEL0123456789ab' }} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Old Name')).not.toBeOnTheScreen();
    expect(screen.queryByText(/DEL0123456789ab/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call Deleted user/ })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call Old Name/ })).not.toBeOnTheScreen();
    // The customer keeps theirs.
    expect(screen.getByRole('button', { name: /^Call Fictional Traders/ })).toBeOnTheScreen();
  });

  it('says it in Gujarati', async () => {
    setLanguage('gu');
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" supervisor_details={{ name: 'Old Name', mobile: 'DEL0123456789ab' }} />);
    expect(screen.getByText('ડિલીટ થયેલ યુઝર')).toBeOnTheScreen();
  });

  // What Temp1's get_grn_details sent for GRN Z0619: the server's own name and a DEL code of 11 characters.
  const serverDeleted = { id: 'sup-1', name: 'Deleted User', display_name: 'Deleted User', mobile: 'DEL5546e23990d', role: 'supervisor' };

  it('treats the server\'s deleted-supervisor answer (DEL and 11 characters) as deleted: no number, no DEL code, no Call button', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="Z0619" customer_details={customer} supervisor_details={serverDeleted} />);

    expect(screen.getByText('Deleted user')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted User')).not.toBeOnTheScreen();
    expect(screen.queryByText(/DEL5546e23990d/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Call Deleted/ })).not.toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: /^Call / })).toHaveLength(1); // the customer's only
  });

  it('says the server\'s deleted-supervisor answer in Gujarati, with no DEL code and no Call button', async () => {
    setLanguage('gu');
    await render(<GRNOverviewTab grn_id="g1" gr_no="Z0619" supervisor_details={serverDeleted} />);

    expect(screen.getByText('ડિલીટ થયેલ યુઝર')).toBeOnTheScreen();
    expect(screen.queryByText(/DEL5546e23990d/)).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^(Call|કૉલ)/ })).not.toBeOnTheScreen();
  });

  it('keeps a live supervisor\'s name and Call button', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" supervisor_details={{ name: 'Fictional Supervisor', mobile: '9000000102' }} />);
    expect(screen.getByText('Fictional Supervisor')).toBeOnTheScreen();
    expect(screen.queryByText('Deleted user')).not.toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Call Fictional Supervisor/ })).toBeOnTheScreen();
  });
});

describe('GRN Overview "Additional information"', () => {
  it('heads the vehicle and billing card with the dispatch page\'s heading', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customer} registration="GJ01AB1234" pricing_mode="monthly" />);
    expect(screen.getByRole('header', { name: 'Additional information' })).toBeOnTheScreen();
    expect(screen.getByText('GJ01AB1234')).toBeOnTheScreen();
  });

  it('has no heading when there is no vehicle and no billing to show', async () => {
    await render(<GRNOverviewTab grn_id="g1" gr_no="A0301" customer_details={customer} />);
    expect(screen.queryByText('Additional information')).not.toBeOnTheScreen();
  });
});
