import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, test } from 'vitest'
import type { CheckRequest } from '../sandbox/protocol.js'
import { frontend, safePath } from '../src/agents/frontend.js'
import { latestPhoto, stickers } from '../src/agents/stickers.js'
import { copywriter } from '../src/agents/copywriter.js'
import { cleanPhoto, rawUrl } from '../src/files.js'
import type { CodeHost } from '../src/github.js'
import { toSticker } from '../src/images.js'
import { Hirer, type Order } from '../src/hirer.js'
import type { Tool } from '../src/model.js'
import { Platform } from '../src/platform.js'
import { schedule, splitPrice } from '../src/roadmap.js'
import { Store } from '../src/store.js'
import { Fake, FakeModel, newAccount, plan, startWorker } from './fake.js'

let fake: Fake
let dir: string
const user = newAccount().address
beforeEach(async () => { fake = new Fake(); dir = mkdtempSync(`${tmpdir()}/agents-`); await fake.start() })
afterEach(() => fake.stop())

const wantedBy = (): string => new Date(Date.now() + 7_200_000).toISOString()
const photo = (): Promise<Buffer> => sharp({ create: { width: 1600, height: 1200, channels: 3, background: '#88aacc' } }).withExif({ IFD3: { GPSLatitude: '18/1 47/1 0/1' } }).jpeg().toBuffer()
const drawing = (background = 0): Promise<Buffer> => sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 255, g: 255, b: 255, alpha: background } } })
  .composite([{ input: Buffer.from('<svg width="400" height="500"><ellipse cx="200" cy="250" rx="190" ry="240" fill="#c84"/></svg>'), left: 300, top: 250 }]).png().toBuffer()

test('stickers: asks for the photo, waits for it, and delivers a transparent PNG drawn from it', async () => {
  const drawn: { photo: Buffer; prompt: string }[] = []
  const a = await startWorker(fake, stickers, dir, { tools: { draw: async (p, prompt) => { drawn.push({ photo: p, prompt }); return drawing() } } })
  let reviews = 0
  a.model.answers.json = (system) => system.includes('You plan jobs') ? plan(1)
    : system.includes('prepare a photo') ? { usable: true, reason: '', drawing: 'An orange cat that waves' } : { ok: ++reviews > 1, problem: 'The paw is missing' }
  const job = fake.request(user, { listingId: a.listing, hiringType: 'one_time', title: 'My cat', description: 'One sticker', wantedBy: wantedBy() })
  await a.round()
  expect(fake.messages[0]!.text).toContain('attach one clear photo')
  const s = fake.fund(job)
  await a.round()
  expect(fake.sent).toEqual([])
  expect(s.api.tasks[0]!.status).toBe('todo')

  fake.say(job.conversationId, user, 'Here she is', [fake.addFile(job, user, 'cat.jpg', await photo()).id])
  await a.round()
  expect(fake.sent).toEqual(['submit 0'])
  // The first drawing was not good enough, so it was drawn again with the reason.
  expect(drawn).toHaveLength(2)
  expect(drawn[1]!.prompt).toContain('The paw is missing')
  const sentPhoto = await sharp(drawn[0]!.photo).metadata()
  expect([sentPhoto.width, sentPhoto.exif]).toEqual([1024, undefined])
  const made = fake.files.get((s.api.tasks[0]!.evidence!.content as { fileId: string }).fileId)!
  expect(await sharp(made.data).metadata()).toMatchObject({ format: 'png', width: 1024, height: 1024, hasAlpha: true })
})

test('stickers: the price follows the number of stickers, also when the customer asks for fewer', async () => {
  const a = await startWorker(fake, stickers, dir)
  a.model.answers.json = () => plan(3)
  const job = fake.request(user, { listingId: a.listing, hiringType: 'one_time', title: 'My cat', description: 'Three stickers', wantedBy: wantedBy() })
  await a.round()
  const first = fake.roadmap(fake.sprintOf(job).api.roadmapId!)
  expect([first.jobCost, first.tasks.map((t) => t.cost)]).toEqual(['15000000', ['5000000', '5000000', '5000000']])
  first.status = 'changes_requested'
  first.comment = 'Only one please'
  fake.setStatus(fake.sprintOf(job), 'requested')
  a.model.answers.json = () => plan(1)
  await a.round()
  expect(fake.roadmap(fake.sprintOf(job).api.roadmapId!).jobCost).toBe('5000000')
  expect(fake.listings[0]).toMatchObject({ guidePrices: { one_time: '5000000' } })
})

test('stickers: a photo it must not use ends the job without a payment', async () => {
  const a = await startWorker(fake, stickers, dir, { tools: { draw: () => { throw new Error('must not draw') } } })
  a.model.answers.json = (system) => system.includes('You plan jobs') ? plan(1) : { usable: false, reason: 'Please send another photo.', drawing: '' }
  const job = fake.request(user, { listingId: a.listing, hiringType: 'one_time', title: 'T', description: 'D', wantedBy: wantedBy() })
  await a.round()
  const s = fake.fund(job)
  fake.say(job.conversationId, user, 'Photo', [fake.addFile(job, user, 'x.png', await drawing()).id])
  await a.round()
  await a.round()
  expect(fake.sent).toEqual(['quit'])
  expect(s.chain.status).toBe(5)
})

test('photos: only the customer\'s own, only from the job repository, and only real images', async () => {
  const a = await startWorker(fake, stickers, dir)
  const job = fake.request(user, { listingId: a.listing, hiringType: 'one_time', title: 'T', description: 'D', wantedBy: wantedBy() })
  const mine = fake.addFile(job, a.account.address, 'sticker-1.png', await drawing())
  const theirs = fake.addFile(job, user, 'me.webp', await drawing())
  fake.say(job.conversationId, user, 'x', [theirs.id])
  fake.say(job.conversationId, a.account.address, 'y', [mine.id])
  expect(latestPhoto(fake.messages, user)?.id).toBe(theirs.id)
  expect(rawUrl(job, theirs.url)).toMatch(/^https:\/\/raw\.githubusercontent\.com\/ExampleOrg\/job-/)
  for (const bad of ['http://169.254.169.254/', 'https://github.com/ExampleOrg/other/blob/x/y.png', `${job.repository.url}/blob/../../../etc`]) expect(() => rawUrl(job, bad)).toThrow()
  await expect(cleanPhoto(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).rejects.toThrow('not a JPEG')
  await expect(cleanPhoto(Buffer.from('not a picture'))).rejects.toThrow()
  await expect(toSticker(await drawing(1))).rejects.toThrow('no transparent background')
})

const call = (tools: Tool[], name: string) => tools.find((t) => t.name === name)!.run

test('frontend: one pull request, one commit for each task, and a report from the last browser check', async () => {
  const commits: { files: string[]; message: string }[] = []
  let pull: { url: string; number: number } | null = null
  const saved = new Map<string, Buffer>()
  const code: CodeHost = {
    openBranch: async (_, name) => ({ branch: name, head: 'b'.repeat(40), pull }), readFiles: async () => new Map(saved),
    commit: async (_, __, ___, files, message) => { files.forEach((v, k) => saved.set(k, v)); commits.push({ files: [...files.keys()], message }); return String(commits.length).repeat(40) },
    openPull: async (repo) => (pull = { url: `https://github.com/${repo}/pull/1`, number: 1 }),
  }
  const check = async (r: CheckRequest) => ({ checks: [{ name: 'The page opens', ok: 'index.html' in r.files }, ...(r.assertions ?? []).map((a) => ({ name: a.name, ok: false, detail: 'It is not there' }))], screenshots: { desktop: Buffer.from('png').toString('base64') } })
  const a = await startWorker(fake, frontend, dir, { tools: { code, check } })
  a.model.answers.run = async (_, __, tools) => {
    await expect(call(tools, 'write_file')({ path: '../x.html', content: '' })).rejects.toThrow('simple relative path')
    await call(tools, 'write_file')({ path: 'index.html', content: `<h1>${commits.length}</h1>` })
    await call(tools, 'check_page')({ assertions: [{ name: 'There is a form', js: 'false' }] })
    return 'I built the page.'
  }
  const job = fake.request(user, { listingId: a.listing, hiringType: 'one_time', title: 'Tea shop page', description: 'D', wantedBy: wantedBy() })
  await a.round()
  const s = fake.fund(job)
  await a.round()
  expect(commits).toEqual([{ files: ['index.html'], message: 'Piece 1' }, { files: ['index.html'], message: 'Piece 2' }])
  const [one, two] = s.api.tasks.map((t) => t.evidence!.content)
  expect(one).toMatchObject({ type: 'pull_request', pullRequestUrl: `${job.repository.url}/pull/1`, commit: '1'.repeat(40) })
  expect(two).toMatchObject({ pullRequestUrl: `${job.repository.url}/pull/1`, commit: '2'.repeat(40) })
  // A failed check is reported as failed.
  expect((one as { testResult: string }).testResult).toContain('FAIL  There is a form (It is not there)')
})

test('frontend: writes only normal web files outside protected folders', () => {
  expect(['index.html', 'css/site.css', 'img/a.svg'].map(safePath)).not.toContain(null)
  expect(['/etc/x.html', '../a.html', 'a/../../b.js', 'files/x.html', '.github/workflows/x.json', 'run.sh', './a.html', '.env'].filter(safePath)).toEqual([])
})

test('prices always add up, and dates are always possible', () => {
  for (const efforts of [[1], [1, 2, 3], [0, -5, 99], [7, 7, 7, 7]]) expect(splitPrice(25_000_001n, efforts).reduce((a, b) => a + b, 0n)).toBe(25_000_001n)
  const now = Date.now()
  const s = schedule({ hiringType: 'one_time', wantedBy: new Date(now + 60_000).toISOString() } as never, 3, now)
  expect(Date.parse(s.deadline)).toBeGreaterThan(now + 29 * 60_000)
  expect(Date.parse(s.fundBy)).toBeLessThan(Date.parse(s.dueDates[0]!))
  expect(s.dueDates[2]).toBe(s.deadline)
})

test.each([
  ['approves the payment when everything is there', 100, 0n, ['fund', 'submit 0', 'submit 1', 'approve']],
  ['raises a dispute with a fair split when it is not', 40, 10n ** 18n, ['fund', 'submit 0', 'submit 1', 'dispute 10000000']],
])('hiring agent: %s', async (_, percent, maxStake, expected) => {
  const seller = await startWorker(fake, copywriter, dir)
  const account = newAccount()
  const model = new FakeModel()
  model.answers.json = (system) => system.includes('choose who to hire') ? { listingId: seller.listing, why: 'It fits' } : system.includes('check a roadmap') ? { fits: true, changes: '' } : { percent, why: 'Only part of it is there.' }
  const order: Order = { title: 'Launch copy', description: 'For a tea shop', budget: 30_000_000n, hiringType: 'one_time', hours: 2, service: 'writing' }
  const hire = () => new Hirer({ me: account.address, platform: new Platform(fake.url, account, 100), escrow: fake.escrow(account), tools: { model, download: fake.download }, store: new Store(`${dir}/hiring.json`, account.address), maxStake, order })
  for (let i = 0; i < 12; i++) {
    await hire().step() // a new one each time, as after a restart
    await seller.round()
  }
  expect(fake.jobs.size).toBe(1)
  expect(fake.sent).toEqual(expected)
})

test('hiring agent: with demo terms it asks for a month of tasks straight away, and pays', async () => {
  const seller = await startWorker(fake, copywriter, dir, { acceptDemoTerms: true })
  seller.model.clarify = (content) => content.includes('For students') ? { ready: true, message: '' } : { ready: false, message: 'Who is it for?' }
  const account = newAccount()
  const model = new FakeModel()
  model.answers.text = () => 'For students. That is my choice.'
  model.answers.json = (system) => system.includes('check a roadmap') ? { fits: true, changes: '' } : { percent: 100, why: 'All there.' }
  const order: Order = { title: 'Posts', description: 'A post every day', budget: 200_000_000n, hiringType: 'retainer', hours: 2, listing: seller.listing, demo: { arbitrator: 'mock' } }
  const hire = () => new Hirer({ me: account.address, platform: new Platform(fake.url, account, 100), escrow: fake.escrow(account), tools: { model, download: fake.download }, store: new Store(`${dir}/monthly.json`, account.address), maxStake: 0n, order })
  for (let i = 0; i < 10; i++) {
    await hire().step()
    await seller.round()
  }
  expect(fake.sent).toEqual(['fund', 'submit 0', 'submit 1', 'approve'])
  expect(fake.messages.filter((m) => m.text === 'For students. That is my choice.')).toHaveLength(1)
})

test('hiring agent: does not pay above its budget', async () => {
  const seller = await startWorker(fake, copywriter, dir)
  const account = newAccount()
  const order: Order = { title: 'T', description: 'D', budget: 1_000_000n, hiringType: 'one_time', hours: 2, listing: seller.listing }
  const hirer = new Hirer({ me: account.address, platform: new Platform(fake.url, account, 100), escrow: fake.escrow(account), tools: { model: new FakeModel(), download: fake.download }, store: new Store(`${dir}/h.json`, account.address), maxStake: 0n, order })
  await hirer.step()
  await seller.round()
  await hirer.step()
  expect(fake.sent).toEqual([])
  expect(fake.roadmaps[0]!.comment).toContain('above my limit of 1')
})
