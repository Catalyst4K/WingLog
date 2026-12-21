import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackendError, isSessionRefused } from './backend-error'
import type { SyncRow } from './sync-client'
import {
  deleteAccount,
  forgotPassword,
  resetPassword,
  login,
  logout,
  provision,
  syncPullPage,
  syncPush,
  CLOUD_SYNC_TABLES
} from './sync-client'

describe('the tables sent to the cloud', () => {
  it('are exactly the seven the Worker takes (winglog-backend SYNC_TABLES), airlines and scheduled flights included', () => {
    expect([...CLOUD_SYNC_TABLES]).toEqual([
      'airline',
      'aircraft',
      'flight',
      'scheduledFlight',
      'landing',
      'flightInvoice',
      'gsxRoutine'
    ])
  })
})

function fetchMock(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn<
    (
      url: string,
      init?: RequestInit
    ) => Promise<{
      ok: boolean
      status: number
      json: () => Promise<unknown>
      headers: { get: (name: string) => string | null }
    }>
  >(async () => ({
    ok: status < 400,
    status,
    json: async () => body,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null }
  }))
}

/** One answered call, for a test that needs different answers in turn. */
function answer(body: unknown) {
  return async () => ({ ok: true, status: 200, json: async () => body, headers: { get: () => null } })
}

const TOKEN = 'a1'.repeat(32)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('login', () => {
  it('posts email/password and returns the session', async () => {
    const mock = fetchMock(200, { token: TOKEN, expiresAt: '2026-10-01T00:00:00Z' })
    vi.stubGlobal('fetch', mock)

    const result = await login('callum@example.com', 'hunter22222222')

    expect(result).toEqual({ token: TOKEN, expiresAt: '2026-10-01T00:00:00Z' })
    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://api.winglog.co.uk/auth/login')
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'callum@example.com',
      password: 'hunter22222222'
    })
  })

  it.each([
    ['no token', { expiresAt: '2026-10-01T00:00:00Z' }],
    ['a token that is not 64 hex characters', { token: 'tok', expiresAt: '2026-10-01T00:00:00Z' }],
    [
      'a token of the right length that is not hex',
      { token: 'z'.repeat(64), expiresAt: '2026-10-01T00:00:00Z' }
    ],
    ['no expiry', { token: TOKEN }],
    ['an expiry that is not a time', { token: TOKEN, expiresAt: 'soon' }],
    ['an expiry that is not text', { token: TOKEN, expiresAt: 12345 }],
    ['nothing useful', {}]
  ])('fails the sign-in when the answer has %s, so nothing is saved', async (_name, body) => {
    vi.stubGlobal('fetch', fetchMock(200, body))
    await expect(login('callum@example.com', 'hunter22222222')).rejects.toThrow(
      'The backend answered with something unexpected.'
    )
  })

  it('surfaces the same message on wrong password or unknown account', async () => {
    vi.stubGlobal('fetch', fetchMock(401, { error: 'invalid email or password' }))
    await expect(login('callum@example.com', 'wrong')).rejects.toThrow('invalid email or password')
  })
})

describe('provision', () => {
  it('posts email/password and sends the invite code as X-Provision-Secret', async () => {
    const mock = fetchMock(200, { ok: true })
    vi.stubGlobal('fetch', mock)

    await provision('newuser@example.com', 'hunter22222222', 'the-invite-code')

    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://api.winglog.co.uk/auth/provision')
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'newuser@example.com',
      password: 'hunter22222222'
    })
    expect((init?.headers as Record<string, string>)['X-Provision-Secret']).toBe('the-invite-code')
  })

  it('surfaces a wrong invite code as the same not-found error the route gives anyone else', async () => {
    vi.stubGlobal('fetch', fetchMock(404, { error: 'not found' }))
    await expect(provision('newuser@example.com', 'hunter22222222', 'wrong-code')).rejects.toThrow(
      'not found'
    )
  })
})

describe('logout', () => {
  it('posts email/token', async () => {
    const mock = fetchMock(200, { ok: true })
    vi.stubGlobal('fetch', mock)

    await logout('callum@example.com', 'tok')

    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://api.winglog.co.uk/auth/logout')
    expect(JSON.parse(init?.body as string)).toEqual({ email: 'callum@example.com', token: 'tok' })
  })
})

describe('forgotPassword and resetPassword', () => {
  it('post the address, and the address, code and new password', async () => {
    const mock = fetchMock(200, { ok: true })
    vi.stubGlobal('fetch', mock)
    await forgotPassword('callum@example.com')
    await resetPassword('callum@example.com', 'ABCD2345', 'a brand new password')
    const [forgotUrl, forgotInit] = mock.mock.calls[0]
    expect(forgotUrl).toBe('https://api.winglog.co.uk/auth/forgot')
    expect(JSON.parse(forgotInit?.body as string)).toEqual({ email: 'callum@example.com' })
    const [resetUrl, resetInit] = mock.mock.calls[1]
    expect(resetUrl).toBe('https://api.winglog.co.uk/auth/reset')
    expect(JSON.parse(resetInit?.body as string)).toEqual({
      email: 'callum@example.com',
      code: 'ABCD2345',
      password: 'a brand new password'
    })
  })

  it('fail with the service’s own message', async () => {
    vi.stubGlobal('fetch', fetchMock(401, { error: 'invalid or expired code' }))
    await expect(resetPassword('callum@example.com', 'WRONG234', 'a brand new password')).rejects.toThrow(
      'invalid or expired code'
    )
  })
})

describe('deleteAccount', () => {
  it('posts email and password to /auth/delete, and fails when the backend refuses', async () => {
    const mock = fetchMock(200, { ok: true })
    vi.stubGlobal('fetch', mock)
    await deleteAccount('callum@example.com', 'a long enough password')
    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://api.winglog.co.uk/auth/delete')
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'callum@example.com',
      password: 'a long enough password'
    })
    vi.stubGlobal('fetch', fetchMock(401, { error: 'invalid email or password' }))
    await expect(deleteAccount('callum@example.com', 'wrong')).rejects.toThrow()
  })
})

describe('syncPullPage', () => {
  const row = { uuid: 'a', updatedAt: '2026-09-04T00:00:00.000Z', data: '{}' }

  it('asks for the page after the cursor and returns the rows, the next cursor and whether there is more', async () => {
    const mock = fetchMock(200, { rows: [row], cursor: 7, more: true })
    vi.stubGlobal('fetch', mock)

    const page = await syncPullPage('callum@example.com', 'tok', 'aircraft', 3)

    expect(page).toEqual({ rows: [row], cursor: 7, more: true })
    const [url, init] = mock.mock.calls[0]
    expect(url).toBe('https://api.winglog.co.uk/sync/pull')
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'callum@example.com',
      token: 'tok',
      table: 'aircraft',
      cursor: 3,
      seen: null,
      epoch: null
    })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('passes on the Worker’s newest change number when it sends one, and refuses one that is not a counter', async () => {
    vi.stubGlobal('fetch', fetchMock(200, { rows: [], cursor: 7, more: false, head: 7 }))
    expect(await syncPullPage('callum@example.com', 'tok', 'aircraft', 7)).toEqual({
      rows: [],
      cursor: 7,
      more: false,
      head: 7
    })
    for (const head of [-1, 1.5, '7', null]) {
      vi.stubGlobal('fetch', fetchMock(200, { rows: [], cursor: 7, more: false, head }))
      await expect(syncPullPage('callum@example.com', 'tok', 'aircraft', 7)).rejects.toThrow('unexpected')
    }
  })

  it('sends what it knows of the Worker’s counter, and passes on the epoch it is given (review of M8)', async () => {
    const mock = fetchMock(200, { rows: [], cursor: 7, more: false, head: 9, epoch: 'e-2' })
    vi.stubGlobal('fetch', mock)
    expect(await syncPullPage('callum@example.com', 'tok', 'aircraft', 7, { seen: 9, epoch: 'e-1' })).toEqual(
      {
        rows: [],
        cursor: 7,
        more: false,
        head: 9,
        epoch: 'e-2'
      }
    )
    expect(JSON.parse(mock.mock.calls[0][1]?.body as string)).toMatchObject({ seen: 9, epoch: 'e-1' })
    for (const epoch of [5, '', 'x'.repeat(65), null]) {
      vi.stubGlobal('fetch', fetchMock(200, { rows: [], cursor: 7, more: false, epoch }))
      await expect(syncPullPage('callum@example.com', 'tok', 'aircraft', 7)).rejects.toThrow('unexpected')
    }
  })

  it('asks for everything with a null cursor', async () => {
    const mock = fetchMock(200, { rows: [], cursor: 0, more: false })
    vi.stubGlobal('fetch', mock)
    await syncPullPage('callum@example.com', 'tok', 'flight', null)
    expect(JSON.parse(mock.mock.calls[0][1]?.body as string).cursor).toBeNull()
  })

  it('surfaces a 401 as a BackendError carrying the status, distinguishable from a network failure', async () => {
    vi.stubGlobal('fetch', fetchMock(401, { error: 'invalid or expired session' }))
    const failure = await syncPullPage('callum@example.com', 'tok', 'aircraft', null).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(BackendError)
    expect(failure).toMatchObject({ status: 401, message: 'invalid or expired session' })
    expect(isSessionRefused(failure)).toBe(true)
  })

  it('carries the status of any refusal, with a message naming it when the body has none', async () => {
    vi.stubGlobal('fetch', fetchMock(503, 'not json'))
    const failure = await syncPush('callum@example.com', 'tok', 'aircraft', []).catch((e: unknown) => e)
    expect(failure).toMatchObject({ status: 503 })
    expect(isSessionRefused(failure)).toBe(false)
  })

  it.each([
    ['rows that are not rows', { rows: [{ uuid: 'a' }], cursor: 1, more: false }],
    ['rows that are not a list', { rows: 'x', cursor: 1, more: false }],
    ['a null row', { rows: [null], cursor: 1, more: false }],
    ['a cursor that is not a whole number', { rows: [], cursor: 1.5, more: false }],
    ['a negative cursor', { rows: [], cursor: -1, more: false }],
    ['a missing cursor', { rows: [], more: false }],
    ['a more that is not true or false', { rows: [], cursor: 1, more: 'yes' }]
  ])('refuses an answer with %s', async (_name, body) => {
    vi.stubGlobal('fetch', fetchMock(200, body))
    await expect(syncPullPage('callum@example.com', 'tok', 'aircraft', null)).rejects.toThrow(
      'The backend answered with something unexpected.'
    )
  })
})

describe('Retry-After on a refused call (audit A2)', () => {
  async function retryAfterOf(header: string | undefined): Promise<number | undefined> {
    const headers: Record<string, string> = header === undefined ? {} : { 'retry-after': header }
    vi.stubGlobal('fetch', fetchMock(503, { error: 'paused' }, headers))
    const err = await syncPullPage('a@b.c', 'tok', 'flight', null).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BackendError)
    return (err as BackendError).retryAfterSeconds
  }

  it('carries a whole number of seconds', async () => {
    expect(await retryAfterOf('60')).toBe(60)
    expect(await retryAfterOf('3600')).toBe(3600)
  })

  it('caps it at 24 hours', async () => {
    expect(await retryAfterOf('86400')).toBe(86_400)
    expect(await retryAfterOf('999999999')).toBe(86_400)
    expect(await retryAfterOf('1000000000')).toBe(86_400)
    expect(await retryAfterOf('99999999999999999999')).toBe(86_400)
  })

  it.each(['soon', '-5', '1.5', '', 'Wed, 21 Oct 2026 07:28:00 GMT', '1e3'])(
    'takes %j as 600 seconds',
    async (value) => {
      expect(await retryAfterOf(value)).toBe(600)
    }
  )

  it('is left undefined when the answer has no Retry-After', async () => {
    expect(await retryAfterOf(undefined)).toBeUndefined()
  })
})

describe('syncPush', () => {
  it('posts the table and rows, returns upserted, rejected and refused', async () => {
    const mock = fetchMock(200, { upserted: ['a'], rejected: ['b'], refused: ['c'] })
    vi.stubGlobal('fetch', mock)
    const rows = [{ uuid: 'a', updatedAt: '2026-09-04T00:00:00Z', data: '{}' }]

    const result = await syncPush('callum@example.com', 'tok', 'flight', rows)

    expect(result).toEqual({ upserted: ['a'], rejected: ['b'], refused: ['c'] })
    const [, init] = mock.mock.calls[0]
    expect(JSON.parse(init?.body as string)).toEqual({
      email: 'callum@example.com',
      token: 'tok',
      table: 'flight',
      rows
    })
  })

  describe('a 413 (audit A1)', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => ({
      uuid: `u${n}`,
      updatedAt: '2026-09-04T00:00:00Z',
      data: '{}'
    }))
    const uuidsSent = (mock: ReturnType<typeof fetchMock>): string[][] =>
      mock.mock.calls.map(([, init]) =>
        (JSON.parse(init?.body as string) as { rows: SyncRow[] }).rows.map((r) => r.uuid)
      )

    it('sends the batch again as two halves and joins what the Worker answered', async () => {
      const mock = fetchMock(413, { error: 'too large' })
      mock
        .mockImplementationOnce(mock.getMockImplementation()!)
        .mockImplementationOnce(answer({ upserted: ['u1', 'u2', 'u3'], rejected: [], refused: [], head: 4 }))
        .mockImplementationOnce(answer({ upserted: ['u4'], rejected: ['u5'], refused: [], head: 9 }))
      vi.stubGlobal('fetch', mock)

      const result = await syncPush('a@b.c', 'tok', 'flight', rows)

      expect(uuidsSent(mock)).toEqual([
        ['u1', 'u2', 'u3', 'u4', 'u5'],
        ['u1', 'u2', 'u3'],
        ['u4', 'u5']
      ])
      expect(result).toEqual({ upserted: ['u1', 'u2', 'u3', 'u4'], rejected: ['u5'], refused: [], head: 9 })
    })

    it('throws when a half is refused too, and halves no further', async () => {
      const mock = fetchMock(413, { error: 'too large' })
      vi.stubGlobal('fetch', mock)
      await expect(syncPush('a@b.c', 'tok', 'flight', rows)).rejects.toMatchObject({ status: 413 })
      expect(mock).toHaveBeenCalledTimes(2)
    })

    it('throws a 413 on a single row without retrying', async () => {
      const mock = fetchMock(413, { error: 'too large' })
      vi.stubGlobal('fetch', mock)
      await expect(syncPush('a@b.c', 'tok', 'flight', rows.slice(0, 1))).rejects.toMatchObject({
        status: 413
      })
      expect(mock).toHaveBeenCalledTimes(1)
    })

    it('does not halve for any other refusal', async () => {
      const mock = fetchMock(400, { error: 'bad' })
      vi.stubGlobal('fetch', mock)
      await expect(syncPush('a@b.c', 'tok', 'flight', rows)).rejects.toMatchObject({ status: 400 })
      expect(mock).toHaveBeenCalledTimes(1)
    })
  })

  it('passes on the Worker’s head after a push, and refuses one that is not a counter (review of M8)', async () => {
    vi.stubGlobal('fetch', fetchMock(200, { upserted: ['a'], rejected: [], refused: [], head: 12 }))
    expect(await syncPush('callum@example.com', 'tok', 'flight', [])).toEqual({
      upserted: ['a'],
      rejected: [],
      refused: [],
      head: 12
    })
    for (const head of [-1, 'x', null]) {
      vi.stubGlobal('fetch', fetchMock(200, { upserted: [], rejected: [], refused: [], head }))
      await expect(syncPush('callum@example.com', 'tok', 'flight', [])).rejects.toThrow('unexpected')
    }
  })

  it('takes an older Worker’s answer, which has no refused list, as none refused', async () => {
    vi.stubGlobal('fetch', fetchMock(200, { upserted: ['a'], rejected: [] }))
    const result = await syncPush('callum@example.com', 'tok', 'flight', [])
    expect(result).toEqual({ upserted: ['a'], rejected: [], refused: [] })
  })

  it.each([
    ['upserted that is not a list of text', { upserted: [1], rejected: [], refused: [] }],
    ['rejected that is missing', { upserted: [], refused: [] }],
    ['refused that is not a list', { upserted: [], rejected: [], refused: 'x' }]
  ])('refuses an answer with %s', async (_name, body) => {
    vi.stubGlobal('fetch', fetchMock(200, body))
    await expect(syncPush('callum@example.com', 'tok', 'flight', [])).rejects.toThrow(
      'The backend answered with something unexpected.'
    )
  })

  it('gives each sync call a time limit, so a stalled connection cannot hold a sync open for ever', async () => {
    const limit = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', fetchMock(200, { upserted: [], rejected: [] }))
    await syncPush('callum@example.com', 'tok', 'flight', [])
    vi.stubGlobal('fetch', fetchMock(200, { rows: [], cursor: 0, more: false }))
    await syncPullPage('callum@example.com', 'tok', 'flight', null)
    vi.stubGlobal('fetch', fetchMock(200, { token: TOKEN, expiresAt: '2026-10-01T00:00:00Z' }))
    await login('callum@example.com', 'a password')
    expect(limit.mock.calls.map(([ms]) => ms)).toEqual([120_000, 120_000, 30_000])
    limit.mockRestore()
  })
  it('says the status when an error answer is not JSON at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 502,
        json: async () => Promise.reject(new Error('not json')),
        headers: { get: () => null }
      }))
    )
    await expect(syncPush('callum@example.com', 'tok', 'flight', [])).rejects.toThrow(
      'Request to /sync/push failed (502)'
    )
  })
})
