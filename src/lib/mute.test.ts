import { describe, expect, it } from 'vitest'
import { muteTest, parseWords } from './mute'

describe('muteTest', () => {
  it('hides whole words in the title or summary, any case', () => {
    const hit = muteTest(parseWords('AI, c++ , Élection'))!
    expect(hit({ title: 'New AI model', excerpt: '' })).toBe(true)
    expect(hit({ title: 'She said hello', excerpt: '' })).toBe(false)
    expect(hit({ title: 'x', excerpt: 'learning C++ today' })).toBe(true)
    expect(hit({ title: 'élection night', excerpt: '' })).toBe(true)
    expect(muteTest(parseWords(' , '))).toBeNull()
  })
})
