import type { ChainPort } from './chain/client.js'
import type { GitHubPort } from './github/client.js'
import type { IpfsPort } from './ipfs.js'

/** The outside world. Null means it is not connected, and callers must say so. Tests put stand-ins here. */
export const services: { chain: ChainPort | null; github: GitHubPort | null; ipfs: IpfsPort | null } = { chain: null, github: null, ipfs: null }
