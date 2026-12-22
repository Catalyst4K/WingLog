/** A stand-in for the cloud, for the tests that sync real databases through it. */
import type { SyncRow, SyncTable } from '../backend/sync-client'
import type { PagedSyncClient } from './cursor-sync'

/** The cloud as the Worker keeps it: one whole row per uuid, replaced only by a later `updatedAt`, pulled in the order rows were written. */
export class FakeCloud implements PagedSyncClient {
  private readonly rows = new Map<string, { table: SyncTable; row: SyncRow; seq: number }>()
  private counter = 0

  async syncPullPage(_email: string, _token: string, table: SyncTable, cursor: number | null) {
    const after = [...this.rows.values()]
      .filter((entry) => entry.table === table && entry.seq > (cursor ?? 0))
      .sort((a, b) => a.seq - b.seq)
    return { rows: after.map((entry) => entry.row), cursor: after.at(-1)?.seq ?? cursor ?? 0, more: false }
  }

  async syncPush(_email: string, _token: string, table: SyncTable, rows: SyncRow[]) {
    const upserted: string[] = []
    const rejected: string[] = []
    for (const row of rows) {
      const existing = this.rows.get(`${table}:${row.uuid}`)
      if (existing && existing.row.updatedAt >= row.updatedAt) {
        rejected.push(row.uuid)
        continue
      }
      this.rows.set(`${table}:${row.uuid}`, { table, row, seq: ++this.counter })
      upserted.push(row.uuid)
    }
    return { upserted, rejected }
  }
}
