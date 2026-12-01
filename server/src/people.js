/**
 * Personnes (acteurs, réalisateurs, scénaristes…) : recherche, page d'une personne,
 * personnes suivies (alertes de nouveaux projets) et recherche avancée.
 */
import { isConfigured } from './config.js';
import { tmdb, IMG } from './services/tmdb.js';
import { formatItem } from './recommender.js';
import { watchInfo, streamingSettings } from './streaming.js';
import { ownership, ownedMap } from './suggestions.js';
import { getFollowed, followPerson, unfollowPerson, saveFollowed, getFavPrefs } from './lib/store.js';
import { limiter } from './lib/http.js';

const DEPT = {
  Acting: 'Acteur',
  Directing: 'Réalisation',
  Writing: 'Scénario',
  Production: 'Production',
  Sound: 'Musique',
  Camera: 'Image',
  Editing: 'Montage',
  Art: 'Décors',
  'Costume & Make-Up': 'Costumes',
  'Visual Effects': 'Effets visuels',
  Lighting: 'Lumière',
  Crew: 'Équipe',
  Creator: 'Création',
};
export const deptLabel = (d, gender) => (d === 'Acting' ? (gender === 1 ? 'Actrice' : 'Acteur') : DEPT[d] || d || '');

const JOB_FR = {
  Director: 'Réalisation',
  Screenplay: 'Scénario',
  Writer: 'Scénario',
  Novel: 'Roman',
  Story: 'Histoire',
  Characters: 'Personnages',
  Creator: 'Création',
  Producer: 'Production',
  'Executive Producer': 'Production exécutive',
  'Original Music Composer': 'Musique',
  'Director of Photography': 'Image',
  Editor: 'Montage',
};

// Apparitions à ne pas compter comme des rôles (talk-shows, journaux, télé-réalité, « lui-même »)
const NOT_ROLE_GENRES = new Set([10767, 10763, 10764]);
const SELF = /^(self|himself|herself|themselves|lui-même|elle-même|narrat|voice|\(voice\)|host)/i;

const img = (p, size = 'w185') => (p ? `${IMG}${size}${p}` : null);
const pct = limiter(6);

function needTmdb() {
  if (!isConfigured.tmdb()) throw Object.assign(new Error('Clé API TMDB manquante : un administrateur doit la renseigner dans Réglages'), { status: 400 });
}

async function genreNames() {
  const [m, t] = await Promise.all(['movie', 'tv'].map((x) => tmdb.genres(x).catch(() => ({ genres: [] }))));
  return {
    movie: Object.fromEntries((m.genres || []).map((g) => [g.id, g.name])),
    tv: Object.fromEntries((t.genres || []).map((g) => [g.id, g.name])),
  };
}

/** Rôles réels d'une personne, regroupés par métier et dédoublonnés */
function groupCredits(cc) {
  const groups = new Map(); // dept → Map(key → entry)
  const put = (dept, c, role) => {
    if (c.media_type !== 'movie' && c.media_type !== 'tv') return;
    if (!groups.has(dept)) groups.set(dept, new Map());
    const g = groups.get(dept);
    const key = `${c.media_type}:${c.id}`;
    const e = g.get(key) || { raw: c, roles: [] };
    if (role && !e.roles.includes(role)) e.roles.push(role);
    e.episodes = Math.max(e.episodes || 0, c.episode_count || 0);
    g.set(key, e);
  };
  for (const c of cc.cast || []) {
    if ((c.genre_ids || []).some((g) => NOT_ROLE_GENRES.has(g))) continue;
    if (SELF.test(c.character || '')) continue;
    // simple apparition dans une série : ignorée
    if (c.media_type === 'tv' && (c.episode_count || 0) < 2) continue;
    put('Acting', c, c.character || '');
  }
  for (const c of cc.crew || []) {
    if ((c.genre_ids || []).some((g) => NOT_ROLE_GENRES.has(g))) continue;
    const dept = c.job === 'Creator' ? 'Writing' : c.department;
    put(dept, c, JOB_FR[c.job] || c.job);
  }
  return groups;
}

const dateOf = (r) => r.release_date || r.first_air_date || '';

/** Recherche de personnes (champ du header) */
export async function searchPeople(results, user, limit = 6) {
  const people = results
    .filter((x) => x.media_type === 'person' || (!x.media_type && x.known_for))
    .filter((x) => x.profile_path || (x.popularity || 0) > 2)
    .slice(0, limit);
  if (!people.length) return [];
  const owned = await Promise.all(['movie', 'tv'].map((t) => ownedMap(t, user).catch(() => new Map())));
  const own = { movie: owned[0], tv: owned[1] };
  return Promise.all(
    people.map(async (p, i) => {
      let ownedCount = null;
      // nombre de ses titres déjà dans la bibliothèque (les 4 premiers seulement : un appel TMDB chacun)
      if (i < 4) {
        const cc = await pct(() => tmdb.get(`/person/${p.id}/combined_credits`)).catch(() => null);
        if (cc) {
          const keys = new Set([...(cc.cast || []), ...(cc.crew || [])].map((c) => `${c.media_type}:${c.id}`));
          ownedCount = [...keys].filter((k) => {
            const [t, id] = k.split(':');
            return own[t]?.has(Number(id));
          }).length;
        }
      }
      return {
        id: p.id,
        name: p.name,
        photo: img(p.profile_path),
        dept: deptLabel(p.known_for_department, p.gender),
        knownFor: [...new Set((p.known_for || []).map((k) => k.title || k.name).filter(Boolean))].slice(0, 3),
        owned: ownedCount,
      };
    }),
  );
}

/** Page d'une personne : bio, chiffres et filmographie par métier */
export async function personDetail(id, user) {
  needTmdb();
  const pid = Number(id);
  const [p, genres, own, ownM] = await Promise.all([
    tmdb.get(`/person/${pid}`, { append_to_response: 'combined_credits,external_ids' }),
    genreNames(),
    Promise.all(['movie', 'tv'].map((t) => ownership(t, user).catch(() => new Map()))),
    Promise.all(['movie', 'tv'].map((t) => ownedMap(t, user).catch(() => new Map()))),
  ]);
  let bio = p.biography || '';
  if (!bio) bio = (await tmdb.get(`/person/${pid}`, { language: 'en-US' }).catch(() => ({}))).biography || '';
  const ownership_ = { movie: own[0], tv: own[1] };
  const ownedLabel = { movie: ownM[0], tv: ownM[1] };

  const groups = groupCredits(p.combined_credits || {});
  const all = new Map();
  const depts = [];
  for (const [dept, g] of groups) {
    const items = [...g.entries()].map(([key, e]) => {
      const r = e.raw;
      const it = formatItem(r.media_type, r, { genres: genres[r.media_type], img: IMG });
      const o = ownership_[r.media_type].get(r.id);
      Object.assign(it, {
        key,
        role: e.roles.filter(Boolean).slice(0, 2).join(', '),
        episodes: r.media_type === 'tv' ? e.episodes || null : null,
        date: dateOf(r) || null,
        popularity: r.popularity || 0,
        owned: ownedLabel[r.media_type].get(r.id) || null,
        seen: !!o?.seen,
      });
      all.set(key, it);
      return it;
    });
    items.sort((a, b) => b.popularity - a.popularity);
    depts.push({ key: dept, label: deptLabel(dept, p.gender), count: items.length, items });
  }
  // métier principal d'abord, puis par nombre de titres
  depts.sort((a, b) => (b.key === p.known_for_department) - (a.key === p.known_for_department) || b.count - a.count);

  // Plateformes : les titres les plus connus (un appel TMDB par titre, mis en cache 24 h)
  const top = [...all.values()].sort((a, b) => b.popularity - a.popularity).slice(0, 150);
  const watches = await Promise.all(top.map((i) => watchInfo(i.type, i.tmdbId)));
  top.forEach((i, n) => (i.watch = watches[n]));

  const main = depts[0]?.items || [];
  const rated = main.filter((i) => i.rating && i.votes >= 50);
  const followed = getFollowed(user.key).some((f) => f.id === pid);
  return {
    id: pid,
    name: p.name,
    gender: p.gender,
    photo: img(p.profile_path, 'h632'),
    dept: deptLabel(p.known_for_department, p.gender),
    deptKey: p.known_for_department,
    birthday: p.birthday,
    deathday: p.deathday,
    place: p.place_of_birth,
    bio,
    imdb: p.external_ids?.imdb_id || p.imdb_id || null,
    url: `https://www.themoviedb.org/person/${pid}`,
    followed,
    stats: {
      main: depts[0] ? { label: depts[0].label, count: depts[0].count, key: depts[0].key } : null,
      owned: [...all.values()].filter((i) => i.owned).length,
      seen: [...all.values()].filter((i) => i.seen).length,
      rating: rated.length ? Math.round((rated.reduce((s, i) => s + i.rating, 0) / rated.length) * 10) / 10 : null,
    },
    depts,
  };
}

// ─── Personnes suivies ───

const NEWS_DAYS = 45;

/** Titres « marquants » d'une personne : ceux de son métier principal */
function mainWorks(cc, dept) {
  const groups = groupCredits(cc);
  const g = groups.get(dept) || groups.get('Acting') || groups.values().next().value || new Map();
  return [...g.values()].map((e) => e.raw);
}

export async function follow(user, id) {
  needTmdb();
  const pid = Number(id);
  const p = await tmdb.get(`/person/${pid}`, { append_to_response: 'combined_credits' });
  const works = mainWorks(p.combined_credits || {}, p.known_for_department);
  followPerson(user.key, {
    id: pid,
    name: p.name,
    photo: p.profile_path ? `w185${p.profile_path}` : null,
    deptKey: p.known_for_department,
    dept: deptLabel(p.known_for_department, p.gender),
    since: new Date().toISOString(),
    // titres déjà connus au moment du suivi : seuls les suivants feront une alerte
    known: works.map((r) => `${r.media_type}:${r.id}`),
  });
  return { followed: true };
}

export function unfollow(user, id) {
  unfollowPerson(user.key, Number(id));
  return { followed: false };
}

/** Personnes suivies et leurs nouveautés (nouveaux projets, sorties à venir) */
export async function listFollowed(user) {
  const list = getFollowed(user.key);
  if (!list.length || !isConfigured.tmdb()) return { people: [], alerts: 0 };
  const prefs = getFavPrefs(user.key);
  const mine = new Set((await streamingSettings(user).catch(() => ({ selected: [] }))).selected);
  const genres = await genreNames();
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const recent = new Date(Date.now() - NEWS_DAYS * 86400e3).toISOString();
  let changed = false;
  const people = await Promise.all(
    list.map(async (f) => {
      const cc = await pct(() => tmdb.get(`/person/${f.id}/combined_credits`)).catch(() => null);
      if (!cc) return { ...f, known: undefined, news: [], upcoming: [] };
      const works = mainWorks(cc, f.deptKey);
      f.news ??= {};
      const known = new Set(f.known || []);
      for (const r of works) {
        const key = `${r.media_type}:${r.id}`;
        if (!known.has(key) && !f.news[key]) {
          f.news[key] = now;
          changed = true;
        }
      }
      const fmt = (r) => ({ ...formatItem(r.media_type, r, { genres: genres[r.media_type], img: IMG }), date: dateOf(r) || null });
      const news = works
        .filter((r) => f.news[`${r.media_type}:${r.id}`] > recent)
        .map((r) => ({ ...fmt(r), since: f.news[`${r.media_type}:${r.id}`] }));
      const upcoming = works
        .filter((r) => dateOf(r) > today)
        .sort((a, b) => dateOf(a).localeCompare(dateOf(b)))
        .slice(0, 4)
        .map(fmt);
      const { known: _k, news: _n, photo, ...base } = f;
      return { ...base, photo: photo ? `${IMG}${photo}` : null, news, upcoming, mineCount: mine.size };
    }),
  );
  if (changed) saveFollowed();
  const alerts = people.reduce((n, p) => n + p.news.filter((x) => !prefs.seenAt || x.since > prefs.seenAt).length, 0);
  return { people, alerts };
}

export const followedIds = (user) => getFollowed(user.key).map((f) => f.id);

/** Titres des personnes suivies pour les suggestions : { tmdbRaw, name } du bon type */
export async function followedWorks(user, type) {
  const list = getFollowed(user.key).slice(0, 15);
  const out = [];
  await Promise.all(
    list.map(async (f) => {
      const cc = await pct(() => tmdb.get(`/person/${f.id}/combined_credits`)).catch(() => null);
      if (!cc) return;
      for (const r of mainWorks(cc, f.deptKey)) if (r.media_type === type) out.push({ item: r, name: f.name });
    }),
  );
  return out;
}

// ─── Recherche avancée ───

const MAX_PEOPLE = 4;

/** Titres communs à plusieurs personnes (tous métiers), puis filtres */
export async function discover(user, q) {
  needTmdb();
  const type = ['movie', 'tv'].includes(q.type) ? q.type : 'all';
  const people = String(q.people || '')
    .split(',')
    .map(Number)
    .filter(Boolean)
    .slice(0, MAX_PEOPLE);
  const genresWanted = String(q.genres || '')
    .split(',')
    .map(Number)
    .filter(Boolean);
  const from = Number(q.from) || null;
  const to = Number(q.to) || null;
  const minRating = Number(q.rating) || 0;
  const sort = ['popularity', 'rating', 'date'].includes(q.sort) ? q.sort : 'popularity';
  const genres = await genreNames();
  const mine = new Set((await streamingSettings(user)).selected);
  const owned = { movie: await ownedMap('movie', user).catch(() => new Map()), tv: await ownedMap('tv', user).catch(() => new Map()) };
  const own = { movie: await ownership('movie', user).catch(() => new Map()), tv: await ownership('tv', user).catch(() => new Map()) };

  let raw = [];
  let names = [];
  let roles = {};
  if (people.length) {
    // intersection des filmographies (tous métiers) : « De Niro joue ET Scorsese réalise »
    const credits = await Promise.all(people.map((id) => tmdb.get(`/person/${id}`, { append_to_response: 'combined_credits' })));
    names = credits.map((p) => p.name);
    let common = null;
    const byKey = new Map();
    credits.forEach((p, n) => {
      const keys = new Set();
      for (const [dept, g] of groupCredits(p.combined_credits || {})) {
        for (const [key, e] of g) {
          keys.add(key);
          byKey.set(key, e.raw);
          (roles[key] ??= {})[names[n]] ??= deptLabel(dept, p.gender);
        }
      }
      common = common ? new Set([...common].filter((k) => keys.has(k))) : keys;
    });
    raw = [...(common || [])].map((k) => byKey.get(k));
  } else {
    // sans personne : découverte TMDB classique
    const types = type === 'all' ? ['movie', 'tv'] : [type];
    const pages = await Promise.all(
      types.map((t) =>
        tmdb
          .get(`/discover/${t}`, {
            sort_by: sort === 'rating' ? 'vote_average.desc' : sort === 'date' ? `${t === 'movie' ? 'primary_release_date' : 'first_air_date'}.desc` : 'popularity.desc',
            'vote_count.gte': sort === 'rating' ? 200 : 20,
            ...(genresWanted.length ? { with_genres: genresWanted.filter((g) => genres[t][g]).join(',') } : {}),
            ...(from ? { [t === 'movie' ? 'primary_release_date.gte' : 'first_air_date.gte']: `${from}-01-01` } : {}),
            ...(to ? { [t === 'movie' ? 'primary_release_date.lte' : 'first_air_date.lte']: `${to}-12-31` } : {}),
            ...(minRating ? { 'vote_average.gte': minRating } : {}),
            page: Number(q.page) || 1,
          })
          .then((r) => (r.results || []).map((x) => ({ ...x, media_type: t })))
          .catch(() => []),
      ),
    );
    raw = pages.flat();
  }

  let items = raw
    .filter((r) => r && (type === 'all' || r.media_type === type))
    .filter((r) => !genresWanted.length || (r.genre_ids || []).some((g) => genresWanted.includes(g)))
    .filter((r) => {
      const y = Number(dateOf(r).slice(0, 4)) || null;
      return (!from || (y && y >= from)) && (!to || (y && y <= to));
    })
    .filter((r) => !minRating || (r.vote_average || 0) >= minRating)
    .map((r) => {
      const it = formatItem(r.media_type, r, { genres: genres[r.media_type], img: IMG });
      const key = `${r.media_type}:${r.id}`;
      return {
        ...it,
        key,
        date: dateOf(r) || null,
        popularity: r.popularity || 0,
        owned: owned[r.media_type].get(r.id) || null,
        seen: !!own[r.media_type].get(r.id)?.seen,
        roles: roles[key] || null,
      };
    });
  if (q.notOwned === '1') items = items.filter((i) => !i.owned);
  if (q.notSeen === '1') items = items.filter((i) => !i.seen);
  const sorters = {
    popularity: (a, b) => b.popularity - a.popularity,
    rating: (a, b) => (b.rating || 0) - (a.rating || 0),
    date: (a, b) => (b.date || '').localeCompare(a.date || ''),
  };
  items.sort(sorters[sort]);
  items = items.slice(0, 80);
  const watches = await Promise.all(items.map((i) => watchInfo(i.type, i.tmdbId)));
  items.forEach((i, n) => (i.watch = watches[n]));
  if (q.mine === '1') items = items.filter((i) => (i.watch?.stream || []).some((p) => mine.has(p.key)));
  return { people: names, count: items.length, items };
}

export async function discoverGenres() {
  needTmdb();
  const g = await genreNames();
  // genres communs aux films et séries regroupés par nom
  const byName = new Map();
  for (const t of ['movie', 'tv']) {
    for (const [id, name] of Object.entries(g[t])) {
      const e = byName.get(name) || { name, ids: [] };
      e.ids.push(Number(id));
      byName.set(name, e);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}
