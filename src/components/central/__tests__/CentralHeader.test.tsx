import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { expectTwoLineTitle } from '@/tests/helpers/headerTitleRule';
import { CentralHeader } from '../CentralHeader';

const mockState = { theme: { preference: 'light', brand: 'orange' } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons', MaterialCommunityIcons: 'MaterialCommunityIcons' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }), router: { back: jest.fn() } }));

describe('CentralHeader title (WH-535)', () => {
  it.each([
    ['with Back', () => <CentralHeader title="Choose a facility" onBack={() => undefined} />],
    ['without Back', () => <CentralHeader title="Choose a facility" />],
  ])('allows two lines and takes the width between the sides, %s', async (_name, element) => {
    await render(element());
    expectTwoLineTitle('Choose a facility');
    expect(screen.getByRole('header', { name: 'Choose a facility' })).toBeOnTheScreen();
  });
});
