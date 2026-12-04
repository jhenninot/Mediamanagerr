import { readJson, writeJson } from './jsonfile.js';

// Titres écartés (« Pas intéressé »), propres à chaque utilisateur Jellyfin
let state = null;

function load() {
  if (state) return state;
  state = readJson('state.json', {});
  state.users ??= {};
  // migration de l'ancien format (titres écartés communs à tous)
  if (state.dismissed) {
    state.legacyDismissed = state.dismissed;
    delete state.dismissed;
  }
  return state;
}

function userState(userKey) {
  const s = load();
  s.users[userKey] ??= { dismissed: { movie: [], tv: [] } };
  return s.users[userKey];
}

function save() {
  try {
    writeJson('state.json', state);
  } catch (e) {
    console.warn(`[store] écriture impossible : ${e.message}`);
  }
}

export async function getDismissed(userKey, type) {
  return new Set(userState(userKey).dismissed[type] || []);
}

export async function dismiss(userKey, type, tmdbId) {
  const list = userState(userKey).dismissed[type];
  if (!list.includes(tmdbId)) list.push(tmdbId);
  save();
}

export async function undismissAll(userKey, type) {
  userState(userKey).dismissed[type] = [];
  save();
}

// Abonnements streaming : clés des services cochés (null = jamais réglé) et filtre des suggestions
export function getStreaming(userKey) {
  const u = userState(userKey);
  return { providers: u.streaming?.providers ?? null, filter: u.streaming?.filter || 'all', rows: u.streaming?.rows ?? null, appleVia: u.streaming?.appleVia || 'direct' };
}

export function setStreaming(userKey, { providers, filter, rows, appleVia }) {
  const u = userState(userKey);
  u.streaming ??= {};
  if (providers !== undefined) u.streaming.providers = providers;
  if (filter !== undefined) u.streaming.filter = filter;
  if (rows !== undefined) u.streaming.rows = rows;
  if (appleVia !== undefined) u.streaming.appleVia = appleVia;
  save();
  return getStreaming(userKey);
}

// Favoris : titres mis de côté par l'utilisateur (sans ajout à Sonarr / Radarr)
export function getFavorites(userKey) {
  const u = userState(userKey);
  u.favorites ??= [];
  return u.favorites;
}

export function addFavorite(userKey, fav) {
  const list = getFavorites(userKey);
  if (!list.some((f) => f.type === fav.type && f.tmdbId === fav.tmdbId)) list.unshift(fav);
  save();
}

export function removeFavorite(userKey, type, tmdbId) {
  const u = userState(userKey);
  const before = getFavorites(userKey).length;
  u.favorites = u.favorites.filter((f) => !(f.type === type && f.tmdbId === tmdbId));
  if (u.favorites.length !== before) save();
}

/** Préférences des favoris : retrait automatique des titres vus, dernière visite de la page (alertes) */
export function getFavPrefs(userKey) {
  const p = userState(userKey).favPrefs || {};
  return { autoRemove: !!p.autoRemove, seenAt: p.seenAt || null };
}

export function setFavPrefs(userKey, patch) {
  const u = userState(userKey);
  u.favPrefs = { ...getFavPrefs(userKey), ...patch };
  save();
  return getFavPrefs(userKey);
}

/** Reprise unique des anciens « titres aimés » des Réglages */
export const legacyFavoritesDone = () => !!load().legacyFavoritesMigrated;
export function markLegacyFavoritesDone(by) {
  load().legacyFavoritesMigrated = { by, at: new Date().toISOString() };
  save();
}

/** Enregistre les modifications faites directement sur les entrées (alertes) */
export const saveFavorites = () => save();

// Personnes suivies (acteurs, réalisateurs…) : alertes de nouveaux projets
export function getFollowed(userKey) {
  const u = userState(userKey);
  u.people ??= [];
  return u.people;
}

export function followPerson(userKey, person) {
  const list = getFollowed(userKey);
  if (!list.some((p) => p.id === person.id)) list.unshift(person);
  save();
}

export function unfollowPerson(userKey, id) {
  const u = userState(userKey);
  const before = getFollowed(userKey).length;
  u.people = u.people.filter((p) => p.id !== id);
  if (u.people.length !== before) save();
}

export const saveFollowed = () => save();
