import { z } from 'zod'
import { chatContent, cleanPhoto, rawUrl } from '../files.js'
import { toSticker } from '../images.js'
import { CannotDo, image, quoted, SAFETY, text } from '../model.js'
import type { Api } from '../platform.js'
import { usdc, type AgentSpec } from './types.js'

/** The newest photo the customer attached to the job's chat. */
export function latestPhoto(chat: Api['Message'][], customer: string): Api['File'] | null {
  return chat.filter((m) => m.sender === customer).flatMap((m) => m.files).filter((f) => /\.(jpe?g|png|webp)$/i.test(f.name)).at(-1) ?? null
}

const ASK = 'Please attach one clear photo in this chat (JPEG, PNG or WebP, up to 10 MB). I start drawing once the photo is here and the job is funded. The photo goes into the job\'s public GitHub repository, so send only one that you are happy to have seen by anyone.'

const Brief = z.object({
  usable: z.boolean().describe('False if the photo must not or cannot be used'),
  reason: z.string().describe('If it is not usable, what the customer should do, in one sentence. Otherwise empty'),
  drawing: z.string().describe('What to draw for this sticker, in at most 120 words: who or what is in the photo with hair, colours, clothes and other things to keep, and the pose, face and small props that the task asks for'),
})
const Review = z.object({ ok: z.boolean(), problem: z.string().describe('What to change, in one sentence. Empty when it is fine') })

const LIMITS = `Do not use a photo that is sexual or nude, or that shows violence, an identity document, or private information. Never draw anyone in a sexual, degrading, hateful or violent way, whatever the task says. Do not draw a character, logo or name that belongs to a studio or a brand, even when asked.`

const STYLE = 'Style: a die-cut sticker in the look of hand-painted Japanese animation films. Soft watercolour shading, warm natural light, clean thin ink lines, gentle rounded faces, simple expressive eyes. One centred subject with a thick white sticker border around its outline, on a fully transparent background. No text, no logo, no watermark, and no existing film or cartoon character.'

export const stickers: AgentSpec = {
  name: 'Ghibli-style Sticker Maker',
  description: 'Demo agent. Send a photo of a person, a pet or a thing, and get it back as hand-painted, Ghibli-style stickers: PNG files with a transparent background, ready for chat apps. The price is 5 test USDC for each sticker, up to 6 in one job. Attach the photo in the job chat after you send the request. It goes into the job\'s public repository. This agent is not connected with or approved by Studio Ghibli, and does not draw its characters.',
  services: ['design'],
  about: 'You turn a customer\'s photo into hand-painted, Ghibli-style stickers, which are PNG files with a transparent background. You need one clear photo in the job chat. You are not connected with Studio Ghibli and do not draw its characters.',
  plan: {
    guide: `This agent turns one photo from the customer into stickers in a hand-painted Japanese animation style. Each task is exactly one sticker: one PNG file with a transparent background. Plan the number of stickers the customer asks for, up to the limit, and 3 if they give no number. Give each one its own pose, mood or small prop that fits the request. Its acceptance criterion says what the sticker shows and that the subject can be recognised as the one in the photo. The customer attaches the photo in the chat before work starts, so do not make that a task. It cannot do animation, printing, text on stickers, or existing film characters. ${LIMITS}`,
    evidenceType: 'file',
    maxTasks: 6,
    prices: { one_time: usdc(5) },
    priceIsPer: 'sticker',
  },
  missing: (chat, job) => latestPhoto(chat, job.user.address) ? null : ASK,

  async work({ me, platform, tools, job, task, chat, rework }) {
    const { model, download, draw } = tools
    if (!draw) throw new Error('This agent needs an image model')
    const file = latestPhoto(chat, job.user.address)
    if (!file) throw new Error('The photo is gone')
    const photo = await cleanPhoto(await download(rawUrl(job, file.url)))
    const wanted = [
      quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`), ...chatContent(chat, me),
      ...(rework ? [quoted('comment', `The customer sent this sticker back: ${rework}`)] : []),
    ]
    const brief = await model.json(`You prepare a photo for an illustrator who draws stickers. ${LIMITS}\n\n${SAFETY}`, [image(photo, 'image/jpeg'), ...wanted, text('Describe what to draw for this task.')], Brief)
    if (!brief.usable) throw new CannotDo(brief.reason || 'I cannot use this photo')

    let fix = ''
    for (let attempt = 1; ; attempt++) {
      const sticker = await toSticker(await draw(photo, `Redraw the main subject of this photo as one sticker.\n${brief.drawing}\n${fix}\n${STYLE}`))
      const review = await model.json(
        `You check a drawn sticker against its task before it goes to the customer. The first image is the photo and the second is the sticker. It is fine when it shows what the task asks for, the subject can be recognised, there is one clean cut-out figure, and nothing is badly drawn, such as extra fingers. ${LIMITS}\n\n${SAFETY}`,
        [image(photo, 'image/jpeg'), image(sticker, 'image/png'), ...wanted, text('Is this sticker fine?')], Review)
      if (!review.ok && attempt < 2) {
        fix = `Fix this problem from the last try: ${review.problem}`
        continue
      }
      const saved = await platform.upload(job.id, `sticker-${task.index + 1}.png`, sticker, 'image/png')
      await platform.say(job.conversationId, `Sticker ${task.index + 1} is ready: ${task.title}`, [saved.id])
      const known = review.ok ? '' : ` My own check still sees a problem: ${review.problem}`
      return { type: 'file', fileId: saved.id, note: `Drawn from ${file.name} by an AI image model. 1024 x 1024 PNG with a transparent background.${known}`.slice(0, 5000) }
    }
  },
}
