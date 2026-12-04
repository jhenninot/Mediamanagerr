<script setup>
import { ref, computed, onMounted } from 'vue';
import { loadStreaming, saveStreaming } from '../api.js';
import { Search, Check, TriangleAlert, ChevronDown, ChevronUp, Info } from 'lucide-vue-next';

const emit = defineEmits(['done']);

const catalog = ref([]);
const selected = ref(new Set());
const initial = ref('');
const configured = ref(true);
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const query = ref('');
const kind = ref('all'); // all | sub | free
const showAll = ref(false);
const toast = ref('');
const brokenLogo = ref(new Set());
// Apple TV en direct (appli Apple TV) ou inclus dans Canal+ (les titres s'ouvrent dans l'appli Canal+)
const appleVia = ref('direct');
const initialVia = ref('direct');

const TOP = 18; // services les plus populaires affichés d'emblée

onMounted(async () => {
  try {
    const r = await loadStreaming(true);
    catalog.value = r.providers;
    selected.value = new Set(r.selected);
    initial.value = [...selected.value].sort().join('|');
    appleVia.value = initialVia.value = r.appleVia || 'direct';
    configured.value = r.configured;
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});

const dirty = computed(() => [...selected.value].sort().join('|') !== initial.value || appleVia.value !== initialVia.value || !configured.value);

function visible(list, limited) {
  let l = list;
  if (query.value) {
    const q = query.value.toLowerCase();
    l = l.filter((p) => p.name.toLowerCase().includes(q));
  } else if (limited && !showAll.value) {
    // les plus connus, plus ceux déjà cochés
    l = l.filter((p, i) => i < TOP || selected.value.has(p.key));
  }
  return l;
}
const subs = computed(() => catalog.value.filter((p) => !p.free));
const free = computed(() => catalog.value.filter((p) => p.free));
const shownSubs = computed(() => (kind.value === 'free' ? [] : visible(subs.value, true)));
const shownFree = computed(() => (kind.value === 'sub' ? [] : visible(free.value, false)));
const hiddenCount = computed(() => (query.value || showAll.value ? 0 : subs.value.length - shownSubs.value.length));

function toggle(p) {
  const s = new Set(selected.value);
  s.has(p.key) ? s.delete(p.key) : s.add(p.key);
  selected.value = s;
}
const initials = (name) =>
  name
    .replace(/[^A-Za-zÀ-ÿ0-9+ ]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
const hue = (name) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
function logoError(p) {
  brokenLogo.value = new Set([...brokenLogo.value, p.key]);
}

async function save() {
  saving.value = true;
  try {
    await saveStreaming({ providers: [...selected.value], appleVia: appleVia.value });
    initial.value = [...selected.value].sort().join('|');
    initialVia.value = appleVia.value;
    configured.value = true;
    toast.value = 'Abonnements enregistrés';
    setTimeout(() => (toast.value = ''), 2500);
  } catch (e) {
    toast.value = `⚠ ${e.message}`;
    setTimeout(() => (toast.value = ''), 4000);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="page">
    <h1>Mes abonnements</h1>
    <p class="muted intro">
      Cochez les services auxquels <b>vous</b> êtes abonné : chaque utilisateur a sa propre sélection. Dans les suggestions, vous pourrez masquer
      ce que vous pouvez déjà regarder. La location et l'achat ne comptent pas.
    </p>

    <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>
    <div v-if="loading" class="spinner"></div>

    <template v-else-if="!error">
      <p v-if="!configured" class="note"><Info /> Les services gratuits sont cochés d'office. Ajoutez vos abonnements puis enregistrez.</p>
      <div class="tools">
        <label class="search"><Search /><input v-model="query" type="search" placeholder="Rechercher un service…" /></label>
        <div class="seg">
          <button :class="{ active: kind === 'all' }" @click="kind = 'all'">Tous</button>
          <button :class="{ active: kind === 'sub' }" @click="kind = 'sub'">Abonnements</button>
          <button :class="{ active: kind === 'free' }" @click="kind = 'free'">Gratuits</button>
        </div>
        <span class="grow"></span>
        <span class="muted count">{{ selected.size }} service{{ selected.size > 1 ? 's' : '' }} sélectionné{{ selected.size > 1 ? 's' : '' }}</span>
        <button class="primary save" :disabled="saving || !dirty" @click="save">{{ saving ? 'Enregistrement…' : dirty ? 'Enregistrer' : 'Enregistré' }}</button>
      </div>

      <div v-if="selected.has('apple tv')" class="via">
        <span><b>Apple TV</b> : comment y avez-vous accès ?</span>
        <div class="seg">
          <button :class="{ active: appleVia === 'direct' }" @click="appleVia = 'direct'">En direct (appli Apple TV)</button>
          <button :class="{ active: appleVia === 'canal' }" @click="appleVia = 'canal'">Via Canal+</button>
        </div>
        <span v-if="appleVia === 'canal'" class="muted small">Les titres Apple TV s'ouvriront dans l'appli Canal+.</span>
      </div>

      <template v-for="group in [{ title: 'Abonnements', list: shownSubs }, { title: 'Gratuits (avec ou sans publicité)', list: shownFree }]" :key="group.title">
        <template v-if="group.list.length">
          <h3>{{ group.title }}</h3>
          <div class="grid">
            <button v-for="p in group.list" :key="p.key" class="svc" :class="{ on: selected.has(p.key) }" :aria-pressed="selected.has(p.key)" @click="toggle(p)">
              <span v-if="selected.has(p.key)" class="tick"><Check /></span>
              <img v-if="p.logo && !brokenLogo.has(p.key)" :src="p.logo" :alt="''" loading="lazy" @error="logoError(p)" />
              <span v-else class="ph" :style="{ background: `hsl(${hue(p.name)} 45% 32%)` }">{{ initials(p.name) }}</span>
              <span class="nm">{{ p.name }}</span>
            </button>
          </div>
        </template>
      </template>
      <button v-if="hiddenCount > 0 && kind !== 'free'" class="ghost more" @click="showAll = true"><ChevronDown />Afficher les {{ hiddenCount }} autres services</button>
      <button v-else-if="showAll && !query" class="ghost more" @click="showAll = false"><ChevronUp />Seulement les principaux</button>
      <p v-if="query && !shownSubs.length && !shownFree.length" class="muted">Aucun service ne correspond.</p>
    </template>
    <Transition name="fade"><div v-if="toast" class="toast"><TriangleAlert v-if="toast.startsWith('⚠')" />{{ toast.replace(/^⚠ /, '') }}</div></Transition>
  </section>
</template>

<style scoped>
.via { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: var(--panel); border-radius: 10px; padding: 10px 12px; margin: 4px 0 8px; }
.via .small { font-size: 12.5px; }
.page { max-width: 1100px; padding-bottom: 40px; }
h1 { font-size: 22px; margin: 20px 0 6px; }
.intro { margin: 0 0 14px; font-size: 14px; }
.intro b { color: var(--text); }
.note { background: #1d2030; border: 1px dashed #3a3f55; border-radius: 10px; padding: 9px 12px; font-size: 13px; color: #b8bfd6; }
.tools { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 4px; }
.search { display: flex; align-items: center; gap: 6px; background: var(--panel-2); border-radius: 8px; padding: 0 10px; color: var(--muted); min-width: 240px; }
.search input { background: none; border: 0; padding: 8px 0; flex: 1; outline: none; }
.grow { flex: 1; }
.count { font-size: 13px; }
h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 20px 0 10px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; }
.svc { position: relative; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 12px 8px 10px; background: var(--panel); border: 2px solid transparent; border-radius: 14px; color: var(--text); font-size: 12.5px; text-align: center; }
.svc:hover { background: var(--panel-2); }
.svc.on { border-color: var(--accent); background: #221d10; }
.svc img, .svc .ph { width: 56px; height: 56px; border-radius: 13px; object-fit: cover; }
.svc .ph { display: grid; place-items: center; font-weight: 800; font-size: 16px; color: #fff; }
.svc .nm { line-height: 1.25; overflow-wrap: anywhere; }
.tick { position: absolute; top: 6px; right: 6px; width: 20px; height: 20px; border-radius: 50%; background: var(--accent); color: #1a1300; display: grid; place-items: center; }
.tick .lucide { width: 13px; height: 13px; margin: 0; stroke-width: 3; }
.more { margin-top: 12px; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 720px) {
  .grid { grid-template-columns: repeat(3, 1fr); }
  .search { min-width: 0; flex: 1 1 100%; }
  .save { position: fixed; left: 16px; right: 16px; bottom: calc(70px + env(safe-area-inset-bottom)); z-index: 15; padding: 12px; box-shadow: 0 6px 24px #000a; }
  .page { padding-bottom: 90px; }
}
</style>
