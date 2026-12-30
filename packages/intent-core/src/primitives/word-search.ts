import { foldText } from './text.js';

export interface SearchField {
  readonly text: string;
  readonly weight: number;
}

export interface SearchDocument<TItem> {
  readonly item: TItem;
  readonly fields: readonly SearchField[];
}

interface WeighedWord {
  readonly word: string;
  readonly weight: number;
}

const STEM_LENGTH = 4;
const STEM_SHARE = 0.6;
const STEM_SCORE = 0.7;
const SHORTEST_WORD = 2;
const DEFAULT_LIMIT = 5;

const wordsOf = (text: string): readonly string[] =>
  foldText(text)
    .split(' ')
    .filter((word) => word.length >= SHORTEST_WORD || /\d/.test(word));

export interface WordSearchOptions {
  readonly ignoredWords?: readonly string[];
}

const sharedPrefixLength = (a: string, b: string): number => {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) {
    length += 1;
  }
  return length;
};

const likeness = (asked: string, written: string): number => {
  if (asked === written) {
    return 1;
  }
  const shared = sharedPrefixLength(asked, written);
  return shared >= STEM_LENGTH && shared >= Math.max(asked.length, written.length) * STEM_SHARE
    ? STEM_SCORE
    : 0;
};

const bestMatch = (asked: string, words: readonly WeighedWord[]): number =>
  words.reduce((best, { word, weight }) => Math.max(best, likeness(asked, word) * weight), 0);

export interface WordSearch<TItem> {
  search(
    query: string,
    options?: { readonly limit?: number; readonly accepts?: (item: TItem) => boolean },
  ): readonly TItem[];
}

export const createWordSearch = <TItem>(
  documents: readonly SearchDocument<TItem>[],
  { ignoredWords = [] }: WordSearchOptions = {},
): WordSearch<TItem> => {
  const ignored = new Set(ignoredWords.flatMap(wordsOf));
  const askedIn = (query: string): readonly string[] =>
    [...new Set(wordsOf(query))].filter((word) => !ignored.has(word));
  const indexed = documents.map(({ item, fields }) => ({
    item,
    words: fields.flatMap(({ text, weight }) => wordsOf(text).map((word) => ({ word, weight }))),
  }));
  const rarityOf = (asked: string): number => {
    const holders = indexed.filter(({ words }) => bestMatch(asked, words) > 0).length;
    return holders === 0 ? 0 : Math.log(1 + indexed.length / holders);
  };
  return {
    search(query, { limit = DEFAULT_LIMIT, accepts = () => true } = {}) {
      const asked = askedIn(query).map((word) => ({ word, rarity: rarityOf(word) }));
      return indexed
        .filter(({ item }) => accepts(item))
        .map(({ item, words }, position) => ({
          item,
          position,
          score: asked.reduce(
            (total, { word, rarity }) => total + rarity * bestMatch(word, words),
            0,
          ),
        }))
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.position - b.position)
        .slice(0, limit)
        .map(({ item }) => item);
    },
  };
};
