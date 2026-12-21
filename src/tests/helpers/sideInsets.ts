import { StyleSheet } from 'react-native';
import type { screen } from '@testing-library/react-native';

type Host = ReturnType<typeof screen.getByTestId>;
type Box = Record<string, number | undefined>;

const boxOf = (style: unknown) => (StyleSheet.flatten(style as never) ?? {}) as Box;
const margin = (s: Box, side: 'Left' | 'Right') =>
  s[`margin${side}`] ?? s[side === 'Left' ? 'marginStart' : 'marginEnd'] ?? s.marginHorizontal ?? s.margin ?? 0;
const padding = (s: Box, side: 'Left' | 'Right') =>
  s[`padding${side}`] ?? s[side === 'Left' ? 'paddingStart' : 'paddingEnd'] ?? s.paddingHorizontal ?? s.padding ?? 0;

/**
 * How far a row's box stands in from each side of the screen, from the computed styles: its own margin, then the margin
 * and padding of everything around it, a list's content style included. The row's own padding is not counted.
 */
export function sideInsets(row: Host) {
  const own = boxOf(row.props.style);
  const sides = { left: margin(own, 'Left'), right: margin(own, 'Right') };
  for (let at = row.parent; at; at = at.parent) {
    for (const s of [boxOf(at.props.style), boxOf(at.props.contentContainerStyle)]) {
      sides.left += margin(s, 'Left') + padding(s, 'Left');
      sides.right += margin(s, 'Right') + padding(s, 'Right');
    }
  }
  return sides;
}

/** The padding inside a row's box at each side: with `sideInsets`, where its columns start and end. */
export function sidePadding(row: Host) {
  const own = boxOf(row.props.style);
  return { left: padding(own, 'Left'), right: padding(own, 'Right') };
}
