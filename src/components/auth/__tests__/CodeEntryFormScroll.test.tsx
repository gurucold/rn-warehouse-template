/**
 * The code form keeps the line under the boxes in view (WH-504): it scrolls to it when it is drawn,
 * when the visible height changes (keyboard) and on a repeat short press. Real CodeEntryForm; the
 * ScrollView's scrollTo is the jest stand-in and the layout events are sent by hand.
 */
import React from 'react';
import { ScrollView } from 'react-native';
import { fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { CodeEntryForm } from '@/components/auth/CodeEntryForm';
import { space } from '@/theme/tokens';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange' } }),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// The jest ScrollView keeps one shared scrollTo stand-in on its prototype.
const scrollTo = ScrollView.prototype.scrollTo as unknown as jest.Mock;
beforeEach(() => scrollTo.mockClear());

const layout = (y: number, height: number) => ({ nativeEvent: { layout: { x: 0, y, width: 300, height } } });
type HostElement = ReturnType<typeof screen.getByRole>;
/** The form's ScrollView host: the nearest scrolling ancestor of its button. */
const scrollView = (): HostElement => {
  let node: HostElement | null = screen.getByRole('button', { name: 'Verify code' });
  while (node && node.type !== 'RCTScrollView') node = node.parent as HostElement | null;
  if (!node) throw new Error('no ScrollView above the button');
  return node;
};
const NOT_RATE_LIMITED = { isRateLimited: false, countdown: '', message: '' };

const form = (refusal?: string | null) => (
  <CodeEntryForm
    phoneNumber="+919000000001"
    verifying={false}
    resending={false}
    rateLimit={NOT_RATE_LIMITED}
    onVerify={jest.fn()}
    onResend={() => Promise.resolve(false)}
    onBack={jest.fn()}
    refusal={refusal}
  />
);

describe('the code form keeps its message in view', () => {
  it('scrolls to the line when it is drawn, so its bottom is in a short viewport', async () => {
    await render(form('That code is wrong or has expired.'));
    const scroll = scrollView();
    await fireEvent(scroll, 'layout', layout(0, 500));
    await fireEvent(screen.getByTestId('code-refusal'), 'layout', layout(600, 40));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 640 + space.md - 500, animated: false });
  });

  it('scrolls again when the keyboard shortens the visible height', async () => {
    await render(form('That code is wrong or has expired.'));
    const scroll = scrollView();
    await fireEvent(scroll, 'layout', layout(0, 700));
    await fireEvent(screen.getByTestId('code-refusal'), 'layout', layout(600, 40));
    scrollTo.mockClear();
    await fireEvent(scroll, 'layout', layout(0, 400));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 640 + space.md - 400, animated: false });
  });

  it('never scrolls past the top of a line taller than what is left', async () => {
    await render(form('That code is wrong or has expired.'));
    const scroll = scrollView();
    await fireEvent(scroll, 'layout', layout(0, 100));
    await fireEvent(screen.getByTestId('code-refusal'), 'layout', layout(300, 400));
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 300, animated: false });
  });

  it('does not scroll when the line is not on the screen', async () => {
    await render(form(null));
    await fireEvent(scrollView(), 'layout', layout(0, 500));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls again on a repeat short press, when the line is already drawn and is not laid out again', async () => {
    const user = userEvent.setup({ delay: 0 });
    await render(form());
    const scroll = scrollView();
    await fireEvent(scroll, 'layout', layout(0, 500));
    await user.press(screen.getByRole('button', { name: 'Verify code' }));
    await fireEvent(screen.getByTestId('code-refusal'), 'layout', layout(600, 40));
    scrollTo.mockClear();
    await user.press(screen.getByRole('button', { name: 'Verify code' }));
    expect(screen.getByTestId('code-refusal')).toHaveTextContent('Enter all 6 digits of the code we sent you.');
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 640 + space.md - 500, animated: false });
  });
});
