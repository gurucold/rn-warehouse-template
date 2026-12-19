/**
 * The words the recogniser is given for the Item field (WH-645, design section 5): the facility's most used active
 * item names, as phrases of at most two words, at most 100 of them (Apple's limit). They come from the phone's copy;
 * with no copy there is no list (names not in it can still be heard). They stay on the phone.
 */
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { readCopyOnly } from '@/features/phone-copy/readRoute';

const MAX_PHRASES = 100;
const MAX_WORDS = 2;
/** More names than phrases are read: names that share their first two words give one phrase. */
const NAMES_READ = 400;
const PUNCTUATION = /[()[\]{}.,;:/\\"*_|+=<>!?]/g;

/** At most 100 different phrases of the first one or two words of each name, in the order given. */
export function phrasesFromNames(names: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const phrases: string[] = [];
  for (const name of names) {
    if (typeof name !== 'string') continue;
    const words = name.replace(PUNCTUATION, ' ').split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
    if (words.length === 0) continue;
    const phrase = words.join(' ');
    const key = phrase.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phrases.push(phrase);
    if (phrases.length === MAX_PHRASES) break;
  }
  return phrases;
}

let cached: { generation: number; phrases: readonly string[] } | null = null;
let loadingGeneration: number | null = null;

async function loadItemPhrases(generation: number): Promise<void> {
  const read = await readCopyOnly(async (q) => {
    const rows = await q.all<{ row: string }>(
      `SELECT i.row AS row
         FROM items i
         LEFT JOIN goodsreceived_trl t ON t.item_id = i.id
        WHERE i.active = 1
        GROUP BY i.id
        ORDER BY COUNT(t.id) DESC, i.name_lc
        LIMIT ?`,
      [NAMES_READ]
    );
    return rows.map((record) => (JSON.parse(record.row) as { name?: unknown }).name);
  });
  if (loadingGeneration === generation) loadingGeneration = null;
  if (generation !== getSessionGeneration()) return;
  cached = { generation, phrases: read.kind === 'answer' ? phrasesFromNames(read.answer.value) : [] };
}

/** The item phrases as far as they are known; the first call starts reading them (the next session has them). */
export function itemVoicePhrases(): readonly string[] {
  const generation = getSessionGeneration();
  if (cached?.generation === generation) return cached.phrases;
  if (loadingGeneration !== generation) {
    loadingGeneration = generation;
    loadItemPhrases(generation).catch(() => {
      if (loadingGeneration === generation) loadingGeneration = null;
    });
  }
  return [];
}

export const noVoicePhrases = (): readonly string[] => [];
