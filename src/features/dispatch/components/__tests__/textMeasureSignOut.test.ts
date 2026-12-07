/**
 * WH-470 (WH-476): the measured text widths hold item names, marks and racks of one facility, so signing out clears them.
 * The real session teardown registry runs (the one sign-out calls); nothing is faked.
 */
import { runSessionScopedClears } from '@/config/sessionScopedRegistry';
import { isSettled, measureEpoch, measureKey, measuredWidth, giveUp, storeWidth } from '@/features/dispatch/components/textMeasure';

const job = (text: string) => ({ key: measureKey(1, 'en', 'item', text), style: 'item' as const, text, epoch: measureEpoch() });

describe('the text-width cache at sign-out', () => {
  it('keeps a measured width until the session ends, then forgets it', async () => {
    const apple = job('Fictional Apple');
    storeWidth(apple, 80.2);
    expect(measuredWidth(apple.key)).toBe(82);

    await runSessionScopedClears({ dispatch: jest.fn() });

    expect(measuredWidth(apple.key)).toBeUndefined();
    expect(isSettled(apple.key)).toBe(false);
  });

  it('forgets a text given up on, so it is measured again in the next session', async () => {
    const pear = job('Fictional Pear');
    giveUp([pear]);
    expect(isSettled(pear.key)).toBe(true);

    await runSessionScopedClears({ dispatch: jest.fn() });

    expect(isSettled(pear.key)).toBe(false);
  });

  it('drops the answer of a measure that was asked before the sign-out', async () => {
    const late = job('Fictional Mango');
    await runSessionScopedClears({ dispatch: jest.fn() });
    storeWidth(late, 50);
    expect(measuredWidth(late.key)).toBeUndefined();
  });
});
