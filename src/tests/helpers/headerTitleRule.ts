/**
 * WH-535: a header the screen draws itself gives its title the whole width between the sides and
 * two lines, and does not shrink the font. Jest cannot measure a line, so this checks the props
 * and style that carry the rule; whether the Gujarati words fit is for a device.
 */
import { screen } from '@testing-library/react-native';
import type { TestInstance } from 'test-renderer';
import { StyleSheet } from 'react-native';

type Host = TestInstance;

const flexOf = (node: Host | null) => (node ? StyleSheet.flatten(node.props.style)?.flex : undefined);

/** The title element: the header with that name. `flexOn` says where `flex: 1` lives. */
export function expectTwoLineTitle(name: string | RegExp, flexOn: 'title' | 'container' = 'title') {
  const title = screen.getByRole('header', { name });
  expect(title.props.numberOfLines).toBe(2);
  expect(title.props.adjustsFontSizeToFit).toBeFalsy();
  expect(title.props.minimumFontScale).toBeUndefined();
  // Sized from its own text, a Gujarati title can come out short and lose its last word.
  expect(flexOf(flexOn === 'title' ? title : title.parent)).toBe(1);
  return title;
}
