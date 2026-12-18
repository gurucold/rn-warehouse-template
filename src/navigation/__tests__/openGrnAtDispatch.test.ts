/**
 * WH-626 Rework 3: where a dispatch card's View goes.
 */
import { router } from 'expo-router';
import { openGrnAtDispatch } from '@/navigation/openGrnAtDispatch';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

beforeEach(() => jest.clearAllMocks());

it.each([
  ['with the line\'s id', 'lot-3', '/grn-details/grn-9?tab=dispatches&lot=lot-3&dispatch=disp-7'],
  ['without it', undefined, '/grn-details/grn-9?tab=dispatches&dispatch=disp-7'],
])('opens GRN details on Dispatches at the dispatch, %s', (_case, lotId, route) => {
  openGrnAtDispatch('grn-9', lotId, 'disp-7');

  expect(jest.mocked(router.push).mock.calls).toEqual([[route]]);
});

it('keeps an id with a reserved character inside its own parameter', () => {
  openGrnAtDispatch('grn-9', 'a&b', 'c=d');

  expect(router.push).toHaveBeenCalledWith('/grn-details/grn-9?tab=dispatches&lot=a%26b&dispatch=c%3Dd');
});
