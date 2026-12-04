<script setup>
import { ref, reactive, computed, watch } from 'vue';
import { availBadge } from '../util.js';
import { api, streaming } from '../api.js';
import PosterTile from './PosterTile.vue';
import { Star, Clock } from 'lucide-vue-next';

// « Pour vous » en mode TV : grande bannière du titre sélectionné, puis rangées d'affiches
const props = defineProps({ items: { type: Array, default: () => [] }, type: String, mine: { type: Set, default: () => new Set() }, loading: Boolean });
const emit = defineEmits(['open', 'add']);

const onMine = (i) => !!i.watch?.stream?.some((p) => props.mine.has(p.key));
const rows = computed(() => {
  const all = props.items;
  const out = [{ key: 'top', title: 'Sélection pour vous', items: all.slice(0, 20) }];
  if (streaming.configured && props.mine.size) {
    const on = all.filter(onMine);
    if (on.length) out.push({ key: 'mine', title: 'Sur mes services', items: on.slice(0, 20) });
    const off = all.filter((i) => !onMine(i));
    if (off.length && on.length) out.push({ key: 'off', title: 'À télécharger', items: off.slice(0, 20) });
  }
  const count = {};
  for (const i of all) for (const g of i.genres) count[g] = (count[g] || 0) + 1;
  const genres = Object.entries(count).filter(([, n]) => n >= 4).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([g]) => g);
  for (const g of genres) out.push({ key: `g-${g}`, title: g, items: all.filter((i) => i.genres.includes(g)).slice(0, 20) });
  return out;
});

const hero = ref(null);
const shown = computed(() => hero.value || props.items[0] || null);
watch(
  () => props.items,
  (list) => {
    if (hero.value && !list.some((i) => i.tmdbId === hero.value.tmdbId)) hero.value = null;
  },
);
const why = computed(() => {
  const i = shown.value;
  if (!i) return '';
  if (i.people?.length) return `Parce que vous suivez ${i.people.join(', ')}`;
  if (i.because?.length) return `Parce que vous avez aimé ${i.because.join(', ')}`;
  return 'Tendance de la semaine';
});
// durée (films) ou nombre de saisons (séries) : absents des suggestions, on les lit dans la fiche du titre affiché
const extra = reactive(new Map());
let timer;
watch(
  shown,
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
  const x = shown.value && extra.get(shown.value.tmdbId);
  if (!x) return '';
  if (props.type === 'tv') return x.seasons ? `${x.seasons} saison${x.seasons > 1 ? 's' : ''}` : '';
  const m = x.runtime;
  if (!m) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`;
});
const where = computed(() => {
  const s = shown.value?.watch?.stream || [];
  const have = s.filter((p) => props.mine.has(p.key));
  return (have.length ? have : s).slice(0, 2).map((p) => p.name).join(', ');
});
</script>

<template>
  <div class="tvs">
    <div class="tvhero" :class="{ dim: loading }">
      <div class="bg" :style="shown?.backdrop ? { backgroundImage: `url(${shown.backdrop.replace('/w780/', '/w1280/')})` } : {}"></div>
      <div v-if="shown" class="info">
        <div class="kick">Suggestion · {{ type === 'tv' ? 'Série' : 'Film' }}</div>
        <h1>{{ shown.title }}</h1>
        <div class="meta">
          <span v-if="shown.rating" class="st"><Star class="fill" />{{ String(shown.rating).replace('.', ',') }}</span>
          <span v-if="shown.year">{{ shown.year }}</span>
          <span v-if="shown.genres.length">{{ shown.genres.slice(0, 2).join(' · ') }}</span>
          <span v-if="where">{{ where }}</span>
          <span v-if="runLabel" class="len"><Clock />{{ runLabel }}</span>
        </div>
        <p class="syn">{{ shown.overview }}</p>
        <span class="why">{{ why }}</span>
      </div>
      <slot />
    </div>
    <section v-for="row in rows" :key="row.key" class="tvrow">
      <h2>{{ row.title }}</h2>
      <div class="strip">
        <div v-for="item in row.items" :key="item.tmdbId" class="cell" data-tv-align="start" @focusin="hero = item">
          <PosterTile :item="item" :badge="availBadge(item, mine)" @open="emit('open', item)" @add="emit('add', item)" />
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.tvhero { position: sticky; top: 0; z-index: 3; height: calc(46vh / var(--zoom, 1)); margin: 0 -24px 0 -24px; padding: 0 24px; background: var(--bg); transition: opacity .2s; }
.tvhero.dim { opacity: .6; }
.bg { position: absolute; inset: 0 0 0 30%; background: center 20% / cover no-repeat; transition: background-image .3s; }
.bg::after { content: ''; position: absolute; inset: 0; background: linear-gradient(90deg, var(--bg) 0%, #11131899 35%, transparent 70%), linear-gradient(transparent 55%, var(--bg)); }
.info { position: relative; z-index: 1; max-width: 58%; padding-top: 5vh; max-height: 100%; overflow: hidden; }
.kick { color: var(--accent); font-weight: 700; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; }
h1 { font-size: 30px; line-height: 1.1; margin: 4px 0 8px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--muted); font-size: 13.5px; margin-bottom: 8px; }
.meta .st { color: var(--accent); font-weight: 700; display: inline-flex; align-items: center; gap: 4px; }
.meta .lucide { width: 13px; height: 13px; }
.meta .len { display: inline-flex; align-items: center; gap: 4px; }
.syn { margin: 0 0 10px; color: #c9cdd8; font-size: 14px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.why { display: inline-block; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; vertical-align: top; background: #3a2f10; color: var(--accent); font-size: 12.5px; padding: 3px 12px; border-radius: 99px; }
.tvrow { position: relative; z-index: 1; margin-top: 6px; }
h2 { font-size: 17px; margin: 0 0 4px; }
.strip { display: flex; gap: 16px; overflow-x: auto; padding: 18px 14px 18px; margin: -8px -14px 0; scrollbar-width: none; }
.strip::-webkit-scrollbar { display: none; }
.cell { flex: none; }
.cell :deep(.tile) { width: 132px; }
.cell :deep(.poster) { scroll-margin: calc(46vh / var(--zoom, 1) + 46px) 40px 40px; }
</style>
