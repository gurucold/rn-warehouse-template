import { useCallback } from 'react';
import { numberColumnWidth, type TableLayout } from '@/components/common/DetailTable';
import { matchesAnyWord } from '@/features/filters/components/HighlightedText';

/** The longest run of characters from the start of `text` that fits `width`, leaving room for the "…". */
function visibleStart(screen: TableLayout, text: string, width: number): string {
  const chars = Array.from(text);
  let length = chars.length;
  while (length > 0 && numberColumnWidth(screen, 0, [`${chars.slice(0, length).join('')}…`]) > width) length -= 1;
  return chars.slice(0, length).join('');
}

/**
 * Whether a searched word is in the part of an item name its line cuts off, so the card names it. `nameRoom` is the
 * width the name has on its one line, estimated as the columns are. Under the item (`stacked`) the name wraps in full.
 */
export function useCutNameMatch(screen: TableLayout, stacked: boolean, nameRoom: number, words: string[]) {
  return useCallback(
    (name: string) => {
      if (stacked || numberColumnWidth(screen, 0, [name]) <= nameRoom) return false;
      const shown = visibleStart(screen, name, nameRoom);
      return words.some(word => matchesAnyWord(name, [word]) && !matchesAnyWord(shown, [word]));
    },
    [screen, stacked, nameRoom, words]
  );
}
