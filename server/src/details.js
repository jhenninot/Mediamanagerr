/** Fiche détaillée d'un film / d'une série pour la fenêtre de l'interface */
import { providerKey, providerName } from './streaming.js';
import { config, isConfigured } from './config.js';
import { TtlCache } from './lib/cache.js';
import { tmdb, IMG } from './services/tmdb.js';
import { jellyfin } from './services/jellyfin.js';
import { radarr } from './services/radarr.js';
import { sonarr } from './services/sonarr.js';
import { qbittorrent } from './services/qbittorrent.js';
import { watchLinks } from './services/justwatch.js';

// Bibliothèques gardées 5 minutes pour que l'ouverture des fiches reste rapide
const libCache = new TtlCache(5 * 60 * 1000);
export const invalidateLibraries = () => libCache.clear();

const STATUS = {
  'Returning Series': 'En cours',
  Ended: 'Terminée',
  Canceled: 'Annulée',
  'In Production': 'En production',
  Planned: 'Prévue',
  Pilot: 'Pilote',
  Released: 'Sorti',
  'Post Production': 'En post-production',
  Rumored: 'Annoncé',
};

const img = (path, size) => (path ? `${IMG}${size}${path}` : null);
const lang = (code) => {
  try {
    return new Intl.DisplayNames(['fr'], { type: 'language' }).of(code);
  } catch {
    return code;
  }
};
const country = (code) => {
  try {
    return new Intl.DisplayNames(['fr'], { type: 'region' }).of(code);
  } catch {
    return code;
  }
};

function pickTrailer(videos = []) {
  const yt = videos.filter((v) => v.site === 'YouTube');
  const short = config.language.slice(0, 2);
  const score = (v) =>
    (v.type === 'Trailer' ? 4 : v.type === 'Teaser' ? 2 : 0) + (v.iso_639_1 === short ? 3 : 0) + (v.official ? 1 : 0);
  const best = yt.sort((a, b) => score(b) - score(a))[0];
  return best ? { key: best.key, name: best.name, language: best.iso_639_1 } : null;
}

function certification(type, d) {
  if (type === 'tv') return d.content_ratings?.results?.find((r) => r.iso_3166_1 === config.region)?.rating || null;
  const rel = d.release_dates?.results?.find((r) => r.iso_3166_1 === config.region);
  return rel?.release_dates?.map((x) => x.certification).find(Boolean) || null;
}

function cast(type, d) {
  const list = type === 'tv' ? d.aggregate_credits?.cast : d.credits?.cast;
  return (list || []).slice(0, 12).map((c) => ({
    id: c.id,
    name: c.name,
    character: type === 'tv' ? c.roles?.[0]?.character : c.character,
    photo: img(c.profile_path, 'w185'),
  }));
}

/** Réalisation, création, scénario, musique : personnes cliquables en tête du casting */
function keyCrew(type, d) {
  const out = [];
  const add = (c, job) => {
    if (!c?.id || out.some((x) => x.id === c.id)) return;
    out.push({ id: c.id, name: c.name, job, photo: img(c.profile_path, 'w185') });
  };
  if (type === 'tv') for (const c of d.created_by || []) add(c, 'Création');
  const crew = type === 'tv' ? d.aggregate_credits?.crew || [] : d.credits?.crew || [];
  const jobOf = (c) => c.job || c.jobs?.[0]?.job;
  for (const c of crew.filter((c) => jobOf(c) === 'Director').slice(0, 2)) add(c, 'Réalisation');
  for (const c of crew.filter((c) => ['Screenplay', 'Writer'].includes(jobOf(c))).slice(0, 2)) add(c, 'Scénario');
  for (const c of crew.filter((c) => jobOf(c) === 'Original Music Composer').slice(0, 1)) add(c, 'Musique');
  return out.slice(0, 5);
}

/** Normalise un titre pour le comparer à un nom de torrent */
const norm = (s) =>
  (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

async function servicesState(type, tmdbId, ext, titles, user) {
  const out = {};
  const tasks = [];
  if (isConfigured.jellyfin()) {
    tasks.push(
      libCache
        .wrap(`jf:${user.key}`, () => jellyfin.library(user.jellyfin))
        .then((lib) => {
          const hit = lib.find(
            (i) => i.type === type && (Number(i.ids.tmdb) === tmdbId || (ext.imdb_id && i.ids.imdb === ext.imdb_id)),
          );
          out.jellyfin = !!hit;
          // lien « Lire dans Jellyfin » (web) + identifiant pour l'appli Jellyfin de la TV
          const base = config.jellyfin.publicUrl || config.jellyfin.url;
          if (hit?.jellyfinId && base) out.jellyfinItem = { id: hit.jellyfinId, link: `${base}/web/#/details?id=${encodeURIComponent(hit.jellyfinId)}` };
        })
        .catch(() => (out.jellyfin = null)),
    );
  }
  const arrKey = type === 'movie' ? 'radarr' : 'sonarr';
  if (isConfigured[arrKey]()) {
    tasks.push(
      libCache
        .wrap(arrKey, () => (type === 'movie' ? radarr : sonarr).library())
        .then((lib) => {
          const hit = lib.find(
            (i) => Number(i.ids.tmdb) === tmdbId || (ext.tvdb_id && Number(i.ids.tvdb) === ext.tvdb_id),
          );
          out.arr = hit
            ? {
                present: true,
                monitored: hit.monitored,
                hasFile: hit.hasFile,
                episodeFileCount: hit.episodeFileCount,
                episodeCount: hit.episodeCount,
                link: hit.link,
              }
            : { present: false };
        })
        .catch(() => (out.arr = null)),
    );
  }
  if (isConfigured.qbittorrent()) {
    tasks.push(
      qbittorrent
        .torrents()
        .then(({ torrents }) => {
          const wanted = [...new Set(titles.map(norm).filter((t) => t.length > 2))];
          out.downloads = torrents
            .filter((t) => wanted.some((w) => ` ${norm(t.name)} `.includes(` ${w} `)))
            .map((t) => ({ name: t.name, progress: t.progress, state: t.state }));
        })
        .catch(() => (out.downloads = null)),
    );
  }
  await Promise.all(tasks);
  return out;
}

export async function getDetails(type, tmdbId, user) {
  const d = await tmdb.full(type, tmdbId);
  // Synopsis absent en français : on se rabat sur l'anglais
  let overview = d.overview;
  if (!overview) overview = (await tmdb.full(type, tmdbId, 'en-US').catch(() => null))?.overview || '';

  const ext = d.external_ids || {};
  const date = d.release_date || d.first_air_date || '';
  const providers = d['watch/providers']?.results?.[config.region];
  const titles = [d.title || d.name, d.original_title || d.original_name];

  const [services, exact] = await Promise.all([servicesState(type, tmdbId, ext, titles, user), watchLinks(type, tmdbId, titles)]);

  return {
    type,
    tmdbId,
    title: d.title || d.name,
    originalTitle: d.original_title || d.original_name,
    year: date ? Number(date.slice(0, 4)) : null,
    tagline: d.tagline || null,
    overview,
    poster: img(d.poster_path, 'w500'),
    backdrop: img(d.backdrop_path, 'w1280'),
    rating: d.vote_average ? Math.round(d.vote_average * 10) / 10 : null,
    votes: d.vote_count || 0,
    genres: (d.genres || []).map((g) => g.name),
    runtime: d.runtime || d.episode_run_time?.[0] || null,
    status: STATUS[d.status] || d.status || null,
    seasonCount: d.number_of_seasons || null,
    episodeCount: d.number_of_episodes || null,
    seasons: (d.seasons || [])
      .filter((s) => s.season_number > 0)
      .map((s) => ({
        number: s.season_number,
        name: s.name,
        year: s.air_date ? Number(s.air_date.slice(0, 4)) : null,
        episodes: s.episode_count,
      })),
    networks: [...(d.networks || []), ...(type === 'movie' ? (d.production_companies || []).slice(0, 2) : [])].map((n) => n.name),
    creators:
      type === 'tv'
        ? (d.created_by || []).map((c) => c.name)
        : (d.credits?.crew || []).filter((c) => c.job === 'Director').map((c) => c.name),
    language: d.original_language ? lang(d.original_language) : null,
    countries: (d.origin_country || d.production_countries?.map((c) => c.iso_3166_1) || []).map(country),
    certification: certification(type, d),
    cast: cast(type, d),
    crew: keyCrew(type, d),
    trailer: pickTrailer(d.videos?.results),
    providers: {
      link: providers?.link || null,
      // liens exacts vers la fiche du titre sur chaque service (JustWatch), sinon recherche sur le service
      exact: exact?.stream || {},
      other: exact?.other || [],
      // abonnements + gratuits, une seule entrée par service (« Netflix » et « Netflix Standard with Ads »)
      flatrate: [...new Map(
        [...(providers?.flatrate || []), ...(providers?.free || []), ...(providers?.ads || [])].map((p) => [
          providerKey(p.provider_name),
          { key: providerKey(p.provider_name), name: providerName(p.provider_name), logo: img(p.logo_path, 'w92') },
        ]).reverse(),
      ).values()].reverse(),
    },
    similar: (d.recommendations?.results || []).slice(0, 12).map((r) => ({
      tmdbId: r.id,
      title: r.title || r.name,
      year: (r.release_date || r.first_air_date || '').slice(0, 4) || null,
      poster: img(r.poster_path, 'w185'),
      rating: r.vote_average ? Math.round(r.vote_average * 10) / 10 : null,
    })),
    links: {
      tmdb: `https://www.themoviedb.org/${type}/${tmdbId}`,
      imdb: ext.imdb_id ? `https://www.imdb.com/title/${ext.imdb_id}/` : null,
    },
    services,
  };
}
