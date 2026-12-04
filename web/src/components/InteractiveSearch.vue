<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useBackClose } from '../backClose.js';
import { api } from '../api.js';
import { formatBytes, pad2 } from '../util.js';
import { X, RefreshCw, TriangleAlert, ArrowUp, ArrowDown, ChevronUp, ChevronDown, Check, Download } from 'lucide-vue-next';

/**
 * Recherche interactive Sonarr / Radarr : liste les releases des indexeurs et en télécharge une.
 * Séries : seasonNumber ou episodeId ; sans l'un ni l'autre, on propose de choisir la saison.
 */
const props = defineProps({
  type: String,
  id: Number,
  title: String,
  seasonNumber: { type: Number, default: null },
  episodeId: { type: Number, default: null },
  episodeLabel: { type: String, default: '' },
});
const emit = defineEmits(['close', 'grabbed']);
useBackClose(() => emit('close'));

const isTv = computed(() => props.type === 'tv');
const target = computed(() => (isTv.value ? 'Sonarr' : 'Radarr'));

const seasons = ref([]);
const season = ref(props.seasonNumber);
const data = ref(null);
const loading = ref(false);
const error = ref('');
const sort = ref('arr');
const hideRejected = ref(false);
const openRejections = ref(new Set());
const grabbing = ref(null);
const grabbed = ref(new Set());
const toast = ref('');
const elapsed = ref(0);
let tick;

const scopeLabel = computed(() => {
  if (!isTv.value) return '';
  if (props.episodeId) return props.episodeLabel || 'Épisode';
  const s = seasons.value.find((x) => x.number === season.value);
  return s?.name || (season.value != null ? `Saison ${season.value}` : '');
});

async function search() {
  if (isTv.value && !props.episodeId && season.value == null) return;
  loading.value = true;
  error.value = '';
  data.value = null;
  elapsed.value = 0;
  clearInterval(tick);
  tick = setInterval(() => elapsed.value++, 1000);
  try {
    data.value = await api.releases(props.type, props.id, { season: season.value, episodeId: props.episodeId });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
    clearInterval(tick);
  }
}

onMounted(async () => {
  document.addEventListener('keydown', onKey, true);
  if (isTv.value && !props.episodeId && season.value == null) {
    // Choix de la saison : on part de la première saison surveillée incomplète
    try {
      const item = await api.libraryItem('tv', props.id);
      seasons.value = item.seasons.filter((s) => s.number > 0 || item.seasons.length === 1);
      const pick =
        seasons.value.find((s) => s.monitored && s.episodeFileCount < s.episodeCount) || seasons.value[seasons.value.length - 1];
      season.value = pick?.number ?? null;
    } catch (e) {
      error.value = e.message;
      return;
    }
  }
  search();
});
onUnmounted(() => {
  document.removeEventListener('keydown', onKey, true);
  clearInterval(tick);
});
function onKey(e) {
  if (e.key === 'Escape') {
    e.stopImmediatePropagation();
    emit('close');
  }
}

const items = computed(() => {
  let list = data.value?.items || [];
  if (hideRejected.value) list = list.filter((r) => r.approved);
  const sorters = {
    arr: (a, b) => b.approved - a.approved || a.rank - b.rank,
    seeders: (a, b) => (b.seeders ?? -1) - (a.seeders ?? -1),
    size: (a, b) => b.size - a.size,
    age: (a, b) => (a.ageHours ?? 1e9) - (b.ageHours ?? 1e9),
    score: (a, b) => b.customFormatScore - a.customFormatScore || a.rank - b.rank,
  };
  return [...list].sort(sorters[sort.value]);
});

function age(r) {
  const h = r.ageHours ?? (r.age != null ? r.age * 24 : null);
  if (h == null) return '';
  if (h < 1) return "< 1 h";
  if (h < 48) return `${Math.round(h)} h`;
  const d = Math.round(h / 24);
  if (d < 60) return `${d} j`;
  if (d < 730) return `${Math.round(d / 30)} mois`;
  return `${Math.round(d / 365)} ans`;
}
const langs = { French: 'FR', English: 'EN', Spanish: 'ES', German: 'DE', Italian: 'IT', Japanese: 'JA', Multi: 'MULTi' };
const langLabel = (r) => r.languages.map((l) => langs[l] || l).join(' / ');
const episodesLabel = (r) => {
  if (!isTv.value) return '';
  if (r.fullSeason) return 'Saison complète';
  if (r.episodes.length) return r.episodes.map((n) => `É${pad2(n)}`).join(', ');
  return '';
};

function toggleRejections(guid) {
  const s = new Set(openRejections.value);
  s.has(guid) ? s.delete(guid) : s.add(guid);
  openRejections.value = s;
}

let toastTimer;
function flash(m) {
  toast.value = m;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ''), 4000);
}

async function grab(r) {
  grabbing.value = r.guid;
  try {
    await api.grab(props.type, props.id, r);
    grabbed.value = new Set([...grabbed.value, r.guid]);
    flash(`Envoyé au client de téléchargement : ${r.title}`);
    emit('grabbed', r);
  } catch (e) {
    flash(`⚠ ${e.message}`);
  } finally {
    grabbing.value = null;
  }
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="box" role="dialog" aria-modal="true">
      <div class="head">
        <div class="ht">
          <h2>Recherche interactive</h2>
          <div class="muted small">{{ title }}<template v-if="scopeLabel"> · {{ scopeLabel }}</template> · {{ target }}</div>
        </div>
        <button class="icon-only close" title="Fermer (Échap)" @click="emit('close')"><X /></button>
      </div>

      <div class="tools">
        <select v-if="seasons.length" v-model.number="season" :disabled="loading" @change="search">
          <option v-for="s in seasons" :key="s.number" :value="s.number">{{ s.name }} ({{ s.episodeFileCount }}/{{ s.episodeCount }})</option>
        </select>
        <select v-model="sort">
          <option value="arr">Tri {{ target }} (préférences)</option>
          <option value="seeders">Seeders</option>
          <option value="size">Taille</option>
          <option value="age">Plus récentes</option>
          <option value="score">Score formats</option>
        </select>
        <label class="check"><input v-model="hideRejected" type="checkbox" /> Masquer les rejetées</label>
        <span class="grow"></span>
        <span v-if="data" class="muted small">{{ data.total }} résultat{{ data.total > 1 ? 's' : '' }} · {{ data.approved }} acceptée{{ data.approved > 1 ? 's' : '' }}</span>
        <button class="icon-only" :disabled="loading" title="Relancer la recherche" @click="search"><RefreshCw /></button>
      </div>

      <div class="list">
        <div v-if="loading" class="wait">
          <div class="spinner"></div>
          <p class="muted">Interrogation des indexeurs par {{ target }}… {{ elapsed }} s</p>
          <p class="muted small">Cela peut prendre jusqu'à une minute.</p>
        </div>
        <div v-else-if="error" class="wait">
          <p class="error"><TriangleAlert /> {{ error }}</p>
          <button @click="search">Réessayer</button>
        </div>
        <p v-else-if="data && !items.length" class="muted wait">
          {{ data.total ? 'Toutes les releases ont été rejetées : décochez « Masquer les rejetées » pour les voir.' : 'Aucune release trouvée sur les indexeurs.' }}
        </p>

        <div v-for="r in items" :key="r.guid" class="rel" :class="{ rejected: !r.approved }">
          <div class="rt">
            <div class="rtitle">
              <a v-if="r.infoUrl" :href="r.infoUrl" target="_blank" rel="noopener noreferrer" :title="r.title">{{ r.title }}</a>
              <span v-else :title="r.title">{{ r.title }}</span>
            </div>
            <div class="meta">
              <span class="state" :class="r.approved ? 'ok' : 'off'">{{ r.quality || '?' }}</span>
              <span>{{ formatBytes(r.size) }}</span>
              <span v-if="langLabel(r)">{{ langLabel(r) }}</span>
              <span v-if="episodesLabel(r)">{{ episodesLabel(r) }}</span>
              <span v-if="r.protocol === 'torrent' && r.seeders != null" :class="{ red: !r.seeders }"><ArrowUp class="sm" />{{ r.seeders }} <ArrowDown class="sm" />{{ r.leechers ?? 0 }}</span>
              <span v-else-if="r.protocol === 'usenet'">Usenet</span>
              <span>{{ age(r) }}</span>
              <span class="muted">{{ r.indexer }}</span>
              <span v-if="r.customFormats.length" class="cf" :title="r.customFormats.join(', ')">{{ r.customFormatScore > 0 ? '+' : '' }}{{ r.customFormatScore }} · {{ r.customFormats.join(', ') }}</span>
            </div>
            <button v-if="r.rejections.length" class="rej" @click="toggleRejections(r.guid)">
              <TriangleAlert /> {{ r.rejections.length }} rejet{{ r.rejections.length > 1 ? 's' : '' }} <ChevronUp v-if="openRejections.has(r.guid)" class="after" /><ChevronDown v-else class="after" />
            </button>
            <ul v-if="openRejections.has(r.guid)" class="rejlist">
              <li v-for="x in r.rejections" :key="x">{{ x }}</li>
            </ul>
          </div>
          <button
            class="dl"
            :class="{ primary: r.approved && !grabbed.has(r.guid) }"
            :disabled="!r.downloadAllowed || grabbing === r.guid || grabbed.has(r.guid)"
            :title="r.approved ? 'Télécharger cette release' : 'Télécharger malgré les rejets'"
            @click="grab(r)"
          >
            <template v-if="grabbed.has(r.guid)"><Check />Envoyé</template>
            <template v-else-if="grabbing === r.guid">…</template>
            <template v-else><Download />{{ r.approved ? 'Télécharger' : 'Forcer' }}</template>
          </button>
        </div>
      </div>
      <Transition name="fade"><div v-if="toast" class="toast"><TriangleAlert v-if="toast.startsWith('⚠')" />{{ toast.replace(/^⚠ /, '') }}</div></Transition>
    </div>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 50; background: #000c; display: flex; justify-content: center; align-items: flex-start; padding: 32px 16px; overflow-y: auto; }
.box { background: var(--bg, #14161c); border: 1px solid #2d313c; border-radius: 16px; width: 100%; max-width: 980px; display: flex; flex-direction: column; max-height: calc(100vh - 64px); }
.head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 18px 10px; }
.ht { flex: 1; min-width: 0; }
h2 { font-size: 18px; margin: 0 0 2px; }
.close { width: 36px; height: 36px; border-radius: 50%; padding: 0; flex: none; }
.tools { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 0 18px 12px; border-bottom: 1px solid #2d313c; }
.check { display: flex; align-items: center; gap: 6px; font-size: 13px; }
.grow { flex: 1; }
.small { font-size: 12.5px; }
.list { overflow-y: auto; padding: 10px 12px 14px; display: flex; flex-direction: column; gap: 6px; }
.wait { text-align: center; padding: 40px 10px; }
.wait p { margin: 6px 0; }
.rel { display: flex; gap: 12px; align-items: center; background: var(--panel); border-radius: 10px; padding: 9px 12px; }
.rel.rejected { opacity: .72; }
.rt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.rtitle { font-size: 13.5px; font-weight: 600; overflow-wrap: anywhere; }
.rtitle a { color: inherit; text-decoration: none; }
.rtitle a:hover { color: var(--accent); }
.meta { display: flex; gap: 4px 12px; flex-wrap: wrap; align-items: center; font-size: 12.5px; color: var(--text); }
.red { color: #ff8a8a; }
.meta .sm { width: 13px; height: 13px; margin-right: 1px; }
.cf { color: #9db8ff; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rej { align-self: flex-start; background: none; border: 0; padding: 0; color: #ffb36b; font-size: 12.5px; cursor: pointer; }
.rejlist { margin: 0; padding-left: 18px; font-size: 12.5px; color: #ffb36b; }
.dl { flex: none; font-size: 13px; padding: 7px 12px; white-space: nowrap; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }
@media (max-width: 640px) {
  .backdrop { padding: 0; }
  .box { border-radius: 0; max-height: none; min-height: 100vh; border: 0; }
  .rel { flex-direction: column; align-items: stretch; }
  .dl { align-self: flex-end; }
}
</style>
