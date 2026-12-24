import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JellyfinClient, audioStreamOf, coverOf, ticksToSeconds } from './index.js';

/**
 * Against a real server, when one is named:
 *
 *   JELLYFIN_URL=http://nas:8096 JELLYFIN_USER=me JELLYFIN_PASSWORD=… npm test
 *
 * It needs an album with a cover, by an artist. It marks one track as a favourite and unmarks it
 * again, and counts one play of it.
 */
const { JELLYFIN_URL: url, JELLYFIN_USER: user, JELLYFIN_PASSWORD: password } = process.env;

test('a real server: sign in, browse, search, stream, report and sign out', { skip: !url || !user }, async () => {
  const client = new JellyfinClient({
    url: url!,
    identity: { client: 'node-jellyfin test', version: '0', device: 'tést', deviceId: 'node-jellyfin-test' },
  });
  assert.ok((await client.publicInfo()).Version);
  await assert.rejects(client.login(user!, `${password ?? ''}wrong`), { reason: 'unauthorized' });
  const session = await client.login(user!, password ?? '');
  assert.equal((await client.me()).Id, session.userId);

  const albums = await client.albums({ limit: 200 });
  const album = albums.Items.find((item) => coverOf(item) && item.AlbumArtists?.length);
  assert.ok(album, 'the server needs an album with a cover, by an artist');
  const tracks = await client.albumTracks(album.Id);
  const numbers = tracks!.Items.map((track) => (track.ParentIndexNumber ?? 1) * 1000 + (track.IndexNumber ?? 0));
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b));
  const track = tracks!.Items[0]!;
  assert.ok(audioStreamOf(track)?.SampleRate);
  assert.ok(ticksToSeconds(track.RunTimeTicks));
  assert.ok(coverOf(track));
  assert.equal((await client.item(track.Id))?.Name, track.Name);
  assert.equal(await client.item('12345678901234567890123456789012'), null);
  assert.equal(await client.albumTracks('12345678901234567890123456789012'), null);
  assert.equal(await client.playlistItems('12345678901234567890123456789012'), null);

  const artist = album.AlbumArtists![0]!;
  assert.ok((await client.artistAlbums(artist.Id)).Items.some((item) => item.Id === album.Id));
  assert.ok((await client.artists({ search: artist.Name })).Items.some((item) => item.Id === artist.Id));
  assert.ok((await client.tracks({ search: track.Name })).Items.some((item) => item.Id === track.Id));
  assert.ok(Array.isArray(await client.similarArtists(artist.Id)));
  for (const playlist of (await client.playlists()).Items) {
    assert.ok(await client.playlistItems(playlist.Id, { limit: 1 }));
  }

  await client.setFavorite(track.Id, true);
  assert.ok((await client.tracks({ favorites: true })).Items.some((item) => item.Id === track.Id));
  await client.setFavorite(track.Id, false);
  assert.ok(!(await client.tracks({ favorites: true })).Items.some((item) => item.Id === track.Id));

  const part = await client.openTrack(track.Id, { range: 'bytes=100-199' });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const cover = await client.openImage(coverOf(track)!.itemId, { maxSize: 100 });
  assert.match(cover.headers.get('content-type') ?? '', /^image\//);
  await cover.arrayBuffer();

  await client.reportStart({ itemId: track.Id });
  await client.reportProgress({ itemId: track.Id, positionSeconds: 5, paused: true });
  await client.reportStop({ itemId: track.Id, positionSeconds: ticksToSeconds(track.RunTimeTicks) ?? 0 });

  if (await client.isQuickConnectEnabled()) {
    const code = await client.startQuickConnect();
    assert.equal(await client.finishQuickConnect(code.Secret), null);
  }
  await client.logout();
  await assert.rejects(client.me(), { reason: 'unauthorized' });
});
