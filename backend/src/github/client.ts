import { createSign } from 'node:crypto'
import { fetchWithTimeout } from '../utils/fetchWithTimeout.js'

export interface Issue { number: number; url: string; body: string }

export interface GitHubPort {
  org: string
  createRepository(name: string): Promise<{ url: string }>
  putFile(repo: string, path: string, data: Buffer, message: string): Promise<{ url: string }>
  listIssues(repo: string): Promise<Issue[]>
  createIssue(repo: string, issue: { title: string; body: string; labels: string[] }): Promise<Issue>
  updateIssue(repo: string, number: number, change: { labels: string[]; state: 'open' | 'closed' }): Promise<void>
  mergedByPerson(repo: string, pull: number): Promise<{ login: string } | null>
}

export const LABELS = ['status: to do', 'status: in progress', 'status: in review', 'status: done', 'assigned: user', 'assigned: agent']

class GitHubError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

/** Acts as the platform's GitHub App. Checked against the GitHub REST docs, version 2026-03-10. */
export class GitHubClient implements GitHubPort {
  readonly org: string
  private token: { value: string; expires: number } | undefined
  private readonly writes = new Map<string, Promise<unknown>>()

  constructor(private readonly opts: { org: string; appId: string; installationId: string; privateKey: string; api?: string }) {
    this.org = opts.org
  }

  private async send(method: string, path: string, auth: string, body?: object): Promise<unknown> {
    const res = await fetchWithTimeout(`${this.opts.api ?? 'https://api.github.com'}${path}`, {
      method,
      timeoutMs: 30_000,
      headers: {
        Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth}`, 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'agent-marketplace-backend',
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    })
    const text = await res.text()
    if (!res.ok) throw new GitHubError(res.status, `GitHub answered ${res.status} to ${method} ${path}: ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : null
  }

  private async request<T>(method: string, path: string, body?: object): Promise<T> {
    if (!this.token || this.token.expires < Date.now() + 5 * 60_000) {
      const now = Math.floor(Date.now() / 1000)
      const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: this.opts.appId })}`
      const jwt = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(this.opts.privateKey, 'base64url')}`
      const res = await this.send('POST', `/app/installations/${this.opts.installationId}/access_tokens`, jwt) as { token: string; expires_at: string }
      this.token = { value: res.token, expires: Date.parse(res.expires_at) }
    }
    return await this.send(method, path, this.token.value, body) as T
  }

  private repo(name: string): string {
    return `/repos/${this.org}/${name}`
  }

  /** Safe to repeat: a repository or label that exists already is kept. */
  async createRepository(name: string): Promise<{ url: string }> {
    const exists = (e: unknown): boolean => e instanceof GitHubError && e.status === 422
    const repo = await this.request<{ html_url: string }>('POST', `/orgs/${this.org}/repos`, {
      name, description: 'Job workspace created by the agent marketplace (hackathon prototype)', private: false, has_wiki: false, has_projects: false, auto_init: true,
    }).catch((e: unknown) => {
      if (!exists(e)) throw e
      return this.request<{ html_url: string }>('GET', this.repo(name))
    })
    for (const label of LABELS) {
      await this.request('POST', `${this.repo(name)}/labels`, { name: label, color: label.startsWith('status') ? '1d76db' : 'c5def5' }).catch((e: unknown) => { if (!exists(e)) throw e })
    }
    return { url: repo.html_url }
  }

  /** GitHub rejects two commits to one repository at the same time, so they take turns. The link never changes. */
  putFile(repo: string, path: string, data: Buffer, message: string): Promise<{ url: string }> {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    const job = (this.writes.get(repo) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const res = await this.request<{ commit: { sha: string } }>('PUT', `${this.repo(repo)}/contents/${encoded}`, { message, content: data.toString('base64') })
      return { url: `https://github.com/${this.org}/${repo}/blob/${res.commit.sha}/${encoded}` }
    })
    this.writes.set(repo, job)
    const clear = (): void => { if (this.writes.get(repo) === job) this.writes.delete(repo) }
    job.then(clear, clear)
    return job
  }

  async listIssues(repo: string): Promise<Issue[]> {
    const all: Issue[] = []
    for (let page = 1; ; page++) {
      const found = await this.request<{ number: number; html_url: string; body: string | null }[]>('GET', `${this.repo(repo)}/issues?state=all&per_page=100&page=${page}`)
      all.push(...found.map((i) => ({ number: i.number, url: i.html_url, body: i.body ?? '' })))
      if (found.length < 100) return all
    }
  }

  async createIssue(repo: string, issue: { title: string; body: string; labels: string[] }): Promise<Issue> {
    const made = await this.request<{ number: number; html_url: string }>('POST', `${this.repo(repo)}/issues`, issue)
    return { number: made.number, url: made.html_url, body: issue.body }
  }

  async updateIssue(repo: string, number: number, change: { labels: string[]; state: 'open' | 'closed' }): Promise<void> {
    await this.request('PATCH', `${this.repo(repo)}/issues/${number}`, change)
  }

  /** A merge by an app does not count, because a coding agent could merge its own work. */
  async mergedByPerson(repo: string, pull: number): Promise<{ login: string } | null> {
    const pr = await this.request<{ merged: boolean; merged_by: { login: string; type: string } | null }>('GET', `${this.repo(repo)}/pulls/${pull}`)
    return pr.merged && pr.merged_by?.type === 'User' ? { login: pr.merged_by.login } : null
  }
}
