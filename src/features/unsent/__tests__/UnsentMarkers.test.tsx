/**
 * WH-693 (§16 of design/grn-number-offline-clash-draft.md): UnsentStrip and UnsentDetailsStrip
 * follow whether the waiting GRN already has a number (`gr_no`), matching the hero header.
 */
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { setLanguage, t } from '@/i18n';
import { UnsentDetailsStrip, UnsentStrip } from '../UnsentMarkers';

const mockOverlay = {
  marker: jest.fn(),
  newDocuments: jest.fn(),
  changedFields: jest.fn(),
};

jest.mock('@/features/phone-copy/unsentOverlay', () => ({
  getUnsentOverlay: () => mockOverlay,
}));

jest.mock('@/features/phone-copy/syncEngine', () => ({
  subscribeSyncRunEnd: () => () => undefined,
}));

jest.mock('@/features/phone-copy/useCopyOffline', () => ({
  useCopyOffline: () => false,
}));

jest.mock('../unsentStore', () => ({
  currentUnsentScope: () => null,
  loadedUnsentRows: () => [],
  subscribeUnsent: () => () => undefined,
}));

jest.mock('@/hooks/useTheme', () => ({
  useThemedStyles: () => ({}),
  useTokens: () => ({ status: { informative: { text: '#1d4ed8' } } }),
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => () => null);

beforeEach(() => {
  jest.clearAllMocks();
  setLanguage('en');
  mockOverlay.marker.mockReturnValue('notSent');
  mockOverlay.newDocuments.mockReturnValue([{ localId: 'local-grn-1' }]);
  mockOverlay.changedFields.mockReturnValue([]);
});

afterEach(() => {
  setLanguage('en');
});

describe('UnsentStrip', () => {
  it('renders docNotSentNumbered for a numbered wholeDocument waiting GRN', async () => {
    await render(<UnsentStrip marker="notSent" fields={[]} testID="strip" wholeDocument numbered />);

    expect(screen.getByTestId('strip')).toHaveTextContent(t('offline.offlineNew.docNotSentNumbered'));
  });

  it('renders docNotSent for an unnumbered wholeDocument waiting GRN', async () => {
    await render(<UnsentStrip marker="notSent" fields={[]} testID="strip" wholeDocument numbered={false} />);

    expect(screen.getByTestId('strip')).toHaveTextContent(t('offline.offlineNew.docNotSent'));
  });

  it('renders changesSending when marker is sending even for a numbered wholeDocument', async () => {
    await render(<UnsentStrip marker="sending" fields={[]} testID="strip" wholeDocument numbered />);

    expect(screen.getByTestId('strip')).toHaveTextContent(t('components.offlineRead.changesSending'));
  });
});

describe('UnsentDetailsStrip', () => {
  it('shows docNotSentNumbered when grNo is non-empty', async () => {
    await render(<UnsentDetailsStrip kind="grn" id="local-grn-1" grNo="A-7" testID="details-strip" />);

    expect(screen.getByTestId('details-strip')).toHaveTextContent(t('offline.offlineNew.docNotSentNumbered'));
  });

  it.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['null', null],
    ['undefined', undefined],
  ])('shows docNotSent when grNo is %s', async (_label, grNo) => {
    await render(<UnsentDetailsStrip kind="grn" id="local-grn-1" grNo={grNo} testID="details-strip" />);

    expect(screen.getByTestId('details-strip')).toHaveTextContent(t('offline.offlineNew.docNotSent'));
  });
});
