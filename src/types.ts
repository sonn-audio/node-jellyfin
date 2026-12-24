/**
 * The part of Jellyfin's data model that music needs, as it is on the wire.
 *
 * Names and casing are Jellyfin's own, so a server can be described with the same types. Fields
 * nobody reads for music are left out; the server sends many more.
 */

export type JellyfinItemType = 'Audio' | 'MusicAlbum' | 'MusicArtist' | 'Playlist';

export interface NameIdPair {
  Name: string;
  Id: string;
}

export interface UserItemData {
  IsFavorite?: boolean;
  Played?: boolean;
  PlayCount?: number;
  PlaybackPositionTicks?: number;
  LastPlayedDate?: string;
}

export interface MediaStream {
  Type: string;
  Codec?: string;
  SampleRate?: number;
  BitDepth?: number;
  Channels?: number;
  BitRate?: number;
}

export interface MediaSource {
  Id: string;
  Container?: string;
  Size?: number;
  Bitrate?: number;
  RunTimeTicks?: number;
  MediaStreams?: MediaStream[];
}

export interface JellyfinItem {
  Id: string;
  Name: string;
  /** Usually a {@link JellyfinItemType}; a playlist may hold other things as well. */
  Type: string;
  ServerId?: string;
  Container?: string;
  /** Length in ticks of 100 ns; see `ticksToSeconds`. */
  RunTimeTicks?: number;
  /** Position on the disc, for a track. */
  IndexNumber?: number;
  /** Which disc, for a track. */
  ParentIndexNumber?: number;
  ProductionYear?: number;
  Album?: string;
  AlbumId?: string;
  /** The tag of the album's cover, which is a track's cover when it has none of its own. */
  AlbumPrimaryImageTag?: string;
  AlbumArtist?: string;
  AlbumArtists?: NameIdPair[];
  Artists?: string[];
  ArtistItems?: NameIdPair[];
  Genres?: string[];
  ImageTags?: Record<string, string>;
  ChildCount?: number;
  MediaSources?: MediaSource[];
  UserData?: UserItemData;
}

export interface QueryResult<T> {
  Items: T[];
  TotalRecordCount: number;
  StartIndex: number;
}

export interface PublicSystemInfo {
  Id: string;
  ServerName: string;
  Version: string;
  ProductName?: string;
  LocalAddress?: string;
  StartupWizardCompleted?: boolean;
}

export interface JellyfinUser {
  Id: string;
  Name: string;
  ServerId?: string;
}

export interface AuthenticationResult {
  AccessToken: string;
  ServerId: string;
  User: JellyfinUser;
}

export interface QuickConnectResult {
  /** What the user types in at a Jellyfin that is already signed in. */
  Code: string;
  /** What this side keeps, to ask whether the code was approved. */
  Secret: string;
  Authenticated: boolean;
}
