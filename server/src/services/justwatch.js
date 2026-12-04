import { config } from '../config.js';
import { request } from '../lib/http.js';
import { TtlCache } from '../lib/cache.js';
import { providerKey, providerName } from '../streaming.js';

// API GraphQL du site JustWatch (non officielle) : c'est la seule source accessible des liens exacts
// vers la fiche d'un titre sur chaque service (Netflix, Canal+, Prime Video, Disney+…).
// Les applis de ces services ouvrent directement ces liens sur téléphone, tablette et TV.
const URL = 'https://apis.justwatch.com/graphql';
const cache = new TtlCache(24 * 3600e3);
const FAIL_TTL = 3600e3;

const QUERY = `query GetSearchTitles($searchTitlesFilter: TitleFilter!, $country: Country!, $language: Language!, $first: Int!, $filter: OfferFilter!) {
  popularTitles(country: $country, filter: $searchTitlesFilter, first: $first, sortBy: POPULAR, sortRandomSeed: 0) {
    edges { node {
      objectType
      content(country: $country, language: $language) { title originalReleaseYear externalIds { tmdbId imdbId } }
      offers(country: $country, platform: WEB, filter: $filter) {
        monetizationType presentationType retailPrice(language: $language) retailPriceValue standardWebURL
        package { packageId clearName technicalName }
      }
    } }
  }
}`;

// Redirections publicitaires / affiliées : pas un lien vers le service
const TRACKER = /doubleclick\.net|awin1\.com|justwatch\.com|\/\/[^/]*\.?(?:fnac|leclerc)\./i;
const SUB = new Set(['FLATRATE', 'FREE', 'ADS']);

/** Retire les paramètres de suivi (utm_…) d'un lien */
function clean(url) {
  try {
    const u = new globalThis.URL(url);
    for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return null;
  }
}

async function search(title, type) {
  const r = await request(URL, {
    method: 'POST',
    timeout: 6000,
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Mediamanagerr)' },
    body: {
      operationName: 'GetSearchTitles',
      query: QUERY,
      variables: {
        first: 6,
        searchTitlesFilter: { searchQuery: title, objectTypes: [type === 'movie' ? 'MOVIE' : 'SHOW'] },
        country: config.region,
        language: 'fr',
        filter: { bestOnly: true },
      },
    },
  });
  if (r?.errors?.length) throw new Error(`JustWatch : ${r.errors[0].message}`);
  return (r?.data?.popularTitles?.edges || []).map((e) => e.node);
}

/**
 * Liens exacts d'un titre sur les services de streaming (France).
 * Renvoie { stream: { <clé service>: url }, other: [{ key, name, kind: 'rent'|'buy', price, url }] }
 * ou null si JustWatch ne connaît pas le titre ou ne répond pas.
 */
export function watchLinks(type, tmdbId, titles) {
  return cache.wrap(`${type}:${tmdbId}`, async () => {
    try {
      let node = null;
      for (const t of [...new Set(titles.filter(Boolean))]) {
        node = (await search(t, type)).find((n) => Number(n.content?.externalIds?.tmdbId) === Number(tmdbId));
        if (node) break;
      }
      if (!node) return null;
      const stream = {};
      const other = new Map();
      for (const o of node.offers || []) {
        const url = o.standardWebURL && !TRACKER.test(o.standardWebURL) ? clean(o.standardWebURL) : null;
        if (!url || !o.package?.clearName) continue;
        const key = providerKey(o.package.clearName);
        if (SUB.has(o.monetizationType)) {
          stream[key] ??= url;
        } else if (o.monetizationType === 'RENT' || o.monetizationType === 'BUY') {
          const kind = o.monetizationType === 'RENT' ? 'rent' : 'buy';
          const cur = other.get(key);
          // une entrée par boutique : la location (moins chère) l'emporte sur l'achat
          if (!cur || (cur.kind === 'buy' && kind === 'rent'))
            other.set(key, { key, name: providerName(o.package.clearName), kind, price: o.retailPrice || null, url });
        }
      }
      return { stream, other: [...other.values()].filter((o) => !stream[o.key]) };
    } catch (e) {
      console.warn(`[justwatch] ${type} ${tmdbId} : ${e.message}`);
      cache.set(`${type}:${tmdbId}`, Promise.resolve(null), FAIL_TTL);
      return null;
    }
  });
}
