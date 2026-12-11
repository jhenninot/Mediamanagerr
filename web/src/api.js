import { reactive } from 'vue';

// Session courante, partagée par toute l'interface
export const session = reactive({ user: null, permissions: {}, checked: false });

/** Message bref affiché en bas de l'écran, depuis n'importe quel écran */
export const notice = reactive({ text: '', action: null });
let noticeTimer;
/** action facultative : { label, fn } (ex. « Annuler ») */
export function notify(text, ms = 4500, action = null) {
  notice.text = text;
  notice.action = action;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.text = '';
    notice.action = null;
  }, ms);
}

/** Favoris de l'utilisateur connecté : identifiants (cœurs), nombre, alertes « nouveau sur vos services » */
export const favorites = reactive({ loaded: false, movie: [], tv: [], count: 0, alerts: 0, people: [] });
export const isFavorite = (type, tmdbId) => !!favorites[type]?.includes(tmdbId);
function setFavIds(ids) {
  favorites.movie = ids.movie || [];
  favorites.tv = ids.tv || [];
  favorites.count = favorites.movie.length + favorites.tv.length;
}
export async function loadFavorites() {
  const r = await api.favoritesSummary();
  setFavIds(r.ids);
  favorites.alerts = r.alerts;
  favorites.people = r.people || [];
  favorites.loaded = true;
  return r;
}
export function resetFavorites() {
  Object.assign(favorites, { loaded: false, movie: [], tv: [], count: 0, alerts: 0, people: [] });
}

/** Personnes suivies (acteurs, réalisateurs…) */
export const isFollowing = (id) => favorites.people.includes(id);
export async function toggleFollow(id, name) {
  const was = isFollowing(id);
  favorites.people = was ? favorites.people.filter((x) => x !== id) : [id, ...favorites.people];
  try {
    await (was ? api.unfollowPerson(id) : api.followPerson(id));
    notify(was ? `Vous ne suivez plus ${name}` : `Vous suivez ${name} : ses nouveaux projets apparaîtront dans vos favoris`, 4500);
    return !was;
  } catch (e) {
    favorites.people = was ? [id, ...favorites.people] : favorites.people.filter((x) => x !== id);
    notify(e.message);
    return was;
  }
}

/** Page d'une personne, ouverte depuis n'importe où (recherche, fiche, favoris…) */
export const personView = reactive({ id: null });
export const openPerson = (id) => (personView.id = Number(id) || null);
/** Fiche d'un titre de la bibliothèque, ouverte depuis une alerte (?fiche=tv:12) */
export const ficheView = reactive({ type: null, id: null });
export function openFiche(value) {
  const m = /^(tv|movie):(\d+)$/.exec(value || '');
  if (m) Object.assign(ficheView, { type: m[1], id: Number(m[2]) });
}
/** Fichiers à présélectionner dans « Optimiser l'espace » (alerte « fichier volumineux ») */
export const optimizePreset = reactive({ keys: [] });
/** Recherche avancée : personnes à pré-remplir en ouvrant la page */
export const discoverPreset = reactive({ people: [] });
export function openDiscover(people = []) {
  discoverPreset.people = people;
  personView.id = null;
  location.hash = 'discover';
}
/** Ajoute ou retire un favori (mise à jour immédiate, annulation possible) */
export async function toggleFavorite(type, tmdbId, { undo = true } = {}) {
  const was = isFavorite(type, tmdbId);
  const before = { movie: [...favorites.movie], tv: [...favorites.tv] };
  setFavIds({ ...before, [type]: was ? before[type].filter((i) => i !== tmdbId) : [tmdbId, ...before[type]] });
  try {
    const r = was ? await api.removeFavorite(type, tmdbId) : await api.addFavorite(type, tmdbId);
    setFavIds(r.ids);
    const again = undo ? { label: 'Annuler', fn: () => toggleFavorite(type, tmdbId, { undo: false }) } : null;
    notify(was ? 'Retiré de vos favoris' : 'Ajouté à vos favoris', 4500, again);
    return !was;
  } catch (e) {
    setFavIds(before);
    notify(`Favoris : ${e.message}`);
    return was;
  }
}

/** Abonnements streaming de l'utilisateur connecté (clés des services cochés, filtre des suggestions) */
export const streaming = reactive({ loaded: false, configured: false, selected: [], filter: 'all', rows: null, appleVia: 'direct' });
let streamingLoad = null;
export function loadStreaming(force = false) {
  if (!streamingLoad || force) {
    streamingLoad = api
      .streaming()
      .then((r) => {
        Object.assign(streaming, { loaded: true, configured: r.configured, selected: r.selected, filter: r.filter, rows: r.rows ?? null, appleVia: r.appleVia || 'direct' });
        return r;
      })
      .catch((e) => {
        streamingLoad = null;
        throw e;
      });
  }
  return streamingLoad;
}
export function resetStreaming() {
  streamingLoad = null;
  Object.assign(streaming, { loaded: false, configured: false, selected: [], filter: 'all', rows: null, appleVia: 'direct' });
}
export async function saveStreaming(patch) {
  const r = await api.saveStreaming(patch);
  if (patch.providers) Object.assign(streaming, { configured: true, selected: r.providers });
  if (patch.filter) streaming.filter = r.filter;
  if (patch.rows !== undefined) streaming.rows = r.rows ?? null;
  if (patch.appleVia) streaming.appleVia = r.appleVia;
  return r;
}

async function call(method, url, body) {
  const res = await fetch(`/api${url}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-Requested-With': 'mediamanagerr',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/auth/login')) {
    session.user = null; // session expirée : retour à l'écran de connexion
  }
  if (!res.ok) {
    const err = new Error(data.error || `Erreur ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  me: () => call('GET', '/auth/me'),
  login: (username, password) => call('POST', '/auth/login', { username, password }),
  logout: () => call('POST', '/auth/logout'),
  // profils retenus sur la TV et connexion par téléphone
  tvProfiles: () => call('GET', '/auth/tv/profiles'),
  tvSwitch: (id, pin) => call('POST', '/auth/tv/switch', { id, pin }),
  tvForget: (id, pin) => call('POST', '/auth/tv/forget', { id, pin }),
  tvState: () => call('GET', '/auth/tv/state'),
  tvRemember: () => call('POST', '/auth/tv/remember'),
  tvSetPin: (pin) => call('PUT', '/auth/tv/pin', { pin }),
  tvPair: () => call('POST', '/auth/tv/pair'),
  tvPairStatus: (code) => call('GET', `/auth/tv/pair/${encodeURIComponent(code)}`),
  tvApprove: (code) => call('POST', '/auth/tv/approve', { code }),
  settings: () => call('GET', '/admin/settings'),
  saveSettings: (patch) => call('PUT', '/admin/settings', patch),
  arrOptions: (service) => call('GET', `/admin/arr-options/${service}`),
  status: () => call('GET', '/status'),
  suggestions: (type, refresh) => call('GET', `/suggestions/${type}${refresh ? '?refresh=1' : ''}`),
  person: (id) => call('GET', `/people/${id}`),
  followedPeople: () => call('GET', '/people'),
  followPerson: (id) => call('POST', `/people/${id}/follow`),
  unfollowPerson: (id) => call('DELETE', `/people/${id}/follow`),
  discover: (params) => call('GET', `/discover?${new URLSearchParams(params)}`),
  discoverGenres: () => call('GET', '/discover/genres'),
  search: (q, type = 'all') => call('GET', `/search?q=${encodeURIComponent(q)}&type=${type}`),
  favorites: () => call('GET', '/favorites'),
  favoritesSummary: () => call('GET', '/favorites/summary'),
  addFavorite: (type, tmdbId) => call('POST', '/favorites', { type, tmdbId }),
  removeFavorite: (type, tmdbId) => call('DELETE', `/favorites/${type}/${tmdbId}`),
  favoritePrefs: (patch) => call('PUT', '/favorites/prefs', patch),
  popular: (type) => call('GET', `/popular/${type}`),
  popularRow: (type, row, page = 1, sort = '') => call('GET', `/popular/${type}/${encodeURIComponent(row)}?page=${page}${sort ? `&sort=${sort}` : ''}`),
  details: (type, id) => call('GET', `/details/${type}/${id}`),
  options: (type) => call('GET', `/options/${type}`),
  add: (type, id, opts) => call('POST', `/add/${type}/${id}`, opts),
  dismiss: (type, id) => call('POST', `/dismiss/${type}/${id}`),
  resetDismissed: (type) => call('DELETE', `/dismiss/${type}`),
  downloads: () => call('GET', '/downloads'),
  library: (type) => call('GET', `/library/${type}`),
  libraryItem: (type, id) => call('GET', `/library/${type}/${id}`),
  libraryAction: (type, id, action, body = {}) => call('POST', `/library/${type}/${id}/${action}`, body),
  releases: (type, id, { season, episodeId } = {}) =>
    call('GET', `/library/${type}/${id}/releases?${new URLSearchParams(episodeId ? { episodeId } : season != null ? { season } : {})}`),
  grab: (type, id, r) => call('POST', `/library/${type}/${id}/grab`, { guid: r.guid, indexerId: r.indexerId, title: r.title }),
  // alertes push
  alerts: () => call('GET', '/alerts'),
  alertsSubscribe: (subscription) => call('POST', '/alerts/subscribe', { subscription }),
  alertsRemoveDevice: (id) => call('DELETE', `/alerts/devices/${encodeURIComponent(id)}`),
  alertsPrefs: (prefs) => call('PUT', '/alerts/prefs', prefs),
  alertsTest: () => call('POST', '/alerts/test'),
  alertsAdmin: () => call('GET', '/alerts/admin'),
  alertsSetup: (base) => call('POST', '/alerts/admin/setup', { base }),
  alertsNewToken: () => call('POST', '/alerts/admin/token'),
  streaming: () => call('GET', '/streaming'),
  saveStreaming: (body) => call('PUT', '/streaming', body),
  calendar: (days) => call('GET', `/calendar?days=${days}`),
  activity: () => call('GET', '/activity'),
  missing: () => call('GET', '/activity/missing'),
  searchMissing: (type) => call('POST', `/activity/missing/${type}/search`),
  optimizeStatus: () => call('GET', '/optimize/status'),
  optimizeScan: (minGb, refresh) => call('GET', `/optimize/scan?min=${minGb}${refresh ? '&refresh=1' : ''}`),
  optimizeQueue: (items, now = false) => call('POST', '/optimize/jobs', { items, now }),
  optimizeJob: (id, action) => call('POST', `/optimize/jobs/${id}/${action}`),
  optimizeClear: () => call('DELETE', '/optimize/jobs'),
  optimizePreview: (key, opts) => call('POST', '/optimize/preview', { key, opts }),
  optimizeDetect: () => call('POST', '/optimize/detect'),
  torrentAction: (hash, action, body) => call('POST', `/activity/torrent/${hash}/${action}`, body),
  queueAction: (type, id, action) => call('POST', `/activity/queue/${type}/${id}/${action}`),
};

export function formatBytes(n) {
  if (!n) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To'];
  const i = Math.min(Math.floor(Math.log(n) / Math.log(1024)), u.length - 1);
  return `${(n / 1024 ** i).toLocaleString('fr-FR', { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}
