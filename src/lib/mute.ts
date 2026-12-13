import type { Article } from './types'

/** A test for articles to hide, or null when nothing is muted. Matches whole
 *  words in the title and summary, any case, so muting "AI" leaves "said" alone. */
export function muteTest(words: string[]): ((a: Pick<Article, 'title' | 'excerpt'>) => boolean) | null {
  const list = words.map((w) => w.trim()).filter(Boolean)
  if (!list.length) return null
  const any = list.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  // ponytail: no lookbehind, so it still parses on older iOS Safari
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, 'iu')
  return (a) => re.test(`${a.title}\n${a.excerpt}`)
}

/** "crypto, Election ,, " → ['crypto', 'Election'] */
export const parseWords = (text: string) => text.split(',').map((w) => w.trim()).filter(Boolean)
