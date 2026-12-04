import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markJellyfin } from '../src/library.js';

const tv = (o) => ({ type: 'tv', monitored: true, episodeFileCount: 0, badge: { kind: 'miss', label: '3 épisodes manquants' }, progress: null, ...o });

test('marque les séries absentes de Jellyfin, avec leur raison', () => {
  const data = {
    type: 'tv',
    items: [
      tv({ id: 1, tmdbId: 10, tvdbId: 100 }), // présente (TVDB)
      tv({ id: 2, tmdbId: 20, badge: { kind: 'dl', label: 'Téléchargement' }, progress: 62 }),
      tv({ id: 3, tmdbId: 30, episodeFileCount: 6, badge: { kind: 'ok', label: 'Complète' } }),
      tv({ id: 4, tmdbId: 40, monitored: false, badge: { kind: 'off', label: 'Non surveillée' } }), // ignorée
    ],
  };
  const jf = [
    { type: 'tv', ids: { tvdb: '100' } },
    { type: 'movie', ids: { tmdb: '20' } }, // un film avec le même id TMDB ne compte pas
  ];
  const out = markJellyfin(data, jf);
  assert.equal(out.jellyfin, true);
  const byId = Object.fromEntries(out.items.map((i) => [i.id, i.waiting]));
  assert.equal(byId[1], null);
  assert.deepEqual(byId[2], { kind: 'dl', label: 'Téléchargement · 62 %' });
  assert.equal(byId[3].kind, 'scan');
  assert.equal(byId[4], null);
});

test('rapproche les films par IMDb', () => {
  const data = { type: 'movie', items: [{ id: 1, type: 'movie', monitored: true, hasFile: true, imdbId: 'tt1', badge: { kind: 'ok', label: 'Disponible' } }] };
  assert.equal(markJellyfin(data, [{ type: 'movie', ids: { imdb: 'tt1' } }]).items[0].waiting, null);
  assert.equal(markJellyfin(data, []).items[0].waiting.kind, 'scan');
});
