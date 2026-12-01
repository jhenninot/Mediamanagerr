/**
 * Moteur de suggestions.
 *
 * 1. On construit un « profil » de graines (films / séries que vous aimez) à partir
 *    de l'historique Jellyfin (et de ses favoris), de la bibliothèque Radarr/Sonarr et
 *    des favoris Mediamanagerr de l'utilisateur (le cœur sur les affiches).
 * 2. Pour chaque graine, on récupère les recommandations et titres similaires TMDB.
 * 3. Chaque candidat accumule un score pondéré par le poids de la graine et son rang,
 *    corrigé par la note TMDB. On retire ce que vous possédez déjà ou avez écarté.
 *
 * Les dépendances sont injectées pour pouvoir tester sans réseau.
 */

const DAY = 24 * 3600 * 1000;

export function recencyBonus(lastPlayed, now = Date.now()) {
  if (!lastPlayed) return 0;
  const days = (now - lastPlayed) / DAY;
  if (days <= 30) return 1;
  if (days >= 365) return 0;
  return 1 - (days - 30) / 335;
}

/** Poids d'un élément de l'historique Jellyfin */
export function historyWeight(item, now = Date.now()) {
  let w;
  if (item.type === 'movie') w = 2 + Math.min((item.plays || 1) - 1, 2) * 0.5;
  else w = 1 + Math.min((item.episodes || 0) / 8, 3);
  w += recencyBonus(item.lastPlayed, now);
  if (item.favorite) w += 2;
  return w;
}

export const WEIGHTS = { declared: 4, library: 0.6 };

/**
 * Fusionne les sources en une liste de graines { type, tmdbId, title, weight, origins[] }
 * sources: { history: [], libraries: [], declared: [] } avec tmdbId déjà résolu
 */
export function buildSeeds({ history = [], libraries = [], declared = [] }, now = Date.now()) {
  const seeds = new Map();
  const add = (item, weight, origin) => {
    if (!item.tmdbId) return;
    const key = `${item.type}:${item.tmdbId}`;
    const s = seeds.get(key) || { type: item.type, tmdbId: item.tmdbId, title: item.title, weight: 0, origins: [] };
    // on garde le meilleur signal plutôt que d'additionner (évite de compter 2 fois Jellyfin + Sonarr)
    s.weight = Math.max(s.weight, weight);
    if (!s.origins.includes(origin)) s.origins.push(origin);
    seeds.set(key, s);
  };
  for (const h of history) add(h, historyWeight(h, now), h.favorite ? 'favori Jellyfin' : 'vu');
  for (const d of declared) add(d, WEIGHTS.declared, 'mes favoris');
  for (const l of libraries) add(l, WEIGHTS.library, 'bibliothèque');
  return [...seeds.values()];
}

/**
 * Agrège les recommandations.
 * seedResults: [{ seed, recommendations: [tmdbResult], similar: [tmdbResult] }]
 */
export function scoreCandidates(seedResults, { exclude = new Set(), minVoteCount = 50 } = {}) {
  const candidates = new Map();
  for (const { seed, recommendations = [], similar = [] } of seedResults) {
    for (const [list, factor] of [
      [recommendations, 1],
      [similar, 0.4],
    ]) {
      const n = list.length || 1;
      list.forEach((r, idx) => {
        if (!r?.id || exclude.has(r.id)) return;
        const contribution = seed.weight * factor * (1 - idx / (n * 2));
        const c = candidates.get(r.id) || { item: r, score: 0, because: new Map() };
        c.score += contribution;
        c.because.set(seed.title, (c.because.get(seed.title) || 0) + contribution);
        candidates.set(r.id, c);
      });
    }
  }
  const out = [];
  for (const c of candidates.values()) {
    const votes = c.item.vote_count ?? 0;
    if (votes < minVoteCount) continue;
    const quality = 0.5 + (c.item.vote_average || 0) / 10; // 0.5 → 1.5
    out.push({
      item: c.item,
      score: c.score * quality,
      because: [...c.because.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t),
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

export function formatItem(type, r, { genres = {}, because = [], score = 0, img }) {
  const date = r.release_date || r.first_air_date || '';
  return {
    type,
    tmdbId: r.id,
    title: r.title || r.name,
    originalTitle: r.original_title || r.original_name,
    year: date ? Number(date.slice(0, 4)) : null,
    overview: r.overview,
    poster: r.poster_path ? `${img}w342${r.poster_path}` : null,
    backdrop: r.backdrop_path ? `${img}w780${r.backdrop_path}` : null,
    rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
    votes: r.vote_count || 0,
    genres: (r.genre_ids || []).map((g) => genres[g]).filter(Boolean),
    language: r.original_language,
    because: because.slice(0, 3),
    score: Math.round(score * 100) / 100,
    url: `https://www.themoviedb.org/${type}/${r.id}`,
  };
}
