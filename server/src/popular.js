import { config, isConfigured } from './config.js';
import { tmdb, IMG } from './services/tmdb.js';
import { formatItem } from './recommender.js';
import { watchInfo, providerCatalog, streamingSettings, providerKey } from './streaming.js';
import { ownedMap, ownership } from './suggestions.js';

// Écran « Populaires en France » : rangées construites à partir des listes et de la découverte TMDB

const STREAM = { watch_region: config.region, with_watch_monetization_types: 'flatrate|free|ads' };
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

const GENRES = {
  movie: [
    ['comedy', 'Comédies', 35],
    ['thriller', 'Thrillers', 53],
    ['crime', 'Policiers', 80],
    ['scifi', 'Science-fiction', 878],
    ['animation', 'Animation', 16],
    ['documentary', 'Documentaires', 99],
    ['horror', 'Horreur', 27],
  ],
  tv: [
    ['crime', 'Policières', 80],
    ['drama', 'Drames', 18],
    ['comedy', 'Comédies', 35],
    ['scifi', 'Science-fiction et fantastique', 10765],
    ['animation', 'Animation', 16],
    ['documentary', 'Documentaires', 99],
  ],
};
// Grands services proposés dans Explorer quand on n'y est pas abonné
const BIG = ['netflix', 'amazon prime video', 'disney plus', 'canal+', 'apple tv', 'hbo max', 'paramount plus', 'france tv', 'arte'].map(providerKey);

// Rangées « Populaire sur X » sur l'accueil (les autres services cochés vont dans Explorer)
const MAX_HOME_PROVIDERS = 6;

/** Toutes les rangées possibles pour un type, selon les abonnements de l'utilisateur */
async function rowDefs(type, user) {
  const isMovie = type === 'movie';
  const label = isMovie ? 'films' : 'séries';
  const [catalog, settings] = await Promise.all([providerCatalog(), streamingSettings(user)]);
  const mine = new Set(settings.selected);
  const prov = (p) => ({
    title: `Populaire sur ${p.name}`,
    subtitle: mine.has(p.key) ? 'dans vos abonnements' : '',
    path: `/discover/${type}`,
    params: { ...STREAM, with_watch_providers: p.ids.join('|'), sort_by: 'popularity.desc' },
    provider: p.key,
  });

  const defs = new Map();
  defs.set('top', isMovie
    ? { title: 'Top 10 en France', subtitle: 'les films les plus populaires du moment', path: '/movie/popular', params: { region: config.region }, rank: true }
    : { title: 'Top 10 en France', subtitle: 'les séries les plus populaires en streaming', path: '/discover/tv', params: { ...STREAM, sort_by: 'popularity.desc' }, rank: true });
  defs.set('fresh', isMovie
    ? { title: 'Au cinéma en ce moment', subtitle: 'à l\'affiche en France', path: '/movie/now_playing', params: { region: config.region } }
    : { title: 'Nouveautés en streaming', subtitle: 'lancées ces trois derniers mois', path: '/discover/tv', params: { ...STREAM, 'first_air_date.gte': daysAgo(90), sort_by: 'popularity.desc' }, minVotes: 20 });
  // Vos services cochés : abonnements payants d'abord, puis les gratuits que vous avez cochés vous-même
  // (tant que rien n'est réglé, les gratuits sont cochés d'office : on ne les met pas en avant)
  const checked = catalog.filter((p) => mine.has(p.key) && (!p.free || settings.configured));
  const ordered = [...checked.filter((p) => !p.free), ...checked.filter((p) => p.free)];
  // Rangées choisies par l'utilisateur (« Personnaliser les rangées »), dans son ordre
  const subs = Array.isArray(settings.rows)
    ? settings.rows.map((k) => catalog.find((p) => p.key === k)).filter(Boolean)
    : ordered.slice(0, MAX_HOME_PROVIDERS);
  for (const p of subs) defs.set(`p-${p.key}`, prov(p));
  defs.set('best', { title: 'Les mieux notés', subtitle: 'de tous les temps', path: `/${type}/top_rated`, params: isMovie ? { region: config.region } : {} });

  // Explorer (à la demande)
  const explore = [];
  const add = (key, def) => {
    defs.set(key, def);
    explore.push(key);
  };
  add('french', { title: isMovie ? 'Films français' : 'Séries françaises', subtitle: 'les plus populaires', path: `/discover/${type}`, params: { with_origin_country: 'FR', sort_by: 'popularity.desc', 'vote_count.gte': 20 } });
  if (isMovie) {
    add('upcoming', { title: 'Prochainement au cinéma', subtitle: 'sorties à venir en France', path: '/movie/upcoming', params: { region: config.region } });
    add('streamnew', { title: 'Nouveautés en streaming', subtitle: 'sorties récentes sur les plateformes', path: '/discover/movie', params: { ...STREAM, 'primary_release_date.gte': daysAgo(180), sort_by: 'popularity.desc' }, minVotes: 50 });
  }
  for (const p of ordered.filter((p) => !subs.includes(p))) add(`p-${p.key}`, prov(p));
  for (const p of catalog.filter((p) => BIG.includes(p.key) && !checked.includes(p) && !subs.includes(p)).slice(0, 5)) add(`p-${p.key}`, prov(p));
  for (const [key, name, id] of GENRES[type]) add(`g-${key}`, { title: name, subtitle: `${label} populaires`, path: `/discover/${type}`, params: { with_genres: id, sort_by: 'popularity.desc', 'vote_count.gte': 100 } });

  const home = ['top', 'fresh', ...subs.map((p) => `p-${p.key}`), 'best'];
  return { defs, home, explore, providers: subs.map((p) => p.key), custom: Array.isArray(settings.rows) };
}

async function genreNames(type) {
  try {
    const r = await tmdb.genres(type);
    return Object.fromEntries((r.genres || []).map((g) => [g.id, g.name]));
  } catch {
    return {};
  }
}

// « Tout voir » › Mieux notés : TMDB trie lui-même par note (toutes les pages restent dans l'ordre).
// Seules les rangées « découverte » triées par popularité s'y prêtent (pas le Top 10, ni les listes fixes de TMDB).
const MIN_VOTES = 200;
export const sortable = (def) => !def.rank && def.path.startsWith('/discover/') && def.params?.sort_by === 'popularity.desc';
export function byRating(def) {
  const votes = Math.max(Number(def.params['vote_count.gte']) || 0, def.minVotes ?? MIN_VOTES);
  return { ...def, subtitle: `les mieux notés · au moins ${votes} votes`, params: { ...def.params, sort_by: 'vote_average.desc', 'vote_count.gte': votes } };
}

async function fetchPage(type, def, page, ctx) {
  const r = await tmdb.get(def.path, { ...def.params, page });
  const results = (r.results || []).filter((x) => x.poster_path);
  const items = results.map((x) => formatItem(type, x, { genres: ctx.genres, img: IMG }));
  const watch = await Promise.all(items.map((i) => watchInfo(type, i.tmdbId)));
  items.forEach((i, n) => {
    i.watch = watch[n];
    i.owned = ctx.owned.get(i.tmdbId) || null;
    i.inJellyfin = ctx.jellyfin.has(i.tmdbId); // Jellyfin compte comme un de « mes services »
    i.date = results[n].release_date || results[n].first_air_date || null;
  });
  return { items, totalPages: Math.min(r.total_pages || 1, 20) };
}

// Une rangée « Populaire sur X » trop vidée par le filtrage va chercher la page suivante
const MIN_ITEMS = 12;
const MAX_EXTRA_PAGES = 2;

async function loadRow(type, key, def, page, ctx) {
  let { items, totalPages } = await fetchPage(type, def, page, ctx);
  if (def.provider) {
    // Garde-fou : la recherche TMDB par service et la fiche du titre peuvent ne pas être à jour en même
    // temps ; on ne garde que ce que la fiche donne disponible sur X en France (variantes comprises).
    const onProvider = (i) => !i.watch || i.watch.stream.some((p) => p.key === def.provider);
    items = items.filter(onProvider);
    for (let n = 0; n < MAX_EXTRA_PAGES && items.length < MIN_ITEMS && page < totalPages; n++) {
      page += 1;
      const next = await fetchPage(type, def, page, ctx);
      const seen = new Set(items.map((i) => i.tmdbId));
      items.push(...next.items.filter((i) => onProvider(i) && !seen.has(i.tmdbId)));
    }
  }
  return { key, title: def.title, subtitle: def.subtitle, rank: !!def.rank, sortable: sortable(def), page, totalPages, items };
}

async function context(type, user) {
  const [genres, owned, own] = await Promise.all([genreNames(type), ownedMap(type, user).catch(() => new Map()), ownership(type, user).catch(() => new Map())]);
  const jellyfin = new Set([...own].filter(([, o]) => o.jellyfinId).map(([id]) => id));
  return { genres, owned, jellyfin };
}

function checkTmdb() {
  if (!isConfigured.tmdb()) throw new Error('Clé API TMDB manquante : un administrateur doit la renseigner dans Réglages');
}

/** Rangées de l'accueil « Populaires » + liste des catégories d'Explorer */
export async function popularHome(type, user) {
  checkTmdb();
  const [{ defs, home, explore, providers, custom }, ctx] = await Promise.all([rowDefs(type, user), context(type, user)]);
  const rows = (await Promise.all(home.map((k) => loadRow(type, k, defs.get(k), 1, ctx).catch(() => null)))).filter((r) => r?.items.length);
  return { type, rows, providers, custom, explore: explore.map((k) => ({ key: k, title: defs.get(k).title })) };
}

/** Une rangée, page par page (« Tout voir », Explorer) */
export async function popularRow(type, key, page, user, sort = '') {
  checkTmdb();
  const { defs } = await rowDefs(type, user);
  let def = defs.get(key);
  if (!def) throw Object.assign(new Error('Catégorie inconnue'), { status: 400 });
  const rated = sort === 'rating' && sortable(def);
  if (rated) def = byRating(def);
  const row = await loadRow(type, key, def, Math.min(Math.max(page, 1), 20), await context(type, user));
  return { ...row, sortable: sortable(defs.get(key)), sort: rated ? 'rating' : 'popularity' };
}
