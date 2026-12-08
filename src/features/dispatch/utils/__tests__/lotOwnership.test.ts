import { isOtherCustomersStock } from '../lotOwnership';

const CUSTOMER_A = '33333333-2222-4333-8444-555555555555';
const CUSTOMER_B = '88888888-2222-4333-8444-555555555555';

describe('isOtherCustomersStock', () => {
  it("is true for a GRN of a customer other than the dispatch's", () => {
    expect(isOtherCustomersStock(CUSTOMER_A, CUSTOMER_B)).toBe(true);
  });

  it("is false for the dispatch customer's own GRN", () => {
    expect(isOtherCustomersStock(CUSTOMER_A, CUSTOMER_A)).toBe(false);
  });

  it('decides nothing when either customer is unknown', () => {
    expect(isOtherCustomersStock(CUSTOMER_A, undefined)).toBe(false);
    expect(isOtherCustomersStock(CUSTOMER_A, '')).toBe(false);
    expect(isOtherCustomersStock('', CUSTOMER_B)).toBe(false);
    expect(isOtherCustomersStock(null, CUSTOMER_B)).toBe(false);
  });
});
