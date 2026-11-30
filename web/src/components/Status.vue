<script setup>
import { ref, onMounted } from 'vue';
import { api } from '../api.js';

const status = ref(null);
const error = ref('');
const loading = ref(false);
const envNames = {
  tmdb: 'TMDB_API_KEY',
  jellyfin: 'JELLYFIN_URL, JELLYFIN_API_KEY',
  radarr: 'RADARR_URL, RADARR_API_KEY',
  sonarr: 'SONARR_URL, SONARR_API_KEY',
  qbittorrent: 'QBITTORRENT_URL, QBITTORRENT_USERNAME, QBITTORRENT_PASSWORD',
};

async function load() {
  loading.value = true;
  try {
    status.value = await api.status();
    error.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>

<template>
  <section>
    <div class="head">
      <h1>Connexions</h1>
      <button :disabled="loading" @click="load">↻ Tester à nouveau</button>
    </div>
    <p v-if="error" class="error">⚠ {{ error }}</p>
    <div v-if="loading && !status" class="spinner"></div>
    <div v-for="(s, key) in status" :key="key" class="svc">
      <span class="dot" :class="s.ok ? 'ok' : s.configured ? 'err' : 'off'"></span>
      <div>
        <strong>{{ s.label }}</strong>
        <div v-if="s.ok" class="muted">{{ s.info }}</div>
        <div v-else-if="s.configured" class="error">{{ s.error }}</div>
        <div v-else class="muted">Non configuré : renseignez {{ envNames[key] }}</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.head { display: flex; align-items: center; justify-content: space-between; margin: 20px 0 12px; }
h1 { font-size: 22px; margin: 0; }
.svc { display: flex; gap: 12px; align-items: flex-start; background: var(--panel); border-radius: 10px; padding: 12px 14px; margin-bottom: 8px; }
.dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 6px; flex: none; }
.dot.ok { background: var(--ok); }
.dot.err { background: var(--err); }
.dot.off { background: #555b6b; }
</style>
