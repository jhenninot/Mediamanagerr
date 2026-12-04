<script setup>
import { ref, computed, watch } from 'vue';
import { availBadge } from '../util.js';
import { streaming } from '../api.js';
import TvHero from './TvHero.vue';
import PosterTile from './PosterTile.vue';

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
  // les 20 plus pertinents de chaque rangée, affichés par note décroissante
  for (const r of out) r.items = [...r.items].sort((a, b) => (b.rating || 0) - (a.rating || 0));
  return out;
});

const hero = ref(null);
const shown = computed(() => hero.value || rows.value[0]?.items[0] || null);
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
</script>

<template>
  <div class="tvs">
    <TvHero :item="shown" :type="type" :kick="`Suggestion · ${type === 'tv' ? 'Série' : 'Film'}`" :note="why" :mine="mine" :dim="loading"><slot /></TvHero>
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
.tvrow { position: relative; z-index: 1; margin-top: 6px; }
h2 { font-size: 17px; margin: 0 0 4px; }
.strip { display: flex; gap: 16px; overflow-x: auto; padding: 18px 14px 18px; margin: -8px -14px 0; scrollbar-width: none; }
.strip::-webkit-scrollbar { display: none; }
.cell { flex: none; }
.cell :deep(.tile) { width: 132px; }
.cell :deep(.poster) { scroll-margin: calc(46vh / var(--zoom, 1) + 46px) 40px 40px; }
</style>
