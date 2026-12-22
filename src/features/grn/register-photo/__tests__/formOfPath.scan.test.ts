/**
 * A photographed register page is never saved as an unfinished form draft (WH-706, criterion 13).
 */
jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: jest.fn(),
}));
jest.mock('@/features/unsent/useFormDraft', () => ({
  useFormDraft: jest.fn(),
}));

import { formOfPath } from '@/features/unsent/FormDraftHost';

describe('formOfPath for register photo scan', () => {
  it('returns null for /grn-form/scan so no draft is kept', () => {
    expect(formOfPath('/grn-form/scan')).toBeNull();
  });

  it('still tracks the typed 3-step GRN form', () => {
    expect(formOfPath('/grn-form/step1')).toEqual({ kind: 'grn', grnId: null });
    expect(formOfPath('/grn-form/step2')).toEqual({ kind: 'grn', grnId: null });
    expect(formOfPath('/grn-form/step3')).toEqual({ kind: 'grn', grnId: null });
    expect(formOfPath('/grn-form')).toEqual({ kind: 'grn', grnId: null });
  });
});
