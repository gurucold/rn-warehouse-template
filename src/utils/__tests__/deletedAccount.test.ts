/**
 * WH-489: a deleted account's mobile is a placeholder that starts 'DEL' (the server writes 'DEL' + 12 hex characters;
 * Temp1 holds 'DEL5546e23990d', 11). A real number never starts with a letter.
 */
import { isDeletedAccountMobile } from '../deletedAccount';

describe('isDeletedAccountMobile', () => {
  it.each([
    ['DEL and 11 characters, as Temp1 holds', 'DEL5546e23990d'],
    ['DEL and 12 hex characters, as delete_user_account writes', 'DEL0123456789ab'],
    ['padded with spaces', ' DEL5546e23990d '],
  ])('is true for %s', (_name, mobile) => {
    expect(isDeletedAccountMobile(mobile)).toBe(true);
  });

  it.each([
    ['a ten-digit number', '9000000102'],
    ['a number with the country code', '+919000000102'],
    ['an empty string', ''],
    ['null', null],
    ['undefined', undefined],
  ])('is false for %s', (_name, mobile) => {
    expect(isDeletedAccountMobile(mobile)).toBe(false);
  });
});
