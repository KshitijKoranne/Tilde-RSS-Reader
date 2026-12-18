import { beforeEach, expect, test, vi } from 'vitest'
import { askForReviewIfDue, countForReview } from './platform'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
})

test('asks only after real use, and once per version', () => {
  const use = (launches: number, reads: number) => {
    for (let i = 0; i < launches; i++) countForReview('launches')
    for (let i = 0; i < reads; i++) countForReview('reads')
  }
  use(2, 10)
  expect(askForReviewIfDue()).toBe(false)
  use(1, 0)
  expect(askForReviewIfDue()).toBe(true)
  expect(askForReviewIfDue()).toBe(false)
})

test('never in a browser', () => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  countForReview('launches')
  expect(localStorage.length).toBe(0)
  expect(askForReviewIfDue()).toBe(false)
})
