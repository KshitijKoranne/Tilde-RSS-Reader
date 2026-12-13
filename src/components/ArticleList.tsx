import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { plural, shortTime } from '../lib/format'
import { isTouch } from '../lib/platform'
import { useStore } from '../lib/store'
import type { Article } from '../lib/types'
import { PaneButton } from './PaneButton'

/** How far a finger has to travel, in pixels, before it counts. */
const PULL_AT = 70
const SWIPE_AT = 80

/* A row a finger can swipe: right to mark read or unread, left to save. Moved
 * by hand rather than by React, so a swipe costs no renders. */
function SwipeRow({ article, children }: { article: Article; children: ReactNode }) {
  const store = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const now = useRef({ article, store })
  now.current = { article, store }

  useEffect(() => {
    const el = ref.current
    const row = el?.firstElementChild as HTMLElement | null
    if (!el || !row || !isTouch()) return
    let x0 = 0, y0 = 0, dx = 0
    let mode: '' | 'x' | 'y' = ''

    const start = (e: TouchEvent) => {
      x0 = e.touches[0].clientX
      y0 = e.touches[0].clientY
      dx = 0
      mode = ''
      row.style.transition = ''
    }
    const move = (e: TouchEvent) => {
      const mx = e.touches[0].clientX - x0
      const my = e.touches[0].clientY - y0
      if (!mode && Math.hypot(mx, my) > 10) mode = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'
      if (mode !== 'x') return
      dx = mx
      const { article: a } = now.current
      el.dataset.side = dx > 0 ? 'left' : 'right'
      el.dataset.label = dx > 0 ? (a.read ? 'Unread' : 'Read') : a.starred ? 'Unsave' : 'Save'
      row.style.transform = `translateX(${dx}px)`
    }
    const end = () => {
      if (mode !== 'x') return
      row.style.transition = 'transform 0.2s'
      row.style.transform = ''
      const { article: a, store: s } = now.current
      if (dx > SWIPE_AT) s.setRead(a.id, !a.read)
      else if (dx < -SWIPE_AT) s.toggleStar(a.id)
    }
    // A swipe is not a tap: never let one open the article as well.
    const click = (e: MouseEvent) => {
      if (mode === 'x') {
        e.stopPropagation()
        e.preventDefault()
        mode = ''
      }
    }

    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
      el.removeEventListener('click', click, true)
    }
  }, [])

  return (
    <div className="swipe" ref={ref}>
      {children}
    </div>
  )
}

/* Pull the list down from the top to check every source. Touch only. */
function usePullToRefresh(ref: RefObject<HTMLElement | null>, refresh: () => Promise<void>): number {
  const [pull, setPull] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || !isTouch()) return
    let y0 = -1, dist = 0
    const start = (e: TouchEvent) => {
      y0 = el.scrollTop <= 0 ? e.touches[0].clientY : -1
      dist = 0
    }
    const move = (e: TouchEvent) => {
      if (y0 < 0) return
      dist = Math.max(0, e.touches[0].clientY - y0)
      setPull(Math.min(dist, PULL_AT * 1.5))
    }
    const end = () => {
      if (y0 >= 0 && dist >= PULL_AT) void refresh()
      y0 = -1
      setPull(0)
    }
    el.addEventListener('touchstart', start, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', end)
    el.addEventListener('touchcancel', end)
    return () => {
      el.removeEventListener('touchstart', start)
      el.removeEventListener('touchmove', move)
      el.removeEventListener('touchend', end)
      el.removeEventListener('touchcancel', end)
    }
  }, [ref, refresh])
  return pull
}

const HINTS = ['j / k move', 'o open', 'm read', 's save', '/ search', 'f full screen']
// The same keys the reader answers to that the strip leaves out by default.
const ALL_HINTS = [...HINTS, 'a add', 'r refresh']

export function ArticleList() {
  const store = useStore()
  const { view, visible, selected } = store
  const bodyRef = useRef<HTMLDivElement>(null)
  const pull = usePullToRefresh(bodyRef, store.refreshAll)

  // Keyboard navigation must drag the viewport along with it.
  useEffect(() => {
    if (!selected) return
    const row = bodyRef.current?.querySelector<HTMLElement>(`[data-article-id="${CSS.escape(selected.id)}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const activeFeed = store.feeds.find((f) => f.id === store.feedId)

  const title =
    view === 'saved'
      ? 'Saved'
      : view === 'search'
        ? 'Search'
        : (activeFeed?.title ?? store.groupName ?? (store.settings.showRead ? 'All articles' : 'Unread'))

  // What "sources" means here depends on how far the list is narrowed: one
  // feed, the feeds in a group, or everything.
  const sourceCount = activeFeed
    ? 1
    : store.groupName
      ? store.feeds.filter((f) => f.group === store.groupName).length
      : store.feeds.length

  let meta: string
  if (view === 'saved') {
    meta = `${store.savedCount} kept for later`
  } else if (view === 'search') {
    meta = !store.query.trim()
      ? `${plural(store.articles.length, 'article', 'articles')} indexed`
      : store.searching
        ? 'Searching…'
        : `${plural(visible.length, 'match', 'matches')} in the archive`
  } else if (visible.length) {
    meta = `${plural(visible.length, 'article', 'articles')} · ${
      sourceCount === 1 ? 'one source' : plural(sourceCount, 'source', 'sources')
    }`
  } else if (!store.feeds.length) {
    meta = 'No sources yet'
  } else {
    meta = store.refreshing ? 'Fetching…' : 'Nothing left'
  }

  return (
    <section className="list-col">
      <header className="list-head">
        <div className="list-head-top">
          <PaneButton to="rail">Sources</PaneButton>
          <h1 className="t-h list-title" title={title}>
            {title}
          </h1>
          {view === 'inbox' && visible.length > 0 && (
            <button type="button" className="list-action" onClick={store.markAllRead}>
              Mark all read
            </button>
          )}
        </div>
        <div className="list-meta-row">
          <p className="kicker list-meta">{meta}</p>
          {view === 'inbox' && (
            <label className="kicker list-switch">
              <input
                type="checkbox"
                checked={!store.settings.showRead}
                onChange={(event) => store.update({ showRead: !event.target.checked })}
              />
              Unread only
            </label>
          )}
        </div>
        {view === 'search' && (
          <input
            className="input list-search"
            type="search"
            autoFocus
            placeholder="Search every article you have read"
            value={store.query}
            onChange={(event) => store.setQuery(event.target.value)}
          />
        )}
      </header>

      <div className="list-body scroll" ref={bodyRef}>
        {pull > 0 ? (
          <p className="kicker list-pull" style={{ height: pull }}>
            {pull >= PULL_AT ? 'Let go to refresh' : 'Pull to refresh'}
          </p>
        ) : (
          store.refreshing && isTouch() && <p className="kicker list-pull">Fetching…</p>
        )}
        {activeFeed?.lastError && <p className="list-note">{activeFeed.lastError}</p>}

        {visible.map((article) => {
          const isSelected = selected?.id === article.id
          return (
            <SwipeRow key={article.id} article={article}>
            <button
              type="button"
              data-article-id={article.id}
              className={`row${isSelected ? ' is-selected' : ''}`}
              aria-current={isSelected ? 'true' : undefined}
              onClick={() => store.open(article.id)}
            >
              <span className={`row-mark${article.read ? ' is-read' : ''}`} />
              <span className="row-text">
                <span className="kicker row-feed">
                  {[article.feedTitle, shortTime(article.publishedAt), article.starred && 'saved']
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span className={`row-title${article.read ? ' is-read' : ''}`}>{article.title}</span>
                {article.excerpt && <span className="row-excerpt">{article.excerpt}</span>}
              </span>
            </button>
            </SwipeRow>
          )
        })}
      </div>

      <footer className="list-foot">
        {store.settings.showKeyboardHints &&
          (store.settings.showAllHints ? ALL_HINTS : HINTS).map((hint) => (
            <span key={hint}>{hint}</span>
          ))}
      </footer>
    </section>
  )
}
