import sharp from 'sharp'
import { CannotDo } from './model.js'
import { need } from './config.js'

/** Draws a new picture from a photo. Tests replace it. */
export type Draw = (photo: Buffer, prompt: string) => Promise<Buffer>

/** OpenAI's image edit endpoint, which takes the photo and gives back a PNG with a transparent background. */
export function openAiDraw(): Draw {
  const key = need('IMAGE_API_KEY')
  const model = process.env['IMAGE_MODEL_ID']?.trim() || 'gpt-image-2.6-sunburst'
  return async (photo, prompt) => {
    const res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      signal: AbortSignal.timeout(300_000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, prompt, images: [{ image_url: `data:image/jpeg;base64,${photo.toString('base64')}` }],
        background: 'transparent', output_format: 'png', size: '1024x1024', quality: 'medium', store: false,
      }),
    })
    const answer = await res.json() as { data?: { b64_json?: string }[]; error?: { code?: string; message?: string } }
    if (answer.error?.code === 'moderation_blocked') throw new CannotDo('The image model declined this picture')
    const data = answer.data?.[0]?.b64_json
    if (!res.ok || !data) throw new Error(`The image model answered ${res.status}: ${answer.error?.message ?? 'no picture'}`)
    return Buffer.from(data, 'base64')
  }
}

/** Trims a drawing to a sticker. Says plainly if it is not one, instead of delivering it. */
export async function toSticker(drawing: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(drawing).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const corners = [0, info.width - 1, info.width * (info.height - 1), info.width * info.height - 1]
  if (corners.filter((i) => data[i * 4 + 3]! < 16).length < 3) throw new Error('The drawing has no transparent background')
  return sharp(drawing).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 5 })
    .resize(960, 960, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .extend({ top: 32, bottom: 32, left: 32, right: 32, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
}
