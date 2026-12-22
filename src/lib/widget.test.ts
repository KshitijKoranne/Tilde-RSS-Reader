import { expect, test } from 'vitest'
import { widgetSnapshot } from './platform'
import type { Article } from './types'

const article = (id: string, publishedAt: number, read = false) =>
  ({ id, title: `T${id}`, feedTitle: 'Feed', publishedAt, read }) as Article

test('the widget gets the newest four unread stories and the count', () => {
  const list = [article('a', 1), article('b', 5, true), article('c', 3), article('d', 4), article('e', 2), article('f', 6)]
  const snap = JSON.parse(widgetSnapshot(list, 5))
  expect(snap.count).toBe(5)
  expect(snap.items.map((i: { id: string }) => i.id)).toEqual(['f', 'd', 'c', 'e'])
  expect(snap.items[0]).toEqual({ id: 'f', title: 'Tf', feed: 'Feed', at: 6 })
})
