<script setup>
import { ref, computed, onMounted } from 'vue';
import { api, session } from './api.js';
import Login from './components/Login.vue';
import Suggestions from './components/Suggestions.vue';
import Library from './components/Library.vue';
import Calendar from './components/Calendar.vue';
import Activity from './components/Activity.vue';
import Settings from './components/Settings.vue';

const tabs = computed(() => [
  { key: 'tv', label: 'Séries', icon: '✦', title: 'Suggestions de séries' },
  { key: 'movie', label: 'Films', icon: '🎬', title: 'Suggestions de films' },
  { key: 'library', label: 'Bibliothèque', short: 'Biblio.', icon: '▦' },
  { key: 'calendar', label: 'À venir', icon: '📅' },
  { key: 'activity', label: 'Activité', icon: '↓' },
  ...(session.user?.isAdmin ? [{ key: 'settings', label: 'Réglages', icon: '⚙' }] : []),
]);
// ancien onglet « Téléchargements » → Activité
const tab = ref(location.hash.slice(1).replace('downloads', 'activity') || 'tv');
const current = computed(() => (tabs.value.some((t) => t.key === tab.value) ? tab.value : 'tv'));
const select = (k) => {
  tab.value = k;
  history.replaceState(null, '', `#${k}`);
};

onMounted(async () => {
  window.addEventListener('hashchange', () => (tab.value = location.hash.slice(1) || 'tv'));
  try {
    const me = await api.me();
    session.user = me.user;
    session.permissions = me.permissions;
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
  await api.logout().catch(() => {});
  session.user = null;
}
</script>

<template>
  <div v-if="!session.checked" class="spinner"></div>
  <Login v-else-if="!session.user" />
  <template v-else>
    <header class="top">
      <div class="container bar">
        <div class="brand">🎬 Mediamanagerr</div>
        <nav>
          <button v-for="t in tabs" :key="t.key" :class="{ active: current === t.key }" :title="t.title || ''" @click="select(t.key)">{{ t.label }}</button>
        </nav>
        <div class="user">
          <span :title="session.user.isAdmin ? 'Administrateur Jellyfin' : ''">{{ session.user.name }}<span v-if="session.user.isAdmin"> ★</span></span>
          <button v-if="installPrompt" class="ghost" title="Installer l'appli sur cet appareil" @click="install">📲 Installer</button>
          <button class="ghost" title="Se déconnecter" @click="logout">Déconnexion</button>
        </div>
      </div>
    </header>
    <main class="container">
      <KeepAlive>
        <Suggestions v-if="current === 'tv' || current === 'movie'" :key="`${session.user.id}-${current}`" :type="current" />
      </KeepAlive>
      <Library v-if="current === 'library'" />
      <Calendar v-if="current === 'calendar'" />
      <Activity v-if="current === 'activity'" />
      <Settings v-if="current === 'settings'" />
    </main>
    <!-- Barre d'onglets sur téléphone -->
    <nav class="tabbar">
      <button v-for="t in tabs" :key="t.key" :class="{ active: current === t.key }" @click="select(t.key)">
        <b>{{ t.icon }}</b>{{ t.short || t.label }}
      </button>
    </nav>
  </template>
</template>

<style scoped>
.top { position: sticky; top: 0; z-index: 10; background: rgba(17, 19, 24, .92); backdrop-filter: blur(8px); border-bottom: 1px solid #222632; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; padding-bottom: 12px; flex-wrap: wrap; }
.brand { font-weight: 700; font-size: 18px; }
nav { display: flex; gap: 4px; flex-wrap: wrap; }
nav button { background: transparent; color: var(--muted); }
nav button.active { background: var(--panel-2); color: var(--text); }
.user { display: flex; align-items: center; gap: 4px; font-size: 14px; }
.tabbar { display: none; }
@media (max-width: 720px) {
  .bar nav { display: none; }
  main { padding-bottom: 80px; }
  .tabbar { display: flex; position: fixed; left: 0; right: 0; bottom: 0; z-index: 20; background: #16181ef2; backdrop-filter: blur(8px); border-top: 1px solid #2a2e38; padding: 6px 4px calc(6px + env(safe-area-inset-bottom)); }
  .tabbar button { flex: 1; background: none; color: var(--muted); font-size: 10.5px; padding: 4px 0; display: flex; flex-direction: column; align-items: center; gap: 2px; }
  .tabbar button b { font-size: 17px; font-weight: 400; line-height: 1.2; }
  .tabbar button.active { color: var(--accent); }
}
</style>
