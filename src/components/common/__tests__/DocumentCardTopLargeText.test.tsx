/**
 * WH-471, WH-472 (WH-476): the top of the document details pages at large text. A render test cannot lay
 * text out (and the font scale cannot be set in it), so it checks what lets the text grow: the title may take two lines, the tab has no fixed height, and
 * Back and Edit grow with the word's measured width instead of cutting it. The real component runs.
 */
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DocumentCardTop } from '@/components/common/DocumentCardTop';
import { touchTarget } from '@/theme/tokens';

jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));

const LONG_TITLE = 'Dispatch D1234567 · 05/12/26';
const LONG_CUSTOMER = 'Fictional Wholesale Traders And Commission Agents Private Limited';

const top = async (label = 'Edit') =>
  render(
    <DocumentCardTop
      kind="dispatch"
      titleLine={LONG_TITLE}
      subtitle={LONG_CUSTOMER}
      headingLabel={`${LONG_TITLE}, ${LONG_CUSTOMER}`}
      endAction={{ label, onPress: jest.fn() }}
      summary={null}
    />
  );



describe('the document top at large text', () => {
  it('lets the title take two lines and keeps the whole title and customer in the text', async () => {
    await top();
    const title = screen.getByText(/^Dispatch.*D1234567/);
    expect(title.props.numberOfLines).toBe(2);
    expect(title).toHaveTextContent(/D1234567.*05\/12\/26/);
    expect(screen.getByText(LONG_CUSTOMER)).toBeOnTheScreen();
  });

  it('gives the title tab no fixed height, so it grows with the text', async () => {
    await top();
    const tab = screen.getByRole('header');
    const style = StyleSheet.flatten(tab.props.style) ?? {};
    expect(style.height).toBeUndefined();
    expect(style.maxHeight).toBeUndefined();
    expect(style.overflow).toBeUndefined();
  });

  it('grows Back and Edit with the Edit word when large text makes it wider than the touch target', async () => {
    await top('Edit');
    const edit = screen.getByRole('button', { name: 'Edit' });
    expect(StyleSheet.flatten(edit.props.style)?.width).toBe(touchTarget);

    // The unseen copy of the word reports a width wider than the touch target (large text).
    const probe = screen.getAllByText('Edit', { includeHiddenElements: true }).find((node) => node.props.numberOfLines === 1 && node.props.onLayout)!;
    await fireEvent(probe, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 90, height: 40 } } });

    const widened = StyleSheet.flatten(screen.getByRole('button', { name: 'Edit' }).props.style);
    expect(widened?.width).toBe(98);
    expect(widened?.minWidth).toBe(98);
  });
});
