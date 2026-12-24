import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { JellyfinClient, JellyfinError, audioStreamOf, coverOf, normalizeServerUrl, ticksToSeconds } from './index.js';

const identity = { client: 'sönn "test"', version: '1.0', device: 'mac', deviceId: 'd1' };

type Seen = { method: string; url: URL; auth: string; range: string | undefined; body: unknown };

async function withServer(
  handler: (seen: Seen, res: ServerResponse) => void,
  run: (client: JellyfinClient, seen: Seen[]) => Promise<void>,
): Promise<void> {
  const all: Seen[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    const seen: Seen = {
      method: req.method ?? '',
      url: new URL(req.url ?? '/', 'http://x'),
      auth: req.headers.authorization ?? '',
      range: req.headers.range,
      body: text ? JSON.parse(text) : undefined,
    };
    all.push(seen);
    handler(seen, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(new JellyfinClient({ url: `http://127.0.0.1:${port}/jelly`, identity, token: 'tok', userId: 'u1' }), all);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const json = (res: ServerResponse, body: unknown, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const page = (items: unknown[]) => ({ Items: items, TotalRecordCount: items.length, StartIndex: 0 });

test('an address is read the way people have it at hand', () => {
  assert.equal(normalizeServerUrl('nas:8096'), 'http://nas:8096');
  assert.equal(normalizeServerUrl('http://nas:8096/web/#/home'), 'http://nas:8096');
  assert.equal(normalizeServerUrl('https://media.example/jellyfin/web/index.html'), 'https://media.example/jellyfin');
  assert.equal(normalizeServerUrl('ftp://nas'), null);
  assert.equal(normalizeServerUrl(' '), null);
});

test('the token goes in the header and never in the address', async () => {
  await withServer((_seen, res) => json(res, page([])), async (client, seen) => {
    await client.albums();
    assert.match(seen[0]!.auth, /^MediaBrowser Client="s%C3%B6nn%20%22test%22", .*Token="tok"$/);
    assert.ok(!seen[0]!.url.href.includes('tok'));
    assert.equal(seen[0]!.url.pathname, '/jelly/Items');
  });
});

test('signing in leaves the old token out and uses the new one afterwards', async () => {
  await withServer(
    (seen, res) =>
      seen.url.pathname.endsWith('/AuthenticateByName')
        ? json(res, { AccessToken: 'new', ServerId: 's', User: { Id: 'u2', Name: 'Rudy' } })
        : json(res, page([])),
    async (client, seen) => {
      assert.deepEqual(await client.login('rudy', 'pw'), { token: 'new', userId: 'u2', userName: 'Rudy', serverId: 's' });
      assert.ok(!seen[0]!.auth.includes('Token'));
      assert.deepEqual(seen[0]!.body, { Username: 'rudy', Pw: 'pw' });
      await client.tracks();
      assert.match(seen[1]!.auth, /Token="new"/);
      assert.equal(seen[1]!.url.searchParams.get('userId'), 'u2');
    },
  );
});

test('quick connect answers null until the code is approved', async () => {
  let approved = false;
  await withServer(
    (seen, res) =>
      seen.method === 'POST'
        ? json(res, { AccessToken: 'qc', ServerId: 's', User: { Id: 'u3', Name: 'Q' } })
        : json(res, { Code: '1', Secret: 'x', Authenticated: approved }),
    async (client) => {
      assert.equal(await client.finishQuickConnect('x'), null);
      approved = true;
      assert.equal((await client.finishQuickConnect('x'))?.token, 'qc');
    },
  );
});

test('a list passes on its page, order and filters', async () => {
  await withServer((_seen, res) => json(res, page([])), async (client, seen) => {
    await client.albums({ start: 50, limit: 25, sortBy: 'DateCreated', descending: true, favorites: true, search: 'a&b' });
    const query = Object.fromEntries(seen[0]!.url.searchParams);
    assert.deepEqual(query, {
      userId: 'u1', startIndex: '50', limit: '25', sortBy: 'DateCreated', sortOrder: 'Descending', isFavorite: 'true',
      searchTerm: 'a&b', recursive: 'true', includeItemTypes: 'MusicAlbum', fields: 'ChildCount',
    });
  });
});

test('what is not there is null, and an empty album is not', async () => {
  await withServer(
    (seen, res) => {
      if (seen.url.pathname.endsWith('/Items')) {
        return seen.url.pathname.includes('/Playlists/') ? json(res, {}, 404) : json(res, page([]));
      }
      return seen.url.pathname.endsWith('/Items/empty') ? json(res, { Id: 'empty', Name: 'E', Type: 'MusicAlbum' }) : json(res, {}, 404);
    },
    async (client) => {
      assert.equal(await client.item('gone'), null);
      assert.equal(await client.playlistItems('gone'), null);
      assert.equal(await client.albumTracks('gone'), null);
      assert.deepEqual((await client.albumTracks('empty'))?.Items, []);
    },
  );
});

test('a failure says what kind it is', async () => {
  const reasonOf = (status: number, body = '{}') => {
    let reason = '';
    return withServer(
      (_seen, res) => void res.writeHead(status).end(body),
      async (client) => {
        await client.albums().catch((error: unknown) => {
          assert.ok(error instanceof JellyfinError);
          reason = error.reason;
        });
      },
    ).then(() => reason);
  };
  assert.equal(await reasonOf(401), 'unauthorized');
  assert.equal(await reasonOf(403), 'forbidden');
  assert.equal(await reasonOf(500), 'http');
  assert.equal(await reasonOf(200, '<html>'), 'bad-response');
  await assert.rejects(new JellyfinClient({ url: 'http://127.0.0.1:1', identity }).publicInfo(), { reason: 'unreachable' });
});

test('something else that speaks JSON is not taken for a Jellyfin server', async () => {
  await withServer((_seen, res) => json(res, { hello: 1 }), async (client) => {
    await assert.rejects(client.publicInfo(), { reason: 'bad-response' });
  });
});

test('a track is asked for as stored, with the range passed on', async () => {
  await withServer(
    (_seen, res) => void res.writeHead(206, { 'Content-Type': 'audio/flac' }).end('abc'),
    async (client, seen) => {
      const response = await client.openTrack('t1', { range: 'bytes=5-' });
      assert.equal(await response.text(), 'abc');
      assert.equal(seen[0]!.url.searchParams.get('static'), 'true');
      assert.equal(seen[0]!.range, 'bytes=5-');
    },
  );
});

test('playback is reported in ticks', async () => {
  await withServer((_seen, res) => void res.writeHead(204).end(), async (client, seen) => {
    await client.reportProgress({ itemId: 't1', positionSeconds: 12.5, paused: true });
    assert.deepEqual(seen[0]!.body, {
      ItemId: 't1', PositionTicks: 125_000_000, IsPaused: true, CanSeek: true, PlayMethod: 'DirectStream',
    });
  });
});

test('a track without a cover of its own has that of its album', () => {
  const base = { Id: 't', Name: 'T', Type: 'Audio', AlbumId: 'a', AlbumPrimaryImageTag: 'at' };
  assert.deepEqual(coverOf({ ...base, ImageTags: { Primary: 'own' } }), { itemId: 't', tag: 'own' });
  assert.deepEqual(coverOf({ ...base, ImageTags: {} }), { itemId: 'a', tag: 'at' });
  assert.equal(coverOf({ Id: 'x', Name: 'X', Type: 'MusicArtist' }), undefined);
  assert.equal(ticksToSeconds(400_000_000), 40);
  assert.equal(ticksToSeconds(0), undefined);
  assert.equal(audioStreamOf(base), undefined);
});
