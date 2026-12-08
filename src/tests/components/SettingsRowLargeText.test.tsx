/**
 * G-13 / WH-546: at a font scale of 1.5 or more a Settings row stacks its value under
 * its label; below 1.5 the value shares the row when it fits and wraps whole onto its
 * own line when wider (never clipped with numberOfLines={1} or maxWidth: '45%').
 */
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { SettingsRow } from '@/features/settings/components/SettingsList';

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => jest.fn(),
  useAppSelector: (selector: (state: unknown) => unknown) => selector({ theme: { preference: 'light', brand: 'orange', language: 'en' } }),
}));

afterEach(() => {
  // Jest's default window font scale is 2.
  Dimensions.set({ window: { width: 750, height: 1334, scale: 2, fontScale: 2 } });
});

async function renderAt(fontScale: number, props?: { label?: string; value?: string; subtitle?: string }) {
  Dimensions.set({ window: { width: 360, height: 800, scale: 3, fontScale } });
  await render(
    <SettingsRow
      label={props?.label ?? 'Language on this phone'}
      value={props?.value ?? 'Phone language'}
      subtitle={props?.subtitle}
      onPress={() => {}}
    />,
  );
}

describe('SettingsRow value layout and accessibility', () => {
  it('at 2.0 the value is stacked under the label and not cut to one line', async () => {
    await renderAt(2);
    const stacked = screen.getByTestId('settings-row-value-stacked');
    expect(stacked).toHaveTextContent('Phone language');
    expect(stacked).not.toHaveProp('numberOfLines');
    // Drawn once: no second copy in the right column.
    expect(screen.getAllByText('Phone language')).toHaveLength(1);
  });

  it('at 1.5 the value stacks under the label', async () => {
    await renderAt(1.5);
    const stacked = screen.getByTestId('settings-row-value-stacked');
    expect(stacked).toHaveTextContent('Phone language');
    expect(stacked).not.toHaveProp('numberOfLines');
  });

  it('at 1.0 the value stays whole with no numberOfLines or 45% width cap and wraps when wider', async () => {
    await renderAt(1);
    expect(screen.queryByTestId('settings-row-value-stacked')).not.toBeOnTheScreen();

    const valueNode = screen.getByText('Phone language');
    expect(valueNode).not.toHaveProp('numberOfLines');
    const valueStyle = StyleSheet.flatten(valueNode.props.style) as Record<string, unknown>;
    expect(valueStyle.maxWidth).toBeUndefined();

    // Parent rowMain wraps when the value exceeds the space left by rowContent's 45% basis,
    // while short values stay beside the label on the same flex-wrap row.
    const rowMain = valueNode.parent;
    expect(rowMain).toBeTruthy();
    const rowMainStyle = StyleSheet.flatten(rowMain?.props.style) as Record<string, unknown>;
    expect(rowMainStyle.flexDirection).toBe('row');
    expect(rowMainStyle.flexWrap).toBe('wrap');

    const labelNode = screen.getByText('Language on this phone');
    const rowContentStyle = StyleSheet.flatten(labelNode.parent?.props.style) as Record<string, unknown>;
    expect(rowContentStyle.flexBasis).toBe('45%');
    expect(rowContentStyle.flexGrow).toBe(1);
  });

  it('at 1.3 (the owner\'s size) the value is inline without clipping or width cap', async () => {
    await renderAt(1.3);
    expect(screen.queryByTestId('settings-row-value-stacked')).not.toBeOnTheScreen();
    const valueNode = screen.getByText('Phone language');
    expect(valueNode).not.toHaveProp('numberOfLines');
    expect((StyleSheet.flatten(valueNode.props.style) as Record<string, unknown>).maxWidth).toBeUndefined();
  });

  it('keeps the spoken accessibility label as "label, value, subtitle"', async () => {
    await renderAt(1, {
      label: 'Language on this phone',
      value: 'English (India)',
      subtitle: 'Restart not required',
    });
    expect(
      screen.getByRole('button', {
        name: 'Language on this phone, English (India), Restart not required',
      }),
    ).toBeOnTheScreen();
  });
});
