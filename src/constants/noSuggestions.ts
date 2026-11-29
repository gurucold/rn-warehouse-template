import type { TextInputProps } from 'react-native';

/**
 * Props for a quantity, weight or amount field: the phone offers no autofill and no suggestions (it offered the person's
 * mobile numbers on a quantity field; WH-444, design dispatch-entry.md section 9).
 */
export const NO_SUGGESTIONS: Pick<
  TextInputProps,
  'autoComplete' | 'importantForAutofill' | 'textContentType' | 'autoCorrect' | 'spellCheck'
> = {
  autoComplete: 'off',
  importantForAutofill: 'no',
  textContentType: 'none',
  autoCorrect: false,
  spellCheck: false,
};
