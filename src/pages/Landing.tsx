import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { TildeMark } from '../components/TildeMark'
import { Brand, Tilde } from '../components/Wordmark'
import { readGlance } from '../lib/glance'
import '../styles/landing.css'

const REPO = 'https://github.com/KshitijKoranne/Tilde-RSS-Reader'
const MAC_RELEASE = `${REPO}/releases/latest`
const MAC_APP_STORE = 'https://apps.apple.com/app/id6815928041'

/** Store-badge style download link to the Mac App Store listing. Generic laptop
 *  glyph: no Apple marks here. */
function MacDownload() {
  return (
    <a href={MAC_APP_STORE} className="dl-badge" aria-label="Download Tilde on the Mac App Store">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <rect x="4" y="5" width="16" height="11" rx="1.5" />
        <path d="M2 19h20" strokeLinecap="round" />
      </svg>
      <span className="dl-badge-text">
        <small>Download on the</small>
        <strong>Mac App Store</strong>
      </span>
    </a>
  )
}

// ponytail: one universal purchase, so iPhone and Mac share the listing.
const IOS_APP_STORE: string | null = MAC_APP_STORE

function IosDownload() {
  const body = (
    <>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <rect x="7" y="2.5" width="10" height="19" rx="2.2" />
        <path d="M11 18.5h2" strokeLinecap="round" />
      </svg>
      <span className="dl-badge-text">
        <small>{IOS_APP_STORE ? 'Download on the' : 'Coming soon to the'}</small>
        <strong>App Store</strong>
      </span>
    </>
  )
  return IOS_APP_STORE ? (
    <a href={IOS_APP_STORE} className="dl-badge" aria-label="Download Tilde on the App Store">
      {body}
    </a>
  ) : (
    <span className="dl-badge dl-badge-soon" role="note" aria-label="Tilde for iPhone is coming soon to the App Store">
      {body}
    </span>
  )
}

/* iPadOS reports itself as a Mac, so the touch count is the tiebreaker. It
 * only decides whether the hero offers the download — the section below always
 * does, because someone on a phone may well be choosing for their laptop. */
function onMac(): boolean {
  if (typeof navigator === 'undefined') return false
  const mac = /Mac/i.test(navigator.platform || '') || /Mac OS X/i.test(navigator.userAgent)
  return mac && navigator.maxTouchPoints <= 1
}

const FACTS = [
  { value: 'Free', label: 'No paid tier, no trial' },
  { value: 'No sign-up', label: 'Nothing to create or cancel' },
  { value: 'Yours', label: 'Your reading stays on your device' },
  { value: 'Quiet', label: 'No ads, no trackers, no suggestions' },
]

const REASONS: { num: string; title: string; body: ReactNode }[] = [
  {
    num: '01',
    title: 'You actually finish',
    body: (
      <>
        Most readers scroll forever. <Tilde /> shows what is new since you last looked, and once you
        have read it the list is empty and says so. Nothing refills it to keep you busy.
      </>
    ),
  },
  {
    num: '02',
    title: 'You choose what shows up',
    body: (
      <>
        Paste a link to any site, or bring your whole list over from another reader in one file.{' '}
        <Tilde /> never reorders your feeds or slips in posts you did not ask for.
      </>
    ),
  },
  {
    num: '03',
    title: 'You can find it again',
    body: (
      <>
        Every article you open is saved on your own computer, in full. Search a half-remembered
        phrase months later and it is still there — even if the site that published it is gone.
      </>
    ),
  },
]

const COMPARISON = [
  ['Account', 'Not needed', 'Required'],
  ['Where your reading lives', 'On your device', 'On their servers'],
  ['Cost', 'Free', 'Free tier, then a subscription'],
  ['Suggested or sponsored posts', 'None', 'Common'],
  ['Taking your feeds elsewhere', 'One file, any time', 'Sometimes limited'],
]

const KEYS = [
  [
    ['j / k', 'Next, previous article'],
    ['o', 'Open it'],
    ['m', 'Mark read or unread'],
  ],
  [
    ['s', 'Save for later'],
    ['/', 'Search everything you have read'],
    ['a', 'Add a site'],
  ],
]

export function Landing() {
  // Read once, before first paint, so the button never swaps under the cursor.
  const [glance] = useState(readGlance)
  const [mac] = useState(onMac)
  const returning = (glance?.feeds ?? 0) > 0
  const unread = glance?.unread ?? 0

  useEffect(() => {
    document.title = 'Tilde — a free RSS reader for Mac and the web'
  }, [])

  // The Blog menu is a native <details>; close it on an outside click or Esc.
  useEffect(() => {
    const close = (e: Event) => {
      const menu = document.querySelector<HTMLDetailsElement>('.nav-menu')
      if (!menu?.open) return
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'click' && menu.contains(e.target as Node)) return
      menu.open = false
    }
    document.addEventListener('click', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', close)
    }
  }, [])

  return (
    <div className="landing">
      <nav className="nav">
        <span className="nav-brand">
          <Brand size={22} />
        </span>
        <a href="#why">
          Why <Tilde />
        </a>
        <a href="#compare">How it compares</a>
        <a href="#mac">Mac and iPhone</a>
        <a href="#keys">Shortcuts</a>
        <details className="nav-menu">
          <summary>Blog</summary>
          <div className="nav-menu-list">
            <a href="/free-rss-reader-mac.html">Free RSS reader for Mac</a>
            <a href="/rss-reader-no-account.html">RSS reader without an account</a>
            <a href="/import-opml.html">Import OPML from another reader</a>
          </div>
        </details>
        <Link to="/app" className="btn btn-primary" style={{ marginLeft: 'auto' }}>
          <span className="btn-label">
            {returning ? (
              'Continue reading'
            ) : (
              <>
                Open <Tilde />
              </>
            )}
          </span>
        </Link>
      </nav>

      <div className="wrap">
        <section className="hero">
          <h1 className="t-display">
            <span>All the sites you read.</span>
            <span className="hero-accent">In one place.</span>
          </h1>
          <p className="hero-lede">
            <Tilde /> collects new posts from the blogs, news sites and newsletters you pick — and
            nothing else. It is free, there is no account, and everything stays on your own device.
          </p>
          <p className="hero-lede">
            You will reach the end. No endless scroll, no algorithm deciding what you see, and
            nothing recommended to you.
          </p>
          <div className="hero-cta">
            <Link to="/app" className="btn btn-primary">
              <TildeMark size={16} />
              <span className="btn-label">
                {returning ? (
                  unread > 0 ? (
                    `Continue reading — ${unread} unread`
                  ) : (
                    'Continue reading'
                  )
                ) : (
                  <>
                    Open <Tilde />
                  </>
                )}
              </span>
            </Link>
            {mac ? (
              <MacDownload />
            ) : (
              <a href="#why" className="btn btn-secondary">
                <span className="btn-label">How it works</span>
              </a>
            )}
          </div>
          <p className="hero-note">
            Free everywhere — the same reader in a browser tab, in your Dock, and on your iPhone.{' '}
            <a href="#mac">What is the difference?</a>
          </p>
        </section>

        <hr className="hr" />

        <section className="stats">
          <div className="stats-grid">
            {FACTS.map((fact) => (
              <div key={fact.label}>
                <p className="t-display stat-num">{fact.value}</p>
                <p className="stat-label">{fact.label}</p>
              </div>
            ))}
          </div>
        </section>

        <hr className="hr" />

        <section id="why" className="features">
          <span className="eyebrow">Why people use it</span>
          {REASONS.map((item) => (
            <div className="feature" key={item.num}>
              <p className="t-display feature-num">{item.num}</p>
              <h2 className="t-display">{item.title}</h2>
              <p>{item.body}</p>
            </div>
          ))}
        </section>

        <hr className="hr" />

        <section id="compare" className="compare">
          <span className="eyebrow">How it compares</span>
          <h2 className="t-display">
            <Tilde /> and a typical cloud reader
          </h2>
          <div className="compare-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th />
                  <th className="compare-brand">
                    <Tilde />
                  </th>
                  <th>Typical cloud reader</th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map(([label, tilde, other]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className="compare-yes">{tilde}</td>
                    <td className="compare-other">{other}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="compare-note">
            <Tilde /> is a web page, so there is nothing to install — and a Mac app and an iPhone
            app, if you would rather have it in the Dock or in your pocket. Open either one, add a few sites, and it remembers them next
            time.
          </p>
        </section>

        <hr className="hr" />

        <section id="mac" className="choose">
          <span className="eyebrow">Three ways to read</span>
          <h2 className="t-display">In a browser, in your Dock, or in your pocket</h2>
          <p className="choose-lede">
            The same reader every time — same feeds, same articles kept on your own device. What
            changes is where it runs.
          </p>

          <div className="choose-grid">
            <article className="choose-card">
              <span className="kicker">On the web</span>
              <h3 className="t-display">Nothing to install</h3>
              <ul className="choose-list">
                <li>Opens in any browser, on any computer</li>
                <li>Your reading is kept in that browser, on that machine</li>
                <li>
                  Feeds arrive through <Tilde />&rsquo;s own proxy, because a browser is not allowed
                  to request them directly
                </li>
              </ul>
              <Link to="/app" className="btn btn-primary">
                <TildeMark size={16} />
                <span className="btn-label">
                  {returning ? 'Continue reading' : <>Open <Tilde /></>}
                </span>
              </Link>
              <p className="choose-foot">Free. No account. Works today.</p>
            </article>

            <article className="choose-card">
              <span className="kicker">On macOS</span>
              <h3 className="t-display">A real app</h3>
              <ul className="choose-list">
                <li>Lives in the Dock and in &#8984;-Tab, like anything else you use</li>
                <li>Fetches every source directly — no proxy in the middle at all</li>
                <li>Opens and reads with the network off, every time, not just when a cache agrees</li>
              </ul>
              <MacDownload />
              <p className="choose-foot">
                Free. One universal build for Apple silicon and Intel. macOS 12 or later. Prefer a
                direct file?{' '}
                <a href={MAC_RELEASE} target="_blank" rel="noopener noreferrer">
                  Download it from GitHub
                </a>
                .
              </p>
            </article>

            <article className="choose-card">
              <span className="kicker">On iPhone</span>
              <h3 className="t-display">Made for the phone in your hand</h3>
              <ul className="choose-list">
                <li>One pane at a time: your sources, then the list, then the article</li>
                <li>
                  Made for iPhone Duo too — the layout follows the screen as the phone folds and
                  opens, and the inner display gets a wider view with the list and article side by side
                </li>
                <li>Import and export your OPML list through the iOS share sheet</li>
              </ul>
              <IosDownload />
              <p className="choose-foot">
                Free. No account. For iPhone and iPhone Duo, iOS 16.4 or later.
              </p>
            </article>
          </div>

          <p className="compare-note">
            New features reach the web first, so it is always the most up-to-date version of{' '}
            <Tilde />. The Mac and iPhone apps follow soon after, once each update clears App Store
            review.
          </p>
        </section>

        <section id="keys" className="keys">
          <span className="eyebrow">Built for the keyboard</span>
          <h2 className="t-display">One key for everything</h2>
          <div className="keys-grid">
            {KEYS.map((group, index) => (
              <table className="table" key={index}>
                <tbody>
                  {group.map(([key, description]) => (
                    <tr key={key}>
                      <td>{key}</td>
                      <td>{description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
        </section>
      </div>

      <section className="band">
        <div className="band-inner">
          <h3 className="t-display">
            {returning ? (
              <>
                <span>Pick up</span>
                <span>where you left off.</span>
              </>
            ) : (
              <>
                <span>Start reading.</span>
                <span>It takes a minute.</span>
              </>
            )}
          </h3>
          <div className="band-cta">
            <Link to="/app" className="btn btn-ghost">
              <TildeMark size={18} />
              <span className="btn-label">
                {returning ? (
                  'Continue reading'
                ) : (
                  <>
                    Open <Tilde /> — free, no account
                  </>
                )}
              </span>
            </Link>
            <MacDownload />
          </div>
        </div>
      </section>

      <div className="wrap">
        <footer>
          <Brand size={18} />
          <span>a calm reader for the sites you choose.</span>
          <span className="footer-by">
            <a href="/support.html">Support</a> ·{' '}
            <a href="/privacy.html">Privacy</a> ·{' '}
            <a href="/changelog.html">Changelog</a> ·{' '}
            Made by{' '}
            <a href="https://kjrlabs.in" target="_blank" rel="noopener noreferrer">
              KJR Labs
            </a>
          </span>
        </footer>
      </div>
    </div>
  )
}
