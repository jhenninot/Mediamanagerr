// Petits utilitaires d'affichage partagés
export { formatBytes } from './api.js';

const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });

export function relDate(d) {
  if (!d) return '';
  const diff = Date.parse(d) - Date.now();
  const abs = Math.abs(diff);
  if (abs < 3600e3) return rtf.format(Math.round(diff / 60e3), 'minute');
  if (abs < 86400e3) return rtf.format(Math.round(diff / 3600e3), 'hour');
  if (abs < 7 * 86400e3) return rtf.format(Math.round(diff / 86400e3), 'day');
  return new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const shortDate = (d) => (d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
export const dayLabel = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' });
export const hour = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function duration(sec) {
  if (sec == null) return '';
  if (sec < 60) return `${sec} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  return `${Math.floor(sec / 3600)} h ${String(Math.round((sec % 3600) / 60)).padStart(2, '0')}`;
}

export const pad2 = (n) => String(n).padStart(2, '0');

// Recherche du titre directement sur le service de streaming (TMDB ne fournit pas le lien exact du titre).
// Sur téléphone, ces adresses ouvrent en général l'appli du service si elle est installée.
const STREAMING_SEARCH = [
  [/^netflix/, (q) => `https://www.netflix.com/search?q=${q}`],
  [/^amazon prime video|^prime video/, (q) => `https://www.primevideo.com/search/ref=atv_nb_sug?phrase=${q}`],
  [/^disney/, (q) => `https://www.disneyplus.com/search?q=${q}`],
  // la recherche Canal+ n'ouvre pas l'appli sur les résultats : la fiche Google « Où regarder » mène au titre dans Canal+
  [/^canal\+/, (q) => `https://www.google.com/search?q=${q}${encodeURIComponent(' regarder sur Canal+')}`],
  [/^apple tv(\+| plus)?$/, (q) => `https://tv.apple.com/fr/search?term=${q}`],
  [/^max\b|^hbo max/, (q) => `https://play.max.com/search?q=${q}`],
  [/^paramount/, (q) => `https://www.paramountplus.com/fr/search/?q=${q}`],
  [/^france\.?\s?tv/, (q) => `https://www.france.tv/recherche/?q=${q}`],
  [/^arte/, (q) => `https://www.arte.tv/fr/search/?q=${q}`],
  [/^tf1/, (q) => `https://www.tf1.fr/recherche?q=${q}`],
  [/^m6|^6play/, (q) => `https://www.m6.fr/recherche?q=${q}`],
  [/^mubi/, (q) => `https://mubi.com/fr/search/films?query=${q}`],
  [/^crunchyroll/, (q) => `https://www.crunchyroll.com/fr/search?q=${q}`],
  [/^pluto/, (q) => `https://pluto.tv/fr/search/details?query=${q}`],
  [/^youtube/, (q) => `https://www.youtube.com/results?search_query=${q}`],
];

/** Lien vers le titre sur un service de streaming, sinon la page « Où regarder » de TMDB */
export function streamingUrl(providerName, title, fallback) {
  const name = String(providerName || '').toLowerCase();
  const hit = STREAMING_SEARCH.find(([re]) => re.test(name));
  return hit ? hit[1](encodeURIComponent(title)) : fallback || null;
}

// Appli Android TV Mediamanagerr (WebView) : elle sait ouvrir les liens « intent: » (appli ciblée, secours)
const IN_TV_APP = /\bMediamanagerrTV\b/.test(navigator.userAgent);

/**
 * Lien exact vers un titre sur un service (Netflix, Canal+…). Sur téléphone et tablette, le lien web suffit :
 * l'appli du service l'intercepte. Dans l'appli TV, on ajoute la recherche Google TV en secours
 * si aucune appli de la TV ne sait ouvrir ce lien.
 */
export function appLink(url, title) {
  if (!IN_TV_APP || !/^https:\/\//.test(url || '')) return url;
  const u = new URL(url);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;S.mm_search=${encodeURIComponent(title)};end`;
}

/** « Lire dans Jellyfin » : page web Jellyfin, ou l'appli Jellyfin de la TV directement sur le titre */
export function jellyfinAppLink(item) {
  if (!IN_TV_APP) return item.link;
  return (
    `intent:${item.id}#Intent;action=android.intent.action.VIEW;category=android.intent.category.LEANBACK_LAUNCHER;` +
    `component=org.jellyfin.androidtv/.ui.startup.StartupActivity;S.source=30;S.browser_fallback_url=${encodeURIComponent(item.link)};end`
  );
}

/**
 * Au clic sur un lien vers un service de streaming, sur téléphone : l'appli du service (Netflix…) s'ouvre
 * mais ignore la recherche transmise. On copie donc le titre pour qu'il n'y ait plus qu'à le coller.
 */
export function onStreamingClick(title, providerName, notify) {
  if (/^canal\+/i.test(providerName || '')) return; // passe par Google, rien à coller
  const touch = window.matchMedia?.('(pointer: coarse)').matches;
  if (!touch || !navigator.clipboard?.writeText) return;
  navigator.clipboard
    .writeText(title)
    .then(() => notify?.(`« ${title} » copié : collez-le dans la recherche ${providerName || ''}`.trim()))
    .catch(() => {});
}

/** Badge compact d'une affiche : dans la bibliothèque, vu, ou plateforme (mes abonnements d'abord) */
export function availBadge(item, mine = new Set()) {
  if (item.owned) return { kind: 'own', label: item.owned };
  if (item.seen) return { kind: 'other', label: 'Déjà vu' };
  const s = item.watch?.stream || [];
  const have = s.find((p) => mine.has(p.key));
  if (have) return { kind: 'have', label: `${have.free ? 'Gratuit sur' : 'Sur'} ${have.name}`, logo: have.logo };
  if (s.length) return { kind: 'other', label: `Sur ${s[0].name}` };
  if (item.date && item.date > new Date().toISOString().slice(0, 10)) return { kind: 'other', label: 'À venir' };
  return null;
}

/** Couleur d'avatar stable pour un profil (écran « Qui regarde ? ») */
const AVATARS = [['#e5a00d', '#b45309'], ['#7c5cff', '#4c1d95'], ['#10b981', '#065f46'], ['#ef4444', '#991b1b'], ['#0ea5e9', '#075985'], ['#ec4899', '#9d174d']];
export function avatarStyle(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = AVATARS[h % AVATARS.length];
  return { background: `linear-gradient(135deg, ${a}, ${b})` };
}

/** « Sur mes services » : sur un de mes abonnements streaming, ou déjà dans Jellyfin */
export const onMyServices = (item, mine) => !!(item.inJellyfin || item.jellyfin || item.watch?.stream?.some((p) => mine.has(p.key)));
