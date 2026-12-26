import type { LocalAccount } from 'viem'
import { parseSiweMessage } from 'viem/siwe'
import type { components } from './api-types.js'

export type Api = components['schemas']

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(`${code}: ${message}`) }
}

/** The platform API, as one logged-in wallet. */
export class Platform {
  private token: string | undefined

  constructor(readonly url: string, private readonly account: LocalAccount, private readonly chainId: number) {}

  private async send(method: string, path: string, body?: unknown): Promise<Response> {
    const form = body instanceof FormData
    return fetch(`${this.url}${path}`, {
      method,
      signal: AbortSignal.timeout(60_000),
      headers: { ...(this.token && { Authorization: `Bearer ${this.token}` }), ...(body !== undefined && !form && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: form ? body : JSON.stringify(body) }),
    })
  }

  private async read<T>(res: Response): Promise<T> {
    const text = await res.text()
    if (res.ok) return (text ? JSON.parse(text) : null) as T
    let error: { code?: string; message?: string } | undefined
    try { error = (JSON.parse(text) as { error?: { code?: string; message?: string } }).error } catch { /* not from the platform */ }
    throw new ApiError(res.status, error?.code ?? 'UNKNOWN', error?.message ?? `The platform answered ${res.status}`)
  }

  async login(): Promise<void> {
    this.token = undefined
    const { message } = await this.read<{ message: string }>(await this.send('POST', '/auth/nonce', { address: this.account.address }))
    const parsed = parseSiweMessage(message)
    // Only a login message for this wallet and this chain is ever signed here.
    if (parsed.address !== this.account.address || parsed.chainId !== this.chainId || !parsed.nonce) throw new Error('The platform sent a login message that is not for this wallet and chain')
    const signature = await this.account.signMessage({ message })
    this.token = (await this.read<{ token: string }>(await this.send('POST', '/auth/verify', { message, signature }))).token
  }

  async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.token) await this.login()
    let res = await this.send(method, path, body)
    if (res.status === 401) {
      await this.login()
      res = await this.send(method, path, body)
    }
    return this.read<T>(res)
  }

  get = <T>(path: string): Promise<T> => this.call<T>('GET', path)
  post = <T>(path: string, body?: unknown): Promise<T> => this.call<T>('POST', path, body)

  /** Reads a whole list, page by page. */
  async all<T>(path: string, after?: string): Promise<{ items: T[]; cursor: string | undefined }> {
    const items: T[] = []
    let cursor = after
    for (;;) {
      const query = new URLSearchParams({ limit: '100', ...(cursor && { after: cursor }) })
      const page = await this.get<{ items: T[]; nextCursor: string | null }>(`${path}${path.includes('?') ? '&' : '?'}${query}`)
      items.push(...page.items)
      cursor = page.nextCursor ?? cursor
      if (page.items.length < 100) return { items, cursor }
    }
  }

  say(conversationId: string, text: string, fileIds: string[] = []): Promise<Api['Message']> {
    return this.post(`/conversations/${conversationId}/messages`, { text: text.slice(0, 5000), ...(fileIds.length && { fileIds }) })
  }

  upload(jobId: string, name: string, data: Buffer, type: string): Promise<Api['File']> {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(data)], { type }), name)
    return this.post(`/jobs/${jobId}/files`, form)
  }
}
