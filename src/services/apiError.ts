export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly field?: string,
    public readonly code?: string,
    public readonly serverMessage?: string,
    public readonly alternativeTimes?: string[],
    public readonly details?: unknown,
    /** The server's short English reason (`error` field), for staff diagnostics only. */
    public readonly reason?: string,
  ) {
    super(`API request failed (${status})`)
  }
}
