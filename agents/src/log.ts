/** One line per step. Never pass a secret, chat text or a file's content to this. */
export function log(message: string, details: Record<string, unknown> = {}): void {
  const extra = Object.entries(details).map(([k, v]) => ` ${k}=${String(v)}`).join('')
  console.log(`${new Date().toISOString()} ${message}${extra}`)
}

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).split('\n')[0]!.slice(0, 300)
