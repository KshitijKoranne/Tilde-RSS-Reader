/* iCloud sync, as one small document that every device merges.
 *
 * Each entry carries the time it was last changed, and the newer change wins,
 * key by key. Merging is the same in every order, so two devices that each
 * merge with what iCloud holds end up equal, whichever went first.
 *
 *   feeds   subscriptions, by feed URL — present, or gone with the time it went
 *   read    read (+t) or unread (-t), by a short hash of the article id
 *   saved   saved articles, with enough of the article to show it on a device
 *           whose feed no longer carries it
 *
 * Article text is never synced. Each device fetches its own.
 */

import type { Article, Feed } from './types'

export interface CloudFeed {
  t: number
  title: string
  group: string
  gone?: 1
}

export type SavedMeta = Pick<
  Article,
  'feedId' | 'feedTitle' | 'guid' | 'title' | 'link' | 'author' | 'publishedAt' | 'excerpt'
>

export interface CloudSaved {
  t: number
  on: boolean
  a?: SavedMeta
}

export interface CloudDoc {
  v: 1
  feeds: Record<string, CloudFeed>
  read: Record<string, number>
  saved: Record<string, CloudSaved>
}

export const emptyDoc = (): CloudDoc => ({ v: 1, feeds: {}, read: {}, saved: {} })

/* ponytail: iCloud key-value storage holds 1 MB in all, and may keep a string
 * as UTF-16, so half of that. Past it the oldest read marks go first — about
 * 15,000 marks fit. Split the document over several keys if that ever binds. */
const LIMIT = 450_000

/** cyrb53: article ids are a feed URL plus a guid, often 150 characters. Ten
 *  is enough to tell tens of thousands apart. */
export function hashId(id: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < id.length; i++) {
    const c = id.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** Seconds, and always later than the change before it on the same key. */
function stamp(previous = 0): number {
  return Math.max(Math.floor(Date.now() / 1000), Math.abs(previous) + 1)
}

const meta = (a: Article): SavedMeta => ({
  feedId: a.feedId,
  feedTitle: a.feedTitle,
  guid: a.guid,
  title: a.title,
  link: a.link,
  author: a.author,
  publishedAt: a.publishedAt,
  excerpt: a.excerpt,
})

/* ── recording local changes ─────────────────────────────────────────────── */

/** Notes every article whose read or saved state the document disagrees with. */
export function noteArticles(doc: CloudDoc, articles: Article[]): void {
  for (const a of articles) {
    const key = hashId(a.id)
    if (a.read !== (doc.read[key] ?? 0) > 0) {
      const t = stamp(doc.read[key])
      doc.read[key] = a.read ? t : -t
    }
    if (a.starred !== Boolean(doc.saved[a.id]?.on)) {
      const t = stamp(doc.saved[a.id]?.t)
      doc.saved[a.id] = a.starred ? { t, on: true, a: meta(a) } : { t, on: false }
    }
  }
}

export function noteFeed(doc: CloudDoc, feed: Feed, gone = false): void {
  const t = stamp(doc.feeds[feed.id]?.t)
  doc.feeds[feed.id] = gone ? { t, title: '', group: '', gone: 1 } : { t, title: feed.title, group: feed.group }
}

/* Turning sync on for the first time. Everything is stamped 1, the oldest time
 * there is, so a real change on another device wins; what nobody changed is
 * united — every source, every read article and every saved one, from both. */
export function seed(feeds: Feed[], articles: Article[]): CloudDoc {
  const doc = emptyDoc()
  for (const f of feeds) doc.feeds[f.id] = { t: 1, title: f.title, group: f.group }
  for (const a of articles) {
    if (a.read) doc.read[hashId(a.id)] = 1
    if (a.starred) doc.saved[a.id] = { t: 1, on: true, a: meta(a) }
  }
  return doc
}

/* ── merging ─────────────────────────────────────────────────────────────── */

/* Newer wins. On a tie, the entry that keeps something — read, saved, still
 * subscribed — wins, so the answer never depends on which side is which. */
function pick<T>(a: Record<string, T>, b: Record<string, T>, score: (v: T) => number): Record<string, T> {
  const out = { ...a }
  for (const [key, value] of Object.entries(b)) {
    if (!(key in out) || score(value) > score(out[key])) out[key] = value
  }
  return out
}

export function merge(a: CloudDoc, b: CloudDoc): CloudDoc {
  return {
    v: 1,
    feeds: pick(a.feeds, b.feeds, (f) => f.t * 2 + (f.gone ? 0 : 1)),
    read: pick(a.read, b.read, (r) => Math.abs(r) * 2 + (r > 0 ? 1 : 0)),
    saved: pick(a.saved, b.saved, (s) => s.t * 2 + (s.on ? 1 : 0)),
  }
}

/* The document comes from iCloud, so it is read as untrusted: anything that is
 * not the shape written here is dropped rather than trusted. */
export function parse(text: string | null | undefined): CloudDoc {
  const doc = emptyDoc()
  if (!text) return doc
  let raw: Partial<CloudDoc>
  try {
    raw = JSON.parse(text)
  } catch {
    return doc
  }
  if (raw?.v !== 1) return doc
  for (const [k, f] of Object.entries(raw.feeds ?? {})) {
    if (/^https?:\/\//i.test(k) && typeof f?.t === 'number' && typeof f.group === 'string') {
      doc.feeds[k] = { t: f.t, title: String(f.title ?? ''), group: f.group, ...(f.gone ? { gone: 1 as const } : {}) }
    }
  }
  for (const [k, r] of Object.entries(raw.read ?? {})) {
    if (typeof r === 'number' && r !== 0) doc.read[k] = r
  }
  for (const [k, s] of Object.entries(raw.saved ?? {})) {
    if (typeof s?.t !== 'number') continue
    const a = s.a
    if (!s.on) doc.saved[k] = { t: s.t, on: false }
    else if (typeof a?.feedId !== 'string' || typeof a.link !== 'string') doc.saved[k] = { t: s.t, on: true }
    else {
      doc.saved[k] = {
        t: s.t,
        on: true,
        a: {
          feedId: a.feedId,
          feedTitle: String(a.feedTitle ?? ''),
          guid: String(a.guid ?? ''),
          title: String(a.title ?? ''),
          link: a.link,
          author: String(a.author ?? ''),
          publishedAt: Number(a.publishedAt) || 0,
          excerpt: String(a.excerpt ?? ''),
        },
      }
    }
  }
  return doc
}

/** The document as stored, trimmed to fit. */
export function serialize(doc: CloudDoc): string {
  let text = JSON.stringify(doc)
  if (text.length <= LIMIT) return text
  const marks = Object.entries(doc.read).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1]))
  let keep = marks.length
  while (text.length > LIMIT && keep > 0) {
    keep = Math.floor(keep * 0.9)
    text = JSON.stringify({ ...doc, read: Object.fromEntries(marks.slice(0, keep)) })
  }
  return text
}

/* ── applying ────────────────────────────────────────────────────────────── */

export interface Changes {
  add: Feed[]
  drop: string[]
  regroup: Feed[]
  /** Local articles whose read or saved state the document changes. */
  articles: Article[]
  /** Saved elsewhere, missing here. Needs a seq before it is stored. */
  saved: Omit<Article, 'seq'>[]
}

/** What this device has to change to match the document. Changes nothing. */
export function reconcile(doc: CloudDoc, feeds: Feed[], articles: Article[]): Changes {
  const local = new Map(feeds.map((f) => [f.id, f]))
  const changes: Changes = { add: [], drop: [], regroup: [], articles: [], saved: [] }

  for (const [id, entry] of Object.entries(doc.feeds)) {
    const feed = local.get(id)
    if (entry.gone) {
      if (feed) changes.drop.push(id)
    } else if (!feed) {
      changes.add.push({
        id,
        url: id,
        siteUrl: '',
        title: entry.title || id,
        addedAt: entry.t * 1000,
        group: entry.group,
        lastFetchedAt: 0,
        lastError: '',
      })
    } else {
      // A title that is only the address says nothing; a real one is a rename.
      const title = entry.title && entry.title !== id ? entry.title : feed.title
      if (feed.group !== entry.group || feed.title !== title) {
        changes.regroup.push({ ...feed, group: entry.group, title })
      }
    }
  }

  const have = new Set<string>()
  for (const a of articles) {
    have.add(a.id)
    const r = doc.read[hashId(a.id)]
    const s = doc.saved[a.id]
    const read = r === undefined ? a.read : r > 0
    const starred = s === undefined ? a.starred : s.on
    if (read !== a.read || starred !== a.starred) changes.articles.push({ ...a, read, starred })
  }

  // A saved article follows its source: unsubscribing lets it go everywhere.
  const live = (feedId: string) => (doc.feeds[feedId] ? !doc.feeds[feedId].gone : local.has(feedId))
  for (const [id, s] of Object.entries(doc.saved)) {
    if (!s.on || !s.a || have.has(id) || !live(s.a.feedId)) continue
    changes.saved.push({ id, ...s.a, bodyChars: 0, read: true, starred: true, fetchedAt: Date.now() })
  }

  return changes
}
