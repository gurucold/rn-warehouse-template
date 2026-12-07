/** WH-510: RateStrip renders icon, message, and actions inside one tinted bordered box with proper accessibility. */
import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, userEvent, within } from '@testing-library/react-native';
import { RateStrip, type RateStripProps } from '../components/RateStrip';
import { getTokens, touchTarget } from '@/theme/tokens';

let mockState = { theme: { preference: 'light' as const, brand: 'orange' as const } };
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector(mockState),
}));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');

const hidden = { includeHiddenElements: true } as const;
const tokens = getTokens('orange', 'light');

const TONES: Array<{
  variant: RateStripProps['variant'];
  statusKey: 'informative' | 'critical' | 'negative';
  iconName: string;
  a11yLabel: (msg: string) => string;
  a11yRole: string | undefined;
  liveRegion: 'polite' | 'none';
}> = [
  {
    variant: 'info',
    statusKey: 'informative',
    iconName: 'information',
    a11yLabel: (msg) => msg,
    a11yRole: undefined,
    liveRegion: 'polite',
  },
  {
    variant: 'warning',
    statusKey: 'critical',
    iconName: 'alert',
    a11yLabel: (msg) => `Warning: ${msg}`,
    a11yRole: undefined,
    liveRegion: 'none',
  },
  {
    variant: 'critical',
    statusKey: 'negative',
    iconName: 'alert-circle',
    a11yLabel: (msg) => `Error: ${msg}`,
    a11yRole: 'alert',
    liveRegion: 'polite',
  },
];

beforeEach(() => {
  jest.clearAllMocks();
});

describe('RateStrip', () => {
  it.each(TONES)(
    'renders $variant tone icon, message, and actions inside a single tinted bordered box',
    async ({ variant, statusKey, iconName }) => {
      const user = userEvent.setup({ delay: 0 });
      const onAction = jest.fn();
      const message = `Sample ${variant} message`;

      await render(
        <RateStrip
          testID="rate-strip"
          variant={variant}
          message={message}
          actions={[{ label: 'Take action', onPress: onAction, testID: 'strip-action' }]}
        />
      );

      const box = screen.getByTestId('rate-strip');
      const boxStyle = StyleSheet.flatten(box.props.style);
      const expectedStatus = tokens.status[statusKey];
      expect(boxStyle).toMatchObject({
        borderWidth: 1,
        backgroundColor: expectedStatus.background,
        borderColor: expectedStatus.border,
      });

      // Message and action button are both inside the same outer bordered container.
      const textNode = within(box).getByText(message);
      expect(textNode).toBeOnTheScreen();
      expect(StyleSheet.flatten(textNode.props.style)).toMatchObject({ color: expectedStatus.text });

      const button = within(box).getByRole('button', { name: 'Take action' });
      expect(button).toBeOnTheScreen();
      expect(StyleSheet.flatten(button.props.style).minHeight).toBe(touchTarget);

      // Decorative icon is inside the same box and hidden from screen readers.
      const icons = box.queryAll((node) => (node.type as unknown) === 'Icon');
      expect(icons).toHaveLength(1);
      expect(icons[0].props.name).toBe(iconName);
      expect(icons[0].props.color).toBe(expectedStatus.text);
      expect(icons[0].props.accessibilityElementsHidden).toBe(true);
      expect(icons[0].props.importantForAccessibility).toBe('no-hide-descendants');

      await user.press(button);
      expect(onAction).toHaveBeenCalledTimes(1);
    }
  );

  it.each(TONES)(
    'sets accessible=true with label on $variant box when no actions are provided and keeps icon hidden',
    async ({ variant, a11yLabel, a11yRole, liveRegion }) => {
      const message = `No-action ${variant} message`;
      await render(<RateStrip testID="rate-strip" variant={variant} message={message} />);

      const box = screen.getByTestId('rate-strip');
      expect(box.props.accessible).toBe(true);
      expect(box.props.accessibilityLabel).toBe(a11yLabel(message));
      expect(box.props.accessibilityRole).toBe(a11yRole);
      expect(box.props.accessibilityLiveRegion).toBe(liveRegion);

      const icons = box.queryAll((node) => (node.type as unknown) === 'Icon');
      expect(icons).toHaveLength(1);
      expect(icons[0].props.accessibilityElementsHidden).toBe(true);
      expect(icons[0].props.importantForAccessibility).toBe('no-hide-descendants');
      expect(screen.queryAllByRole('button', hidden)).toHaveLength(0);
    }
  );

  it('sets accessible=false on the outer box when actions are provided so buttons stay focusable', async () => {
    const onFirst = jest.fn();
    const onSecond = jest.fn();
    await render(
      <RateStrip
        testID="rate-strip"
        variant="warning"
        message="2 items have no rate."
        actions={[
          { label: 'Show them', onPress: onFirst },
          { label: 'Dismiss', onPress: onSecond, negative: true, disabled: true, a11yLabel: 'Dismiss warning', a11yHint: 'Unavailable offline' },
        ]}
      />
    );

    const box = screen.getByTestId('rate-strip');
    expect(box.props.accessible).toBe(false);
    expect(box.props.accessibilityLabel).toBeUndefined();

    // Action buttons remain individually focusable by screen readers (found without includeHiddenElements).
    const first = screen.getByRole('button', { name: 'Show them' });
    const second = screen.getByRole('button', { name: 'Dismiss warning' });
    expect(first).toBeEnabled();
    expect(second).toBeDisabled();
    expect(second.props.accessibilityHint).toBe('Unavailable offline');
    expect(StyleSheet.flatten(within(second).getByText('Dismiss').props.style)).toMatchObject({
      color: tokens.status.negative.text,
    });
  });

  it('treats an empty actions array as having no actions', async () => {
    await render(<RateStrip testID="rate-strip" variant="info" message="Empty actions" actions={[]} />);
    const box = screen.getByTestId('rate-strip');
    expect(box.props.accessible).toBe(true);
    expect(box.props.accessibilityLabel).toBe('Empty actions');
  });
});
