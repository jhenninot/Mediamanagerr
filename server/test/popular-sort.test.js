import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.TMDB_API_KEY = '';
const { sortable, byRating } = await import('../src/popular.js');

test('« Mieux notés » : seules les rangées découverte triées par popularité, TMDB trie par note', () => {
  const french = { title: 'Films français', path: '/discover/movie', params: { with_origin_country: 'FR', sort_by: 'popularity.desc', 'vote_count.gte': 20 } };
  assert.equal(sortable(french), true);
  assert.equal(sortable({ path: '/movie/popular', params: {}, rank: true }), false);
  assert.equal(sortable({ path: '/movie/now_playing', params: {} }), false);
  const r = byRating(french);
  assert.equal(r.params.sort_by, 'vote_average.desc');
  assert.equal(r.params['vote_count.gte'], 200);
  assert.equal(r.params.with_origin_country, 'FR');
  assert.equal(r.subtitle, 'les mieux notés · au moins 200 votes');
  assert.equal(byRating({ ...french, minVotes: 50 }).params['vote_count.gte'], 50);
  assert.equal(french.params.sort_by, 'popularity.desc'); // définition d'origine intacte
});
