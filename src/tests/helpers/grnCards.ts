/**
 * The GRN list opens with one line per item (WH-673, section 24); its cards are the last of the toggle's three steps.
 * These reach them as a person does, through the header button. Call once the list's rows are on screen: the button is
 * off until then.
 */
import { createElement } from 'react';
import { Pressable, Text } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '@/i18n';

/** What the list tells its header about the toggle. */
export interface StepExpand {
  onToggle: () => void;
  disabled?: boolean;
  look?: { label: string };
}

/**
 * The header's step button alone, for a test that stands in for the list header: the label, the press and the disabled
 * state are the list's own.
 */
export function HeaderStepButton({ expand }: { expand?: StepExpand }) {
  if (!expand) return null;
  return createElement(
    Pressable,
    { accessibilityRole: 'button', accessibilityLabel: expand.look?.label, accessibilityState: { disabled: Boolean(expand.disabled) }, disabled: expand.disabled, onPress: expand.onToggle },
    createElement(Text, null, 'step')
  );
}

/** To step 3: every card open with its items. */
export async function showOpenGrnCards() {
  const details = await screen.findByRole('button', { name: t('filters.header.showItemDetails.grn') });
  await waitFor(() => expect(details).toBeEnabled());
  await fireEvent.press(details);
  await fireEvent.press(screen.getByRole('button', { name: t('filters.header.showGrnCards') }));
}

/** To step 3, then every card on screen closed by hand with its own button. */
export async function showClosedGrnCards() {
  await showOpenGrnCards();
  for (const toggle of screen.queryAllByTestId(/^grn-card-toggle-/)) {
    if (toggle.props.accessibilityState?.expanded) await fireEvent.press(toggle);
  }
}
