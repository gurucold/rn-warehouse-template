/**
 * Tests for ErrorBoundary recovery actions, accessibility, translations, and fallback handling.
 */
import React from 'react';
import { Text } from 'react-native';
import { render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { setLanguage } from '@/i18n';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('react-native-safe-area-context', () => {
  const ReactActual = require('react');
  return {
    SafeAreaView: ({ children, ...props }: Record<string, unknown>) =>
      ReactActual.createElement('SafeAreaView', props, children),
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
jest.mock('expo-router', () => ({
  router: {
    canDismiss: jest.fn(),
    dismissAll: jest.fn(),
    replace: jest.fn(),
  },
}));
jest.mock('@/config/sentryConfig', () => ({
  captureException: jest.fn(),
}));

function Crash(): React.ReactElement {
  throw new Error('Fictional screen crash');
}

function MaybeCrash({ shouldThrow }: { shouldThrow: { current: boolean } }): React.ReactElement {
  if (shouldThrow.current) {
    throw new Error('Fictional recoverable crash');
  }
  return <Text>Recovered screen</Text>;
}

describe('ErrorBoundary', () => {
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    consoleWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    setLanguage('en');
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });

  it('renders Try again and Go to Orders buttons in English with matching accessibility labels and no secondary hint', async () => {
    await render(
      <ErrorBoundary>
        <Crash />
      </ErrorBoundary>
    );

    const tryAgainButton = screen.getByRole('button', { name: 'Try again' });
    const goToOrdersButton = screen.getByRole('button', { name: 'Go to Orders' });

    expect(tryAgainButton).toBeOnTheScreen();
    expect(tryAgainButton).toHaveTextContent('Try again');
    expect(tryAgainButton.props.accessibilityLabel).toBe('Try again');
    expect(tryAgainButton.props.accessibilityHint).toBe('Reloads the screen');

    expect(goToOrdersButton).toBeOnTheScreen();
    expect(goToOrdersButton).toHaveTextContent('Go to Orders');
    expect(goToOrdersButton.props.accessibilityLabel).toBe('Go to Orders');
    expect(goToOrdersButton.props.accessibilityHint).toBeUndefined();
  });

  it('renders Try again and Go to Orders buttons in Gujarati with matching accessibility labels and no secondary hint', async () => {
    setLanguage('gu');

    await render(
      <ErrorBoundary>
        <Crash />
      </ErrorBoundary>
    );

    const tryAgainButton = screen.getByRole('button', { name: 'ફરી પ્રયાસ કરો' });
    const goToOrdersButton = screen.getByRole('button', { name: 'ઑર્ડરની યાદી પર જાઓ' });

    expect(tryAgainButton).toBeOnTheScreen();
    expect(tryAgainButton).toHaveTextContent('ફરી પ્રયાસ કરો');
    expect(tryAgainButton.props.accessibilityLabel).toBe('ફરી પ્રયાસ કરો');

    expect(goToOrdersButton).toBeOnTheScreen();
    expect(goToOrdersButton).toHaveTextContent('ઑર્ડરની યાદી પર જાઓ');
    expect(goToOrdersButton.props.accessibilityLabel).toBe('ઑર્ડરની યાદી પર જાઓ');
    expect(goToOrdersButton.props.accessibilityHint).toBeUndefined();
  });

  it('clears error state, dismisses modals, and replaces route with /(tabs) when router.canDismiss() is true', async () => {
    const canDismissMock = router.canDismiss as jest.Mock;
    const dismissAllMock = router.dismissAll as jest.Mock;
    const replaceMock = router.replace as jest.Mock;
    canDismissMock.mockReturnValue(true);

    const shouldThrow = { current: true };
    await render(
      <ErrorBoundary>
        <MaybeCrash shouldThrow={shouldThrow} />
      </ErrorBoundary>
    );

    expect(screen.getByText('Something went wrong')).toBeOnTheScreen();
    expect(screen.queryByText('Recovered screen')).not.toBeOnTheScreen();

    shouldThrow.current = false;
    await userEvent.press(screen.getByRole('button', { name: 'Go to Orders' }));

    expect(screen.getByText('Recovered screen')).toBeOnTheScreen();
    expect(screen.queryByText('Something went wrong')).not.toBeOnTheScreen();
    expect(canDismissMock).toHaveBeenCalledTimes(1);
    expect(dismissAllMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith('/(tabs)');
    expect(dismissAllMock.mock.invocationCallOrder[0]).toBeLessThan(replaceMock.mock.invocationCallOrder[0]);
  });

  it('skips dismissAll and still replaces route with /(tabs) when router.canDismiss() is false', async () => {
    const canDismissMock = router.canDismiss as jest.Mock;
    const dismissAllMock = router.dismissAll as jest.Mock;
    const replaceMock = router.replace as jest.Mock;
    canDismissMock.mockReturnValue(false);

    const shouldThrow = { current: true };
    await render(
      <ErrorBoundary>
        <MaybeCrash shouldThrow={shouldThrow} />
      </ErrorBoundary>
    );

    shouldThrow.current = false;
    await userEvent.press(screen.getByRole('button', { name: 'Go to Orders' }));

    expect(screen.getByText('Recovered screen')).toBeOnTheScreen();
    expect(screen.queryByText('Something went wrong')).not.toBeOnTheScreen();
    expect(canDismissMock).toHaveBeenCalledTimes(1);
    expect(dismissAllMock).not.toHaveBeenCalled();
    expect(replaceMock).toHaveBeenCalledTimes(1);
    expect(replaceMock).toHaveBeenCalledWith('/(tabs)');
  });

  it('catches navigation errors when router.replace throws and still clears the error state', async () => {
    const canDismissMock = router.canDismiss as jest.Mock;
    const replaceMock = router.replace as jest.Mock;
    canDismissMock.mockReturnValue(false);
    replaceMock.mockImplementation(() => {
      throw new Error('Navigation unavailable');
    });

    const shouldThrow = { current: true };
    await render(
      <ErrorBoundary>
        <MaybeCrash shouldThrow={shouldThrow} />
      </ErrorBoundary>
    );

    shouldThrow.current = false;
    await userEvent.press(screen.getByRole('button', { name: 'Go to Orders' }));

    expect(screen.getByText('Recovered screen')).toBeOnTheScreen();
    expect(screen.queryByText('Something went wrong')).not.toBeOnTheScreen();
    expect(replaceMock).toHaveBeenCalledWith('/(tabs)');
    expect(consoleWarnSpy).toHaveBeenCalled();
    expect(consoleWarnSpy.mock.calls.flat().join(' ')).toContain('Failed to reset navigation to Orders:');
  });

  it('renders custom fallback prop instead of default error actions when provided', async () => {
    await render(
      <ErrorBoundary fallback={<Text>Custom fallback UI</Text>}>
        <Crash />
      </ErrorBoundary>
    );

    expect(screen.getByText('Custom fallback UI')).toBeOnTheScreen();
    expect(screen.queryByText('Something went wrong')).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Go to Orders' })).not.toBeOnTheScreen();
  });
});
