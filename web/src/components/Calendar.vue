<script setup>
import { ref, computed, onMounted } from 'vue';
import { api } from '../api.js';
import { dayLabel, hour } from '../util.js';
import LibraryModal from './LibraryModal.vue';
import { TriangleAlert } from 'lucide-vue-next';

const days = ref(14);
const filter = ref('all');
const data = ref(null);
const error = ref('');
const loading = ref(false);
const openItem = ref(null);

async function load() {
  loading.value = true;
  try {
    data.value = await api.calendar(days.value);
    error.value = '';
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const groups = computed(() => {
  let items = data.value?.items || [];
  if (filter.value === 'tv') items = items.filter((i) => i.type === 'tv');
  if (filter.value === 'movie') items = items.filter((i) => i.type === 'movie');
  if (filter.value === 'watched') items = items.filter((i) => i.watched);
  const today = new Date().toDateString();
  const tomorrow = new Date(Date.now() + 86400000).toDateString();
  const map = new Map();
  for (const i of items) {
    const d = new Date(i.date);
    const k = d.toDateString();
    const label = k === today ? `Aujourd'hui · ${dayLabel(d)}` : k === tomorrow ? `Demain · ${dayLabel(d)}` : dayLabel(d);
    if (!map.has(k)) map.set(k, { label, items: [] });
    map.get(k).items.push(i);
  }
  return [...map.values()];
});
</script>

<template>
  <section>
    <div class="head">
      <h1>À venir</h1>
      <select v-model.number="days" @change="load">
        <option :value="7">7 jours</option>
        <option :value="14">14 jours</option>
        <option :value="30">30 jours</option>
      </select>
    </div>
    <div class="seg filters">
      <button :class="{ active: filter === 'all' }" @click="filter = 'all'">Tout</button>
      <button :class="{ active: filter === 'tv' }" @click="filter = 'tv'">Séries</button>
      <button :class="{ active: filter === 'movie' }" @click="filter = 'movie'">Films</button>
      <button :class="{ active: filter === 'watched' }" title="Séries que vous regardez dans Jellyfin" @click="filter = 'watched'">Mes séries vues</button>
    </div>

    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-for="w in data?.warnings || []" :key="w" class="warn"><TriangleAlert /> {{ w }}</div>
    <div v-if="loading && !data" class="spinner"></div>
    <p v-else-if="data && !groups.length" class="muted">Rien de prévu sur cette période.</p>

    <div v-for="g in groups" :key="g.label" class="day">
      <h3>{{ g.label }}</h3>
      <div v-for="(i, n) in g.items" :key="n" class="it" tabindex="0" @click="openItem = i">
        <img :src="i.poster" alt="" loading="lazy" @error="(e) => (e.target.style.visibility = 'hidden')" />
        <div class="t">
          <b>{{ i.title }}</b>
          <small class="muted">{{ i.subtitle }}<template v-if="!i.allDay"> · {{ hour(i.date) }}</template><template v-if="i.network"> · {{ i.network }}</template></small>
        </div>
        <span class="state" :class="i.state.kind">{{ i.state.label }}</span>
      </div>
    </div>

    <LibraryModal v-if="openItem" :type="openItem.type" :id="openItem.libraryId" @close="openItem = null" @changed="load" @deleted="openItem = null; load()" />
  </section>
</template>

<style scoped>
.head { display: flex; justify-content: space-between; align-items: center; margin: 20px 0 12px; }
h1 { font-size: 22px; margin: 0; }
.filters { margin-bottom: 6px; flex-wrap: wrap; }
.warn { background: #3a2a10; color: #ffd38a; border-radius: 8px; padding: 8px 12px; font-size: 13px; margin: 8px 0; }
.day h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 18px 0 8px; }
.it { display: flex; gap: 12px; align-items: center; background: var(--panel); border-radius: 12px; padding: 8px 12px 8px 8px; margin-bottom: 6px; cursor: pointer; max-width: 860px; }
.it:hover { background: var(--panel-2); }
.it img { width: 42px; height: 62px; border-radius: 7px; object-fit: cover; background: var(--panel-2); flex: none; }
.t { flex: 1; min-width: 0; }
.t small { display: block; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>
