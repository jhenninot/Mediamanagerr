import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-alerts-'));
process.env.ALERTS_GROUP_SECONDS = '0.05';
process.env.ALERTS_NO_CHECK_SECONDS = '0';
process.env.TMDB_API_KEY = ''; // pas d'appel réseau
const { episodesLabel, availableMessage, addedMessage, recipients, handleHook, findOnJellyfin, setupArr, recordOwner, _internals } = await import('../src/alerts.js');
const { addFavorite } = await import('../src/lib/store.js');

const sub = (user) => ({ endpoint: `https://push.example/${user}`, keys: { p256dh: 'x', auth: 'y' }, user, userName: user, label: 'Android · Chrome' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('libellés des épisodes', () => {
  const e = (season, episode) => ({ season, episode });
  assert.equal(episodesLabel([e(2, 5)]), 'S02E05');
  assert.equal(episodesLabel([e(2, 6), e(2, 4), e(2, 5)]), 'S02E04 à S02E06');
  assert.equal(episodesLabel([e(1, 9), e(2, 1), e(2, 3)]), 'S01E09, S02E01 et S02E03');
  assert.equal(episodesLabel([e(1, 1), e(1, 3), e(1, 5), e(2, 1), e(2, 4)]), '5 épisodes (S01E01 à S02E04)');
});

test('messages', () => {
  assert.deepEqual(availableMessage({ type: 'movie', title: 'Dune' }), { title: '✅ Dune', body: 'Film disponible sur Jellyfin' });
  assert.equal(availableMessage({ type: 'tv', title: 'Severance' }, [{ season: 2, episode: 5, title: 'Trojan' }]).body, 'S02E05 « Trojan » est disponible sur Jellyfin');
  assert.equal(availableMessage({ type: 'tv', title: 'Severance' }, [{ season: 2, episode: 4 }, { season: 2, episode: 5 }]).title, '✅ Severance · 2 épisodes disponibles');
  assert.deepEqual(addedMessage({ type: 'tv', title: 'The Bear', year: 2022 }, 'Marie'), { title: '➕ The Bear (2022)', body: 'Série ajoutée à Sonarr par Marie' });
});

test('destinataires : portée, ajouts, favoris, auteur exclu', () => {
  _internals.reset({ subs: [sub('julien'), sub('marie'), sub('paul')], prefs: { julien: { scope: 'all' }, marie: { scope: 'mine' }, paul: { scope: 'mine', available: false } } });
  const item = { type: 'movie', tmdbId: 42 };
  assert.deepEqual(recipients('available', item), ['julien']);
  recordOwner({ key: 'marie', name: 'Marie' }, 'movie', 42);
  assert.deepEqual(recipients('available', item), ['julien', 'marie']);
  assert.deepEqual(recipients('added', item, { exclude: 'marie' }), ['julien']);
  addFavorite('paul', { type: 'movie', tmdbId: 42, title: 'x' });
  assert.deepEqual(recipients('added', item), ['julien', 'marie', 'paul']);
  assert.deepEqual(recipients('available', item), ['julien', 'marie']); // paul a coupé « disponible »
});

test('webhooks : ajout, import regroupé, mise à niveau ignorée', async () => {
  _internals.reset({ subs: [sub('julien')], prefs: { julien: { scope: 'all' } } });
  const sent = [];
  _internals.setSender(async (s, p) => sent.push(p));
  assert.deepEqual(handleHook({ eventType: 'Test', instanceName: 'Sonarr' }), { ignored: 'Test' });
  assert.ok(_internals.state().hooks.sonarr);

  handleHook({ eventType: 'MovieAdded', movie: { id: 7, title: 'Dune', year: 2024, tmdbId: 1 } });
  const series = { id: 3, title: 'Severance', tvdbId: 371980, tmdbId: 95396 };
  for (const n of [4, 5, 6]) handleHook({ eventType: 'Download', series, episodes: [{ seasonNumber: 2, episodeNumber: n }], episodeFile: { path: `/tv/S02E0${n}.mkv` } });
  assert.deepEqual(handleHook({ eventType: 'Download', isUpgrade: true, movie: { id: 7, title: 'Dune', tmdbId: 1 } }), { ignored: 'upgrade' });
  await wait(300);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].title, '➕ Dune (2024)');
  assert.equal(sent[1].title, '✅ Severance · 3 épisodes disponibles');
  assert.equal(sent[1].body, 'S02E04 à S02E06 sont prêts sur Jellyfin');
  assert.equal(sent[1].url, '/?fiche=tv:3');
  _internals.setSender(null);
});

test('abonnement expiré retiré', async () => {
  _internals.reset({ subs: [sub('julien')], prefs: {} });
  _internals.setSender(async () => {
    throw Object.assign(new Error('gone'), { statusCode: 410 });
  });
  const { sendToUsers } = await import('../src/alerts.js');
  await sendToUsers(['julien'], { title: 't' });
  assert.equal(_internals.state().subs.length, 0);
  _internals.setSender(null);
});

test('présence sur Jellyfin (film, épisodes)', async () => {
  const call = async (_p, q) => {
    if (q.IncludeItemTypes === 'Movie') return { Items: [{ Id: 'm1', ProviderIds: { Tmdb: '1' } }] };
    if (q.IncludeItemTypes === 'Series') return { Items: [{ Id: 's1', ProviderIds: { Tvdb: '371980' } }] };
    return { Items: [{ ParentIndexNumber: 2, IndexNumber: 4, IndexNumberEnd: 5 }] };
  };
  assert.deepEqual(await findOnJellyfin({ type: 'movie', tmdbId: 1 }, [], call), { found: true, jellyfinId: 'm1', missing: [] });
  const r = await findOnJellyfin({ type: 'tv', tvdbId: 371980 }, [{ season: 2, episode: 5 }, { season: 2, episode: 6 }], call);
  assert.equal(r.found, false);
  assert.deepEqual(r.missing, [{ season: 2, episode: 6 }]);
});

test('configuration automatique du webhook', async () => {
  const calls = [];
  const client = {
    get: async (p) =>
      p === '/notification/schema'
        ? [{ implementation: 'Webhook', onGrab: false, onDownload: false, onUpgrade: false, onSeriesAdd: false, fields: [{ name: 'url', value: '' }, { name: 'method', value: 2 }] }]
        : [],
    post: async (p, b) => calls.push(['post', p, b]),
    put: async (p, b) => calls.push(['put', p, b]),
  };
  assert.equal(await setupArr(client, 'http://mm:8085/hooks/arr/t', 'onSeriesAdd'), 'créée');
  const b = calls[0][2];
  assert.equal(b.name, 'Mediamanagerr');
  assert.equal(b.onDownload, true);
  assert.equal(b.onSeriesAdd, true);
  assert.equal(b.onUpgrade, false);
  assert.equal(b.fields[0].value, 'http://mm:8085/hooks/arr/t');
  assert.equal(b.fields[1].value, 1);
});

test('fichier volumineux : seuils par utilisateur, tous les titres, lien Optimiser pour les admins', async () => {
  const G = 1024 ** 3;
  _internals.reset({
    subs: [{ ...sub('julien'), isAdmin: true }, sub('marie'), sub('paul')],
    prefs: { julien: { big: true, bigEpisodeGb: 3, available: false, added: false }, marie: { big: true, bigEpisodeGb: 8, available: false, added: false }, paul: { big: false, available: false, added: false } },
  });
  const sent = [];
  _internals.setSender(async (s, p) => sent.push([s.user, p]));
  const series = { id: 3, title: 'Severance', tvdbId: 1, tmdbId: 999 }; // dans les favoris de personne : ignore la portée « mine »
  handleHook({ eventType: 'Download', series, episodes: [{ seasonNumber: 2, episodeNumber: 4 }], episodeFile: { id: 50, path: '/a', size: 6 * G, quality: 'WEBDL-2160p' } });
  handleHook({ eventType: 'Download', series, episodes: [{ seasonNumber: 2, episodeNumber: 5 }], episodeFile: { id: 51, path: '/b', size: 5 * G } });
  handleHook({ eventType: 'Download', series, episodes: [{ seasonNumber: 2, episodeNumber: 6 }], episodeFile: { id: 52, path: '/c', size: 1 * G } });
  await wait(300);
  assert.equal(sent.length, 1);
  const [u, p] = sent[0];
  assert.equal(u, 'julien');
  assert.equal(p.title, '⚖ Severance · 2 épisodes volumineux');
  assert.equal(p.body, 'S02E04 et S02E05 · 5,5 Go par épisode en moyenne (seuil 3 Go)');
  assert.equal(p.optimize, '/?optimize=tv:50,tv:51#library');

  sent.length = 0;
  handleHook({ eventType: 'Download', movie: { id: 7, title: 'Dune', tmdbId: 1 }, movieFile: { id: 9, path: '/d', size: 62.4 * G, quality: 'Remux-2160p' } });
  await wait(100);
  assert.deepEqual(sent.map(([x, q]) => [x, q.title, q.body, q.optimize]), [
    ['julien', '⚖ Dune · 62,4 Go', 'Film plus gros que votre seuil (15 Go) · Remux-2160p', '/?optimize=movie:9#library'],
    ['marie', '⚖ Dune · 62,4 Go', 'Film plus gros que votre seuil (15 Go) · Remux-2160p', null],
  ]);
  _internals.setSender(null);
});

test('ajout depuis Mediamanagerr : l\'auteur est prévenu aussi, les autres voient « par … »', async () => {
  _internals.reset({ subs: [sub('julien'), sub('marie')], prefs: { julien: { added: true, scope: 'mine' }, marie: { added: true, scope: 'all' } } });
  const sent = [];
  _internals.setSender(async (s, p) => sent.push([s.user, p.body]));
  recordOwner({ key: 'julien', name: 'Julien' }, 'movie', 4242);
  handleHook({ eventType: 'MovieAdded', movie: { id: 8, title: 'Jobs', tmdbId: 4242 } });
  await wait(100);
  assert.deepEqual(sent.sort(), [
    ['julien', 'Film ajouté à Radarr'],
    ['marie', 'Film ajouté à Radarr par Julien'],
  ]);
  _internals.setSender(null);
});
