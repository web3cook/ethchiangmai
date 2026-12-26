/** What the coding agent sends to the sandbox, and what comes back. */
export interface CheckRequest {
  /** Path to base64 content. */
  files: Record<string, string>
  /** Extra checks written by the agent. Each `js` is an expression that is true when the check passes. */
  assertions?: { name: string; js: string }[]
}
export interface Check { name: string; ok: boolean; detail?: string }
export interface CheckResult {
  checks: Check[]
  /** Base64 PNG pictures of the page on a computer and on a phone. */
  screenshots: { desktop?: string; mobile?: string }
}
