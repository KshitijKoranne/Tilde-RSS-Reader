import { describe, expect, it } from 'vitest'
import { emptyDoc, hashId, merge, noteArticles, noteFeed, parse, reconcile, seed, serialize } from './cloud'
import type { Article, Feed } from './types'

const feed = (id: string, group = ''): Feed => ({
  id, url: id, siteUrl: '', title: id, addedAt: 0, group, lastFetchedAt: 0, lastError: '',
})
const article = (id: string, over: Partial<Article> = {}): Article => ({
  id, seq: 1, feedId: 'https://a.example/feed', feedTitle: 'A', guid: id, title: id, link: 'https://a.example/' + id,
  author: '', publishedAt: 0, excerpt: '', bodyChars: 0, read: false, starred: false, fetchedAt: 0, ...over,
})

describe('cloud sync', () => {
  it('merges the same in either order, newer wins', () => {
    const a = emptyDoc()
    const b = emptyDoc()
    a.read.x = 10
    b.read.x = -20
    a.feeds['https://a.example/feed'] = { t: 5, title: 'A', group: '' }
    b.feeds['https://a.example/feed'] = { t: 5, title: '', group: '', gone: 1 }
    expect(merge(a, b)).toEqual(merge(b, a))
    expect(merge(a, b).read.x).toBe(-20)
    // A tie keeps the source.
    expect(merge(a, b).feeds['https://a.example/feed'].gone).toBeUndefined()
  })

  it('a local change beats the older remote state and survives a round trip', () => {
    const remote = seed([feed('https://a.example/feed')], [article('1', { read: true })])
    const local = parse(serialize(remote))
    noteArticles(local, [article('1', { read: false })])
    const merged = merge(local, remote)
    const changes = reconcile(merged, [feed('https://a.example/feed')], [article('1', { read: true })])
    expect(changes.articles.map((a) => a.read)).toEqual([false])
  })

  it('carries a rename, but never a title that is only the address', () => {
    const id = 'https://a.example/feed'
    const doc = emptyDoc()
    doc.feeds[id] = { t: 5, title: 'My name', group: '' }
    expect(reconcile(doc, [feed(id)], []).regroup[0].title).toBe('My name')
    doc.feeds[id] = { t: 6, title: id, group: '' }
    expect(reconcile(doc, [{ ...feed(id), title: 'Fetched' }], []).regroup).toEqual([])
  })

  it('reconciles feeds and brings in saved articles', () => {
    const doc = emptyDoc()
    noteFeed(doc, feed('https://b.example/feed', 'News'))
    noteFeed(doc, feed('https://c.example/feed'), true)
    noteFeed(doc, feed('https://a.example/feed', 'Blogs'))
    noteArticles(doc, [article('9', { starred: true })])
    const changes = reconcile(doc, [feed('https://a.example/feed'), feed('https://c.example/feed')], [])
    expect(changes.add.map((f) => [f.id, f.group])).toEqual([['https://b.example/feed', 'News']])
    expect(changes.drop).toEqual(['https://c.example/feed'])
    expect(changes.regroup.map((f) => f.group)).toEqual(['Blogs'])
    expect(changes.saved.map((a) => a.id)).toEqual(['9'])
  })

  it('drops what is not the expected shape', () => {
    const doc = parse(JSON.stringify({ v: 1, feeds: { 'file:///etc': { t: 1, group: '' } }, read: { x: 'no' }, saved: {} }))
    expect(doc).toEqual(emptyDoc())
    expect(parse('not json')).toEqual(emptyDoc())
  })

  it('trims the oldest read marks to fit', () => {
    const doc = emptyDoc()
    for (let i = 1; i <= 40_000; i++) doc.read[hashId(String(i))] = i
    const kept = parse(serialize(doc))
    expect(serialize(doc).length).toBeLessThanOrEqual(450_000)
    expect(kept.read[hashId('40000')]).toBe(40000)
    expect(kept.read[hashId('1')]).toBeUndefined()
  })
})
