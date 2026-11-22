import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { StoreProvider } from '../lib/store'
import { SUGGESTED_GROUPS } from '../lib/suggested'
import { Suggestions } from './Suggestions'

afterEach(cleanup)

// A screen reader lists buttons by name alone, so each one must say which source it adds.
it('names every Subscribe button after its source', async () => {
  render(
    <StoreProvider>
      <Suggestions />
    </StoreProvider>,
  )
  const feeds = SUGGESTED_GROUPS.flatMap((group) => group.feeds)
  for (const feed of feeds) {
    expect((await screen.findByRole('button', { name: `Subscribe to ${feed.title}` })).textContent).toBe('Subscribe')
  }
  const names = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))
  expect(new Set(names).size).toBe(feeds.length)
})
