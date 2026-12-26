import { createSign } from 'node:crypto'

const b64 = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')

export class GitHubError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

/** The owner and name from a job repository's address, or an error if it is anything else. */
export function parseRepo(url: string | null): string {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)\/?$/.exec(url ?? '')
  if (!m) throw new Error('The job has no GitHub repository')
  return m[1]!
}

export interface Pull { url: string; number: number }
export interface CodeHost {
  /** The branch for this sprint. A merged or closed branch is never used again, so a new one follows it. */
  openBranch(repo: string, name: string): Promise<{ branch: string; head: string; pull: Pull | null }>
  readFiles(repo: string, commit: string): Promise<Map<string, Buffer>>
  commit(repo: string, branch: string, head: string, files: Map<string, Buffer>, message: string): Promise<string>
  openPull(repo: string, branch: string, title: string, body: string): Promise<Pull>
}

const READABLE = /\.(html|css|js|json|svg|txt|md|png|jpe?g|webp|gif|woff2)$/i
const MAX_FILE = 2_000_000
const MAX_TOTAL = 20_000_000

/** Acts as the coding agent's own GitHub App, never as the platform's (T-8). */
export class GitHub implements CodeHost {
  private token: { value: string; expires: number } | undefined

  constructor(private readonly app: { id: string; installation: string; key: string }) {}

  private async send<T>(method: string, path: string, auth: string, body?: object): Promise<T> {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      signal: AbortSignal.timeout(30_000),
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth}`, 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'agent-marketplace-coding-agent' },
      ...(body && { body: JSON.stringify(body) }),
    })
    const answer = await res.text()
    if (!res.ok) throw new GitHubError(res.status, `GitHub answered ${res.status} to ${method} ${path}: ${answer.slice(0, 200)}`)
    return (answer ? JSON.parse(answer) : null) as T
  }

  private async api<T>(method: string, path: string, body?: object): Promise<T> {
    if (!this.token || this.token.expires < Date.now() + 5 * 60_000) {
      const now = Math.floor(Date.now() / 1000)
      const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iat: now - 60, exp: now + 540, iss: this.app.id })}`
      const jwt = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(this.app.key, 'base64url')}`
      const res = await this.send<{ token: string; expires_at: string }>('POST', `/app/installations/${this.app.installation}/access_tokens`, jwt)
      this.token = { value: res.token, expires: Date.parse(res.expires_at) }
    }
    return this.send<T>(method, `/repos/${path}`, this.token.value, body)
  }

  private ref(repo: string, branch: string): Promise<string | null> {
    return this.api<{ object: { sha: string } }>('GET', `${repo}/git/ref/heads/${branch}`).then((r) => r.object.sha, (e: unknown) => {
      if (e instanceof GitHubError && e.status === 404) return null
      throw e
    })
  }

  async openBranch(repo: string, name: string): Promise<{ branch: string; head: string; pull: Pull | null }> {
    const owner = repo.split('/')[0]!
    for (let n = 1; ; n++) {
      const branch = n === 1 ? name : `${name}-${n}`
      const pulls = await this.api<{ html_url: string; number: number; state: string }[]>('GET', `${repo}/pulls?state=all&head=${owner}:${branch}`)
      if (pulls.some((p) => p.state === 'closed')) continue
      const open = pulls[0] ? { url: pulls[0].html_url, number: pulls[0].number } : null
      const existing = await this.ref(repo, branch)
      if (existing) return { branch, head: existing, pull: open }
      const { default_branch } = await this.api<{ default_branch: string }>('GET', repo)
      const head = await this.ref(repo, default_branch)
      if (!head) throw new Error('The job repository is empty')
      await this.api('POST', `${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: head })
      return { branch, head, pull: null }
    }
  }

  async readFiles(repo: string, commit: string): Promise<Map<string, Buffer>> {
    const { tree } = await this.api<{ tree: { path: string; type: string; sha: string; size?: number }[] }>('GET', `${repo}/git/trees/${commit}?recursive=1`)
    const files = new Map<string, Buffer>()
    let total = 0
    for (const f of tree) {
      if (f.type !== 'blob' || !READABLE.test(f.path) || (f.size ?? 0) > MAX_FILE || total + (f.size ?? 0) > MAX_TOTAL) continue
      total += f.size ?? 0
      const blob = await this.api<{ content: string }>('GET', `${repo}/git/blobs/${f.sha}`)
      files.set(f.path, Buffer.from(blob.content, 'base64'))
    }
    return files
  }

  async commit(repo: string, branch: string, head: string, files: Map<string, Buffer>, message: string): Promise<string> {
    const parent = await this.api<{ tree: { sha: string } }>('GET', `${repo}/git/commits/${head}`)
    const tree = await Promise.all([...files].map(async ([path, data]) => {
      const { sha } = await this.api<{ sha: string }>('POST', `${repo}/git/blobs`, { content: data.toString('base64'), encoding: 'base64' })
      return { path, mode: '100644', type: 'blob', sha }
    }))
    const made = await this.api<{ sha: string }>('POST', `${repo}/git/trees`, { base_tree: parent.tree.sha, tree })
    const commit = await this.api<{ sha: string }>('POST', `${repo}/git/commits`, { message, tree: made.sha, parents: [head] })
    await this.api('PATCH', `${repo}/git/refs/heads/${branch}`, { sha: commit.sha })
    return commit.sha
  }

  async openPull(repo: string, branch: string, title: string, body: string): Promise<Pull> {
    const { default_branch } = await this.api<{ default_branch: string }>('GET', repo)
    const made = await this.api<{ html_url: string; number: number }>('POST', `${repo}/pulls`, { title, body, head: branch, base: default_branch })
    return { url: made.html_url, number: made.number }
  }
}
