import { describe, expect, it } from 'vitest'
import {
  checkedPeerTime,
  chooseWholeRow,
  isoSendTime,
  shouldApplyPulledRow,
  type WholeRow
} from './sync-rows'

const row = (
  uuid: string | null,
  updatedAt: string | null
): { uuid: string | null; updatedAt: string | null } => ({
  uuid,
  updatedAt
})

describe('shouldApplyPulledRow', () => {
  it('applies a row that is new here, or newer than the local edit', () => {
    expect(shouldApplyPulledRow(undefined, '2026-10-07T12:00:00Z')).toBe(true)
    expect(shouldApplyPulledRow(row('a', '2026-10-07T12:00:00Z'), '2026-10-07T12:00:01Z')).toBe(true)
  })

  it('keeps a local edit made at the same time or later: last write wins', () => {
    expect(shouldApplyPulledRow(row('a', '2026-10-07T12:00:01Z'), '2026-10-07T12:00:00Z')).toBe(false)
    expect(shouldApplyPulledRow(row('a', '2026-10-07T12:00:01Z'), '2026-10-07T12:00:01Z')).toBe(false)
  })

  it('applies the pulled row when either side has no time to compare', () => {
    expect(shouldApplyPulledRow(row('a', null), '2026-10-07T12:00:00Z')).toBe(true)
    expect(shouldApplyPulledRow(row('a', '2026-10-07T12:00:00Z'), undefined)).toBe(true)
  })
})

describe('chooseWholeRow', () => {
  const AT = '2026-11-11T12:00:00.000Z'
  const whole = (content: string, extra: { deletedAt?: string } = {}) => ({
    updatedAt: AT,
    content,
    ...extra
  })
  const DELETED = { deletedAt: AT }

  it('takes a row that is new here, one with no time here, or a later one, and keeps a later one of its own', () => {
    expect(chooseWholeRow(undefined, whole('a'))).toBe('take')
    expect(chooseWholeRow({ ...whole('z'), updatedAt: null }, whole('a'))).toBe('take')
    expect(chooseWholeRow({ ...whole('z'), updatedAt: '2026-11-11T11:00:00.000Z' }, whole('a'))).toBe('take')
    expect(chooseWholeRow({ ...whole('a'), updatedAt: '2026-11-11T13:00:00.000Z' }, whole('z'))).toBe('keep')
  })

  it('reads a time in SQLite’s form as the ISO time it means', () => {
    expect(chooseWholeRow({ ...whole('a'), updatedAt: '2026-11-11 13:00:00' }, whole('z'))).toBe('keep')
  })

  it.each([
    ['their content sorts later', whole('a'), whole('b'), 'stampTheirs'],
    ['this one’s content sorts later', whole('b'), whole('a'), 'stampMine'],
    ['they deleted it, whatever the content', whole('z'), whole('a', DELETED), 'stampTheirs'],
    ['it is deleted here, whatever the content', whole('a', DELETED), whole('z'), 'stampMine'],
    ['both are the same', whole('a'), whole('a'), 'keep'],
    ['both are deleted', whole('a', DELETED), whole('b', DELETED), 'keep']
  ])('at the same time, when %s', (_name, mine, theirs, expected) => {
    expect(chooseWholeRow(mine, theirs)).toBe(expected)
  })
})

describe('checkedPeerTime (audit M2)', () => {
  it('returns a real UTC time in toISOString’s form, adding the milliseconds a shorter time leaves out', () => {
    expect(checkedPeerTime('2026-11-11T10:00:00Z')).toBe('2026-11-11T10:00:00.000Z')
    expect(checkedPeerTime('2026-11-11T10:00:00.5Z')).toBe('2026-11-11T10:00:00.500Z')
    expect(checkedPeerTime('2026-11-11T10:00:00.123Z')).toBe('2026-11-11T10:00:00.123Z')
  })

  it.each([
    ['text that is not a time', 'zzzz'],
    ['an empty string', ''],
    ['a date with no time', '2026-11-11'],
    ['a time with an offset instead of Z', '2026-11-11T10:00:00+01:00'],
    ['a time with no Z', '2026-11-11T10:00:00'],
    ['four fractional digits', '2026-11-11T10:00:00.1234Z'],
    ['a month that does not exist', '2026-13-01T00:00:00Z'],
    ['an hour that does not exist', '2026-11-11T25:00:00Z'],
    ['a 31st of February', '2026-02-31T00:00:00Z'],
    ['a text with a time hidden in it', 'x2026-11-11T10:00:00Zx']
  ])('refuses %s', (_name, value) => {
    expect(checkedPeerTime(value)).toBeNull()
  })

  it.each([[null], [undefined], [12345], [{}], [['2026-11-11T10:00:00Z']]])(
    'refuses %j, which is not text',
    (value) => {
      expect(checkedPeerTime(value)).toBeNull()
    }
  )

  it('accepts any time before year 9000, however far ahead of this computer’s clock (sync-stamps.md, D2)', () => {
    expect(checkedPeerTime('2028-11-11T12:00:00.000Z')).toBe('2028-11-11T12:00:00.000Z')
    expect(checkedPeerTime('8999-12-31T23:59:59.999Z')).toBe('8999-12-31T23:59:59.999Z')
  })

  it('refuses year 9000 and later, past which the next edit could not be stamped', () => {
    expect(checkedPeerTime('9000-01-01T00:00:00.000Z')).toBeNull()
    expect(checkedPeerTime('9999-12-31T23:59:59.999Z')).toBeNull()
  })

  it('accepts any time in the past', () => {
    expect(checkedPeerTime('1999-01-01T00:00:00.000Z')).toBe('1999-01-01T00:00:00.000Z')
  })
})

describe('isoSendTime', () => {
  it("sends a time in SQLite's own form as the same UTC time in ISO form", () => {
    expect(isoSendTime('2026-09-01 16:50:31')).toBe('2026-09-01T16:50:31.000Z')
  })

  it('sends anything else exactly as it is: an ISO time, a date that does not exist, other shapes', () => {
    expect(isoSendTime('2026-09-01T16:50:31.000Z')).toBe('2026-09-01T16:50:31.000Z')
    expect(isoSendTime('2026-02-31 10:00:00')).toBe('2026-02-31 10:00:00')
    expect(isoSendTime('2026-09-01 16:50:31.5')).toBe('2026-09-01 16:50:31.5')
    expect(isoSendTime('yesterday')).toBe('yesterday')
  })
})

describe('shouldApplyPulledRow with a local time still in SQLite form', () => {
  it('compares it as the ISO time it means: a space sorts before T, so as text it would lose to any time on its date', () => {
    expect(shouldApplyPulledRow(row('a', '2026-09-01 16:50:31'), '2026-09-01T10:00:00.000Z')).toBe(false)
    expect(shouldApplyPulledRow(row('a', '2026-09-01 16:50:31'), '2026-09-01T17:00:00.000Z')).toBe(true)
  })
})
