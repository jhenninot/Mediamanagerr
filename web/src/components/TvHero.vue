<script setup>
import { reactive, computed, watch } from 'vue';
import { api } from '../api.js';
import { Star, Clock } from 'lucide-vue-next';
import JellyfinIcon from './JellyfinIcon.vue';

// Mode TV : grande bannière (fixée en haut) du titre sélectionné dans les rangées
const props = defineProps({
  item: Object,
  type: String,
  kick: String, // petite ligne au-dessus du titre (« Suggestion · Film »…)
  note: String, // pastille sous le synopsis (« Parce que vous avez aimé… »)
  mine: { type: Set, default: () => new Set() },
  dim: Boolean,
});

// durée (films) ou nombre de saisons (séries) : absents des listes, on les lit dans la fiche du titre affiché
const extra = reactive(new Map());
let timer;
watch(
  () => props.item,
  (i) => {
    clearTimeout(timer);
    if (!i || extra.has(i.tmdbId)) return;
    timer = setTimeout(() => {
      api
        .details(props.type, i.tmdbId)
        .then((d) => extra.set(i.tmdbId, { runtime: d.runtime, seasons: d.seasonCount }))
        .catch(() => extra.set(i.tmdbId, {}));
    }, 350);
  },
  { immediate: true },
);
const runLabel = computed(() => {
  const x = props.item && extra.get(props.item.tmdbId);
  if (!x) return '';
  if (props.type === 'tv') return x.seasons ? `${x.seasons} saison${x.seasons > 1 ? 's' : ''}` : '';
  const m = x.runtime;
  if (!m) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
});
const where = computed(() => {
  const s = props.item?.watch?.stream || [];
  const have = s.filter((p) => props.mine.has(p.key));
  return (have.length ? have : s).slice(0, 2).map((p) => p.name).join(', ');
});
const soon = computed(() => {
  const d = props.item?.date;
  return d && d > new Date().toISOString().slice(0, 10) ? new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : '';
});
</script>

<template>
  <div class="tvhero" :class="{ dim }">
    <div class="bg" :style="item?.backdrop ? { backgroundImage: `url(${item.backdrop.replace('/w780/', '/w1280/')})` } : {}"></div>
    <div v-if="item" class="info">
      <div class="kick">{{ kick }}</div>
      <h1>{{ item.title }}</h1>
      <div class="meta">
        <span v-if="item.rating" class="st"><Star class="fill" />{{ String(item.rating).replace('.', ',') }}</span>
        <span v-if="soon">Sortie le {{ soon }}</span>
        <span v-else-if="item.year">{{ item.year }}</span>
        <span v-if="item.genres?.length">{{ item.genres.slice(0, 2).join(' · ') }}</span>
        <span v-if="item.owned" class="own"><JellyfinIcon v-if="item.owned === 'Dans Jellyfin'" />{{ item.owned }}</span>
        <span v-else-if="where">{{ where }}</span>
        <span v-if="runLabel" class="len"><Clock />{{ runLabel }}</span>
      </div>
      <p class="syn">{{ item.overview }}</p>
      <span v-if="note" class="why">{{ note }}</span>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.tvhero { position: sticky; top: 0; z-index: 3; height: calc(46vh / var(--zoom, 1)); margin: 0 -24px; padding: 0 24px; background: var(--bg); transition: opacity .2s; }
.tvhero.dim { opacity: .6; }
.bg { position: absolute; inset: 0 0 0 30%; background: center 20% / cover no-repeat; transition: background-image .3s; }
.bg::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, var(--bg) 0%, #11131899 35%, transparent 70%), linear-gradient(transparent 55%, var(--bg)); }
.info { position: relative; z-index: 1; max-width: 58%; padding-top: 5vh; max-height: 100%; overflow: hidden; }
.kick { color: var(--accent); font-weight: 700; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
h1 { font-size: 30px; line-height: 1.1; margin: 4px 0 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--muted); font-size: 13.5px; margin-bottom: 8px; }
.meta .st { color: var(--accent); font-weight: 700; display: inline-flex; align-items: center; gap: 4px; }
.meta .own { color: var(--ok); font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
.meta .lucide { width: 13px; height: 13px; }
.meta .len { display: inline-flex; align-items: center; gap: 4px; }
.syn { margin: 0 0 10px; color: #c9cdd8; font-size: 14px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.why { display: inline-block; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: top; background: #3a2f10; color: var(--accent); font-size: 12.5px; padding: 3px 12px; border-radius: 99px; }
</style>
