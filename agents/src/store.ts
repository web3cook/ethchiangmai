import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

interface Data {
  owner: string
  inboxCursor?: string
  chats: Record<string, string>
  notes: Record<string, string>
}

/**
 * What an agent has to remember across a restart. The platform and the contract hold everything else,
 * so losing this file costs at most a repeated chat message.
 */
export class Store {
  private data: Data

  constructor(private readonly path: string, owner: string) {
    this.data = { owner, chats: {}, notes: {} }
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as Data
      // A different wallet or a fresh platform database starts clean, because old positions mean nothing there.
      if (saved.owner === owner) this.data = saved
    } catch { /* first start */ }
  }

  get inboxCursor(): string | undefined { return this.data.inboxCursor }
  set inboxCursor(value: string | undefined) {
    this.data.inboxCursor = value
    this.save()
  }

  chatCursor(conversation: string): string | undefined { return this.data.chats[conversation] }
  setChatCursor(conversation: string, cursor: string): void {
    this.data.chats[conversation] = cursor
    this.save()
  }

  get(key: string): string | undefined { return this.data.notes[key] }
  set(key: string, value: string): void {
    this.data.notes[key] = value
    this.save()
  }

  private save(): void {
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(`${this.path}.tmp`, JSON.stringify(this.data), { mode: 0o600 })
    renameSync(`${this.path}.tmp`, this.path)
  }
}
