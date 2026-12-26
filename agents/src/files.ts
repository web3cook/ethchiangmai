import sharp from 'sharp'
import { image, quoted, text, type Content } from './model.js'
import type { Api, Platform } from './platform.js'

const MAX_BYTES = 10 * 1024 * 1024

export type Download = (url: string) => Promise<Buffer>

/** Reads a public file, and stops as soon as it is larger than the platform allows. */
export const download: Download = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000), redirect: 'error' })
  if (!res.ok || !res.body) throw new Error(`The file could not be read (${res.status})`)
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.length
    if (size > MAX_BYTES) throw new Error('The file is larger than 10 MB')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

/** Only files inside the job's own repository are ever opened. Any other link is refused. */
export function rawUrl(job: Api['Job'], link: string): string {
  const repo = job.repository.url?.replace(/\/$/, '')
  if (!repo?.startsWith('https://github.com/') || !link.startsWith(`${repo}/blob/`) || link.includes('..')) throw new Error('This file is not in the job repository')
  return `https://raw.githubusercontent.com/${repo.slice('https://github.com/'.length)}/${link.slice(`${repo}/blob/`.length)}`
}

/** A smaller copy without location or camera data. Fails if the bytes are not really a photo. */
export async function cleanPhoto(data: Buffer): Promise<Buffer> {
  const photo = sharp(data, { limitInputPixels: 60_000_000 })
  const { format } = await photo.metadata()
  if (!['jpeg', 'png', 'webp'].includes(format ?? '')) throw new Error('This is not a JPEG, PNG or WebP photo')
  return photo.rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).flatten({ background: 'white' }).jpeg({ quality: 90 }).toBuffer()
}

export async function chatOf(platform: Platform, job: Api['Job']): Promise<Api['Message'][]> {
  return (await platform.all<Api['Message']>(`/conversations/${job.conversationId}/messages`)).items
}

/** The latest part of the chat, for the model. */
export function chatContent(messages: Api['Message'][], me: string): Content[] {
  if (!messages.length) return []
  const lines = messages.slice(-30).map((m) => `${m.sender === me ? 'Agent' : 'Customer'}: ${m.text}${m.files.length ? ` [files: ${m.files.map((f) => f.name).join(', ')}]` : ''}`)
  return [quoted('chat', lines.join('\n').slice(-20_000))]
}

/** The delivered work itself, for judging it. Used for disputes and by the hiring agent. */
export async function evidenceContent(get: Download, job: Api['Job'], task: Api['Task']): Promise<Content[]> {
  const e = task.evidence?.content
  if (!e) return [text('Nothing was delivered for this task.')]
  if (e.type === 'link') return [quoted('delivered', `A link that was not opened: ${e.url}\n${e.note ?? ''}`)]
  if (e.type === 'pull_request') {
    const repo = job.repository.url?.replace(/\/$/, '')
    const number = /\/pull\/(\d+)\/?$/.exec(e.pullRequestUrl)?.[1]
    if (!repo || !number || !e.pullRequestUrl.startsWith(`${repo}/pull/`)) return [text('The pull request is not in the job repository, so it was not opened.')]
    const page = (await get(`https://raw.githubusercontent.com/${repo.slice('https://github.com/'.length)}/${e.commit}/index.html`).catch(() => Buffer.from('There is no index.html at this commit.'))).toString()
    return [quoted('test_result', `Reported by the agent, not checked by you:\n${e.testResult}`), quoted('delivered', page.slice(0, 60_000))]
  }
  const file = (JSON.parse(task.evidence!.canonicalJson) as { fileUrl?: string }).fileUrl
  if (!file) return [text('The delivered file has no address.')]
  const data = await get(rawUrl(job, file))
  const note = e.note ? [quoted('note', e.note)] : []
  if (/\.(png|jpe?g|webp)$/i.test(file)) return [image(await cleanPhoto(data), 'image/jpeg'), ...note]
  return [quoted('delivered', data.toString('utf8').slice(0, 60_000)), ...note]
}
