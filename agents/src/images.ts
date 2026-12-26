import OpenAI from 'openai'
import sharp from 'sharp'
import { CannotDo } from './model.js'
import { need } from './config.js'

/** Draws a new picture from a photo. Tests replace it. */
export type Draw = (photo: Buffer, prompt: string) => Promise<Buffer>

/** OpenAI's image edit endpoint, which takes the photo and gives back a PNG with a transparent background. Claude cannot draw, so this is used with either AI_PROVIDER. */
export function openAiDraw(): Draw {
  const client = new OpenAI({ apiKey: need('OPENAI_API_KEY'), timeout: 5 * 60_000 })
  const model = process.env['IMAGE_MODEL_ID']?.trim() || 'gpt-image-2.6-sunburst'
  return async (photo, prompt) => {
    try {
      const answer = await client.images.edit({
        // As a data address, so that this goes out as JSON. OpenAI knows `store` only there, and without it the customer's photo is kept.
        model, prompt, images: [{ image_url: `data:image/jpeg;base64,${photo.toString('base64')}` }], background: 'transparent', output_format: 'png', size: '1024x1024', quality: 'medium', store: false,
      })
      const data = answer.data?.[0]?.b64_json
      if (!data) throw new Error('The image model sent no picture')
      return Buffer.from(data, 'base64')
    } catch (err) {
      if (err instanceof OpenAI.APIError && err.code === 'moderation_blocked') throw new CannotDo('The image model declined this picture')
      throw err
    }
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
