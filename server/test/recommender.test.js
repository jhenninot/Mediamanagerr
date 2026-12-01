import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSeeds, scoreCandidates, historyWeight, recencyBonus, formatItem } from '../src/recommender.js';

const NOW = Date.parse('2026-11-30T00:00:00Z');
const DAY = 864e5;

test('recencyBonus décroît avec le temps', () => {
  assert.equal(recencyBonus(NOW - 5 * DAY, NOW), 1);
  assert.equal(recencyBonus(NOW - 400 * DAY, NOW), 0);
  const mid = recencyBonus(NOW - 200 * DAY, NOW);
  assert.ok(mid > 0 && mid < 1);
  assert.equal(recencyBonus(0, NOW), 0);
});

test('une série très regardée et favorite pèse plus lourd', () => {
  const binge = historyWeight({ type: 'tv', episodes: 86, favorite: true, lastPlayed: NOW - DAY }, NOW);
  const pilot = historyWeight({ type: 'tv', episodes: 1, lastPlayed: NOW - 300 * DAY }, NOW);
  assert.ok(binge > pilot * 3);
});

test('buildSeeds fusionne les sources sans additionner les doublons', () => {
  const seeds = buildSeeds(
    {
      history: [{ type: 'tv', tmdbId: 1398, title: 'Les Soprano', episodes: 86, lastPlayed: NOW }],
      declared: [{ type: 'tv', tmdbId: 1398, title: 'Les Soprano' }, { type: 'tv', tmdbId: 1438, title: 'The Wire' }],
      libraries: [{ type: 'tv', tmdbId: 1438, title: 'The Wire' }, { type: 'tv', tmdbId: 999, title: 'Sans ID' }, { type: 'tv', title: 'x' }],
    },
    NOW,
  );
  assert.equal(seeds.length, 3);
  const sopranos = seeds.find((s) => s.tmdbId === 1398);
  assert.deepEqual(sopranos.origins, ['vu', 'mes favoris']);
  assert.equal(seeds.find((s) => s.tmdbId === 1438).weight, 4);
  assert.equal(seeds.find((s) => s.tmdbId === 999).weight, 0.6);
});

test('scoreCandidates privilégie les titres recommandés par plusieurs graines et exclut ce qu’on a', () => {
  const r = (id, va = 8, vc = 1000) => ({ id, name: `S${id}`, vote_average: va, vote_count: vc });
  const ranked = scoreCandidates(
    [
      { seed: { title: 'Les Soprano', weight: 4 }, recommendations: [r(10), r(20), r(30)], similar: [r(40)] },
      { seed: { title: 'The Wire', weight: 4 }, recommendations: [r(20), r(50), r(1398)] },
      { seed: { title: 'Ozark', weight: 1 }, recommendations: [r(60, 8, 10)] },
    ],
    { exclude: new Set([1398]), minVoteCount: 50 },
  );
  const ids = ranked.map((c) => c.item.id);
  assert.equal(ids[0], 20, 'recommandé par 2 graines => premier');
  assert.ok(!ids.includes(1398), 'titre possédé exclu');
  assert.ok(!ids.includes(60), 'trop peu de votes exclu');
  assert.deepEqual(ranked[0].because.sort(), ['Les Soprano', 'The Wire']);
});

test('la note TMDB corrige le score', () => {
  const ranked = scoreCandidates([
    { seed: { title: 'A', weight: 1 }, recommendations: [{ id: 1, vote_average: 4, vote_count: 500 }, { id: 2, vote_average: 9, vote_count: 500 }] },
  ]);
  assert.equal(ranked[0].item.id, 2);
});

test('formatItem produit un objet prêt pour l’interface', () => {
  const f = formatItem(
    'tv',
    { id: 46648, name: 'True Detective', first_air_date: '2014-01-12', poster_path: '/p.jpg', vote_average: 8.26, vote_count: 3000, genre_ids: [80, 18] },
    { genres: { 80: 'Crime', 18: 'Drame' }, because: ['The Wire'], score: 12.345, img: 'https://img/' },
  );
  assert.equal(f.year, 2014);
  assert.equal(f.poster, 'https://img/w342/p.jpg');
  assert.equal(f.rating, 8.3);
  assert.deepEqual(f.genres, ['Crime', 'Drame']);
  assert.equal(f.url, 'https://www.themoviedb.org/tv/46648');
});
