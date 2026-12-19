/**
 * The words the recogniser is given (WH-645, design sections 4a and 5): for Item the facility's most used active item
 * names, for the customer searches its active customers, most recent first; as phrases of at most two words, at most
 * 100 of them (Apple's limit). They come from the phone's copy; with no copy there is no list (names not in it can
 * still be heard). They stay on the phone.
 */
import { getSessionGeneration } from '@/config/sessionLifecycle';
import { readCopyOnly, type CopyReader } from '@/features/phone-copy/readRoute';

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

type PhraseSource = () => readonly string[];

/**
 * The phrases of one list, read from the phone's copy once per session (generation); `readNames` gives the names in
 * order. The first call starts reading them and gives none: the next listening session has them.
 */
function phraseSource(readNames: (q: CopyReader) => Promise<unknown[]>): PhraseSource {
  let cached: { generation: number; phrases: readonly string[] } | null = null;
  let loadingGeneration: number | null = null;

  async function load(generation: number): Promise<void> {
    const read = await readCopyOnly(readNames);
    if (loadingGeneration === generation) loadingGeneration = null;
    if (generation !== getSessionGeneration()) return;
    cached = { generation, phrases: read.kind === 'answer' ? phrasesFromNames(read.answer.value) : [] };
  }

  return () => {
    const generation = getSessionGeneration();
    if (cached?.generation === generation) return cached.phrases;
    if (loadingGeneration !== generation) {
      loadingGeneration = generation;
      load(generation).catch(() => {
        if (loadingGeneration === generation) loadingGeneration = null;
      });
    }
    return [];
  };
}

/** The Item field: the facility's most used active item names. */
export const itemVoicePhrases: PhraseSource = phraseSource(async (q) => {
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

/** The searches of Select sender and Select customer (design 4a): the active customers, the latest GRN's first. */
export const customerVoicePhrases: PhraseSource = phraseSource(async (q) => {
  const rows = await q.all<{ name: unknown }>(
    `SELECT c.name AS name
       FROM customers c
       LEFT JOIN goodsreceived g ON g.customer_id = c.id AND g.deleted_at IS NULL
      WHERE c.active = 1 AND c.deleted_at IS NULL
      GROUP BY c.id
      ORDER BY MAX(g.date_us) DESC, c.name_lc
      LIMIT ?`,
    [NAMES_READ]
  );
  return rows.map((record) => record.name);
});

export const noVoicePhrases = (): readonly string[] => [];
