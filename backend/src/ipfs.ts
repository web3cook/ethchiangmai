import { config } from './config.js'
import { fetchWithTimeout } from './utils/fetchWithTimeout.js'

/** Publishes a file where Kleros jurors can read it, and returns its `/ipfs/...` path. */
export interface IpfsPort {
  add(name: string, content: string): Promise<string>
}

/** Pinata keeps the file online. See https://docs.pinata.cloud/files/uploading-files */
export class PinataClient implements IpfsPort {
  constructor(private readonly jwt: string, private readonly url = 'https://uploads.pinata.cloud/v3/files') {}

  async add(name: string, content: string): Promise<string> {
    const form = new FormData()
    form.append('network', 'public')
    form.append('name', name)
    form.append('file', new Blob([content], { type: 'application/json' }), name)
    const res = await fetchWithTimeout(this.url, { method: 'POST', headers: { authorization: `Bearer ${this.jwt}` }, body: form, timeoutMs: 30_000 })
    if (!res.ok) throw new Error(`Pinata answered ${res.status}`)
    const { data } = await res.json() as { data?: { cid?: unknown } }
    if (typeof data?.cid !== 'string' || !/^[a-zA-Z0-9]+$/.test(data.cid)) throw new Error('Pinata gave no usable file address')
    return `/ipfs/${data.cid}`
  }
}

/** A link that is safe to open, or null. The two sides can put any text onchain, such as a `javascript:` link. */
export function toLink(uri: string): string | null {
  if (/^\/ipfs\/[\w./%-]+$/.test(uri)) return config.ipfsGateway + uri
  return /^https?:\/\//i.test(uri) && URL.canParse(uri) ? uri : null
}
