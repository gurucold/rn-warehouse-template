/**
 * WH-576 slice 4 (Design Part 15.3; contract section 4; case A5b): the screen a phone shows when it was away past the
 * offline limit says "over 7 days" (it said 30), in English and Gujarati, and with unsent work on the phone the "kept"
 * sentence follows it. Title, the kept sentence and the button are unchanged. The real `ConfigErrorScreen` and i18n.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ConfigErrorScreen from '@/components/ConfigErrorScreen';
import { setLanguage } from '@/i18n';

jest.mock('@/hooks/useTheme', () => {
  const { getTokens } = jest.requireActual('@/theme/tokens');
  const current = () => getTokens('orange', 'light');
  return { useTokens: () => current(), useThemedStyles: (factory: (t: unknown) => unknown) => factory(current()) };
});

const METRICS = { frame: { x: 0, y: 0, width: 360, height: 640 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const show = (props: React.ComponentProps<typeof ConfigErrorScreen>) =>
  render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <ConfigErrorScreen onRetry={() => undefined} {...props} />
    </SafeAreaProvider>
  );

const MESSAGE = "This phone hasn't connected to your cold storage for over 7 days. Connect to the internet to sign in again.";
const KEPT = 'Entries not sent yet are kept on this phone.';
const MESSAGE_GU = 'આ ફોન ૭ દિવસથી વધુ સમયથી તમારા કોલ્ડ સ્ટોરેજ સાથે જોડાયો નથી. ફરી લૉગિન કરવા ઇન્ટરનેટ જોડો.';
const KEPT_GU = 'મોકલવાની બાકી એન્ટ્રી આ ફોનમાં સાચવેલી છે.';

afterEach(async () => { await setLanguage('en'); });

describe('away past the offline limit', () => {
  it('A5b: says "over 7 days" under "Connect to continue", and never "30 days"', async () => {
    await show({ offlineTooLong: true });
    expect(screen.getByText('Connect to continue')).toBeOnTheScreen();
    expect(screen.getByText(MESSAGE)).toBeOnTheScreen();
    expect(screen.queryByText(/30 days/)).not.toBeOnTheScreen();
  });

  it('A5b: with unsent work on the phone the "kept" sentence follows it', async () => {
    await show({ offlineTooLong: true, unsentKept: true });
    expect(screen.getByText(`${MESSAGE} ${KEPT}`)).toBeOnTheScreen();
  });

  it('A5b in Gujarati: "૭ દિવસથી", and with unsent work the kept sentence after it', async () => {
    await setLanguage('gu');
    await show({ offlineTooLong: true });
    expect(screen.getByText(MESSAGE_GU)).toBeOnTheScreen();
    expect(screen.queryByText(/૩૦ દિવસ/)).not.toBeOnTheScreen();
    await screen.unmount();
    await show({ offlineTooLong: true, unsentKept: true });
    expect(screen.getByText(`${MESSAGE_GU} ${KEPT_GU}`)).toBeOnTheScreen();
  });
});
