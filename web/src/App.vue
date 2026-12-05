<script setup>
import { ref, computed, onMounted, watch } from 'vue';
import { api, session, resetStreaming, notice, notify, favorites, loadFavorites, resetFavorites, personView, ficheView, openFiche, optimizePreset } from './api.js';
import Alerts from './components/Alerts.vue';
import LibraryModal from './components/LibraryModal.vue';
import PersonModal from './components/PersonModal.vue';
import Discover from './components/Discover.vue';
import Favorites from './components/Favorites.vue';
import GlobalSearch from './components/GlobalSearch.vue';
import Streaming from './components/Streaming.vue';
import { Tv, Clapperboard, Library as LibraryIcon, CalendarDays, Activity as ActivityIcon, Settings as SettingsIcon, Star, Smartphone, ChevronDown, MonitorPlay, LogOut, Heart, SlidersHorizontal, Bell } from 'lucide-vue-next';
import Login from './components/Login.vue';
import TvLogin from './components/TvLogin.vue';
import TvApprove from './components/TvApprove.vue';
import TvPinDialog from './components/TvPinDialog.vue';
import Suggestions from './components/Suggestions.vue';
import Library from './components/Library.vue';
import Calendar from './components/Calendar.vue';
import Activity from './components/Activity.vue';
import Settings from './components/Settings.vue';
import { tv, setTv, nextZoom } from './tv.js';
import { Search, Monitor, Server, ZoomIn, RotateCw, Users, KeyRound, Download } from 'lucide-vue-next';
// page /tv ouverte sur le téléphone depuis le QR code de la TV
const pairPage = location.pathname.replace(/\/+$/, '') === '/tv';
const pinOpen = ref(false);
const reload = () => location.reload();
// pont fourni par l'appli Android TV
const bridge = window.MediamanagerrTV || null;

// ─── Mise à jour de l'appli Android TV depuis le rail ───
const appVersion = (() => {
  try {
    return Number(String(bridge?.version?.() || '').split('.').pop()) || 0;
  } catch {
    return 0;
  }
})();
const latestApp = ref(null);
const updateReady = computed(() => !!(latestApp.value?.versionCode && appVersion && latestApp.value.versionCode > appVersion));
async function checkApp() {
  if (!bridge) return;
  try {
    latestApp.value = await (await fetch('/api/tv-app')).json();
  } catch {}
}
checkApp();
async function updateApp() {
  if (!updateReady.value) {
    await checkApp();
    if (!updateReady.value) return notify(`L'appli est à jour (version ${bridge.version()})`);
  }
  // anciennes versions de l'appli, sans installation intégrée : on repasse une dernière fois par Downloader
  if (typeof bridge.installUpdate !== 'function') {
    return notify(`Version ${latestApp.value.versionName} disponible : installez-la une dernière fois avec Downloader (${location.origin}/tv.apk). Les suivantes s'installeront d'ici.`, 12000);
  }
  bridge.installUpdate(latestApp.value.url);
}

const tabs = computed(() => [
  { key: 'tv', label: 'Séries', icon: Tv, title: 'Suggestions de séries' },
  { key: 'movie', label: 'Films', icon: Clapperboard, title: 'Suggestions de films' },
  { key: 'library', label: 'Bibliothèque', short: 'Biblio.', icon: LibraryIcon },
  { key: 'calendar', label: 'À venir', icon: CalendarDays },
  { key: 'activity', label: 'Activité', icon: ActivityIcon },
  ...(session.user?.isAdmin ? [{ key: 'settings', label: 'Réglages', icon: SettingsIcon }] : []),
]);
// ancien onglet « Téléchargements » → Activité
const tab = ref(location.hash.slice(1).replace('downloads', 'activity') || 'tv');
// pages hors barre d'onglets (menu utilisateur)
const extraPages = ['streaming', 'favorites', 'discover', 'search', 'alerts'];

// Mode TV : rail d'icônes à gauche (il s'élargit quand la télécommande y entre)
const railTop = computed(() => [
  { key: 'search', label: 'Rechercher', icon: Search },
  ...tabs.value.filter((t) => t.key !== 'settings'),
  { key: 'favorites', label: 'Mes favoris', icon: Heart },
]);
const railBottom = computed(() => [
  { key: 'streaming', label: 'Mes abonnements', icon: MonitorPlay },
  ...(session.user?.isAdmin ? [{ key: 'settings', label: 'Réglages', icon: SettingsIcon }] : []),
]);
// Page de test temporaire des liens vers les applis de streaming (hors appli Vue)
const goLinkTest = () => (location.href = '/liens-test.html');
function toggleTv() {
  menuOpen.value = false;
  setTv(!tv.on);
}
const current = computed(() => (tabs.value.some((t) => t.key === tab.value) || extraPages.includes(tab.value) ? tab.value : 'tv'));
const menuOpen = ref(false);
function closeMenu(e) {
  if (!e.target.closest?.('.user')) menuOpen.value = false;
}
document.addEventListener('click', closeMenu);
const select = (k) => {
  menuOpen.value = false;
  tab.value = k;
  history.replaceState(history.state, '', `#${k}`);
};

// favoris (cœurs, compteur du menu) chargés dès la connexion
watch(
  () => session.user?.id,
  (id) => id && loadFavorites().catch(() => {}),
);

// Alerte touchée : ouvre la fiche du titre (?fiche=tv:12 au lancement, message du service worker sinon)
function openFromUrl(href) {
  const u = new URL(href, location.origin);
  const f = u.searchParams.get('fiche');
  if (f) openFiche(f);
  presetOptimize(u.searchParams.get('optimize'));
  if (u.hash.length > 1) select(u.hash.slice(1));
}
function presetOptimize(v) {
  const keys = (v || '').split(',').filter((k) => /^(tv|movie):\d+$/.test(k));
  if (!keys.length) return;
  optimizePreset.keys = keys;
  try {
    localStorage.setItem('mm-lib-type', 'optimize');
  } catch {
    /* navigation privée */
  }
  if (tab.value === 'library') {
    // page déjà ouverte : on la recharge pour passer sur « Optimiser l'espace »
    tab.value = '';
    setTimeout(() => select('library'));
  }
}
const startParams = new URLSearchParams(location.search);
const startFiche = startParams.get('fiche');
presetOptimize(startParams.get('optimize'));
if (startFiche || startParams.get('optimize')) {
  if (startFiche) openFiche(startFiche);
  history.replaceState(history.state, '', location.pathname + location.hash);
}
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'mm-open') openFromUrl(e.data.url);
});

onMounted(async () => {
  window.addEventListener('hashchange', () => (tab.value = location.hash.slice(1) || 'tv'));
  try {
    const me = await api.me();
    session.user = me.user;
    session.permissions = me.permissions;
    // TV déjà connectée : le compte rejoint l'écran « Qui regarde ? »
    if (tv.on && !pairPage) api.tvRemember().catch(() => {});
  } catch {
    session.user = null;
  } finally {
    session.checked = true;
  }
});

// PWA : bouton « Installer » quand le navigateur le propose (Chrome / Edge / Android)
const installPrompt = ref(null);
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt.value = e;
});
window.addEventListener('appinstalled', () => (installPrompt.value = null));
async function install() {
  const p = installPrompt.value;
  if (!p) return;
  p.prompt();
  await p.userChoice.catch(() => null);
  installPrompt.value = null;
}

async function logout() {
  menuOpen.value = false;
  await api.logout().catch(() => {});
  resetStreaming();
  resetFavorites();
  session.user = null;
}
</script>

<template>
  <div v-if="!session.checked" class="spinner"></div>
  <TvLogin v-else-if="!session.user && tv.on && !pairPage" />
  <Login v-else-if="!session.user" />
  <TvApprove v-else-if="pairPage" />
  <template v-else>
    <aside v-if="tv.on" class="tv-rail" aria-label="Navigation">
      <img class="rail-logo" src="/icons/icon.svg" alt="" />
      <button v-for="t in railTop" :key="t.key" :class="{ active: current === t.key }" @click="select(t.key)"><component :is="t.icon" /><span class="lbl">{{ t.label }}</span><span v-if="t.key === 'favorites' && favorites.alerts" class="alert-dot"></span></button>
      <span class="grow"></span>
      <button v-for="t in railBottom" :key="t.key" :class="{ active: current === t.key }" @click="select(t.key)"><component :is="t.icon" /><span class="lbl">{{ t.label }}</span></button>
      <button @click="goLinkTest"><MonitorPlay /><span class="lbl">Tester les liens d'applis</span></button>
      <button @click="reload"><RotateCw /><span class="lbl">Recharger l'appli</span></button>
      <button @click="nextZoom"><ZoomIn /><span class="lbl">Taille d'affichage : {{ tv.zoom }} %</span></button>
      <button v-if="!tv.app" @click="toggleTv"><Monitor /><span class="lbl">Quitter le mode TV</span></button>
      <button v-else-if="bridge" @click="bridge.changeServer()"><Server /><span class="lbl">Changer de serveur</span></button>
      <button v-if="bridge" @click="updateApp"><Download /><span class="lbl">{{ updateReady ? `Mettre à jour l'appli (${latestApp.versionName})` : "Mettre à jour l'appli" }}</span><span v-if="updateReady" class="alert-dot"></span></button>
      <button @click="pinOpen = true"><KeyRound /><span class="lbl">Code PIN du profil</span></button>
      <button @click="logout"><Users /><span class="lbl">Changer de profil ({{ session.user.name }})</span></button>
    </aside>
    <TvPinDialog v-if="pinOpen" @close="pinOpen = false" />
    <header v-if="!tv.on" class="top">
      <div class="container bar">
        <div class="brand"><img class="brand-logo" src="/icons/icon.svg" alt="" />Mediamanagerr</div>
        <nav>
          <button v-for="t in tabs" :key="t.key" :class="{ active: current === t.key }" :title="t.title || ''" @click="select(t.key)">{{ t.label }}</button>
        </nav>
        <GlobalSearch />
        <div class="user">
          <button class="ghost who" :class="{ open: menuOpen }" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
            <span :title="session.user.isAdmin ? 'Administrateur Jellyfin' : ''">{{ session.user.name }}</span><Star v-if="session.user.isAdmin" class="star" /><span v-if="favorites.alerts" class="alert-dot" title="Du nouveau dans vos favoris"></span><ChevronDown class="after chev" />
          </button>
          <div v-if="menuOpen" class="menu" role="menu">
            <button role="menuitem" :class="{ active: current === 'favorites' }" @click="select('favorites')"><Heart />Mes favoris<span v-if="favorites.count" class="count" :class="{ hot: favorites.alerts }">{{ favorites.alerts ? `${favorites.alerts} nouveau${favorites.alerts > 1 ? 'x' : ''}` : favorites.count }}</span></button>
            <button role="menuitem" :class="{ active: current === 'discover' }" @click="select('discover')"><SlidersHorizontal />Recherche avancée</button>
            <button role="menuitem" :class="{ active: current === 'streaming' }" @click="select('streaming')"><MonitorPlay />Mes abonnements</button>
            <button v-if="!tv.on" role="menuitem" :class="{ active: current === 'alerts' }" @click="select('alerts')"><Bell />Mes alertes</button>
            <button role="menuitem" @click="toggleTv"><Monitor />Mode TV (télécommande)</button>
            <button role="menuitem" title="Page temporaire : quels liens ouvrent l'appli Netflix, Canal+… sur cet appareil" @click="goLinkTest"><MonitorPlay />Tester les liens d'applis</button>
            <button role="menuitem" title="Change à chaque clic (70 à 125 %), retenu sur cet appareil" @click.stop="nextZoom"><ZoomIn />Taille d'affichage<span class="count">{{ tv.zoom }} %</span></button>
            <button v-if="installPrompt" role="menuitem" @click="install(); menuOpen = false"><Smartphone />Installer l'appli</button>
            <button role="menuitem" @click="logout"><LogOut />Déconnexion</button>
          </div>
        </div>
      </div>
    </header>
    <main class="container" :class="{ 'tv-main': tv.on }">
      <div v-if="current === 'search'" class="tv-search"><h1>Rechercher</h1><GlobalSearch big /></div>
      <KeepAlive>
        <Suggestions v-if="current === 'tv' || current === 'movie'" :key="`${session.user.id}-${current}`" :type="current" />
      </KeepAlive>
      <Library v-if="current === 'library'" />
      <Calendar v-if="current === 'calendar'" />
      <Activity v-if="current === 'activity'" />
      <Settings v-if="current === 'settings'" />
      <Streaming v-if="current === 'streaming'" />
      <Favorites v-if="current === 'favorites'" />
      <Discover v-if="current === 'discover'" />
      <Alerts v-if="current === 'alerts'" />
    </main>
    <PersonModal v-if="personView.id" />
    <LibraryModal v-if="ficheView.id" :type="ficheView.type" :id="ficheView.id" @close="ficheView.id = null" @deleted="ficheView.id = null" />
    <Transition name="fade"><div v-if="notice.text" class="toast notice">{{ notice.text }}<button v-if="notice.action" class="toast-act" @click="notice.action.fn(); notice.text = ''">{{ notice.action.label }}</button></div></Transition>
    <!-- Barre d'onglets sur téléphone -->
    <nav v-if="!tv.on" class="tabbar">
      <button v-for="t in tabs" :key="t.key" :class="{ active: current === t.key }" @click="select(t.key)">
        <component :is="t.icon" class="ti" />{{ t.short || t.label }}
      </button>
    </nav>
  </template>
</template>

<style scoped>
.top { position: sticky; top: 0; z-index: 10; background: rgba(17, 19, 24, .92); backdrop-filter: blur(8px); border-bottom: 1px solid #222632; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; padding-bottom: 12px; flex-wrap: wrap; }
.brand { font-weight: 700; font-size: 18px; }
.star { width: 13px; height: 13px; margin-left: 4px; color: var(--accent); fill: var(--accent); }
nav { display: flex; gap: 4px; flex-wrap: wrap; }
nav button { background: transparent; color: var(--muted); }
nav button.active { background: var(--panel-2); color: var(--text); }
.user { position: relative; display: flex; align-items: center; font-size: 14px; }
.who { color: var(--text); display: inline-flex; align-items: center; }
.who .chev { width: 15px; height: 15px; color: var(--muted); transition: transform .15s; }
.who.open .chev { transform: rotate(180deg); }
.menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 45; min-width: 220px; background: var(--panel-2); border: 1px solid #333949; border-radius: 12px; padding: 6px; box-shadow: 0 12px 32px #000a; display: flex; flex-direction: column; gap: 2px; }
.menu button { background: transparent; color: var(--text); text-align: left; padding: 9px 10px; border-radius: 8px; display: flex; align-items: center; }
.menu button:hover, .menu button.active { background: #33384a; }
.menu .lucide { color: var(--muted); margin-right: 10px; }
.tabbar { display: none; }
.notice { z-index: 70; display: flex; align-items: center; gap: 14px; }
.toast-act { background: transparent; color: var(--accent); font-weight: 700; padding: 2px 4px; }
.count { margin-left: auto; padding-left: 12px; font-size: 11.5px; font-weight: 700; color: var(--muted); }
.count.hot { color: #ff5c8a; }
.alert-dot { width: 8px; height: 8px; border-radius: 50%; background: #ff5c8a; margin-left: 6px; }
@media (max-width: 720px) { .notice { bottom: calc(80px + env(safe-area-inset-bottom)); } }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }

/* ─── Mode TV ─── */
.tv-rail { position: fixed; left: 0; top: 0; bottom: 0; z-index: 25; width: 72px; display: flex; flex-direction: column; gap: 2px; padding: 14px 12px 10px; background: #0c0e12; border-right: 1px solid #1e222b; transition: width .18s; overflow-x: hidden; overflow-y: auto; scrollbar-width: none; }
.tv-rail::-webkit-scrollbar { display: none; }
.tv-rail:focus-within { width: 250px; box-shadow: 20px 0 60px #000c; }
.rail-logo { width: 30px; height: 30px; border-radius: 8px; margin: 0 0 8px 9px; flex: none; }
.tv-rail button { position: relative; display: flex; align-items: center; gap: 14px; width: 100%; height: 40px; padding: 0 13px; background: transparent; color: var(--muted); border-radius: 12px; white-space: nowrap; flex: none; }
.tv-rail button .lucide { width: 22px; height: 22px; margin: 0; }
.tv-rail button.active { color: var(--accent); background: #1e2129; }
.tv-rail .lbl { opacity: 0; transition: opacity .15s; font-size: 15px; }
.tv-rail:focus-within .lbl { opacity: 1; }
.tv-rail button:focus { outline: none; background: var(--text); color: #111; }
.tv-rail .alert-dot { position: absolute; left: 34px; top: 9px; margin: 0; }
.tv-rail .grow { flex: 1; min-height: 8px; }
.tv-main { margin-left: 72px; max-width: none; padding: 0 24px 40px; }
.tv-search { padding-top: 28px; max-width: 900px; }
.tv-search h1 { font-size: 26px; margin: 0 0 14px; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 720px) {
  .bar nav { display: none; }
  main { padding-bottom: 80px; }
  .tabbar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; background: #16181ef2; backdrop-filter: blur(8px); border-top: 1px solid #2a2e38; padding: 6px 4px calc(6px + env(safe-area-inset-bottom)); }
  .tabbar button { flex: 1; background: none; color: var(--muted); font-size: 10.5px; padding: 4px 0; display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .tabbar .ti { width: 22px; height: 22px; margin: 0 0 1px; }
  .tabbar button.active { color: var(--accent); }
}
</style>
