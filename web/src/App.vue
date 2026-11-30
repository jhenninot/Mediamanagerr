<script setup>
import { ref, onMounted } from 'vue';
import Suggestions from './components/Suggestions.vue';
import Downloads from './components/Downloads.vue';
import Status from './components/Status.vue';

const tabs = [
  { key: 'tv', label: 'Séries' },
  { key: 'movie', label: 'Films' },
  { key: 'downloads', label: 'Téléchargements' },
  { key: 'status', label: 'Connexions' },
];
const initial = location.hash.slice(1);
const tab = ref(tabs.some((t) => t.key === initial) ? initial : 'tv');
const select = (k) => {
  tab.value = k;
  history.replaceState(null, '', `#${k}`);
};
onMounted(() => window.addEventListener('hashchange', () => select(location.hash.slice(1) || 'tv')));
</script>

<template>
  <header class="top">
    <div class="container bar">
      <div class="brand">🎬 Mediamanagerr</div>
      <nav>
        <button v-for="t in tabs" :key="t.key" :class="{ active: tab === t.key }" @click="select(t.key)">{{ t.label }}</button>
      </nav>
    </div>
  </header>
  <main class="container">
    <KeepAlive>
      <Suggestions v-if="tab === 'tv' || tab === 'movie'" :key="tab" :type="tab" />
    </KeepAlive>
    <Downloads v-if="tab === 'downloads'" />
    <Status v-if="tab === 'status'" />
  </main>
</template>

<style scoped>
.top { position: sticky; top: 0; z-index: 10; background: rgba(17, 19, 24, .92); backdrop-filter: blur(8px); border-bottom: 1px solid #222632; }
.bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 12px; padding-bottom: 12px; flex-wrap: wrap; }
.brand { font-weight: 700; font-size: 18px; }
nav { display: flex; gap: 4px; flex-wrap: wrap; }
nav button { background: transparent; color: var(--muted); }
nav button.active { background: var(--panel-2); color: var(--text); }
</style>
