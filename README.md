# @sonn-audio/node-jellyfin

The music side of the Jellyfin API for Node.js, in TypeScript: sign in, browse,
search, stream and report what plays. No dependencies.

```bash
npm install @sonn-audio/node-jellyfin
```

Jellyfin has an official SDK, generated from the whole API. This package is for
a program that plays music: a small client that knows which of the many calls
to use, and how current servers want them made. Tested against Jellyfin 10.10
and 12.4.

## Signing in

```ts
import { JellyfinClient } from '@sonn-audio/node-jellyfin';

const jellyfin = new JellyfinClient({
  url: 'http://nas:8096',
  identity: { client: 'my-player', version: '1.0', device: 'living-room', deviceId: 'a-stable-id' },
});

const session = await jellyfin.login('me', 'secret');
```

Keep `session.token` and `session.userId`, not the password, and pass them to
the constructor as `token` and `userId` the next time. Give every installation
a `deviceId` of its own: Jellyfin keeps one session per device.

Quick Connect works without a password. Show the code, and ask until it was
approved:

```ts
const { Code, Secret } = await jellyfin.startQuickConnect();
const session = await jellyfin.finishQuickConnect(Secret); // null until then
```

An API key from the dashboard goes in as `token`. It belongs to no account, so
pass a `userId` as well; `users()` lists them.

## Browsing and searching

```ts
const newest = await jellyfin.albums({ sortBy: 'DateCreated', descending: true, limit: 20 });
const found = await jellyfin.tracks({ search: 'blue', limit: 10 });
const liked = await jellyfin.tracks({ favorites: true });

const album = await jellyfin.albumTracks(newest.Items[0].Id); // in disc order
const albums = await jellyfin.artistAlbums(artistId);
const list = await jellyfin.playlistItems(playlistId);
```

Lists come back as Jellyfin sends them, `{ Items, TotalRecordCount, StartIndex }`,
and take `start` and `limit`. Asking for one thing that is not there gives `null`.

## Audio and covers

```ts
const audio = await jellyfin.openTrack(trackId, { range: 'bytes=0-' }); // a fetch Response
const cover = coverOf(track); // its own, else its album's
if (cover) await jellyfin.openImage(cover.itemId, { maxSize: 600 });
```

`openTrack` gives the file as it is stored, never converted. `audioStreamOf(track)`
says what is in it: codec, sample rate, bit depth and channels.

## Reporting playback

```ts
await jellyfin.reportStart({ itemId });
await jellyfin.reportProgress({ itemId, positionSeconds: 42 });
await jellyfin.reportStop({ itemId, positionSeconds: 180 });
```

## When something fails

Every failure is a `JellyfinError` with a `reason`: `unreachable`,
`unauthorized`, `forbidden`, `not-found`, `bad-response` or `http`.

## Good to know

- The token is sent in the `Authorization` header only. Current servers refuse
  the older `X-Emby-Token`, and in an address it would end up in logs.
- Jellyfin serves audio and covers to anyone who knows the id of an item, with
  or without a token.
- Files that lie loose in a library, without a folder per album, have no album
  in Jellyfin. They are found with `tracks()` only.

## Development

```bash
npm test
JELLYFIN_URL=http://nas:8096 JELLYFIN_USER=me JELLYFIN_PASSWORD=secret npm test
```

The second also runs the test against a real server.

Not affiliated with the Jellyfin project. Apache-2.0.
