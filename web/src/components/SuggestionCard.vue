<script setup>
import { ref } from 'vue';
import { api, session } from '../api.js';

const props = defineProps({ item: Object, target: String });
defineEmits(['add', 'dismiss']);

const open = ref(false);
const details = ref(null);
const broken = ref(false);

async function toggle() {
  open.value = !open.value;
  if (open.value && !details.value) {
    try {
      details.value = await api.details(props.item.type, props.item.tmdbId);
    } catch {
      details.value = {};
    }
  }
}
</script>

<template>
  <article class="card">
    <div class="poster" @click="toggle">
      <img v-if="item.poster && !broken" :src="item.poster" :alt="item.title" loading="lazy" @error="broken = true" />
      <div v-else class="noposter">{{ item.title }}</div>
      <span v-if="item.rating" class="rating">★ {{ item.rating }}</span>
    </div>
    <div class="body">
      <h3 :title="item.originalTitle">{{ item.title }} <span class="muted">{{ item.year }}</span></h3>
      <div class="genres"><span v-for="g in item.genres.slice(0, 3)" :key="g" class="chip">{{ g }}</span></div>
      <p v-if="item.because.length" class="because">Parce que vous avez aimé <strong>{{ item.because.join(', ') }}</strong></p>
      <p v-else class="because muted">Tendance de la semaine</p>

      <div v-if="open" class="details">
        <p v-if="details?.tagline" class="tagline">« {{ details.tagline }} »</p>
        <p class="overview">{{ item.overview || 'Pas de résumé disponible.' }}</p>
        <p v-if="details" class="muted small">
          <span v-if="details.seasons">{{ details.seasons }} saison(s) · {{ details.episodes }} épisodes · </span>
          <span v-if="details.runtime">{{ details.runtime }} min · </span>
          <span v-if="details.networks?.length">{{ details.networks.join(', ') }} · </span>
          <span v-if="details.creators?.length">de {{ details.creators.join(', ') }} · </span>
          <span v-if="details.status">{{ details.status }}</span>
        </p>
        <p v-if="details?.providers?.length" class="small">📺 Disponible sur {{ details.providers.join(', ') }}</p>
        <a :href="item.url" target="_blank" rel="noopener" class="small">Fiche TMDB ↗</a>
      </div>

      <div class="actions">
        <button v-if="session.permissions.canAdd" class="primary" @click="$emit('add')">+ {{ target }}</button>
        <span v-else class="spacer"></span>
        <button class="ghost" title="Plus de détails" @click="toggle">{{ open ? '▲' : 'ℹ' }}</button>
        <button class="ghost" title="Pas intéressé : ne plus proposer" @click="$emit('dismiss')">✕</button>
      </div>
    </div>
  </article>
</template>

<style scoped>
.card { background: var(--panel); border-radius: var(--radius); overflow: hidden; display: flex; flex-direction: column; }
.poster { position: relative; aspect-ratio: 2 / 3; background: var(--panel-2); cursor: pointer; }
.poster img { width: 100%; height: 100%; object-fit: cover; display: block; }
.noposter { display: grid; place-items: center; height: 100%; padding: 12px; text-align: center; color: var(--muted); }
.rating { position: absolute; top: 8px; right: 8px; background: #000b; color: var(--accent); font-weight: 700; font-size: 13px; padding: 2px 8px; border-radius: 99px; }
.body { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 6px; flex: 1; }
h3 { font-size: 15px; margin: 0; }
h3 .muted { font-weight: 400; font-size: 13px; }
.because { font-size: 12.5px; margin: 0; color: #c9cdd8; }
.because strong { color: var(--text); }
.details { font-size: 13px; }
.details p { margin: 6px 0; }
.tagline { font-style: italic; color: var(--muted); }
.overview { max-height: 180px; overflow: auto; }
.small { font-size: 12px; }
.actions { display: flex; gap: 6px; margin-top: auto; padding-top: 6px; }
.actions .primary, .actions .spacer { flex: 1; }
</style>
