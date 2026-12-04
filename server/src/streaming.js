import { config } from './config.js';
import { tmdb, IMG } from './services/tmdb.js';
import { limiter } from './lib/http.js';
import { getStreaming as readStreaming, setStreaming } from './lib/store.js';

// Services gratuits (avec ou sans pub) : cochés d'office tant que l'utilisateur n'a rien réglé
const FREE = /france\.?\s?tv|arte|tf1|m6\+|6play|pluto|samsung tv plus|molotov|auvio|tv5monde|rakuten tv|plex|tubi/i;
// Boutiques de location/achat (pas d'abonnement) : non proposées
const STORE = /^(apple tv|google play movies|microsoft store|youtube|amazon video|itunes|orange vod|bbox vod|canal vod|sfr play vod|universcine)$/i;
// Variantes d'un même service (« Netflix basic with Ads », « OCS Amazon Channel », « Paramount Plus Premium »…)
const VARIANT = /\s+(?:(?:basic|standard)\s+)?with ads$|\s+(?:amazon|apple tv|roku premium)\s+channel$|(?<=(?:\+|\splus))\s+(?:premium|basic|essential|standard)$/i;

/** Nom d'un service sans sa variante (« Paramount Plus Premium » → « Paramount Plus ») */
export const providerName = (name) => {
  let n = String(name || '').replace(/\s+/g, ' ').trim();
  for (let prev; prev !== n; ) [prev, n] = [n, n.replace(VARIANT, '').trim()];
  return n;
};

/** Clé commune à toutes les variantes d'un service (« Paramount+ » = « Paramount Plus ») */
export const providerKey = (name) => {
  const k = providerName(name).toLowerCase().replace(/\s+plus$/, '+');
  return k === 'apple tv+' ? 'apple tv' : k; // Apple TV+ s'appelle désormais Apple TV
};
// Identifiant TMDB de l'abonnement Apple TV (ex-Apple TV+), à ne pas confondre avec la boutique de location
const APPLE_SUB = 350;
const logo = (p) => (p ? `${IMG}w92${p}` : null);
const FILTERS = ['all', 'off', 'on'];
// Rangées « Populaire sur… » qu'un utilisateur peut afficher sur l'accueil
export const MAX_ROWS = 8;

// Réglages enregistrés, clés ramenées à la forme actuelle (« paramount plus » → « paramount+ »)
const keys = (list) => list && [...new Set(list.map(providerKey).filter(Boolean))];
function getStreaming(userKey) {
  const s = readStreaming(userKey);
  return { ...s, providers: keys(s.providers), rows: keys(s.rows) };
}

/** Services proposés en France (films + séries), dédoublonnés, par popularité */
export async function providerCatalog() {
  const region = config.region;
  const lists = await Promise.all(['movie', 'tv'].map((t) => tmdb.providerList(t, region).catch(() => ({ results: [] }))));
  const map = new Map();
  for (const p of lists.flatMap((l) => l.results || [])) {
    if (STORE.test(p.provider_name) && p.provider_id !== APPLE_SUB) continue;
    const key = providerKey(p.provider_name);
    const priority = p.display_priorities?.[region] ?? p.display_priority ?? 999;
    const variant = providerName(p.provider_name) !== p.provider_name;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, { key, ids: [p.provider_id], name: providerName(p.provider_name), logo: logo(p.logo_path), priority, free: FREE.test(p.provider_name) });
    } else {
      if (!cur.ids.includes(p.provider_id)) cur.ids.push(p.provider_id);
      cur.priority = Math.min(cur.priority, priority);
      if (!variant && cur.name !== p.provider_name) {
        cur.name = p.provider_name;
        cur.logo = logo(p.logo_path) || cur.logo;
      }
    }
  }
  return [...map.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'fr'));
}

export async function streamingSettings(user) {
  const providers = await providerCatalog();
  const saved = getStreaming(user.key);
  return {
    region: config.region,
    providers,
    configured: saved.providers !== null,
    selected: saved.providers ?? providers.filter((p) => p.free).map((p) => p.key),
    filter: saved.filter,
    rows: saved.rows, // rangées « Populaire sur… » choisies (null : vos services cochés)
    appleVia: saved.appleVia, // Apple TV : « direct » (appli Apple TV) ou « canal » (inclus dans Canal+, appli Canal+)
  };
}

export function updateStreaming(user, body = {}) {
  const patch = {};
  if (body.providers !== undefined) {
    if (!Array.isArray(body.providers) || body.providers.length > 200) throw Object.assign(new Error('providers doit être une liste'), { status: 400 });
    patch.providers = [...new Set(body.providers.map((k) => providerKey(k)).filter(Boolean))];
  }
  if (body.rows !== undefined) {
    if (body.rows !== null && (!Array.isArray(body.rows) || body.rows.length > MAX_ROWS)) throw Object.assign(new Error(`rows doit être une liste de ${MAX_ROWS} services au plus`), { status: 400 });
    patch.rows = body.rows && [...new Set(body.rows.map((k) => providerKey(k)).filter(Boolean))];
  }
  if (body.filter !== undefined) {
    if (!FILTERS.includes(body.filter)) throw Object.assign(new Error('filtre inconnu'), { status: 400 });
    patch.filter = body.filter;
  }
  if (body.appleVia !== undefined) {
    if (!['direct', 'canal'].includes(body.appleVia)) throw Object.assign(new Error('appleVia inconnu'), { status: 400 });
    patch.appleVia = body.appleVia;
  }
  setStreaming(user.key, patch);
  return getStreaming(user.key);
}

const limit = limiter(8);

/** Où voir un titre en France : abonnements/gratuits (clé, nom, logo) et location/achat */
export async function watchInfo(type, tmdbId) {
  try {
    const r = await limit(() => tmdb.providers(type, tmdbId));
    const fr = r?.results?.[config.region];
    if (!fr) return { link: null, stream: [], rent: false };
    const stream = new Map();
    for (const [kind, list] of [['flatrate', fr.flatrate], ['free', fr.free], ['ads', fr.ads]]) {
      for (const p of list || []) {
        const key = providerKey(p.provider_name);
        if (!stream.has(key)) stream.set(key, { key, name: providerName(p.provider_name), logo: logo(p.logo_path), free: kind !== 'flatrate' });
      }
    }
    return { link: fr.link || null, stream: [...stream.values()], rent: !!(fr.rent?.length || fr.buy?.length) };
  } catch {
    return null; // inconnu : le titre reste affiché
  }
}
