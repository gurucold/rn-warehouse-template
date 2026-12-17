import fs from 'fs';
import path from 'path';
import React from 'react';
import { Linking } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { setLanguage } from '@/i18n';
import type { FacilityContact } from '@/config/facilityContact';
import { settingsFeatureRows } from '@/config/roles';
import { featureRows, settingsMenu, visibleFeatures } from '@/features/settings/settingsMenu';
import * as contactLinks from '@/utils/contactLinks';
import * as facilityContactStore from '../facilityContactStore';
import {
  FacilityContactBlock,
  needHelpContactLine,
  noCustomerContactSubtitle,
} from '../FacilityContactBlock';
import { ReportNoCustomer } from '@/components/reports/ReportNoCustomer';
import PendingEnrollmentScreen from '../../../../app/pending-enrollment';
import HelpScreen from '../../../../app/help';
import { getEnrollmentStatus, getPendingEnrollmentToken } from '@/config/supabaseConfig';

let mockState: {
  theme: { preference: 'light' | 'dark'; brand: 'orange' | 'sample' };
  auth: { userProfile: { id: string; name: string; role: string; mobile: string } | null };
} = {
  theme: { preference: 'light', brand: 'orange' },
  auth: { userProfile: { id: 'profile-1', name: 'Kiran Shah', role: 'customer', mobile: '9000000001' } },
};

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), push: jest.fn(), replace: jest.fn() },
  useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  usePathname: () => '/',
  useSegments: () => [],
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

let mockServer: {
  origin: string;
  instanceId: string;
  displayName: string;
  companyName: string;
} | null = {
  origin: 'https://north-cold.example.test',
  instanceId: 'instance-north',
  displayName: 'North',
  companyName: 'North Cold Store',
};
jest.mock('@/config/operatorServer', () => ({
  ...jest.requireActual('@/config/operatorServer'),
  getActiveOperatorServer: () => mockServer,
}));
jest.mock('@/config/envConfig', () => ({
  ...jest.requireActual('@/config/envConfig'),
  isCentralLoginConfigured: () => false,
}));
jest.mock('@/config/supabaseConfig', () => ({
  getPendingEnrollmentToken: jest.fn(async () => 'enrollment-token'),
  getEnrollmentStatus: jest.fn(async () => ({ success: true, status: 'pending' })),
  signOutPendingEnrollment: jest.fn(async () => undefined),
}));

const FULL_CONTACT: FacilityContact = { name: 'Rohan Mehta', phone: '+919876543210' };
const PHONE_ONLY: FacilityContact = { name: '', phone: '+919876543210' };
const NAME_ONLY: FacilityContact = { name: 'Rohan Mehta', phone: '' };
const EMPTY_CONTACT: FacilityContact = { name: '', phone: '' };

let ensureSpy: jest.SpiedFunction<typeof facilityContactStore.ensureFacilityContactLoaded>;
let callNumberSpy: jest.SpiedFunction<typeof contactLinks.callNumber>;

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  mockServer = {
    origin: 'https://north-cold.example.test',
    instanceId: 'instance-north',
    displayName: 'North',
    companyName: 'North Cold Store',
  };
  mockState = {
    theme: { preference: 'light', brand: 'orange' },
    auth: { userProfile: { id: 'profile-1', name: 'Kiran Shah', role: 'customer', mobile: '9000000001' } },
  };
  facilityContactStore.clearFacilityContact();
  ensureSpy = jest
    .spyOn(facilityContactStore, 'ensureFacilityContactLoaded')
    .mockResolvedValue(undefined);
  callNumberSpy = jest.spyOn(contactLinks, 'callNumber');
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  jest.mocked(getPendingEnrollmentToken).mockResolvedValue('enrollment-token');
  jest.mocked(getEnrollmentStatus).mockResolvedValue({ success: true, status: 'pending' });
});

afterEach(() => {
  setLanguage('en');
  jest.restoreAllMocks();
});

describe('noCustomerContactSubtitle and needHelpContactLine', () => {
  it('formats all four contact states in English without empty parentheses', () => {
    expect(noCustomerContactSubtitle(FULL_CONTACT, 'North Cold Store')).toBe(
      'No customer is linked to your account. Contact Rohan Mehta (+91 98765 43210) at North Cold Store to link one.',
    );
    expect(noCustomerContactSubtitle(PHONE_ONLY, 'North Cold Store')).toBe(
      'No customer is linked to your account. Contact North Cold Store (+91 98765 43210) to link one.',
    );
    expect(noCustomerContactSubtitle(NAME_ONLY, 'North Cold Store')).toBe(
      'No customer is linked to your account. Ask Rohan Mehta at North Cold Store to link one.',
    );
    expect(noCustomerContactSubtitle(EMPTY_CONTACT, 'North Cold Store')).toBe(
      'No customer is linked to your account. Ask your facility to link one.',
    );

    expect(needHelpContactLine(FULL_CONTACT)).toBe(
      'Need help? Contact Rohan Mehta (+91 98765 43210).',
    );
    expect(needHelpContactLine(PHONE_ONLY)).toBe('Need help? Call +91 98765 43210.');
    expect(needHelpContactLine(NAME_ONLY)).toBe('Need help? Ask Rohan Mehta.');
    expect(needHelpContactLine(EMPTY_CONTACT)).toBeNull();

    for (const line of [
      noCustomerContactSubtitle(FULL_CONTACT, 'North Cold Store'),
      noCustomerContactSubtitle(PHONE_ONLY, 'North Cold Store'),
      noCustomerContactSubtitle(NAME_ONLY, 'North Cold Store'),
      noCustomerContactSubtitle(EMPTY_CONTACT, 'North Cold Store'),
      needHelpContactLine(FULL_CONTACT),
      needHelpContactLine(PHONE_ONLY),
      needHelpContactLine(NAME_ONLY),
    ]) {
      expect(line).not.toContain('()');
    }
  });

  it('formats all four contact states in Gujarati while keeping 0-9 phone digits', () => {
    setLanguage('gu');

    expect(noCustomerContactSubtitle(FULL_CONTACT, 'North Cold Store')).toBe(
      'તમારા ખાતા સાથે કોઈ વેપારી જોડાયેલ નથી. જોડવા માટે North Cold Store ખાતે Rohan Mehta (+91 98765 43210) નો સંપર્ક કરો.',
    );
    expect(noCustomerContactSubtitle(PHONE_ONLY, 'North Cold Store')).toBe(
      'તમારા ખાતા સાથે કોઈ વેપારી જોડાયેલ નથી. જોડવા માટે North Cold Store ખાતે +91 98765 43210 નો સંપર્ક કરો.',
    );
    expect(noCustomerContactSubtitle(NAME_ONLY, 'North Cold Store')).toBe(
      'તમારા ખાતા સાથે કોઈ વેપારી જોડાયેલ નથી. જોડવા માટે North Cold Store ખાતે Rohan Mehta ને કહો.',
    );
    expect(noCustomerContactSubtitle(EMPTY_CONTACT, 'North Cold Store')).toBe(
      'તમારા ખાતા સાથે કોઈ વેપારી જોડાયેલ નથી. તમારા કોલ્ડ સ્ટોરેજને વેપારી જોડવા કહો.',
    );

    expect(needHelpContactLine(FULL_CONTACT)).toBe(
      'મદદ જોઈએ છે? Rohan Mehta (+91 98765 43210) નો સંપર્ક કરો.',
    );
    expect(needHelpContactLine(PHONE_ONLY)).toBe('મદદ જોઈએ છે? +91 98765 43210 પર કૉલ કરો.');
    expect(needHelpContactLine(NAME_ONLY)).toBe('મદદ જોઈએ છે? Rohan Mehta ને પૂછો.');
    expect(needHelpContactLine(EMPTY_CONTACT)).toBeNull();
  });
});

describe('FacilityContactBlock', () => {
  it('renders Call button with spoken label for variant="noCustomer" when phone is present and dials E.164 number', async () => {
    facilityContactStore.setFacilityContactFromConfig(FULL_CONTACT);
    const user = userEvent.setup({ delay: 0 });
    await render(<FacilityContactBlock variant="noCustomer" />);

    const callButton = screen.getByTestId('facility-contact-call');
    expect(callButton).toHaveTextContent('Call Rohan Mehta');
    expect(callButton.props.accessibilityLabel).toContain('Rohan Mehta');
    expect(callButton.props.accessibilityLabel).toContain('+91 98765 43210');

    await user.press(callButton);
    expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
  });

  it('renders phone-only Call facility button for variant="noCustomer"', async () => {
    facilityContactStore.setFacilityContactFromConfig(PHONE_ONLY);
    const user = userEvent.setup({ delay: 0 });
    await render(<FacilityContactBlock variant="noCustomer" />);

    const callButton = screen.getByTestId('facility-contact-call');
    expect(callButton).toHaveTextContent('Call facility');
    expect(callButton.props.accessibilityLabel).toContain('+91 98765 43210');

    await user.press(callButton);
    expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
  });

  it('renders nothing for variant="noCustomer" when phone is empty (name only)', async () => {
    facilityContactStore.setFacilityContactFromConfig(NAME_ONLY);
    await render(<FacilityContactBlock variant="noCustomer" />);
    expect(screen.queryByTestId('facility-contact-call')).not.toBeOnTheScreen();
  });

  it('renders nothing for variant="noCustomer" when contact is empty', async () => {
    await render(<FacilityContactBlock variant="noCustomer" />);
    expect(screen.queryByTestId('facility-contact-call')).not.toBeOnTheScreen();
  });

  it('renders variant="pending" from explicit contact prop without calling ensureFacilityContactLoaded', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(<FacilityContactBlock variant="pending" contact={FULL_CONTACT} />);

    expect(ensureSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('facility-contact-pending')).toBeOnTheScreen();
    expect(screen.getByText('Need help? Contact Rohan Mehta (+91 98765 43210).')).toBeOnTheScreen();

    await user.press(screen.getByTestId('facility-contact-call'));
    expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
  });

  it('hides Call button for name-only pending contact and returns null for empty pending contact', async () => {
    await render(<FacilityContactBlock variant="pending" contact={NAME_ONLY} />);
    expect(ensureSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('facility-contact-pending')).toBeOnTheScreen();
    expect(screen.getByText('Need help? Ask Rohan Mehta.')).toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-call')).not.toBeOnTheScreen();

    await render(<FacilityContactBlock variant="pending" contact={EMPTY_CONTACT} />);
    expect(screen.queryByTestId('facility-contact-pending')).not.toBeOnTheScreen();
  });

  it('renders variant="help" with name and tappable phone row', async () => {
    facilityContactStore.setFacilityContactFromConfig(FULL_CONTACT);
    const user = userEvent.setup({ delay: 0 });
    await render(<FacilityContactBlock variant="help" />);

    expect(screen.getByTestId('facility-contact-help')).toBeOnTheScreen();
    expect(screen.getByText('Rohan Mehta')).toBeOnTheScreen();
    const phoneRow = screen.getByTestId('facility-contact-call');
    expect(phoneRow).toHaveTextContent('+91 98765 43210');

    await user.press(phoneRow);
    expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
  });

  it('renders nothing for variant="help" when contact is empty', async () => {
    await render(<FacilityContactBlock variant="help" />);
    expect(screen.queryByTestId('facility-contact-help')).not.toBeOnTheScreen();
  });
});

describe('ReportNoCustomer integration', () => {
  it('renders formatted contact subtitle and Call button when loaded', async () => {
    facilityContactStore.setFacilityContactFromConfig(FULL_CONTACT);
    const user = userEvent.setup({ delay: 0 });
    await render(<ReportNoCustomer title="Stock summary" />);

    expect(
      screen.getByText(
        'No customer is linked to your account. Contact Rohan Mehta (+91 98765 43210) at North Cold Store to link one.',
      ),
    ).toBeOnTheScreen();
    const callButton = screen.getByTestId('facility-contact-call');
    await user.press(callButton);
    expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
  });

  it('falls back cleanly to default noCustomer text when contact is cleared', async () => {
    await render(<ReportNoCustomer title="Stock summary" />);
    expect(
      screen.getByText('No customer is linked to your account. Ask your facility to link one.'),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-call')).not.toBeOnTheScreen();
  });
});

describe('app/pending-enrollment integration', () => {
  it.each(['pending', 'rejected', 'disabled'] as const)(
    'shows Need help and Call button when %s status returns a contact',
    async (status) => {
      jest.mocked(getEnrollmentStatus).mockResolvedValueOnce({
        success: true,
        status,
        contact: FULL_CONTACT,
      });
      const user = userEvent.setup({ delay: 0 });
      await render(<PendingEnrollmentScreen />);

      expect(await screen.findByTestId('facility-contact-pending')).toBeOnTheScreen();
      expect(screen.getByText('Need help? Contact Rohan Mehta (+91 98765 43210).')).toBeOnTheScreen();

      await user.press(screen.getByTestId('facility-contact-call'));
      expect(callNumberSpy).toHaveBeenCalledWith('+919876543210');
    },
  );

  it('hides contact block when status is approved or contact is absent', async () => {
    jest.mocked(getEnrollmentStatus).mockResolvedValueOnce({
      success: true,
      status: 'approved',
      contact: FULL_CONTACT,
    });
    await render(<PendingEnrollmentScreen />);
    expect(await screen.findByText('Access approved')).toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-pending')).not.toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-call')).not.toBeOnTheScreen();

    jest.mocked(getEnrollmentStatus).mockResolvedValueOnce({
      success: true,
      status: 'pending',
    });
    await render(<PendingEnrollmentScreen />);
    expect(await screen.findByText('Waiting for approval')).toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-pending')).not.toBeOnTheScreen();
  });
});

describe('app/help integration', () => {
  it.each(['customer', 'staff', 'supervisor'] as const)(
    'replaces noContact with admin contact for %s when loaded',
    async (role) => {
      mockState = {
        ...mockState,
        auth: { userProfile: { id: 'profile-1', name: 'Kiran Shah', role, mobile: '9000000001' } },
      };
      facilityContactStore.setFacilityContactFromConfig(FULL_CONTACT);
      await render(<HelpScreen />);

      expect(screen.getByTestId('facility-contact-help')).toBeOnTheScreen();
      expect(screen.getByText('Rohan Mehta')).toBeOnTheScreen();
      expect(screen.getByText('+91 98765 43210')).toBeOnTheScreen();
      expect(
        screen.queryByText(
          "The app has no support contact details of its own. Your facility's office can tell you who to ask.",
        ),
      ).not.toBeOnTheScreen();
    },
  );

  it.each(['customer', 'staff', 'supervisor'] as const)(
    'keeps noContact for %s when contact is absent',
    async (role) => {
      mockState = {
        ...mockState,
        auth: { userProfile: { id: 'profile-1', name: 'Kiran Shah', role, mobile: '9000000001' } },
      };
      await render(<HelpScreen />);

      expect(screen.queryByTestId('facility-contact-help')).not.toBeOnTheScreen();
      expect(
        screen.getByText(
          "The app has no support contact details of its own. Your facility's office can tell you who to ask.",
        ),
      ).toBeOnTheScreen();
    },
  );

  it('keeps askAdminSelf unchanged for admin even when contact is loaded', async () => {
    mockState = {
      ...mockState,
      auth: { userProfile: { id: 'profile-1', name: 'Rohan Mehta', role: 'admin', mobile: '9876543210' } },
    };
    facilityContactStore.setFacilityContactFromConfig(FULL_CONTACT);
    await render(<HelpScreen />);

    expect(
      screen.getByText(
        "You are this facility's administrator. For problems with the app, share the details below with whoever set up your server.",
      ),
    ).toBeOnTheScreen();
    expect(screen.queryByTestId('facility-contact-help')).not.toBeOnTheScreen();
  });
});

describe('WH-595 clean removal guard', () => {
  it('has no facilityContact feature in roles or settingsMenu and no app/facility-contact.tsx screen', () => {
    const adminFeatures = settingsFeatureRows('admin');
    const menuEntries = settingsMenu(visibleFeatures('admin'));
    const allFeatureKeys = Object.keys(featureRows());
    const allRoutes = Object.values(featureRows()).map((row) => row.route);

    expect(adminFeatures as string[]).not.toContain('facilityContact');
    expect(allFeatureKeys).not.toContain('facilityContact');
    expect(allRoutes).not.toContain('/facility-contact');
    for (const entry of menuEntries) {
      if (entry.kind === 'feature') {
        expect(entry.feature as string).not.toBe('facilityContact');
      } else {
        expect(entry.features as string[]).not.toContain('facilityContact');
      }
    }

    const removedScreen = path.resolve(__dirname, '../../../../app/facility-contact.tsx');
    expect(fs.existsSync(removedScreen)).toBe(false);
  });
});
