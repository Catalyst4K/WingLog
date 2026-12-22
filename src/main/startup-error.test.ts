import { describe, expect, it } from 'vitest'
import { describeWithCauses, MAX_REASON_CHARS, rootReason } from './startup-error'

describe('what a failure to start says', () => {
  const full = new Error('database or disk is full')
  const wrapped = new Error('Failed to run the query', { cause: full })

  it('gives the log every cause', () => {
    const text = describeWithCauses(wrapped)
    expect(text).toContain('Failed to run the query')
    expect(text).toContain('Caused by: Error: database or disk is full')
  })

  it('gives the person the innermost reason, cut when it is long', () => {
    expect(rootReason(wrapped)).toBe('database or disk is full')
    expect(rootReason('plain text')).toBe('plain text')
    expect(rootReason(new Error('x'.repeat(1000)))).toHaveLength(MAX_REASON_CHARS + 1)
  })

  it('stops at an error that names itself as its cause', () => {
    const loop = new Error('loop')
    loop.cause = loop
    expect(describeWithCauses(loop).match(/Caused by/g)).toBeNull()
  })
})
