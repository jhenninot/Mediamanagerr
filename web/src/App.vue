<script setup>
import { ref, computed, onMounted } from 'vue';
import { api, session } from './api.js';
import Login from './components/Login.vue';
import Suggestions from './components/Suggestions.vue';
import Downloads from './components/Downloads.vue';
import Settings from './components/Settings.vue';

const tabs = computed(() => [
  { key: 'tv', label: 'Séries' },
  { key: 'movie', label: 'Films' },
  { key: 'downloads', label: 'Téléchargements' },
  ...(session.user?.isAdmin ? [{ key: 'settings', label: 'Réglages' }] : []),
]);
const tab = ref(location.hash.slice(1) || 'tv');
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
          <button v-for="t in tabs" :key="t.key" :class="{ active: current === t.key }" @click="select(t.key)">{{ t.label }}</button>
        </nav>
        <div class="user">
          <span :title="session.user.isAdmin ? 'Administrateur Jellyfin' : ''">{{ session.user.name }}<span v-if="session.user.isAdmin"> ★</span></span>
          <button class="ghost" title="Se déconnecter" @click="logout">Déconnexion</button>
        </div>
      </div>
    </header>
    <main class="container">
      <KeepAlive>
        <Suggestions v-if="current === 'tv' || current === 'movie'" :key="`${session.user.id}-${current}`" :type="current" />
      </KeepAlive>
      <Downloads v-if="current === 'downloads'" />
      <Settings v-if="current === 'settings'" />
    </main>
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
@media (max-width: 720px) { nav { order: 3; width: 100%; } }
</style>
