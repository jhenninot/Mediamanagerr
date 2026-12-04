<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, session } from '../api.js';
import { formatBytes, relDate, shortDate, duration, pad2, jellyfinAppLink } from '../util.js';
import DetailModal from './DetailModal.vue';
import { historyIcon } from '../icons.js';
import InteractiveSearch from './InteractiveSearch.vue';
import { X, TriangleAlert, Search, ListFilter, RefreshCw, Info, ExternalLink, Trash2, ChevronUp, ChevronDown, FileVideo, Eye, Play } from 'lucide-vue-next';

// focusSeason / focusEpisode : ouvre la fiche d'une série directement sur un épisode
const props = defineProps({ type: String, id: Number, focusSeason: { type: Number, default: null }, focusEpisode: { type: Number, default: null } });
const emit = defineEmits(['close', 'changed', 'deleted']);

const d = ref(null);
const error = ref('');
const tab = ref('main');
const open = ref(new Set()); // saisons dépliées
const busy = ref(new Set()); // actions en cours (clés)
const toast = ref('');
const confirmDelete = ref(false);
useBackClose(() => emit('close'));
useBackClose(() => (confirmDelete.value = false), () => confirmDelete.value);
const deleteFiles = ref(false);
const showFiche = ref(false);
const interactive = ref(null); // { seasonNumber?, episodeId?, episodeLabel? }

const isTv = computed(() => props.type === 'tv');
const target = computed(() => (isTv.value ? 'Sonarr' : 'Radarr'));
const canManage = computed(() => session.permissions.canAdd);
const isAdmin = computed(() => session.user?.isAdmin);

async function load() {
  try {
    d.value = await api.libraryItem(props.type, props.id);
    error.value = '';
    // On déplie d'office la première saison incomplète
    if (isTv.value && !open.value.size && props.focusSeason != null && d.value.seasons.some((x) => x.number === props.focusSeason)) {
      open.value = new Set([props.focusSeason]);
      if (props.focusEpisode != null) {
        await nextTick();
        document.querySelector('.ep.focus')?.scrollIntoView({ block: 'center' });
      }
    }
    if (isTv.value && !open.value.size) {
      const s = d.value.seasons.find((x) => x.number > 0 && x.monitored && x.episodeFileCount < x.episodeCount);
      if (s) open.value = new Set([s.number]);
    }
  } catch (e) {
    error.value = e.message;
  }
}

const onKey = (e) => {
  if (e.key === 'Escape' && !showFiche.value && !interactive.value) emit('close');
};
onMounted(() => {
  load();
  document.addEventListener('keydown', onKey);
  document.body.style.overflow = 'hidden';
});
onUnmounted(() => {
  document.removeEventListener('keydown', onKey);
  document.body.style.overflow = '';
});

let timer;
function flash(msg) {
  toast.value = msg;
  clearTimeout(timer);
  timer = setTimeout(() => (toast.value = ''), 3500);
}

async function act(key, action, body, message, { reload = true } = {}) {
  busy.value = new Set([...busy.value, key]);
  try {
    await api.libraryAction(props.type, props.id, action, body);
    if (message) flash(message);
    if (reload) {
      await load();
      emit('changed');
    }
  } catch (e) {
    flash(`⚠ ${e.message}`);
  } finally {
    const b = new Set(busy.value);
    b.delete(key);
    busy.value = b;
  }
}

const isBusy = (k) => busy.value.has(k);

function toggleSeason(n) {
  const s = new Set(open.value);
  s.has(n) ? s.delete(n) : s.add(n);
  open.value = s;
}

const searchAll = () =>
  act('search', 'search', {}, isTv.value ? 'Recherche des épisodes manquants lancée dans Sonarr' : 'Recherche du film lancée dans Radarr', { reload: false });
const refresh = () => act('refresh', 'refresh', {}, `Actualisation lancée dans ${target.value}`);
const setMonitored = (v) => act('monitored', 'update', { monitored: v }, v ? 'Surveillance activée' : 'Surveillance désactivée');
const setProfile = (id) => act('profile', 'update', { qualityProfileId: id }, 'Profil de qualité modifié');
const setSeason = (s, v) => act(`season-${s.number}`, 'update', { season: { number: s.number, monitored: v } }, `${s.name} ${v ? 'surveillée' : 'non surveillée'}`);
const searchSeason = (s) => act(`ss-${s.number}`, 'searchSeason', { seasonNumber: s.number }, `Recherche de la ${s.name.toLowerCase()} lancée`, { reload: false });
const setEpisode = (e, v) => act(`em-${e.id}`, 'monitorEpisodes', { episodeIds: [e.id], monitored: v });
const searchEpisode = (s, e) => act(`es-${e.id}`, 'searchEpisodes', { episodeIds: [e.id] }, `Recherche de ${s.number}×${pad2(e.number)} lancée`, { reload: false });

// Après un téléchargement manuel, la file d'attente se met à jour au bout de quelques secondes
function onGrabbed() {
  setTimeout(() => {
    load();
    emit('changed');
  }, 2500);
}

async function doDelete() {
  busy.value = new Set([...busy.value, 'delete']);
  try {
    await api.libraryAction(props.type, props.id, 'delete', { deleteFiles: deleteFiles.value });
    emit('deleted');
  } catch (e) {
    flash(`⚠ ${e.message}`);
    busy.value = new Set();
  }
}

const missingCount = computed(() => (d.value && isTv.value ? Math.max(0, d.value.episodeCount - d.value.episodeFileCount) : 0));
const statusLabel = computed(() => {
  if (!d.value) return '';
  if (isTv.value) return { continuing: 'En cours de diffusion', ended: 'Terminée', upcoming: 'À venir' }[d.value.status] || d.value.status;
  return { released: 'Sorti', inCinemas: 'Au cinéma', announced: 'Annoncé', tba: 'À venir' }[d.value.status] || d.value.status;
});
const pct = (s) => (s.episodeCount ? Math.round((100 * s.episodeFileCount) / s.episodeCount) : 0);
const seasonColor = (s) => (!s.monitored ? '#6b7080' : s.episodeFileCount >= s.episodeCount ? 'var(--ok)' : '#ff8a8a');
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="modal" role="dialog" aria-modal="true">
      <button class="icon-only close" title="Fermer (Échap)" @click="emit('close')"><X /></button>
      <div v-if="error" class="pad error"><TriangleAlert /> {{ error }}</div>
      <div v-else-if="!d" class="spinner"></div>

      <template v-else>
        <div class="hero" :style="{ backgroundImage: `url(${d.fanart})` }"></div>
        <div class="top">
          <img class="poster" :src="d.poster" :alt="d.title" @error="(e) => (e.target.style.visibility = 'hidden')" />
          <div class="info">
            <h1>{{ d.title }} <span v-if="d.year">({{ d.year }})</span></h1>
            <div class="sub">
              <template v-if="isTv">{{ d.network }} · {{ statusLabel }} · {{ d.seasons.filter((s) => s.number > 0).length }} saisons · </template>
              <template v-else>{{ d.studio }} · {{ statusLabel }} · </template>
              <b v-if="isTv">{{ d.episodeFileCount }} / {{ d.episodeCount }} épisodes</b>
              <b v-else>{{ d.hasFile ? 'Fichier présent' : 'Pas de fichier' }}</b>
              · {{ formatBytes(d.sizeOnDisk) }}
              <template v-if="isTv && d.nextAiring"> · prochain épisode {{ relDate(d.nextAiring) }}</template>
            </div>
            <div class="actions">
              <a v-if="d.jellyfinItem" class="btnlink jfplay" :href="jellyfinAppLink(d.jellyfinItem)" target="_blank" rel="noopener" title="Ouvrir dans Jellyfin"><Play />Lire dans Jellyfin</a>
              <template v-if="canManage">
                <button v-if="isTv" class="primary" :disabled="isBusy('search') || !missingCount" @click="searchAll">
                  <Search />{{ missingCount ? `Rechercher les ${missingCount} manquants` : 'Rien à rechercher' }}
                </button>
                <button v-else class="primary" :disabled="isBusy('search')" @click="searchAll"><Search />{{ d.hasFile ? 'Rechercher une meilleure version' : 'Rechercher le film' }}</button>
                <button title="Choisir soi-même la release parmi les résultats des indexeurs" @click="interactive = {}"><ListFilter />Recherche interactive</button>
                <button :disabled="isBusy('refresh')" @click="refresh"><RefreshCw />Actualiser</button>
                <button :disabled="isBusy('monitored')" @click="setMonitored(!d.monitored)">
                  <span class="dot" :class="{ on: d.monitored }"></span>{{ d.monitored ? (isTv ? 'Surveillée' : 'Surveillé') : isTv ? 'Non surveillée' : 'Non surveillé' }}
                </button>
              </template>
              <button v-if="d.tmdbId" @click="showFiche = true"><Info />Fiche</button>
              <a v-if="d.link" class="btnlink" :href="d.link" target="_blank" rel="noopener"><ExternalLink />Ouvrir dans {{ target }}</a>
              <button v-if="isAdmin" class="btn-danger" @click="confirmDelete = true"><Trash2 />Supprimer</button>
            </div>
          </div>
        </div>

        <div class="tabs">
          <button :class="{ active: tab === 'main' }" @click="tab = 'main'">{{ isTv ? 'Saisons & épisodes' : 'Fichier' }}</button>
          <button :class="{ active: tab === 'history' }" @click="tab = 'history'">Historique ({{ d.history.length }})</button>
        </div>

        <div class="body">
          <div class="main">
            <!-- Séries : saisons et épisodes -->
            <template v-if="tab === 'main' && isTv">
              <div v-for="s in d.seasons" :key="s.number" class="season">
                <div class="sh">
                  <button
                    class="toggle"
                    :class="{ on: s.monitored }"
                    :disabled="!canManage || isBusy(`season-${s.number}`)"
                    :title="s.monitored ? 'Ne plus surveiller la saison' : 'Surveiller la saison'"
                    @click="setSeason(s, !s.monitored)"
                  ></button>
                  <button class="sname" @click="toggleSeason(s.number)">{{ s.name }} <ChevronUp v-if="open.has(s.number)" class="after" /><ChevronDown v-else class="after" /></button>
                  <div class="progress"><i :style="{ width: `${pct(s)}%`, background: seasonColor(s) }"></i></div>
                  <span class="muted small nowrap">{{ s.episodeFileCount }}/{{ s.episodeCount || s.totalEpisodeCount }}<template v-if="s.sizeOnDisk"> · {{ formatBytes(s.sizeOnDisk) }}</template></span>
                  <button v-if="canManage" class="icon-only ghost small" :disabled="isBusy(`ss-${s.number}`)" title="Rechercher la saison" @click="searchSeason(s)"><Search /></button>
                  <button v-if="canManage" class="icon-only ghost small" title="Recherche interactive de la saison" @click="interactive = { seasonNumber: s.number }"><ListFilter /></button>
                </div>
                <div v-if="open.has(s.number)" class="eps">
                  <div v-for="e in s.episodes" :key="e.id" class="ep" :class="{ focus: s.number === focusSeason && e.number === focusEpisode }">
                    <button class="toggle" :class="{ on: e.monitored }" :disabled="!canManage || isBusy(`em-${e.id}`)" @click="setEpisode(e, !e.monitored)"></button>
                    <span class="muted num">{{ s.number }}×{{ pad2(e.number) }}</span>
                    <span class="etitle">{{ e.title || '—' }}</span>
                    <a v-if="e.jellyfin" class="icon-only ghost small eplay" :href="jellyfinAppLink(e.jellyfin)" target="_blank" rel="noopener" :title="`Lire ${s.number}×${pad2(e.number)} dans Jellyfin`"><Play /></a>
                    <span v-else></span>
                    <span class="state" :class="e.state.kind">{{ e.state.label }}</span>
                    <span class="muted small date">{{ e.airDate ? (Date.parse(e.airDate) > Date.now() ? `le ${shortDate(e.airDate)}` : `diffusé le ${shortDate(e.airDate)}`) : '' }}</span>
                    <button v-if="canManage" class="icon-only ghost small" :disabled="isBusy(`es-${e.id}`)" title="Rechercher l'épisode" @click="searchEpisode(s, e)"><Search /></button>
                    <button v-if="canManage" class="icon-only ghost small" title="Recherche interactive de l'épisode" @click="interactive = { episodeId: e.id, episodeLabel: `${s.number}×${pad2(e.number)} · ${e.title || ''}` }"><ListFilter /></button>
                  </div>
                  <p v-if="!s.episodes.length" class="muted small pad-s">Aucun épisode connu.</p>
                </div>
              </div>
            </template>

            <!-- Films : fichier -->
            <template v-if="tab === 'main' && !isTv">
              <div v-if="d.file" class="file">
                <div class="fname"><FileVideo /> {{ d.file.path }}</div>
                <dl>
                  <dt>Qualité</dt><dd><span class="state ok">{{ d.file.quality }}</span></dd>
                  <dt>Taille</dt><dd>{{ formatBytes(d.file.size) }}</dd>
                  <template v-if="d.file.resolution"><dt>Vidéo</dt><dd>{{ d.file.resolution }} · {{ d.file.video }}</dd></template>
                  <template v-if="d.file.audio"><dt>Audio</dt><dd>{{ d.file.audio }}</dd></template>
                  <template v-if="d.file.subtitles"><dt>Sous-titres</dt><dd>{{ d.file.subtitles }}</dd></template>
                </dl>
              </div>
              <p v-else class="muted">Aucun fichier pour l'instant.<template v-if="!d.isAvailable"> Le film n'est pas encore sorti.</template></p>
              <h3>Dates de sortie</h3>
              <dl>
                <template v-if="d.dates.inCinemas"><dt>Cinéma</dt><dd>{{ shortDate(d.dates.inCinemas) }}</dd></template>
                <template v-if="d.dates.digitalRelease"><dt>Numérique</dt><dd>{{ shortDate(d.dates.digitalRelease) }}</dd></template>
                <template v-if="d.dates.physicalRelease"><dt>DVD / Blu-ray</dt><dd>{{ shortDate(d.dates.physicalRelease) }}</dd></template>
              </dl>
            </template>

            <!-- Historique -->
            <template v-if="tab === 'history'">
              <div v-for="(h, i) in d.history" :key="i" class="hist">
                <component :is="historyIcon(h.kind)" class="hicon" />
                <div>
                  <div>{{ h.label }}<span v-if="h.quality" class="muted"> · {{ h.quality }}</span></div>
                  <small class="muted">{{ relDate(h.date) }} · {{ h.source }}</small>
                </div>
              </div>
              <p v-if="!d.history.length" class="muted">Aucun événement récent.</p>
            </template>
          </div>

          <aside class="side">
            <template v-if="d.queue.length">
              <h3>En téléchargement</h3>
              <div v-for="q in d.queue" :key="q.id" class="q">
                <div class="qh"><span>{{ q.title.split(' · ')[1] || q.title }}</span><span class="muted small">{{ Math.round(q.progress * 100) }} %<template v-if="q.timeleft"> · {{ duration(q.timeleft) }}</template></span></div>
                <div class="progress"><i :style="{ width: `${q.progress * 100}%`, background: 'var(--accent-2)' }"></i></div>
                <small v-if="q.messages.length" class="error">{{ q.messages[0] }}</small>
              </div>
            </template>

            <h3>Réglages {{ target }}</h3>
            <dl>
              <dt>Profil</dt>
              <dd>
                <select v-if="canManage" :value="d.qualityProfileId" :disabled="isBusy('profile')" @change="(e) => setProfile(e.target.value)">
                  <option v-for="p in d.profiles" :key="p.id" :value="p.id">{{ p.name }}</option>
                </select>
                <template v-else>{{ d.profiles.find((p) => p.id === d.qualityProfileId)?.name }}</template>
              </dd>
              <dt>Dossier</dt><dd class="path">{{ d.path }}</dd>
              <template v-if="isTv"><dt>Type</dt><dd>{{ { standard: 'Standard', daily: 'Quotidienne', anime: 'Anime' }[d.seriesType] || d.seriesType }}</dd></template>
              <template v-else><dt>Disponibilité</dt><dd>{{ { announced: 'Annoncé', inCinemas: 'Au cinéma', released: 'Sorti' }[d.minimumAvailability] || d.minimumAvailability }}</dd></template>
            </dl>

            <template v-if="isTv && d.jellyfin">
              <h3>Dans Jellyfin</h3>
              <p class="small">
                <template v-if="d.jellyfin.episodes"><Eye /> Vous avez vu <b>{{ d.jellyfin.episodes }}</b> épisode{{ d.jellyfin.episodes > 1 ? 's' : '' }}<template v-if="d.jellyfin.lastPlayed"> · dernier {{ relDate(d.jellyfin.lastPlayed) }}</template></template>
                <template v-else>Pas encore regardée</template>
              </p>
            </template>

            <template v-if="d.history.length">
              <h3>Dernières activités</h3>
              <div v-for="(h, i) in d.history.slice(0, 3)" :key="i" class="hist compact">
                <component :is="historyIcon(h.kind)" class="hicon" />
                <div>{{ h.label }}<small class="muted">{{ relDate(h.date) }}</small></div>
              </div>
            </template>
          </aside>
        </div>

        <!-- Confirmation de suppression -->
        <div v-if="confirmDelete" class="confirm" @click.self="confirmDelete = false">
          <div class="cbox" role="dialog" aria-modal="true">
            <h2>Supprimer « {{ d.title }} » de {{ target }} ?</h2>
            <label class="check"><input v-model="deleteFiles" type="checkbox" /> Supprimer aussi les fichiers du disque ({{ formatBytes(d.sizeOnDisk) }})</label>
            <p v-if="deleteFiles" class="error small">Les fichiers seront définitivement effacés.</p>
            <div class="cactions">
              <button @click="confirmDelete = false">Annuler</button>
              <button class="btn-danger" :disabled="isBusy('delete')" @click="doDelete">{{ isBusy('delete') ? 'Suppression…' : 'Supprimer' }}</button>
            </div>
          </div>
        </div>
      </template>
    </div>
    <DetailModal v-if="showFiche && d" :type="type" :tmdb-id="d.tmdbId" :target="target" @close="showFiche = false" />
    <InteractiveSearch
      v-if="interactive && d"
      :type="type"
      :id="id"
      :title="d.title"
      :season-number="interactive.seasonNumber ?? null"
      :episode-id="interactive.episodeId ?? null"
      :episode-label="interactive.episodeLabel || ''"
      @close="interactive = null"
      @grabbed="onGrabbed"
    />
    <Transition name="fade"><div v-if="toast" class="toast"><TriangleAlert v-if="toast.startsWith('⚠')" />{{ toast.replace(/^⚠ /, '') }}</div></Transition>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; z-index: 30; background: #000b; display: flex; justify-content: center; align-items: flex-start; padding: 32px 16px; overflow-y: auto; }
.modal { position: relative; width: 100%; max-width: 1040px; background: var(--panel); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 60px #000c; min-height: 300px; }
.pad { padding: 24px; }
.close { position: absolute; top: 14px; right: 14px; z-index: 5; width: 38px; height: 38px; border-radius: 50%; background: #000a; padding: 0; }
.hero { height: 170px; background: linear-gradient(120deg, #2d3a2a, #1d2a33 45%, #3a2a1c) center / cover no-repeat; position: relative; }
.hero::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to bottom, #1b1e2633, var(--panel)); }
.top { display: flex; gap: 20px; padding: 0 26px; margin-top: -100px; position: relative; z-index: 2; }
.poster { width: 130px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 10px; background: var(--panel-2); flex: none; box-shadow: 0 10px 30px #0009; }
.info { padding-top: 56px; min-width: 0; flex: 1; }
h1 { margin: 0; font-size: 26px; line-height: 1.2; }
h1 span { font-weight: 400; color: var(--muted); font-size: 19px; }
.sub { color: var(--muted); margin-top: 4px; font-size: 13.5px; }
.sub b { color: var(--text); }
.actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
.btnlink { display: inline-flex; align-items: center; border-radius: 8px; padding: 7px 12px; background: var(--panel-2); color: var(--text); text-decoration: none; }
.btnlink.jfplay { background: linear-gradient(135deg, #aa5cc3, #00a4dc); color: #fff; font-weight: 700; }
.eplay { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; color: var(--accent); }
.eplay:hover { background: var(--panel-2); }
.dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: #6b7080; margin-right: 6px; }
.dot.on { background: var(--ok); }
.tabs { display: flex; gap: 4px; padding: 16px 26px 0; border-bottom: 1px solid #2d313c; }
.tabs button { background: none; border-radius: 0; color: var(--muted); border-bottom: 2px solid transparent; padding: 8px 12px; }
.tabs button.active { color: var(--text); border-color: var(--accent); }
.body { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 22px; padding: 18px 26px 26px; }
.season { background: var(--panel-2); border-radius: 10px; margin-bottom: 10px; overflow: hidden; }
.sh { display: grid; grid-template-columns: 34px auto 1fr auto auto auto; gap: 8px 12px; align-items: center; padding: 9px 12px; }
.sname { background: none; padding: 0; font-weight: 700; text-align: left; white-space: nowrap; }
.eps { border-top: 1px solid #30343f; }
.ep { display: grid; grid-template-columns: 34px 46px minmax(0, 1fr) 28px auto 150px 30px 30px; gap: 10px; align-items: center; padding: 6px 12px; border-top: 1px solid #2b2f3a; font-size: 13px; }
.ep:first-child { border-top: 0; }
.ep.focus { background: rgba(245, 180, 0, 0.12); box-shadow: inset 3px 0 0 var(--accent); }
.etitle { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.num { font-variant-numeric: tabular-nums; }
.small { font-size: 12.5px; }
.nowrap { white-space: nowrap; }
.pad-s { padding: 8px 12px; margin: 0; }
button.small { padding: 4px 8px; }
.file { background: var(--panel-2); border-radius: 10px; padding: 14px; }
.fname { font-weight: 600; margin-bottom: 10px; word-break: break-all; }
dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 7px 12px; align-items: center; }
dt { color: var(--muted); }
dd { margin: 0; min-width: 0; }
.path { word-break: break-all; font-size: 12.5px; }
dd select { width: 100%; }
h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 18px 0 8px; }
.side > h3:first-child, .main > h3:first-child { margin-top: 0; }
.side { background: var(--panel-2); border-radius: 12px; padding: 14px; align-self: start; font-size: 13px; }
.side p { margin: 0; }
.hist { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px solid #30343f; }
.hist small { display: block; }
.hist.compact { padding: 5px 0; }
.hicon { width: 18px; text-align: center; flex: none; }
.q { margin-bottom: 10px; }
.qh { display: flex; justify-content: space-between; gap: 8px; margin-bottom: 4px; }
.confirm { position: absolute; inset: 0; background: #000a; display: grid; place-items: center; z-index: 10; padding: 16px; }
.cbox { background: var(--panel); border-radius: 12px; padding: 20px; max-width: 420px; width: 100%; box-shadow: 0 10px 40px #000; }
.cbox h2 { font-size: 17px; margin: 0 0 14px; }
.check { display: flex; gap: 8px; align-items: center; }
.cactions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.fade-enter-active, .fade-leave-active { transition: opacity .3s; }
.fade-enter-from, .fade-leave-to { opacity: 0; }

@media (max-width: 760px) {
  .backdrop { padding: 0; }
  .modal { border-radius: 0; min-height: 100%; }
  .top { flex-direction: column; align-items: center; text-align: center; margin-top: -80px; padding: 0 16px; }
  .poster { width: 110px; }
  .info { padding-top: 0; }
  h1 { font-size: 22px; }
  .actions { justify-content: center; }
  .tabs { padding: 12px 16px 0; }
  .body { display: block; padding: 14px 12px 24px; }
  .side { margin-top: 16px; }
  .sh { grid-template-columns: 34px auto 1fr auto; }
  .sh .progress { display: none; }
  .ep { grid-template-columns: 34px 40px minmax(0, 1fr) 28px auto 28px 28px; }
  .ep .date { display: none; }
}
</style>
