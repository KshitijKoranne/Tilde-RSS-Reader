import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react'
import { groupNames } from '../lib/feeds'
import { hostOf } from '../lib/format'
import { REVIEW_URL, isDesktopApp, isMobile, isTouch, pickTextFile } from '../lib/platform'
import { parseWords } from '../lib/mute'
import { useStore } from '../lib/store'
import type {
  Feed,
  ListDensity,
  ReaderFont,
  ReaderSize,
  Retention,
  Settings,
} from '../lib/types'
import { PaneButton } from './PaneButton'
import { Suggestions } from './Suggestions'
import { Tilde } from './Wordmark'

const FONT_NOTES: Record<ReaderFont, string> = {
  Archivo: 'The system face — the interface and the article set in one voice.',
  Newsreader: 'A serif cut for long reading; the default in the reader.',
  'Plex Mono': 'Fixed width, for code-heavy sources and short posts.',
}

const FONTS: ReaderFont[] = ['Archivo', 'Newsreader', 'Plex Mono']
const SIZES: ReaderSize[] = ['Small', 'Regular', 'Large']
const DENSITIES: ListDensity[] = ['Comfortable', 'Compact']
const RETENTIONS: Retention[] = ['Keep everything', '1 year', '6 months', '3 months']

const TOGGLES: { key: keyof Settings; label: string; note: string; appOnly?: boolean; keyboardOnly?: boolean }[] = [
  {
    key: 'markReadOnScroll',
    label: 'Mark read when scrolled past',
    note: 'In the reader only — the list never marks on its own.',
  },
  {
    key: 'loadImages',
    label: 'Load remote images',
    note: 'Off by default, because images carry trackers.',
  },
  {
    key: 'keepArchive',
    label: 'Keep a local full-text archive',
    note: 'Roughly 40 MB per year of ordinary reading. Turning this off erases the bodies already stored.',
  },
  {
    key: 'showKeyboardHints',
    label: 'Show the shortcut strip',
    note: 'The row of key hints under the article list.',
    keyboardOnly: true,
  },
  {
    key: 'showAllHints',
    label: 'Show every shortcut in the strip',
    note: 'Adds a to add a source and r to refresh. Needs the shortcut strip above.',
    keyboardOnly: true,
  },
  {
    key: 'undoMarkAllRead',
    label: 'Offer to undo Mark all read',
    note: 'A button stays on screen for a few seconds after you clear a list.',
  },
  {
    key: 'refreshOnFocus',
    label: 'Refresh when you come back to Tilde',
    note: 'Checks your sources on return if the last check was over five minutes ago. The 15-minute refresh carries on either way.',
  },
  isMobile()
    ? {
        key: 'dockBadge',
        label: 'Show the unread count on the app icon',
        note: 'iPhone asks once to allow badges. If you said no, turn Badges on for Tilde in Settings, Notifications.',
        appOnly: true,
      }
    : {
        key: 'dockBadge',
        label: 'Show the unread count on the Dock icon',
        note: 'Off by default. Tilde never nags unless you ask it to.',
        appOnly: true,
      },
  {
    key: 'icloudSync',
    label: 'Sync with iCloud',
    note: 'Keeps your sources, what you have read and what you saved the same on your Mac and iPhone. Turn it on on each one. Uses your own iCloud account; there is still no Tilde account.',
    appOnly: true,
  },
]

/* One subscription. The group field is a plain text box backed by the names
 * already in use: type to make a new group, pick to join an existing one, and
 * clear it to move the source back out to the top level. There is nothing to
 * create or delete separately, because a group is only ever the name its
 * members carry. */
function SubscriptionRow({ feed }: { feed: Feed }) {
  const store = useStore()
  const [group, setGroup] = useState(feed.group)
  const [name, setName] = useState(feed.title)

  // A rename or an OPML import can change these underneath the fields.
  useEffect(() => setGroup(feed.group), [feed.group])
  useEffect(() => setName(feed.title), [feed.title])

  const blurOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }

  const commit = () => {
    if (group.trim() !== feed.group) void store.setFeedGroup(feed.id, group)
  }

  return (
    <div className="set-feed">
      <input
        className="input set-feed-name"
        type="text"
        aria-label={`Name for ${feed.title}`}
        title="Rename this source. Clear it to use the feed's own name."
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => name.trim() !== feed.title && void store.renameFeed(feed.id, name)}
        onKeyDown={blurOnEnter}
      />
      <span className={`set-feed-url${feed.lastError ? ' set-feed-error' : ''}`}>
        {feed.lastError || hostOf(feed.url)}
      </span>
      <input
        className="input set-feed-group"
        type="text"
        list="set-group-names"
        placeholder="No group"
        aria-label={`Group for ${feed.title}`}
        value={group}
        onChange={(event) => setGroup(event.target.value)}
        onBlur={commit}
        onKeyDown={blurOnEnter}
      />
      <button
        type="button"
        className="list-action"
        aria-label={`Unsubscribe from ${feed.title}`}
        onClick={() => void store.removeFeed(feed.id)}
      >
        Unsubscribe
      </button>
    </div>
  )
}

export function SettingsView() {
  const store = useStore()
  const { settings } = store
  const [url, setUrl] = useState('')
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null)
  const [muteText, setMuteText] = useState(settings.mutedWords.join(', '))
  const fileRef = useRef<HTMLInputElement>(null)

  const subscribe = async (event: FormEvent) => {
    event.preventDefault()
    setStatus(null)
    try {
      await store.addFeed(url)
      setUrl('')
    } catch (caught) {
      setStatus({
        text: caught instanceof Error ? caught.message : 'Could not add that feed.',
        error: true,
      })
    }
  }

  const ingestOpml = async (read: () => Promise<string | null>) => {
    setStatus(null)
    try {
      const text = await read()
      if (text !== null) await store.importOpml(text)
    } catch (caught) {
      setStatus({
        text: caught instanceof Error ? caught.message : 'Could not read that file.',
        error: true,
      })
    }
  }

  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await ingestOpml(() => file.text())
  }

  // The Mac app asks the system for the file; the browser has its own input,
  // and so does iOS (its web view opens the Files picker for it).
  const chooseFile = () => {
    if (isDesktopApp() && !isMobile()) void ingestOpml(pickTextFile)
    else fileRef.current?.click()
  }

  return (
    <section className="settings-col">
      <header className="settings-head">
        <PaneButton to="rail">Sources</PaneButton>
        <h1 className="t-h">Settings</h1>
        <span className="kicker">Stored on this device</span>
      </header>

      <div className="settings-body scroll">
        <span className="kicker set-legend">Reading</span>
        <div className="set-group">
          <div>
            <span id="set-font-l" className="kicker set-label">Reading typeface</span>
            <div className="seg" role="group" aria-labelledby="set-font-l">
              {FONTS.map((font) => (
                <button
                  key={font}
                  type="button"
                  className="seg-opt"
                  data-face={font}
                  aria-pressed={settings.font === font}
                  onClick={() => store.update({ font })}
                >
                  {font}
                </button>
              ))}
            </div>
            <p className="set-note">{FONT_NOTES[settings.font]}</p>
          </div>

          <div>
            <span id="set-size-l" className="kicker set-label">Text size in the reader</span>
            <div className="seg" role="group" aria-labelledby="set-size-l">
              {SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  className="seg-opt"
                  aria-pressed={settings.size === size}
                  onClick={() => store.update({ size })}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span id="set-density-l" className="kicker set-label">List density</span>
            <div className="seg" role="group" aria-labelledby="set-density-l">
              {DENSITIES.map((density) => (
                <button
                  key={density}
                  type="button"
                  className="seg-opt"
                  aria-pressed={settings.density === density}
                  onClick={() => store.update({ density })}
                >
                  {density}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span id="set-keep-l" className="kicker set-label">Keep articles for</span>
            <div className="seg" role="group" aria-labelledby="set-keep-l">
              {RETENTIONS.map((retention) => (
                <button
                  key={retention}
                  type="button"
                  className="seg-opt"
                  aria-pressed={settings.retention === retention}
                  onClick={() => store.update({ retention })}
                >
                  {retention}
                </button>
              ))}
            </div>
            <p className="set-note">
              {settings.retention === 'Keep everything'
                ? 'Nothing is ever thrown away. Search reaches back as far as you have been reading.'
                : 'Articles older than this are let go once you have read them. Anything you saved is kept, whatever its age.'}
            </p>
          </div>

          <div className="field">
            <label className="kicker set-label" htmlFor="set-mute">Mute words</label>
            <input
              id="set-mute"
              className="input"
              placeholder="crypto, election, spoilers"
              value={muteText}
              autoCapitalize="off"
              onChange={(event) => {
                setMuteText(event.target.value)
                store.update({ mutedWords: parseWords(event.target.value) })
              }}
            />
            <p className="set-note">Articles with any of these words in the title or summary stay out of your list. Separate words with commas.</p>
          </div>

          {TOGGLES.filter(
            (toggle) =>
              (!toggle.appOnly || isDesktopApp()) && !(toggle.keyboardOnly && isTouch()),
          ).map((toggle) => (
            <button
              key={toggle.key}
              type="button"
              className="check"
              aria-pressed={Boolean(settings[toggle.key])}
              onClick={() => store.update({ [toggle.key]: !settings[toggle.key] } as Partial<Settings>)}
            >
              <span className="check-box" />
              <span>
                <span className="check-label">{toggle.label}</span>
                <span className="check-note">{toggle.note}</span>
              </span>
            </button>
          ))}
        </div>

        <span className="kicker set-legend">Sources</span>
        <form className="set-row" onSubmit={subscribe}>
          <div className="field">
            <label htmlFor="set-url">Feed URL</label>
            <input
              id="set-url"
              className="input"
              type="text"
              inputMode="url"
              placeholder="https://example.com/feed.xml"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={store.busy || !url.trim()}>
            {store.busy ? 'Looking…' : 'Subscribe'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={chooseFile}
            disabled={store.busy}
          >
            Import OPML
          </button>
          <button type="button" className="btn btn-ghost" onClick={store.exportOpml}>
            Export OPML
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".opml,.xml,text/xml,application/xml"
            hidden
            onChange={(event) => void importFile(event)}
          />
          {status && (
            <p className={`set-status${status.error ? ' is-error' : ''}`}>{status.text}</p>
          )}
        </form>

        <span className="kicker set-legend">
          {store.feeds.length} {store.feeds.length === 1 ? 'subscription' : 'subscriptions'}
        </span>
        <datalist id="set-group-names">
          {groupNames(store.feeds).map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="set-feeds">
          {store.feeds.length === 0 && <p className="set-prose">Nothing yet.</p>}
          {store.groups.map((group) => (
            <div className="set-feed-group-block" key={group.name || '\u0000ungrouped'}>
              {group.name && <span className="kicker set-group-name">{group.name}</span>}
              {group.feeds.map((feed) => (
                <SubscriptionRow key={feed.id} feed={feed} />
              ))}
            </div>
          ))}
        </div>

        <span className="kicker set-legend">Suggested</span>
        <div className="set-feeds">
          <Suggestions compact />
        </div>

        {isDesktopApp() && (
          <>
            <span className="kicker set-legend">Enjoying Tilde?</span>
            <p className="set-prose">
              A rating on the App Store helps other people find <Tilde />.{' '}
              <a href={REVIEW_URL}>Rate Tilde</a>
            </p>
          </>
        )}

        <span className="kicker set-legend">Privacy</span>
        {isDesktopApp() && isMobile() ? (
          <p className="set-prose">
            <Tilde /> fetches your feeds and keeps every article in a local index on this device.
            There is no <Tilde /> account, no analytics, and nothing is stored on a server. Each
            source is requested directly from your device. If you turn on iCloud sync, your sources, read marks and saved articles also go to your own iCloud. Deleting <Tilde /> removes everything.{' '}
            <a href="https://tilde.kjrlabs.in/privacy.html">Privacy policy</a>
          </p>
        ) : isDesktopApp() ? (
          <p className="set-prose">
            <Tilde /> fetches your feeds and keeps every article in a local index on this Mac.
            There is no <Tilde /> account, no analytics, and nothing is stored on a server. Each
            source is requested directly from your Mac. If you turn on iCloud sync, your sources, read marks and saved articles also go to your own iCloud. The index lives in a folder named{' '}
            <code>in.kjrlabs.tilde</code> inside <code>~/Library</code>, which macOS keeps even after{' '}
            <Tilde /> is moved to the Trash; delete that folder to remove everything.{' '}
            <a href="https://tilde.kjrlabs.in/privacy.html">Privacy policy</a>
          </p>
        ) : (
          <p className="set-prose">
            <Tilde /> fetches your feeds and keeps every article in a local index in this browser.
            There is no <Tilde /> account, no analytics, and nothing is stored on a server. On the
            web the fetch passes through this project's own proxy — the only step that exists
            because browsers cannot request feeds directly — and that proxy writes no logs of its own. Clearing
            this site's data deletes everything.
          </p>
        )}
      </div>
    </section>
  )
}
