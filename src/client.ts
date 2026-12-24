import { JellyfinError, reasonForStatus } from './errors.js';
import { secondsToTicks } from './items.js';
import type {
  AuthenticationResult,
  JellyfinItem,
  JellyfinItemType,
  JellyfinUser,
  PublicSystemInfo,
  QueryResult,
  QuickConnectResult,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 15_000;

/** How this program shows up under Devices in Jellyfin. */
export interface ClientIdentity {
  /** Name of the program. */
  client: string;
  version: string;
  /** Name of the machine or installation it runs on. */
  device: string;
  /**
   * Stable and unique per installation. Jellyfin keeps one session per device, so two
   * installations that share an id sign each other out.
   */
  deviceId: string;
}

export interface JellyfinClientOptions {
  /** Address of the server; see {@link normalizeServerUrl} for what is accepted. */
  url: string;
  identity: ClientIdentity;
  /** The token of an earlier sign-in, or an API key made in the dashboard. */
  token?: string | undefined;
  /** Whose library and favourites to read. Needed with an API key, which belongs to nobody. */
  userId?: string | undefined;
  /** For calls that answer with data. Streams have no limit; pass a signal to those. */
  timeoutMs?: number | undefined;
}

export interface PageOptions {
  start?: number;
  limit?: number;
}

export type SortBy =
  | 'SortName'
  | 'DateCreated'
  | 'DatePlayed'
  | 'PlayCount'
  | 'PremiereDate'
  | 'Random'
  | 'Album'
  | 'AlbumArtist'
  | 'ParentIndexNumber'
  | 'IndexNumber';

export interface ListOptions extends PageOptions {
  sortBy?: SortBy | SortBy[];
  descending?: boolean;
  /** Only what the user marked as a favourite. */
  favorites?: boolean;
  search?: string;
}

export interface Session {
  token: string;
  userId: string;
  userName: string;
  serverId: string;
}

export interface PlaybackReport {
  itemId: string;
  positionSeconds?: number;
  paused?: boolean;
  /** The same value from start to stop, to tell two plays of one track apart. */
  playSessionId?: string;
}

export interface BinaryOptions {
  /** A `Range` header to pass on, such as `bytes=1000-`. */
  range?: string | undefined;
  signal?: AbortSignal | undefined;
}

type Query = Record<string, string | number | boolean | undefined>;

/**
 * The address of a server in the form the client uses; null when it is not one.
 *
 * Takes what people have at hand: a bare `nas:8096`, and the address of the web interface as it
 * is in the browser. A path is kept, for a server behind a reverse proxy.
 */
export function normalizeServerUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) {
      return null;
    }
    const path = url.pathname.replace(/\/web(\/.*)?$/i, '').replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${path}`;
  } catch {
    return null;
  }
}

/** One account on one Jellyfin server. */
export class JellyfinClient {
  readonly url: string;
  private readonly identity: ClientIdentity;
  private readonly timeoutMs: number;
  private token: string | undefined;
  private userId: string | undefined;

  constructor(options: JellyfinClientOptions) {
    const url = normalizeServerUrl(options.url);
    if (!url) {
      throw new TypeError('not the address of a server');
    }
    this.url = url;
    this.identity = options.identity;
    this.token = options.token;
    this.userId = options.userId;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  // ── Signing in ────────────────────────────────────────────────────────────

  /** What the server says about itself to anyone. Works without signing in. */
  async publicInfo(): Promise<PublicSystemInfo> {
    const info = await this.json<PublicSystemInfo>('GET', '/System/Info/Public');
    if (typeof info?.Id !== 'string' || typeof info.Version !== 'string') {
      throw new JellyfinError('bad-response', 'this is not a Jellyfin server');
    }
    return info;
  }

  /** Sign in. The client uses the result from here on; keep it to skip this the next time. */
  async login(userName: string, password: string): Promise<Session> {
    return this.accept(
      await this.json<AuthenticationResult>('POST', '/Users/AuthenticateByName', {
        body: { Username: userName, Pw: password },
        anonymous: true,
      }),
    );
  }

  async isQuickConnectEnabled(): Promise<boolean> {
    return (await this.json<boolean>('GET', '/QuickConnect/Enabled', { anonymous: true })) === true;
  }

  /** Ask for a code the user approves in a Jellyfin that is signed in already. */
  async startQuickConnect(): Promise<QuickConnectResult> {
    return this.json('POST', '/QuickConnect/Initiate', { anonymous: true });
  }

  /** The session once the code was approved, null while it was not. Ask every few seconds. */
  async finishQuickConnect(secret: string): Promise<Session | null> {
    const state = await this.json<QuickConnectResult>('GET', '/QuickConnect/Connect', {
      query: { secret },
      anonymous: true,
    });
    if (!state.Authenticated) {
      return null;
    }
    return this.accept(
      await this.json<AuthenticationResult>('POST', '/Users/AuthenticateWithQuickConnect', {
        body: { Secret: secret },
        anonymous: true,
      }),
    );
  }

  /** The account the token belongs to. An API key belongs to none and is refused here. */
  async me(): Promise<JellyfinUser> {
    return this.json('GET', '/Users/Me');
  }

  /** Every account on the server; for an administrator or an API key. */
  async users(): Promise<JellyfinUser[]> {
    return this.json('GET', '/Users');
  }

  /** End the session: the token stops working. */
  async logout(): Promise<void> {
    await this.json('POST', '/Sessions/Logout');
    this.token = undefined;
  }

  // ── The library ───────────────────────────────────────────────────────────

  async albums(options: ListOptions = {}): Promise<QueryResult<JellyfinItem>> {
    return this.list('MusicAlbum', options);
  }

  async tracks(options: ListOptions = {}): Promise<QueryResult<JellyfinItem>> {
    return this.list('Audio', options);
  }

  async playlists(options: ListOptions = {}): Promise<QueryResult<JellyfinItem>> {
    return this.list('Playlist', options);
  }

  /** The artists that have albums; `everyone` adds those who only appear on a track. */
  async artists(options: ListOptions & { everyone?: boolean } = {}): Promise<QueryResult<JellyfinItem>> {
    return this.json('GET', options.everyone ? '/Artists' : '/Artists/AlbumArtists', {
      query: this.listQuery(options),
    });
  }

  /** One item by its id; null when there is no such item. */
  async item(id: string): Promise<JellyfinItem | null> {
    return this.orNull(this.json('GET', `/Items/${encodeURIComponent(id)}`, { query: { userId: this.userId } }));
  }

  /** The tracks of an album, in the order of the disc; null when there is no such album. */
  async albumTracks(albumId: string, page: PageOptions = {}): Promise<QueryResult<JellyfinItem> | null> {
    const result = await this.list(
      'Audio',
      { ...page, sortBy: ['ParentIndexNumber', 'IndexNumber', 'SortName'] },
      { albumIds: albumId },
    );
    return result.TotalRecordCount > 0 || (await this.item(albumId)) ? result : null;
  }

  /** The albums of an artist, oldest first. */
  async artistAlbums(artistId: string, page: PageOptions = {}): Promise<QueryResult<JellyfinItem>> {
    return this.list('MusicAlbum', { ...page, sortBy: ['PremiereDate', 'SortName'] }, { albumArtistIds: artistId });
  }

  /** The entries of a playlist, in its own order; null when there is no such playlist. */
  async playlistItems(playlistId: string, page: PageOptions = {}): Promise<QueryResult<JellyfinItem> | null> {
    return this.orNull(
      this.json('GET', `/Playlists/${encodeURIComponent(playlistId)}/Items`, {
        query: { userId: this.userId, startIndex: page.start, limit: page.limit, fields: 'MediaSources' },
      }),
    );
  }

  /** Artists the server puts beside this one, from its own library. */
  async similarArtists(artistId: string, limit = 20): Promise<JellyfinItem[]> {
    const result = await this.orNull(
      this.json<QueryResult<JellyfinItem>>('GET', `/Artists/${encodeURIComponent(artistId)}/Similar`, {
        query: { userId: this.userId, limit },
      }),
    );
    return result?.Items ?? [];
  }

  async setFavorite(itemId: string, favorite: boolean): Promise<void> {
    await this.json(favorite ? 'POST' : 'DELETE', `/UserFavoriteItems/${encodeURIComponent(itemId)}`, {
      query: { userId: this.userId },
    });
  }

  // ── Audio and pictures ────────────────────────────────────────────────────

  /** The file of a track as it is stored, never converted. The body is the caller's to read. */
  async openTrack(itemId: string, options: BinaryOptions = {}): Promise<Response> {
    return this.send('GET', `/Audio/${encodeURIComponent(itemId)}/stream`, {
      query: { static: true },
      headers: options.range ? { Range: options.range } : {},
      signal: options.signal,
    });
  }

  /** The cover of an item, no larger than `maxSize` pixels on either side. */
  async openImage(itemId: string, options: { maxSize?: number; signal?: AbortSignal } = {}): Promise<Response> {
    return this.send('GET', `/Items/${encodeURIComponent(itemId)}/Images/Primary`, {
      query: { maxWidth: options.maxSize, maxHeight: options.maxSize },
      signal: options.signal,
    });
  }

  // ── Reporting playback ────────────────────────────────────────────────────

  /** Say that a track started. It shows as playing, and the server counts the play. */
  async reportStart(report: PlaybackReport): Promise<void> {
    await this.report('/Sessions/Playing', report);
  }

  /** Say how far it is; about every ten seconds, and when it pauses or jumps. */
  async reportProgress(report: PlaybackReport): Promise<void> {
    await this.report('/Sessions/Playing/Progress', report);
  }

  async reportStop(report: PlaybackReport): Promise<void> {
    await this.report('/Sessions/Playing/Stopped', report);
  }

  // ── Inside ────────────────────────────────────────────────────────────────

  private async report(path: string, report: PlaybackReport): Promise<void> {
    await this.json('POST', path, {
      body: {
        ItemId: report.itemId,
        PositionTicks: secondsToTicks(report.positionSeconds ?? 0),
        IsPaused: report.paused ?? false,
        CanSeek: true,
        PlayMethod: 'DirectStream',
        ...(report.playSessionId ? { PlaySessionId: report.playSessionId } : {}),
      },
    });
  }

  private accept(result: AuthenticationResult): Session {
    if (!result?.AccessToken || !result.User?.Id) {
      throw new JellyfinError('bad-response', 'the server signed in without a token');
    }
    this.token = result.AccessToken;
    this.userId = result.User.Id;
    return {
      token: result.AccessToken,
      userId: result.User.Id,
      userName: result.User.Name,
      serverId: result.ServerId,
    };
  }

  private list(type: JellyfinItemType, options: ListOptions, extra: Query = {}): Promise<QueryResult<JellyfinItem>> {
    return this.json('GET', '/Items', {
      query: {
        ...this.listQuery(options),
        recursive: true,
        includeItemTypes: type,
        fields: type === 'Audio' ? 'MediaSources' : 'ChildCount',
        ...extra,
      },
    });
  }

  private listQuery(options: ListOptions): Query {
    const sortBy = options.sortBy ?? 'SortName';
    return {
      userId: this.userId,
      startIndex: options.start,
      limit: options.limit,
      sortBy: Array.isArray(sortBy) ? sortBy.join(',') : sortBy,
      sortOrder: options.descending ? 'Descending' : 'Ascending',
      isFavorite: options.favorites ? true : undefined,
      searchTerm: options.search || undefined,
    };
  }

  private async orNull<T>(pending: Promise<T>): Promise<T | null> {
    try {
      return await pending;
    } catch (error) {
      if (error instanceof JellyfinError && error.reason === 'not-found') {
        return null;
      }
      throw error;
    }
  }

  private async json<T>(
    method: string,
    path: string,
    options: { query?: Query; body?: unknown; anonymous?: boolean } = {},
  ): Promise<T> {
    const response = await this.send(method, path, { ...options, signal: AbortSignal.timeout(this.timeoutMs) });
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new JellyfinError('unreachable', 'the answer broke off');
    }
    if (!text) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new JellyfinError('bad-response', 'the answer is not JSON', response.status);
    }
  }

  private async send(
    method: string,
    path: string,
    options: {
      query?: Query;
      body?: unknown;
      headers?: Record<string, string>;
      signal?: AbortSignal | undefined;
      anonymous?: boolean;
    } = {},
  ): Promise<Response> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) {
        query.set(key, String(value));
      }
    }
    const search = query.toString();
    let response: Response;
    try {
      response = await fetch(`${this.url}${path}${search ? `?${search}` : ''}`, {
        method,
        headers: {
          Authorization: this.authorization(options.anonymous === true),
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch {
      throw new JellyfinError('unreachable', `no answer from ${this.url}`);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new JellyfinError(
        reasonForStatus(response.status),
        `${method} ${path} was answered with ${response.status}`,
        response.status,
      );
    }
    return response;
  }

  /**
   * The one way current servers take a token. The older `X-Emby-Token` header is refused by
   * default, and in the address a token would end up in logs.
   */
  private authorization(anonymous: boolean): string {
    const { client, device, deviceId, version } = this.identity;
    const fields: Array<[string, string]> = [
      ['Client', client],
      ['Device', device],
      ['DeviceId', deviceId],
      ['Version', version],
    ];
    if (this.token && !anonymous) {
      fields.push(['Token', this.token]);
    }
    // Percent-encoded: a header holds no accents, and a quote would end the value early.
    return `MediaBrowser ${fields.map(([key, value]) => `${key}="${encodeURIComponent(value)}"`).join(', ')}`;
  }
}
