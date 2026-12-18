/** WH-642: which field of Add customer the searched text starts in. */
import { startFieldsFor } from '@/features/customer/addCustomerHandoff';

describe('startFieldsFor', () => {
  it.each([
    ['a number with spaces', '90000 00099', '9000000099'],
    ['Gujarati digits', '૯૦૦૦૦૦૦૦૯૯', '9000000099'],
    ['a +91 in front', '+91 90000 00099', '9000000099'],
    ['a +91 in front of part of a number', '+91 900', '900'],
    ['more than ten digits', '9000000099123', '9000000099'],
  ])('%s goes to Mobile', (_what, search, mobile) => {
    expect(startFieldsFor(search)).toEqual({ mobile });
  });

  it.each([
    ['a name, trimmed', '  Zeta Traders ', 'Zeta Traders'],
    ['a name with a number', 'Zeta 24', 'Zeta 24'],
    ['a plus with no digit', '+', '+'],
    ['digits with a hyphen', '90000-00099', '90000-00099'],
  ])('%s goes to Name', (_what, search, name) => {
    expect(startFieldsFor(search)).toEqual({ name });
  });

  it('cuts a name to the 80 characters the form takes', () => {
    expect(startFieldsFor('a'.repeat(81))).toEqual({ name: 'a'.repeat(80) });
  });
});
