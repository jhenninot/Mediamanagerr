import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { config } from '../src/config.js';
import { buildDownloads } from '../src/library.js';
import { qbittorrent } from '../src/services/qbittorrent.js';

const H1 = 'a'.repeat(40);
const H2 = 'b'.repeat(40);
const H3 = 'c'.repeat(40);
const ep = (n, o = {}) => ({
  id: n, type: 'tv', seriesId: 7, movieId: null, title: `Six Feet Under · 2×0${n}`, seriesTitle: 'Six Feet Under', seasonNumber: 2,
  episodeTitle: `Ép ${n}`, release: 'SFU.S02', progress: 0.2, size: 100, timeleft: null, status: 'downloading', state: 'downloading',
  health: 'ok', messages: [], quality: 'Bluray-1080p', client: 'qBittorrent', downloadId: H1.toUpperCase(), ...o,
});
const tor = (hash, o = {}) => ({ hash, name: `t-${hash[0]}`, progress: 0.5, size: 1000, dlspeed: 10, upspeed: 0, eta: 60, category: 'manuel', addedOn: 1, kind: 'downloading', ratio: 0, seeds: 1, seedsTotal: 3, ...o });

test('rattache un pack de saison Sonarr à son torrent et garde les autres', () => {
  config.qbittorrent.hiddenCategories = [];
  config.qbittorrent.showCompleted = true;
  const out = buildDownloads(
    [ep(1), ep(2), { ...ep(3), id: 9, type: 'movie', movieId: 4, seriesTitle: null, title: 'Heat (1995)', downloadId: 'NZB1', state: 'importBlocked', messages: ['Aucun fichier'] }],
    { torrents: [tor(H1, { category: 'sonarr' }), tor(H2), tor(H3, { kind: 'seeding', progress: 1 })] },
  );
  const sfu = out.find((d) => d.hash === H1);
  assert.equal(sfu.title, 'Six Feet Under');
  assert.equal(sfu.subtitle, 'Saison 2 · 2 épisodes');
  assert.equal(sfu.source, 'Sonarr');
  assert.match(sfu.poster, /\/api\/library\/tv\/7\/cover/);
  const heat = out.find((d) => d.title === 'Heat (1995)');
  assert.equal(heat.kind, 'import');
  assert.equal(heat.hash, null);
  assert.equal(out[0], heat); // les problèmes d'abord
  assert.equal(out.length, 4);
});

test('masque les catégories décochées et les terminés si demandé', () => {
  config.qbittorrent.hiddenCategories = ['manuel'];
  config.qbittorrent.showCompleted = false;
  const out = buildDownloads([ep(1)], { torrents: [tor(H1, { category: 'manuel' }), tor(H2), tor(H3, { category: 'x', kind: 'done', progress: 1 })] });
  assert.deepEqual(out.map((d) => d.hash), [H1]); // le torrent Sonarr reste visible
  config.qbittorrent.hiddenCategories = [];
  config.qbittorrent.showCompleted = true;
});

test('client qBittorrent : maindata, pause v5 puis repli v4', async () => {
  const calls = [];
  const srv = http.createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url.startsWith('/api/v2/sync/maindata')) {
      return res.end(JSON.stringify({
        server_state: { dl_info_speed: 5, up_info_speed: 2, free_space_on_disk: 99, use_alt_speed_limits: true },
        categories: { sonarr: {}, radarr: {} },
        torrents: { [H1]: { name: 'x', progress: 0.1, state: 'stalledDL', added_on: 1, ratio: 0, num_seeds: 0, num_complete: 2 } },
      }));
    }
    if (req.url === '/api/v2/torrents/stop') { res.statusCode = 404; return res.end(); }
    res.end('Ok.');
  });
  await new Promise((r) => srv.listen(0, r));
  Object.assign(config.qbittorrent, { url: `http://127.0.0.1:${srv.address().port}`, username: '', password: '' });
  const r = await qbittorrent.torrents();
  assert.equal(r.transfer.freeSpace, 99);
  assert.equal(r.transfer.altSpeed, true);
  assert.deepEqual(r.categories, ['radarr', 'sonarr']);
  assert.equal(r.torrents[0].hash, H1);
  assert.equal(r.torrents[0].kind, 'stalled');
  await qbittorrent.pause(H1);
  assert.ok(calls.includes('POST /api/v2/torrents/stop') && calls.includes('POST /api/v2/torrents/pause'));
  srv.close();
});

test("l'état en direct de qBittorrent l'emporte sur un avertissement périmé de la file", () => {
  const warn = { health: 'warning', state: 'downloading', messages: ['Le téléchargement est bloqué sans aucune connexion'] };
  const [live] = buildDownloads([ep(1, warn)], { torrents: [tor(H1, { kind: 'downloading', dlspeed: 19e6 })] });
  assert.equal(live.kind, 'downloading');
  assert.deepEqual(live.messages, []);
  const [stalled] = buildDownloads([ep(1, warn)], { torrents: [tor(H1, { kind: 'stalled', dlspeed: 0 })] });
  assert.equal(stalled.kind, 'stalled');
  assert.equal(stalled.messages.length, 1);
  const [blocked] = buildDownloads([ep(1, { ...warn, state: 'importBlocked' })], { torrents: [tor(H1, { kind: 'seeding', progress: 1 })] });
  assert.equal(blocked.kind, 'import');
});
