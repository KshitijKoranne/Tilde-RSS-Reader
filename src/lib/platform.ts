/* The two places Tilde runs, and the few things they do differently.
 *
 * The Mac build is not a fork: it is this same bundle inside a Tauri window.
 * Everything above this file — the parser, the sanitiser, the store, every
 * component — cannot tell which one it is in. Only these four capabilities
 * have to know:
 *
 *   fetching   the web goes through /api/feed because CORS forbids the direct
 *              request; the Mac app has no such rule and calls the source
 *   saving     a browser downloads a blob; a WKWebView has nowhere to put one
 *   opening    a link inside the app window would navigate the app away
 *   files      <input type="file"> against a native panel
 *
 * Everything here is loaded lazily, so a browser never downloads the shell's
 * client code.
 */

import { version } from '../../package.json'
import type { FetchedDocument } from './fetcher'
import type { Article } from './types'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

/** Tauri injects this before any of our scripts run, so the check is safe at
 *  module scope — no waiting, no flash of the wrong interface. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** A finger is the main pointer: no hover, no hardware keyboard to speak of.
 *  Used only to drop keyboard hints that mean nothing on a touch screen. */
export function isTouch(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches
}

/** An iPhone, iPad or iPod (iPadOS reports itself as a touch-capable Mac). The
 *  layout never asks this — it follows width — only copy and file handling do. */
export function isMobile(): boolean {
  if (typeof navigator === 'undefined') return false
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

let bridge: Promise<Invoke> | null = null

function invoke(): Promise<Invoke> {
  if (!bridge) {
    bridge = import('@tauri-apps/api/core').then((module) => module.invoke as Invoke)
  }
  return bridge
}

async function command<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  return (await invoke())<T>(name, args)
}

let badgeAllowed: Promise<boolean> | null = null

/** Puts a number on the Dock or app icon; 0 takes it off. A no-op in a
 *  browser, which has no icon. Callers decide whether the badge is wanted. */
export async function setDockBadge(count: number): Promise<void> {
  if (!isDesktopApp()) return
  // iOS shows the number only once the person allows badges. Asked once; iOS
  // remembers the answer, and a "no" is changed in the Settings app.
  if (isMobile() && !(await (badgeAllowed ??= command<boolean>('allow_badge')))) return
  const { getCurrentWindow } = await import('@tauri-apps/api/window')
  await getCurrentWindow().setBadgeCount(count > 0 ? count : undefined)
}

/** The synced library as iCloud holds it; null when there is none yet. App only. */
export async function cloudGet(): Promise<string | null> {
  return command<string | null>('cloud_get')
}

export async function cloudSet(value: string): Promise<void> {
  await command<void>('cloud_set', { value })
}

/** Opens a link in the user's own browser. */
export async function openExternal(url: string): Promise<void> {
  if (!isDesktopApp()) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await command<void>('open_external', { url })
}

/** The share sheet on iPhone; elsewhere the link goes on the clipboard. */
export async function shareLink(title: string, url: string): Promise<'shared' | 'copied'> {
  if (isMobile() && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, url })
    } catch (error) {
      if ((error as Error).name !== 'AbortError') throw error
    }
    return 'shared'
  }
  await navigator.clipboard.writeText(url)
  return 'copied'
}

/** Writes text wherever this platform writes text. */
export async function saveTextFile(name: string, contents: string, mime: string): Promise<void> {
  // ponytail: iOS has no save panel; the share sheet is its "Save to Files".
  if (isMobile() && typeof navigator.share === 'function') {
    const file = new File([contents], name, { type: mime })
    if (navigator.canShare && !navigator.canShare({ files: [file] })) {
      downloadBlob(name, contents, mime)
      return
    }
    try {
      await navigator.share({ files: [file] })
    } catch (error) {
      if ((error as Error).name !== 'AbortError') throw error
    }
    return
  }
  if (isDesktopApp()) {
    await command<boolean>('save_text_file', { name, contents })
    return
  }
  downloadBlob(name, contents, mime)
}

function downloadBlob(name: string, contents: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

/** Asks for a text file and returns its contents; null when the user cancels.
 *  Desktop only — in a browser the caller opens its own file input. */
export async function pickTextFile(): Promise<string | null> {
  return command<string | null>('pick_text_file')
}

/* Connects the page to the shell. Called once, before React mounts, so that
 * the first fetch already has somewhere to go. A no-op in a browser. */
export function connectDesktopShell(): void {
  if (!isDesktopApp()) return
  countForReview('launches')

  // src/lib/fetcher.ts looks for exactly this and asks no further questions.
  window.__TILDE_NATIVE_FETCH__ = (url: string) =>
    command<FetchedDocument>('fetch_document', { url })

  // "Open original", and every link inside an article, has to leave the
  // window. Following one in place would replace Tilde with the website and
  // leave no way back — there is no address bar here.
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    const anchor = (event.target as Element | null)?.closest?.('a')
    // An HTMLAnchorElement's .href is always resolved and always a string —
    // unlike an SVG <a>, whose href is an object that would not survive being
    // parsed. Relative and in-app hrefs resolve against tauri://localhost and
    // so fall through to the router untouched.
    if (!(anchor instanceof HTMLAnchorElement)) return
    if (!/^https?:$/i.test(new URL(anchor.href, location.href).protocol)) return
    event.preventDefault()
    void openExternal(anchor.href)
  })
}

/** Takes what the shell holds for us now, and again each time it says more
 *  has arrived (a tilde:// link opened the app). App only. */
let events: Promise<typeof import('@tauri-apps/api/event')> | null = null

function onShellQueue<T>(name: string, handle: (value: T) => void): () => void {
  if (!isDesktopApp()) return () => {}
  const take = () => void command<T>(name).then(handle)
  let stop = () => {}
  void (events ??= import('@tauri-apps/api/event'))
    .then(({ listen }) => listen('shared', take))
    .then((unlisten) => (stop = unlisten))
  take()
  return () => stop()
}

/** Calls add for each page shared to Tilde from Safari, now and later. App only. */
export function onSharedLinks(add: (url: string) => void): () => void {
  return onShellQueue<string[]>('take_shared', (urls) => urls?.forEach(add))
}

/** Calls open with the article a tap on the Home Screen widget asked for. */
export function onWidgetOpen(open: (id: string) => void): () => void {
  return onShellQueue<string | null>('take_opened', (id) => id && open(id))
}

/** What the iPhone widget shows: the unread count and the newest few unread
 *  stories. A string, so an unchanged list is not sent again. */
export function widgetSnapshot(articles: Article[], count: number): string {
  const items = articles
    .filter((a) => !a.read)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, 4)
    .map((a) => ({ id: a.id, title: a.title, feed: a.feedTitle, at: a.publishedAt }))
  return JSON.stringify({ count, items })
}

/** Hands the widget its snapshot. Only the iPhone app has a widget. */
export async function setWidget(json: string): Promise<void> {
  if (isDesktopApp() && isMobile()) await command<void>('widget_set', { json })
}

export type SpeechState = 'idle' | 'speaking' | 'paused'

/** Reads text aloud. The app uses Apple's own voices through the shell,
 *  Premium ones included; a browser uses its built-in speech. */
export async function speak(text: string): Promise<void> {
  const lang = navigator.language || 'en-US'
  if (isDesktopApp()) return command<void>('speak', { text, lang })
  if (!('speechSynthesis' in window)) throw new Error('This browser cannot read aloud.')
  speechSynthesis.cancel()
  const voice = bestWebVoice(lang)
  // ponytail: one utterance per paragraph, since Chrome drops very long ones
  for (const part of text.split(/\n+/).map((t) => t.trim()).filter(Boolean)) {
    const utterance = new SpeechSynthesisUtterance(part)
    utterance.lang = lang
    if (voice) utterance.voice = voice
    speechSynthesis.speak(utterance)
  }
}

/** Pause, resume or stop reading; 'state' only asks. */
export async function speechControl(action: 'pause' | 'resume' | 'stop' | 'state'): Promise<SpeechState> {
  if (isDesktopApp()) return command<SpeechState>('speech', { action })
  if (!('speechSynthesis' in window)) return 'idle'
  if (action === 'pause') speechSynthesis.pause()
  if (action === 'resume') speechSynthesis.resume()
  if (action === 'stop') speechSynthesis.cancel()
  return speechSynthesis.paused ? 'paused' : speechSynthesis.speaking ? 'speaking' : 'idle'
}

/** The most natural voice a browser offers for the language, by its name. */
function bestWebVoice(lang: string): SpeechSynthesisVoice | undefined {
  const primary = lang.split('-')[0]
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|premium/i.test(v.name) ? 4 : 0) + (/enhanced|google/i.test(v.name) ? 2 : 0) + (v.lang === lang ? 1 : 0)
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.replace('_', '-').split('-')[0] === primary)
    .sort((a, b) => score(b) - score(a))[0]
}

/* Apple's star-rating prompt, app only. Asked once Tilde has been used for
 * real (3 launches, 10 articles), at most once per version, a moment after
 * the person finishes reading. Apple may still show nothing. */
const REVIEW_KEY = 'tilde.review'
type ReviewState = { launches: number; reads: number; asked?: string }

function reviewState(): ReviewState {
  try {
    return { launches: 0, reads: 0, ...JSON.parse(localStorage.getItem(REVIEW_KEY) ?? '{}') }
  } catch {
    return { launches: 0, reads: 0 }
  }
}

export function countForReview(what: 'launches' | 'reads'): void {
  if (!isDesktopApp()) return
  const state = reviewState()
  localStorage.setItem(REVIEW_KEY, JSON.stringify({ ...state, [what]: state[what] + 1 }))
}

/** True when it asked. Call at a calm moment, never on a tap. */
export function askForReviewIfDue(): boolean {
  if (!isDesktopApp()) return false
  const state = reviewState()
  if (state.launches < 3 || state.reads < 10 || state.asked === version) return false
  localStorage.setItem(REVIEW_KEY, JSON.stringify({ ...state, asked: version }))
  window.setTimeout(() => void command<void>('request_review').catch(() => {}), 2000)
  return true
}

/** Apple's write-a-review page for Tilde. */
export const REVIEW_URL = 'https://apps.apple.com/app/id6815928041?action=write-review'
