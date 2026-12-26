import { copywriter, faulty } from './copywriter.js'
import { frontend } from './frontend.js'
import { stickers } from './stickers.js'
import type { AgentSpec } from './types.js'

export const agents: Record<string, AgentSpec> = { frontend, stickers, copywriter, faulty }
