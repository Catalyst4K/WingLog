import { describe, expect, it } from 'vitest'
import { mergeRow, normaliseFieldTimes, wholeRowTimes, type CopyOfRow } from './field-merge'

const UNITS = { operator: ['operator'], airframe: ['airframeId', 'airframeType'] }
const T1 = '2026-11-01T00:00:00.000Z'
const T2 = '2026-11-02T00:00:00.000Z'

const copy = (values: CopyOfRow['values'], times: CopyOfRow['times'] = {}): CopyOfRow => ({ values, times })
const empty = { operator: null, airframeId: null, airframeType: null }

describe('mergeRow', () => {
  it.each(['active', 'completed'])(
    'never turns a flight that is %s back into a plan, however much later the plan says it is, on either computer',
    (started) => {
      const units = { status: ['status'] }
      const flying = copy({ status: started }, { status: T1 })
      const plan = copy({ status: 'planned' }, { status: T2 })

      expect(mergeRow(flying, plan, units)).toEqual({
        changes: {},
        times: { status: T2 },
        differsFromIncoming: true
      })
      expect(mergeRow(plan, flying, units)).toEqual({
        changes: { status: started },
        times: { status: T2 },
        differsFromIncoming: false
      })
    }
  )

  it('lets the later time decide between a plan and an abandoned flight', () => {
    const units = { status: ['status'] }
    const abandoned = copy({ status: 'abandoned' }, { status: T1 })
    const plan = copy({ status: 'planned' }, { status: T2 })

    expect(mergeRow(abandoned, plan, units).changes).toEqual({ status: 'planned' })
  })

  it('takes each unit from the copy that changed it later', () => {
    const mine = copy({ ...empty, operator: 'Old', airframeId: 'a1' }, { operator: T1, airframe: T2 })
    const theirs = copy({ ...empty, operator: 'New', airframeId: 'a0' }, { operator: T2, airframe: T1 })

    expect(mergeRow(mine, theirs, UNITS)).toEqual({
      changes: { operator: 'New' },
      times: { operator: T2, airframe: T2 },
      differsFromIncoming: true
    })
  })

  it('lets a unit with a time beat one without, even an empty one that was cleared on purpose', () => {
    const mine = copy({ ...empty, operator: 'Filled' })
    const theirs = copy(empty, { operator: T1 })

    expect(mergeRow(mine, theirs, UNITS).changes).toEqual({ operator: null })
  })

  it('never lets an untimed empty value replace a filled one', () => {
    const mine = copy({ ...empty, operator: 'Filled' }, { operator: T1 })

    expect(mergeRow(mine, copy(empty), UNITS)).toMatchObject({ changes: {}, differsFromIncoming: true })
  })

  it('gives an untimed filled value to the copy that has none', () => {
    const theirs = copy({ ...empty, operator: 'Filled' })

    expect(mergeRow(copy(empty), theirs, UNITS)).toMatchObject({
      changes: { operator: 'Filled' },
      differsFromIncoming: false
    })
  })

  it('moves the columns of a unit together, its empty ones too', () => {
    const mine = copy({ ...empty, airframeId: 'custom' }, { airframe: T1 })
    const theirs = copy({ ...empty, airframeType: 'A35K' }, { airframe: T2 })

    expect(mergeRow(mine, theirs, UNITS).changes).toEqual({ airframeId: null, airframeType: 'A35K' })
  })

  it.each([
    ['two times alike', { operator: T1 }],
    ['neither timed', {}]
  ])('settles two different filled values the same way from either side, with %s', (_name, times) => {
    const one = copy({ ...empty, operator: 'Alpha' }, times)
    const other = copy({ ...empty, operator: 'Bravo' }, times)

    const here = { ...one.values, ...mergeRow(one, other, UNITS).changes }
    const there = { ...other.values, ...mergeRow(other, one, UNITS).changes }

    expect(here).toEqual(there)
  })

  it('keeps the later time for a value both hold, which is no difference', () => {
    const mine = copy({ ...empty, operator: 'Same' }, { operator: T1 })
    const theirs = copy({ ...empty, operator: 'Same' }, { operator: T2 })

    expect(mergeRow(mine, theirs, UNITS)).toEqual({
      changes: {},
      times: { operator: T2 },
      differsFromIncoming: false
    })
  })

  it('leaves two local parent ids as each computer has them at equal times, and takes a later one', () => {
    const units = { aircraftId: ['aircraftId'] }
    const mine = copy({ aircraftId: 1 }, { aircraftId: T1 })

    expect(mergeRow(mine, copy({ aircraftId: 2 }, { aircraftId: T1 }), units)).toMatchObject({
      changes: {},
      differsFromIncoming: false
    })
    expect(mergeRow(mine, copy({ aircraftId: 2 }, { aircraftId: T2 }), units).changes).toEqual({
      aircraftId: 2
    })
  })

  it('takes no time for a column the incoming row does not have, so the old value never looks newer', () => {
    const mine = copy({ operator: 'Old name' }, { operator: T1 })

    expect(mergeRow(mine, copy({}, { operator: T2 }), { operator: ['operator'] }).times).toEqual({
      operator: T1
    })
  })

  it('leaves out a column the incoming row does not have', () => {
    const mine = copy({ ...empty, operator: 'Mine', airframeId: 'a1' }, { operator: T2 })

    expect(mergeRow(mine, copy({ operator: 'Mine' }, { operator: T2 }), UNITS)).toMatchObject({
      changes: {},
      differsFromIncoming: false
    })
  })
})

describe('normaliseFieldTimes', () => {
  it('keeps only known units with a real time, none later than the row', () => {
    const raw = JSON.stringify({
      operator: '2026-11-01T00:00:00Z',
      airframe: '2030-01-01T00:00:00.000Z',
      somethingElse: T1
    })

    expect(normaliseFieldTimes(raw, UNITS, T2)).toEqual({ operator: T1, airframe: T2 })
  })

  it.each([undefined, null, 'not json', '[]', 3, { operator: 'yesterday' }, { operator: 5 }])(
    'reads nothing from %j',
    (raw) => {
      expect(normaliseFieldTimes(raw, UNITS, T2)).toEqual({})
    }
  )
})

describe('wholeRowTimes', () => {
  it('times each unit that holds anything', () => {
    expect(wholeRowTimes({ ...empty, airframeType: 'A35K' }, UNITS, T1)).toEqual({ airframe: T1 })
  })
})

describe('mergeRow, two different parents with the same time (sync-stamps.md)', () => {
  const units = { aircraftId: ['aircraftId'] }
  /** A copy naming local aircraft `id`, which every computer calls `name`. */
  const parented = (id: number | null, uuid?: string, time: string | undefined = T1): CopyOfRow => ({
    values: { aircraftId: id },
    times: time === undefined ? {} : { aircraftId: time },
    parents: uuid === undefined ? {} : { aircraftId: uuid }
  })

  it('takes the parent whose name sorts later, from either side, whatever the local ids are', () => {
    expect(mergeRow(parented(9, 'aaa'), parented(2, 'bbb'), units)).toMatchObject({
      changes: { aircraftId: 2 },
      differsFromIncoming: false
    })
    expect(mergeRow(parented(2, 'bbb'), parented(9, 'aaa'), units)).toMatchObject({
      changes: {},
      differsFromIncoming: true
    })
  })

  it.each([
    ['this computer’s name for it is unknown', parented(9), parented(2, 'bbb')],
    ['the sender named none', parented(9, 'aaa'), parented(2)],
    ['both name the same aircraft', parented(9, 'aaa'), parented(2, 'aaa')],
    ['neither field has a time', parented(9, 'aaa', undefined), parented(2, 'bbb', undefined)]
  ])('keeps each its own, and sends nothing, when %s', (_name, mine, theirs) => {
    expect(mergeRow(mine, theirs, units)).toMatchObject({ changes: {}, differsFromIncoming: false })
  })

  it('lets a filled parent beat an empty one, as any field does', () => {
    expect(mergeRow(parented(null), parented(2, 'bbb'), units).changes).toEqual({ aircraftId: 2 })
  })
})
