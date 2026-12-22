import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { forgetHaystacks, searchArchive } from './archive'
import { forgetBodies, rememberBody } from './bodies'
import * as cloud from './cloud'
import * as db from './db'
import { extractArticle } from './extract'
import { groupFeeds, makeFeed, refreshFeeds, resolveFeed, toArticles, type FeedGroup } from './feeds'
import { plural } from './format'
import { writeGlance } from './glance'
import { downloadOpml, parseOpml } from './opml'
import {
  askForReviewIfDue,
  cloudGet,
  cloudSet,
  countForReview,
  onSharedLinks,
  onWidgetOpen,
  setDockBadge,
  setWidget,
  widgetSnapshot,
} from './platform'
import {
  DEFAULT_SETTINGS,
  RETENTION_DAYS,
  type Article,
  type Feed,
  type Settings,
  type View,
} from './types'
import { muteTest } from './mute'

const AUTO_REFRESH_MS = 15 * 60 * 1000

/* Coming back to the window refreshes only if the last check is at least this
 * old, so flicking between apps never turns into a fetch each time. */
const FOCUS_REFRESH_MS = 5 * 60 * 1000

/* How long "Undo" stays on offer after Mark all read. */
const UNDO_MS = 8000

/* Search waits this long after the last keystroke. Long enough that typing a
 * word costs one search rather than five, short enough to feel like none. */
const SEARCH_DEBOUNCE_MS = 120

/* iCloud sync looks for news from other devices this often, and sends its own
 * changes this long after the last one. Reading the store is local and cheap;
 * iCloud moves the data in its own time. */
const CLOUD_POLL_MS = 60 * 1000
const CLOUD_PUSH_MS = 3000

export interface Toast {
  message: string
  tone: 'info' | 'error'
  /** A single button on the toast, for the one thing that can be taken back. */
  action?: { label: string; run: () => void }
}

interface TildeStore {
  ready: boolean
  feeds: Feed[]
  articles: Article[]
  settings: Settings

  view: View
  /** feedId and groupName are the two ways to narrow the inbox and are
   *  mutually exclusive; go() is the only thing that sets either. */
  feedId: string | null
  groupName: string | null
  query: string
  selectedId: string | null
  showAdd: boolean
  zen: boolean
  refreshing: boolean
  /** True while the archive is being searched, which is not instant on a big one. */
  searching: boolean
  busy: boolean
  toast: Toast | null

  /** Articles for the current view, in the order the list shows them. */
  visible: Article[]
  selected: Article | null
  unreadCount: number
  savedCount: number
  unreadByFeed: Map<string, number>
  /** The rail's shape: named groups, then whatever belongs to no group. */
  groups: FeedGroup[]
  unreadByGroup: Map<string, number>

  go(view: View, feedId?: string | null, groupName?: string | null): void
  step(delta: number): void
  open(id: string): void
  setQuery(query: string): void

  setRead(id: string, read: boolean): void
  toggleStar(id: string): void
  markAllRead(): void
  /** Fetches the linked page and stores its readable part. Throws on failure
   *  so the caller can show the reason where the reader is looking. */
  loadFullText(id: string): Promise<void>

  addFeed(input: string, group?: string): Promise<void>
  removeFeed(id: string): Promise<void>
  /** Moves a source to a group, or out of one when given an empty name. */
  setFeedGroup(id: string, group: string): Promise<void>
  /** Your own name for a source. Empty puts the feed's own title back. */
  renameFeed(id: string, title: string): Promise<void>
  toggleGroup(name: string): void
  refreshAll(): Promise<void>
  importOpml(text: string): Promise<void>
  exportOpml(): void

  update(patch: Partial<Settings>): void
  setShowAdd(show: boolean): void
  setZen(zen: boolean): void
  /** Which column a narrow window shows. Wide windows show all of them and
   *  ignore this. */
  pane: Pane
  setPane(pane: Pane): void
  notify(message: string, tone?: Toast['tone']): void
}

export type Pane = 'rail' | 'list' | 'read'

const StoreContext = createContext<TildeStore | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [feeds, setFeeds] = useState<Feed[]>([])
  const [articles, setArticles] = useState<Article[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)

  const [view, setView] = useState<View>('inbox')
  const [feedId, setFeedId] = useState<string | null>(null)
  const [groupName, setGroupName] = useState<string | null>(null)
  const [query, setQueryState] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [showAdd, setShowAdd] = useState(false)
  const [zen, setZen] = useState(false)
  const [pane, setPane] = useState<Pane>('list')
  const [refreshing, setRefreshing] = useState(false)
  const [searching, setSearching] = useState(false)
  const [searchIds, setSearchIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)

  /* Articles marked read while you are still looking at them. Without this the
   * row would vanish mid-sentence, since the inbox only lists unread items.
   * Cleared whenever the list itself changes. */
  const [sticky, setSticky] = useState<Set<string>>(() => new Set())

  const toastTimer = useRef<number | undefined>(undefined)
  const notify = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    window.clearTimeout(toastTimer.current)
    setToast({ message, tone })
    toastTimer.current = window.setTimeout(() => setToast(null), tone === 'error' ? 6000 : 3500)
  }, [])

  const notifyWithAction = useCallback((message: string, action: NonNullable<Toast['action']>) => {
    window.clearTimeout(toastTimer.current)
    setToast({
      message,
      tone: 'info',
      action: {
        label: action.label,
        run: () => {
          window.clearTimeout(toastTimer.current)
          setToast(null)
          action.run()
        },
      },
    })
    toastTimer.current = window.setTimeout(() => setToast(null), UNDO_MS)
  }, [])

  // Latest state for callbacks that must not re-create on every keystroke.
  const latest = useRef({ feeds, articles, settings })
  latest.current = { feeds, articles, settings }

  /* Unsubscribing mid-refresh used to resurrect the feed: the in-flight fetch
   * would finish and write the feed and its articles straight back to disk.
   * This ref is updated synchronously by removeFeed, so ingest can drop
   * results that arrive for a source the user has already let go of. */
  const removed = useRef<Set<string>>(new Set())

  /* The search index refers to articles by a small number rather than by their
   * id, so something has to hand those out. The highest one on disk is the only
   * state it needs — no counter to keep in step, and nothing to go wrong if a
   * write is lost. */
  const seq = useRef(1)
  const nextSeq = useCallback(() => seq.current++, [])

  /* The sync document, or null while iCloud sync is off. Every change the
   * reader makes is written into it as it happens, so a change made while
   * offline, or just before quitting, is still there for the next sync. */
  const cloudDoc = useRef<cloud.CloudDoc | null>(null)
  const note = useCallback((change: (doc: cloud.CloudDoc) => void) => {
    const doc = cloudDoc.current
    if (!doc) return
    change(doc)
    void db.setMeta('cloud', doc)
  }, [])

  /* ── persistence ─────────────────────────────────────────────────────── */

  const persistArticles = useCallback((changed: Article[]) => {
    note((doc) => cloud.noteArticles(doc, changed))
    void db.saveArticles(changed).catch(() => notify('Could not save to this device.', 'error'))
  }, [notify, note])

  /* State updaters stay pure — the write to disk happens beside setState, not
   * inside it, so a double-invoked updater cannot double-write. */
  const mutateArticle = useCallback(
    (id: string, change: (article: Article) => Article) => {
      const current = latest.current.articles.find((a) => a.id === id)
      if (!current) return
      const updated = change(current)
      if (updated === current) return
      setArticles((list) => list.map((a) => (a.id === id ? updated : a)))
      persistArticles([updated])
    },
    [persistArticles],
  )

  /* ── feed refreshing ─────────────────────────────────────────────────── */

  const ingest = useCallback(
    async (targets: Feed[]) => {
      if (!targets.length) return
      const existing = new Map(latest.current.articles.map((a) => [a.id, a]))
      const keepArchive = latest.current.settings.keepArchive

      const outcomes = await refreshFeeds(targets, { keepArchive, existing, nextSeq })

      /* Anything the reader unsubscribed from while this was in flight is
       * dropped here rather than written back: without it, letting a source go
       * mid-refresh would resurrect it and its articles a moment later. */
      const nextFeeds = outcomes.map((o) => o.feed).filter((f) => !removed.current.has(f.id))
      const incoming = outcomes
        .flatMap((o) => o.fresh)
        .filter((i) => !removed.current.has(i.article.feedId))
      const fresh = incoming.map((i) => i.article)
      if (!nextFeeds.length && !fresh.length) return

      /* The fetch took a while. Whatever was marked read or saved meanwhile, or
       * arrived by another route, wins over the snapshot it started from. */
      const now = new Map(latest.current.articles.map((a) => [a.id, a]))
      for (const a of fresh) {
        const current = now.get(a.id)
        if (current) Object.assign(a, { read: current.read, starred: current.starred, seq: current.seq })
      }

      // A new article that another device already read or saved arrives that way.
      const doc = cloudDoc.current
      for (const a of doc ? fresh : []) {
        if (now.has(a.id)) continue
        const read = doc!.read[cloud.hashId(a.id)]
        if (read) a.read = read > 0
        if (doc!.saved[a.id]) a.starred = doc!.saved[a.id].on
      }

      setFeeds((current) => {
        const byId = new Map(nextFeeds.map((f) => [f.id, f]))
        return current.map((f) => byId.get(f.id) ?? f).sort((a, b) => a.title.localeCompare(b.title))
      })
      setArticles((current) => {
        const byId = new Map(current.map((a) => [a.id, a]))
        for (const article of fresh) byId.set(article.id, article)
        return [...byId.values()].sort((a, b) => b.publishedAt - a.publishedAt)
      })

      await db.saveFeeds(nextFeeds)
      await db.saveIncoming(incoming)

      const failed = nextFeeds.filter((f) => f.lastError)
      if (failed.length) {
        notify(
          failed.length === 1
            ? `${failed[0].title}: ${failed[0].lastError}`
            : `${failed.length} sources could not be reached.`,
          'error',
        )
      }
    },
    [notify, nextSeq],
  )

  // When the sources were last all asked, by any route. Starts at launch: the
  // boot refresh below is that first ask.
  const lastRefresh = useRef(Date.now())

  // The timer, the window coming back and the button can all ask at once; one
  // refresh at a time is enough.
  const refreshingAll = useRef(false)
  const refreshAll = useCallback(async () => {
    if (!latest.current.feeds.length || refreshingAll.current) return
    refreshingAll.current = true
    lastRefresh.current = Date.now()
    setRefreshing(true)
    try {
      await ingest(latest.current.feeds)
    } finally {
      refreshingAll.current = false
      setRefreshing(false)
    }
  }, [ingest])

  /* ── forgetting ──────────────────────────────────────────────────────── */

  /* Retention. Off unless it was asked for, and even then it only lets go of
   * articles that have been read and not saved — the archive you were promised
   * stays an archive. */
  const prune = useCallback(async (retention: Settings['retention']) => {
    const days = RETENTION_DAYS[retention]
    if (!days) return
    const gone = await db.pruneArticles(Date.now() - days * 86_400_000)
    if (!gone.length) return

    const dropped = new Set(gone)
    forgetHaystacks(gone)
    setArticles((list) => list.filter((a) => !dropped.has(a.id)))
  }, [])

  /* ── boot ────────────────────────────────────────────────────────────── */

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const [storedFeeds, storedArticles, storedSettings] = await Promise.all([
        db.loadFeeds(),
        db.loadArticles(),
        db.loadSettings(),
      ])
      if (cancelled) return

      // Nothing is subscribed on your behalf. An empty install stays empty
      // until you pick something — the reader offers suggestions instead.
      setSettings(storedSettings)
      setArticles(storedArticles)
      setFeeds(storedFeeds)
      if (!storedFeeds.length) setView('welcome')
      latest.current = { feeds: storedFeeds, articles: storedArticles, settings: storedSettings }
      // Carry on numbering from the highest article on disk, so a new one can
      // never be given a number the index already means something else by.
      seq.current = storedArticles.reduce((n, a) => Math.max(n, a.seq ?? 0), 0) + 1
      setReady(true)

      if (storedFeeds.length) await refreshAll()

      // Once, after the reader already has something to look at.
      if (!cancelled) await prune(storedSettings.retention)
    })()

    return () => {
      cancelled = true
    }
  }, [refreshAll, prune])

  useEffect(() => {
    const timer = window.setInterval(() => void refreshAll(), AUTO_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refreshAll])

  /* Opt-in: ask again when the window comes back into view, so a Mac that has
   * been asleep or hidden does not show yesterday's list until the timer fires. */
  const refreshOnFocus = settings.refreshOnFocus
  useEffect(() => {
    if (!refreshOnFocus) return
    const check = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastRefresh.current < FOCUS_REFRESH_MS) return
      void refreshAll()
    }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [refreshOnFocus, refreshAll])

  /* ── search ──────────────────────────────────────────────────────────── */

  /* Re-run on the query alone. Marking an article read while looking at results
   * changes the article list, and re-searching on that would shuffle the page
   * out from under the person reading it. */
  useEffect(() => {
    if (view !== 'search') return
    if (!query.trim()) {
      setSearchIds([])
      setSearching(false)
      return
    }

    let current = true
    setSearching(true)
    const timer = window.setTimeout(() => {
      void searchArchive(latest.current.articles, query).then((ids) => {
        if (!current) return
        setSearchIds(ids)
        setSearching(false)
      })
    }, SEARCH_DEBOUNCE_MS)

    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [view, query])

  /* ── derived list ────────────────────────────────────────────────────── */

  const byId = useMemo(() => new Map(articles.map((a) => [a.id, a])), [articles])

  // Muted articles are still stored and searchable; they just never reach the
  // inbox or its counts.
  const muted = useMemo(() => muteTest(settings.mutedWords), [settings.mutedWords])
  const unmuted = useMemo(() => (muted ? articles.filter((a) => !muted(a)) : articles), [articles, muted])

  const visible = useMemo(() => {
    if (view === 'saved') return articles.filter((a) => a.starred)
    // Search holds ids rather than the articles it found, so a row it is
    // showing still notices when you mark it read.
    if (view === 'search') {
      return searchIds.map((id) => byId.get(id)).filter((a): a is Article => Boolean(a))
    }
    // A group narrows the inbox to the sources inside it, the same way a
    // single source does — one level up.
    const inGroup =
      groupName === null
        ? null
        : new Set(feeds.filter((f) => f.group === groupName).map((f) => f.id))

    return unmuted.filter(
      (a) =>
        (settings.showRead || !a.read || sticky.has(a.id)) &&
        (!feedId || a.feedId === feedId) &&
        (!inGroup || inGroup.has(a.feedId)),
    )
  }, [articles, unmuted, byId, searchIds, view, feedId, groupName, feeds, sticky, settings.showRead])

  const selected = useMemo(
    () => visible.find((a) => a.id === selectedId) ?? visible[0] ?? null,
    [visible, selectedId],
  )

  const unreadCount = useMemo(() => unmuted.reduce((n, a) => n + (a.read ? 0 : 1), 0), [unmuted])

  // Leave a crumb the landing page can read synchronously on the next visit.
  useEffect(() => {
    if (!ready) return
    writeGlance({ feeds: feeds.length, unread: unreadCount })
  }, [ready, feeds.length, unreadCount])

  /* Opt-in Dock badge. Nothing is sent to the shell until it has been turned on
   * once; turning it off takes the badge down. */
  const badgeShown = useRef(false)
  const dockBadge = settings.dockBadge
  useEffect(() => {
    if (!ready) return
    if (dockBadge) {
      badgeShown.current = true
      void setDockBadge(unreadCount).catch(() => {})
    } else if (badgeShown.current) {
      badgeShown.current = false
      void setDockBadge(0).catch(() => {})
    }
  }, [ready, dockBadge, unreadCount])

  /* The iPhone widget's copy of the newest unread stories. */
  const widget = useMemo(() => widgetSnapshot(unmuted, unreadCount), [unmuted, unreadCount])
  useEffect(() => {
    if (ready) void setWidget(widget).catch(() => {})
  }, [ready, widget])

  /* The rating prompt waits for a finished moment: back from an article to
   * the list, or the last unread article read. */
  const reviewMoment = useRef({ pane, unread: unreadCount })
  useEffect(() => {
    const last = reviewMoment.current
    reviewMoment.current = { pane, unread: unreadCount }
    if (!ready) return
    if ((last.pane === 'read' && pane === 'list') || (last.unread > 0 && unreadCount === 0)) askForReviewIfDue()
  }, [ready, pane, unreadCount])

  const savedCount = useMemo(() => articles.reduce((n, a) => n + (a.starred ? 1 : 0), 0), [articles])
  const unreadByFeed = useMemo(() => {
    const counts = new Map<string, number>()
    for (const article of unmuted) {
      if (article.read) continue
      counts.set(article.feedId, (counts.get(article.feedId) ?? 0) + 1)
    }
    return counts
  }, [unmuted])

  const groups = useMemo(() => groupFeeds(feeds), [feeds])

  // A folded group still has to show what is waiting inside it.
  const unreadByGroup = useMemo(() => {
    const counts = new Map<string, number>()
    for (const feed of feeds) {
      if (!feed.group) continue
      counts.set(feed.group, (counts.get(feed.group) ?? 0) + (unreadByFeed.get(feed.id) ?? 0))
    }
    return counts
  }, [feeds, unreadByFeed])

  /* ── actions ─────────────────────────────────────────────────────────── */

  const go = useCallback((
    nextView: View,
    nextFeedId: string | null = null,
    nextGroup: string | null = null,
  ) => {
    setView(nextView)
    setFeedId(nextFeedId)
    setGroupName(nextGroup)
    setSelectedId(null)
    setSticky(new Set())
    setZen(false)
    setPane('list')
  }, [])

  const setQuery = useCallback((next: string) => {
    setQueryState(next)
    setSelectedId(null)
  }, [])

  const setRead = useCallback(
    (id: string, read: boolean) => {
      if (read) setSticky((current) => new Set(current).add(id))
      mutateArticle(id, (a) => (a.read === read ? a : { ...a, read }))
    },
    [mutateArticle],
  )

  const open = useCallback(
    (id: string) => {
      setSelectedId(id)
      setPane('read')
      setRead(id, true)
      countForReview('reads')
    },
    [setRead],
  )

  const step = useCallback(
    (delta: number) => {
      setSelectedId((current) => {
        const list = visible
        if (!list.length) return null
        const index = list.findIndex((a) => a.id === (current ?? list[0]?.id))
        const next = Math.min(list.length - 1, Math.max(0, (index < 0 ? 0 : index) + delta))
        return list[next]?.id ?? current
      })
    },
    [visible],
  )

  const toggleStar = useCallback(
    (id: string) => mutateArticle(id, (a) => ({ ...a, starred: !a.starred })),
    [mutateArticle],
  )

  /* Feeds that carry only a link — Hacker News is the obvious one — leave the
   * reader with nothing to read. This goes and gets the article itself, on
   * request and never on its own. */
  const loadFullText = useCallback(
    async (id: string) => {
      const article = latest.current.articles.find((a) => a.id === id)
      if (!article?.link) throw new Error('This article has no link to follow.')

      const extracted = await extractArticle(article.link)
      const body = { id, html: extracted.html, text: extracted.text }
      const updated = { ...article, bodyChars: body.text.length }

      // Held either way, so the reader shows it the moment this returns.
      rememberBody(body)
      setArticles((list) => list.map((a) => (a.id === id ? updated : a)))

      // The archive setting governs what is kept on disk, so honour it here
      // too: with it off, the text is shown now and not written down.
      if (latest.current.settings.keepArchive) await db.saveBody(updated, body)
    },
    [],
  )

  const markAllRead = useCallback(() => {
    const ids = new Set(visible.map((a) => a.id))
    if (!ids.size) return
    const changed = latest.current.articles
      .filter((a) => ids.has(a.id) && !a.read)
      .map((a) => ({ ...a, read: true }))
    if (!changed.length) return

    const byId = new Map(changed.map((a) => [a.id, a]))
    setArticles((current) => current.map((a) => byId.get(a.id) ?? a))
    persistArticles(changed)
    setSticky(new Set())
    setSelectedId(null)

    if (!latest.current.settings.undoMarkAllRead) return
    const cleared = changed.map((a) => a.id)
    notifyWithAction(`Marked ${plural(cleared.length, 'article', 'articles')} read.`, {
      label: 'Undo',
      run: () => {
        // Work from what is there now: an article that was unsubscribed or
        // pruned in the meantime stays gone, and one already marked unread
        // is left alone.
        const live = new Map(latest.current.articles.map((a) => [a.id, a]))
        const back = cleared
          .map((id) => live.get(id))
          .filter((a): a is Article => Boolean(a?.read))
          .map((a) => ({ ...a, read: false }))
        if (!back.length) return
        const restored = new Map(back.map((a) => [a.id, a]))
        setArticles((current) => current.map((a) => restored.get(a.id) ?? a))
        persistArticles(back)
      },
    })
  }, [visible, persistArticles, notifyWithAction])

  const addFeed = useCallback(
    async (input: string, group = '') => {
      setBusy(true)
      try {
        const { url, parsed } = await resolveFeed(input)
        if (latest.current.feeds.some((f) => f.id === url)) {
          notify(`You already follow ${parsed.title || url}.`)
          return
        }
        removed.current.delete(url)
        const feed = makeFeed(url, parsed, group)
        const incoming = toArticles(feed, parsed, {
          keepArchive: latest.current.settings.keepArchive,
          existing: new Map(),
          nextSeq,
        })
        const fresh = incoming.map((i) => i.article)

        setFeeds((current) => [...current, feed].sort((a, b) => a.title.localeCompare(b.title)))
        setArticles((current) =>
          [...fresh, ...current].sort((a, b) => b.publishedAt - a.publishedAt),
        )
        note((doc) => cloud.noteFeed(doc, feed))
        await db.saveFeed(feed)
        await db.saveIncoming(incoming)
        notify(`Following ${feed.title}.`)
      } finally {
        setBusy(false)
      }
    },
    [notify, nextSeq, note],
  )

  // A page shared from Safari: find its feed and follow it, as Add a feed does.
  useEffect(() => {
    if (!ready) return
    return onSharedLinks((url) =>
      void addFeed(url).catch((caught) =>
        notify(caught instanceof Error ? caught.message : 'Could not add that feed.', 'error'),
      ),
    )
  }, [ready, addFeed, notify])

  /* A tap on the widget opens that story. */
  useEffect(() => {
    if (!ready) return
    return onWidgetOpen((id) => {
      if (!latest.current.articles.some((a) => a.id === id)) return
      go('inbox')
      open(id)
    })
  }, [ready, go, open])

  /* Letting go of a source, here or on another device. */
  const dropFeed = useCallback(
    async (id: string) => {
      const feed = latest.current.feeds.find((f) => f.id === id)
      removed.current.add(id)
      // Kept current at once: sync can drop several sources before a render.
      const rest = latest.current.feeds.filter((f) => f.id !== id)
      latest.current = { ...latest.current, feeds: rest }
      setFeeds((current) => current.filter((f) => f.id !== id))
      setArticles((current) => current.filter((a) => a.feedId !== id))
      setFeedId((current) => (current === id ? null : current))
      // Letting go of the last source in a group leaves that group nowhere to
      // point, so step back out to everything unread.
      if (feed?.group && !rest.some((f) => f.group === feed.group)) {
        setGroupName((current) => (current === feed.group ? null : current))
      }
      // Dropping the last source lands you back where you started, rather than
      // on an empty list with no way to find the suggestions again.
      if (!rest.length) setView('welcome')
      await db.deleteFeed(id)
      return feed
    },
    [],
  )

  const removeFeed = useCallback(
    async (id: string) => {
      const feed = await dropFeed(id)
      if (feed) note((doc) => cloud.noteFeed(doc, feed, true))
      notify(`Unsubscribed from ${feed?.title ?? 'that source'}.`)
    },
    [dropFeed, notify, note],
  )

  /* Feeds changed in place — a new group or a new name, here or on another
   * device. A new name follows into every article the source already has. */
  const editFeeds = useCallback(async (edited: Feed[]) => {
    const byId = new Map(edited.map((f) => [f.id, f]))
    setFeeds((current) =>
      current.map((f) => byId.get(f.id) ?? f).sort((a, b) => a.title.localeCompare(b.title)),
    )
    const renamed = latest.current.articles
      .filter((a) => byId.has(a.feedId) && a.feedTitle !== byId.get(a.feedId)!.title)
      .map((a) => ({ ...a, feedTitle: byId.get(a.feedId)!.title }))
    if (renamed.length) {
      const next = new Map(renamed.map((a) => [a.id, a]))
      setArticles((current) => current.map((a) => next.get(a.id) ?? a))
      await db.saveArticles(renamed)
    }
    await db.saveFeeds(edited)
  }, [])

  const setFeedGroup = useCallback(
    async (id: string, group: string) => {
      const trimmed = group.trim()
      const feed = latest.current.feeds.find((f) => f.id === id)
      if (!feed || feed.group === trimmed) return
      const updated = { ...feed, group: trimmed }
      // Looking at a group you have just emptied would show nothing at all.
      setGroupName((current) => (current === feed.group ? null : current))
      note((doc) => cloud.noteFeed(doc, updated))
      await editFeeds([updated])
    },
    [note, editFeeds],
  )

  const renameFeed = useCallback(
    async (id: string, title: string) => {
      const feed = latest.current.feeds.find((f) => f.id === id)
      if (!feed) return
      let name = title.trim()
      if (!name) {
        // ponytail: an empty name asks the feed for its own title, once.
        try {
          name = (await resolveFeed(feed.url)).parsed.title
        } catch {
          name = ''
        }
        name ||= feed.url
      }
      if (name === feed.title) return
      const updated = { ...feed, title: name }
      note((doc) => cloud.noteFeed(doc, updated))
      await editFeeds([updated])
    },
    [note, editFeeds],
  )

  const toggleGroup = useCallback((name: string) => {
    setSettings((current) => {
      const folded = current.collapsedGroups.includes(name)
      const next = {
        ...current,
        collapsedGroups: folded
          ? current.collapsedGroups.filter((g) => g !== name)
          : [...current.collapsedGroups, name],
      }
      void db.saveSettings(next)
      return next
    })
  }, [])

  const importOpml = useCallback(
    async (text: string) => {
      setBusy(true)
      try {
        const entries = parseOpml(text)
        const known = new Set(latest.current.feeds.map((f) => f.id))
        const incoming = entries.filter((e) => !known.has(e.url))
        if (!incoming.length) {
          notify('Every feed in that file is already here.')
          return
        }

        incoming.forEach((entry) => removed.current.delete(entry.url))
        const added: Feed[] = incoming.map((entry) => ({
          id: entry.url,
          url: entry.url,
          siteUrl: '',
          title: entry.title || entry.url,
          addedAt: Date.now(),
          // The folder the feed sat in wherever it came from. OPML carries it,
          // so a list that arrives organised stays organised.
          group: entry.group,
          lastFetchedAt: 0,
          lastError: '',
        }))

        setFeeds((current) => [...current, ...added].sort((a, b) => a.title.localeCompare(b.title)))
        note((doc) => added.forEach((feed) => cloud.noteFeed(doc, feed)))
        await db.saveFeeds(added)
        latest.current = { ...latest.current, feeds: [...latest.current.feeds, ...added] }
        notify(`Imported ${added.length} ${added.length === 1 ? 'feed' : 'feeds'}. Fetching…`)
        await ingest(added)
      } finally {
        setBusy(false)
      }
    },
    [ingest, notify, note],
  )

  const exportOpml = useCallback(() => {
    if (!latest.current.feeds.length) {
      notify('There are no feeds to export yet.')
      return
    }
    void downloadOpml(latest.current.feeds).catch(() => notify('Could not save that file.'))
  }, [notify])

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch }
      void db.saveSettings(next)
      // Honour the archive switch immediately rather than at the next refresh.
      if (patch.keepArchive === false && current.keepArchive) {
        forgetBodies()
        void db.dropArchivedBodies()
        setArticles((list) => list.map((a) => (a.bodyChars ? { ...a, bodyChars: 0 } : a)))
      }
      return next
    })
    // A shorter retention is a request to forget now, not at the next launch.
    if (patch.retention) void prune(patch.retention)
  }, [prune])

  /* ── iCloud sync ─────────────────────────────────────────────────────── */

  /* Merge with what iCloud holds, bring this device in line with the result,
   * and write the result back if it says anything iCloud did not know. */
  const syncing = useRef(false)
  const syncPass = useCallback(async () => {
    const remote = await cloudGet()
    if (!cloudDoc.current) return
    // Merged, trimmed and swapped in without an await between, so a change
    // noted meanwhile lands in the document that is kept.
    const text = cloud.serialize(cloud.merge(cloudDoc.current, cloud.parse(remote)))
    const doc = cloud.parse(text)
    cloudDoc.current = doc
    await db.setMeta('cloud', doc)

    const { feeds: localFeeds, articles: localArticles } = latest.current
    const changes = cloud.reconcile(doc, localFeeds, localArticles)

    for (const id of changes.drop) await dropFeed(id)
    if (changes.regroup.length) await editFeeds(changes.regroup)
    if (changes.articles.length || changes.saved.length) {
      const saved = changes.saved.map((a) => ({ ...a, seq: nextSeq() }))
      const byId = new Map(changes.articles.map((a) => [a.id, a]))
      setArticles((current) =>
        [...saved, ...current.map((a) => byId.get(a.id) ?? a)].sort((a, b) => b.publishedAt - a.publishedAt),
      )
      persistArticles([...changes.articles, ...saved])
    }
    if (changes.add.length) {
      changes.add.forEach((f) => removed.current.delete(f.id))
      setFeeds((current) => [...current, ...changes.add].sort((a, b) => a.title.localeCompare(b.title)))
      setView((current) => (current === 'welcome' ? 'inbox' : current))
      await db.saveFeeds(changes.add)
      latest.current = { ...latest.current, feeds: [...latest.current.feeds, ...changes.add] }
      await ingest(changes.add)
    }

    if (text !== remote) await cloudSet(text)
  }, [dropFeed, editFeeds, ingest, nextSeq, persistArticles])

  const syncCloud = useCallback(async () => {
    if (!cloudDoc.current || syncing.current) return
    syncing.current = true
    try {
      await syncPass()
    } catch {
      // Offline, or not signed in to iCloud: the next pass tries again.
    } finally {
      syncing.current = false
    }
  }, [syncPass])

  /* On: load the document, or start one from this device's library. Off:
   * forget it, so turning sync on again starts clean instead of replaying
   * stale state over changes made in between. */
  const icloudSync = settings.icloudSync
  useEffect(() => {
    if (!ready) return
    if (!icloudSync) {
      if (cloudDoc.current) {
        cloudDoc.current = null
        void db.setMeta('cloud', null)
      }
      return
    }
    void (async () => {
      cloudDoc.current ??=
        (await db.getMeta<cloud.CloudDoc>('cloud')) ??
        cloud.seed(latest.current.feeds, latest.current.articles)
    })()
    const pull = () => {
      if (document.visibilityState === 'visible') void syncCloud()
    }
    // Going to the background syncs too: iOS may never run the push timer.
    const flip = () => void syncCloud()
    const timer = window.setInterval(pull, CLOUD_POLL_MS)
    document.addEventListener('visibilitychange', flip)
    window.addEventListener('focus', pull)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', flip)
      window.removeEventListener('focus', pull)
    }
  }, [ready, icloudSync, syncCloud])

  // Push soon after anything changes — and the first pass, once turned on.
  useEffect(() => {
    if (!ready || !icloudSync) return
    const timer = window.setTimeout(() => void syncCloud(), CLOUD_PUSH_MS)
    return () => window.clearTimeout(timer)
  }, [ready, icloudSync, articles, feeds, syncCloud])

  const value: TildeStore = {
    ready, feeds, articles, settings,
    view, feedId, groupName, query, selectedId, showAdd, zen, refreshing, searching, busy, toast,
    visible, selected, unreadCount, savedCount, unreadByFeed, groups, unreadByGroup,
    go, step, open, setQuery,
    setRead, toggleStar, markAllRead, loadFullText,
    addFeed, removeFeed, setFeedGroup, renameFeed, toggleGroup, refreshAll, importOpml, exportOpml,
    update, setShowAdd, setZen, pane: pane === 'read' && !selected ? 'list' : pane, setPane, notify,
  }

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): TildeStore {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore must be used inside <StoreProvider>')
  return store
}
