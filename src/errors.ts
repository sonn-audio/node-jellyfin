export type JellyfinErrorReason =
  /** No answer: a wrong address, a server that is off, or a timeout. */
  | 'unreachable'
  /** The token or the user name and password were refused. */
  | 'unauthorized'
  /** Signed in, but this account may not do this. */
  | 'forbidden'
  | 'not-found'
  /** Something answered, but not with what Jellyfin answers with. */
  | 'bad-response'
  /** Any other HTTP error; see `status`. */
  | 'http';

export class JellyfinError extends Error {
  readonly reason: JellyfinErrorReason;
  readonly status: number | undefined;

  constructor(reason: JellyfinErrorReason, message: string, status?: number) {
    super(message);
    this.name = 'JellyfinError';
    this.reason = reason;
    this.status = status;
  }
}

export function reasonForStatus(status: number): JellyfinErrorReason {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-found';
  return 'http';
}
