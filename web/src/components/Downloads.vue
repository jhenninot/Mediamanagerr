<script setup>
import { ref, onMounted, onUnmounted } from 'vue';
import { api, formatBytes } from '../api.js';

const data = ref(null);
const error = ref('');
let timer;

async function load() {
  try {
    data.value = await api.downloads();
    error.value = '';
  } catch (e) {
    error.value = e.message;
  }
}
onMounted(() => {
  load();
  timer = setInterval(load, 5000);
});
onUnmounted(() => clearInterval(timer));

const states = {
  downloading: 'Téléchargement', stalledDL: 'En attente', metaDL: 'Métadonnées', queuedDL: 'En file',
  pausedDL: 'En pause', stoppedDL: 'En pause', uploading: 'Partage', stalledUP: 'Terminé', queuedUP: 'Terminé',
  pausedUP: 'Terminé', stoppedUP: 'Terminé', checkingDL: 'Vérification', checkingUP: 'Vérification', error: 'Erreur', missingFiles: 'Fichiers manquants',
};
const eta = (s) => (s >= 8640000 ? '∞' : s > 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.ceil(s / 60)} min`);
</script>

<template>
  <section>
    <h1>Téléchargements</h1>
    <p v-if="error" class="error">⚠ {{ error }}</p>
    <div v-else-if="!data" class="spinner"></div>
    <p v-else-if="!data.configured" class="muted">qBittorrent n'est pas configuré (QBITTORRENT_URL).</p>
    <template v-else>
      <p class="muted">↓ {{ formatBytes(data.transfer.dl) }}/s · ↑ {{ formatBytes(data.transfer.up) }}/s · {{ data.torrents.length }} torrents</p>
      <div v-for="t in data.torrents" :key="t.hash" class="row">
        <div class="name" :title="t.name">{{ t.name }}</div>
        <div class="bar"><div :style="{ width: `${(t.progress * 100).toFixed(1)}%` }" :class="{ done: t.progress >= 1 }"></div></div>
        <div class="info muted">
          {{ (t.progress * 100).toFixed(1) }} % · {{ formatBytes(t.size) }} · {{ states[t.state] || t.state }}
          <span v-if="t.progress < 1 && t.dlspeed"> · ↓ {{ formatBytes(t.dlspeed) }}/s · reste {{ eta(t.eta) }}</span>
          <span v-if="t.category"> · {{ t.category }}</span>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
h1 { font-size: 22px; margin: 20px 0 8px; }
.row { background: var(--panel); border-radius: 10px; padding: 10px 14px; margin-bottom: 8px; }
.name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.bar { height: 6px; background: var(--panel-2); border-radius: 3px; margin: 6px 0; overflow: hidden; }
.bar div { height: 100%; background: var(--accent-2); }
.bar div.done { background: var(--ok); }
.info { font-size: 12.5px; }
</style>
