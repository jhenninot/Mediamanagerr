<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, session, streaming, loadStreaming, openPerson, openDiscover } from '../api.js';
import FavButton from './FavButton.vue';
import DetailModal from './DetailModal.vue';
import AddDialog from './AddDialog.vue';
import { tv } from '../tv.js';
import { Search, X, Star, Check, Plus, Tv, Clapperboard, User, SlidersHorizontal } from 'lucide-vue-next';
import JellyfinIcon from './JellyfinIcon.vue';

// Recherche libre de films et séries (TMDB), depuis le header
const q = ref('');
const open = ref(false); // liste de résultats visible
const mobileOpen = ref(false); // champ déplié sur téléphone
// sur téléphone, le retour replie la recherche
useBackClose(() => close(), () => mobileOpen.value);
const loading = ref(false);
const error = ref('');
const results = ref([]);
const people = ref([]);
const kind = ref('all');
const active = ref(-1);
const input = ref(null);
const root = ref(null);
// big : page « Rechercher » du mode TV (champ pleine largeur, résultats dans la page)
const props = defineProps({ big: Boolean });
// mode TV : quand la télécommande quitte la recherche, on replie la liste
function onFocusOut(e) {
  if (props.big) return;
  if (tv.on && root.value && !root.value.contains(e.relatedTarget)) open.value = false;
}
const detail = ref(null);
const adding = ref(null);
const refreshKey = ref(0);

const mine = computed(() => new Set(streaming.selected));
const target = (i) => (i.type === 'tv' ? 'Sonarr' : 'Radarr');
const shown = computed(() => (kind.value === 'all' ? results.value : kind.value === 'person' ? [] : results.value.filter((i) => i.type === kind.value)));
// personnes : 3 en tête de « Tout », toutes dans l'onglet « Personnes »
const shownPeople = computed(() => (kind.value === 'all' ? people.value.slice(0, 3) : kind.value === 'person' ? people.value : []));
// navigation au clavier : personnes puis titres
const rows = computed(() => [...shownPeople.value.map((x) => ({ person: x })), ...shown.value.map((x) => ({ title: x }))]);

let timer;
let seq = 0;
watch(q, (v) => {
  clearTimeout(timer);
  active.value = -1;
  if (v.trim().length < 2) {
    results.value = [];
    people.value = [];
    error.value = '';
    loading.value = false;
    return;
  }
  loading.value = true;
  timer = setTimeout(() => run(v), 300);
});
async function run(v) {
  const n = ++seq;
  try {
    const r = await api.search(v.trim());
    if (n !== seq) return; // une frappe plus récente a pris le relais
    results.value = r.items;
    people.value = r.people || [];
    error.value = '';
    open.value = true;
  } catch (e) {
    if (n === seq) error.value = e.message;
  } finally {
    if (n === seq) loading.value = false;
  }
}

function badge(i) {
  if (i.owned) return { kind: 'own', label: i.owned };
  const s = i.watch?.stream || [];
  const have = s.find((p) => mine.value.has(p.key));
  if (have) return { kind: 'have', label: `Sur ${have.name}`, logo: have.logo };
  if (s.length) return { kind: 'other', label: `Sur ${s[0].name}` };
  return null;
}

function openDetail(i) {
  detail.value = { type: i.type, tmdbId: i.tmdbId };
  open.value = false;
}
function showPerson(x) {
  openPerson(x.id);
  open.value = false;
  mobileOpen.value = false;
}
function advanced() {
  open.value = false;
  mobileOpen.value = false;
  openDiscover([]);
}
function onKey(e) {
  const n = rows.value.length;
  if (e.key === 'ArrowDown' && n) {
    e.preventDefault();
    open.value = true;
    active.value = (active.value + 1) % n;
  } else if (e.key === 'ArrowUp' && n) {
    e.preventDefault();
    active.value = (active.value - 1 + n) % n;
  } else if (e.key === 'Enter' && n) {
    const r = rows.value[Math.max(active.value, 0)];
    if (r.person) showPerson(r.person);
    else openDetail(r.title);
  } else if (e.key === 'Escape') {
    if (open.value) open.value = false;
    else close();
  }
}
function close() {
  open.value = false;
  mobileOpen.value = false;
  input.value?.blur();
}
function clear() {
  q.value = '';
  results.value = [];
  input.value?.focus();
}
async function showMobile() {
  mobileOpen.value = true;
  await nextTick();
  input.value?.focus();
}
function onFocus() {
  loadStreaming().catch(() => {});
  if (results.value.length) open.value = true;
}

// clic en dehors : on replie la liste ; « / » ou Ctrl+K : on place le curseur dans la recherche
function outside(e) {
  if (root.value && !root.value.contains(e.target)) {
    open.value = false;
    if (!q.value) mobileOpen.value = false;
  }
}
function shortcut(e) {
  const typing = /input|textarea|select/i.test(document.activeElement?.tagName || '');
  if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) {
    e.preventDefault();
    if (window.matchMedia('(max-width: 720px)').matches) showMobile();
    else input.value?.focus();
  }
}
onMounted(() => {
  if (props.big) nextTick(() => input.value?.focus());
  document.addEventListener('mousedown', outside);
  document.addEventListener('keydown', shortcut);
});
onUnmounted(() => {
  document.removeEventListener('mousedown', outside);
  document.removeEventListener('keydown', shortcut);
});

function onAdded() {
  const it = adding.value;
  if (it) {
    const hit = results.value.find((i) => i.type === it.type && i.tmdbId === it.tmdbId);
    if (hit) hit.owned = `Dans ${target(it)}`;
  }
  refreshKey.value++;
}
</script>

<template>
  <div ref="root" class="gs" :class="{ 'm-open': mobileOpen, big }" @focusout="onFocusOut">
    <button class="icon-only ghost m-btn" title="Rechercher un film ou une série" @click="showMobile"><Search /></button>
    <div class="field">
      <Search class="ico" />
      <input
        ref="input"
        v-model="q"
        type="search"
        placeholder="Film, série, acteur, réalisateur…"
        aria-label="Rechercher un film ou une série sur TMDB"
        autocomplete="off"
        enterkeyhint="search"
        @focus="onFocus"
        @keydown="onKey"
      />
      <span v-if="loading" class="mini-spin"></span>
      <button v-else-if="q" class="icon-only ghost clear" title="Effacer" @click="clear"><X /></button>
      <button class="ghost m-close" @click="q = ''; close()">Fermer</button>
    </div>

    <div v-if="(open || big) && q.trim().length >= 2 && !loading || (open && error)" class="drop" role="listbox">
      <div class="tabs">
        <button :class="{ active: kind === 'all' }" @click="kind = 'all'">Tout <span>{{ results.length + people.length }}</span></button>
        <button :class="{ active: kind === 'tv' }" @click="kind = 'tv'"><Tv />Séries <span>{{ results.filter((i) => i.type === 'tv').length }}</span></button>
        <button :class="{ active: kind === 'movie' }" @click="kind = 'movie'"><Clapperboard />Films <span>{{ results.filter((i) => i.type === 'movie').length }}</span></button>
        <button :class="{ active: kind === 'person' }" @click="kind = 'person'"><User />Personnes <span>{{ people.length }}</span></button>
      </div>
      <p v-if="error" class="msg error">{{ error }}</p>
      <p v-else-if="!rows.length" class="msg muted">Aucun résultat pour « {{ q.trim() }} ».</p>
      <ul v-else>
        <li v-if="shownPeople.length && kind === 'all'" class="sec">Personnes</li>
        <li v-for="(x, n) in shownPeople" :key="`p-${x.id}`" :class="{ active: n === active }" role="option" @mouseenter="active = n">
          <div class="row" tabindex="0" @click="showPerson(x)">
            <img v-if="x.photo" :src="x.photo" alt="" loading="lazy" class="face" @error="x.photo = null" />
            <div v-else class="face none">{{ x.name.split(' ').map((w) => w[0]).slice(0, 2).join('') }}</div>
            <div class="meta">
              <b>{{ x.name }} <span v-if="x.dept" class="role">{{ x.dept }}</span></b>
              <span v-if="x.knownFor.length" class="muted small">{{ x.knownFor.join(', ') }}</span>
            </div>
          </div>
          <span v-if="x.owned" class="pill own"><Check />{{ x.owned }} dans ma biblio</span>
        </li>
        <li v-if="shownPeople.length && shown.length && kind === 'all'" class="sec">Films et séries</li>
        <li v-for="(i, n) in shown" :key="`${i.type}-${i.tmdbId}`" :class="{ active: n + shownPeople.length === active }" role="option" @mouseenter="active = n + shownPeople.length">
          <div class="row" tabindex="0" @click="openDetail(i)">
            <img v-if="i.poster" :src="i.poster.replace('/w342/', '/w154/')" alt="" loading="lazy" class="thumb" @error="i.poster = null" />
            <div v-else class="thumb"></div>
            <div class="meta">
              <b>{{ i.title }}</b>
              <span class="muted small">{{ i.type === 'tv' ? 'Série' : 'Film' }}<template v-if="i.year"> · {{ i.year }}</template><template v-if="i.rating"> · <Star class="fill star" /> {{ i.rating }}</template><template v-if="i.originalTitle && i.originalTitle !== i.title"> · {{ i.originalTitle }}</template></span>
              <span v-if="badge(i)" class="pill" :class="badge(i).kind"><JellyfinIcon v-if="badge(i).label === 'Dans Jellyfin'" /><Check v-else-if="badge(i).kind === 'own'" /><img v-else-if="badge(i).logo" :src="badge(i).logo" alt="" />{{ badge(i).label }}</span>
            </div>
          </div>
          <div class="acts">
            <FavButton class="ghost" :type="i.type" :tmdb-id="i.tmdbId" />
            <button v-if="session.permissions.canAdd && !i.owned" class="primary add" :title="`Ajouter à ${target(i)}`" @click="adding = i"><Plus /><span class="lbl">{{ target(i) }}</span></button>
          </div>
        </li>
      </ul>
      <p class="foot muted"><span>Résultats TMDB · Entrée pour ouvrir</span><button class="ghost adv" @click="advanced"><SlidersHorizontal />Recherche avancée</button></p>
    </div>

    <!-- hors du header : son flou d'arrière-plan enfermerait les fenêtres dans sa hauteur -->
    <Teleport to="body">
      <DetailModal v-if="detail" :type="detail.type" :tmdb-id="detail.tmdbId" :target="detail.type === 'tv' ? 'Sonarr' : 'Radarr'" :refresh-key="refreshKey" @close="detail = null" @add="(it) => (adding = { ...it, type: detail.type })" @dismiss="(it) => api.dismiss(detail.type, it.tmdbId).catch(() => {})" />
      <AddDialog v-if="adding" :type="adding.type" :item="adding" :target="target(adding)" @close="adding = null" @added="onAdded" />
    </Teleport>
  </div>
</template>

<style scoped>
.gs { position: relative; flex: 1; max-width: 300px; min-width: 180px; }
.field { position: relative; display: flex; align-items: center; }
.field input { width: 100%; padding: 8px 34px 8px 34px; border-radius: 99px; background: var(--panel-2); border-color: #333949; }
.field input:focus { outline: none; border-color: var(--accent); }
.field input::-webkit-search-cancel-button { display: none; }
.ico { position: absolute; left: 11px; color: var(--muted); pointer-events: none; width: 16px; height: 16px; }
.clear { position: absolute; right: 4px; padding: 4px 6px; }
.clear .lucide { margin: 0; }
.mini-spin { position: absolute; right: 12px; width: 14px; height: 14px; border: 2px solid #333949; border-top-color: var(--accent); border-radius: 50%; animation: spin 1s linear infinite; }
.m-btn, .m-close { display: none; }

.drop { position: absolute; top: calc(100% + 8px); right: 0; width: min(560px, 92vw); z-index: 46; background: var(--panel-2); border: 1px solid #333949; border-radius: 14px; box-shadow: 0 16px 40px #000c; overflow: hidden; }
.tabs { display: flex; gap: 4px; padding: 8px 8px 6px; border-bottom: 1px solid #333949; }
.tabs button { background: transparent; color: var(--muted); padding: 4px 10px; font-size: 13px; display: inline-flex; align-items: center; }
.tabs button.active { background: var(--bg); color: var(--text); }
.tabs span { margin-left: 5px; opacity: .6; font-variant-numeric: tabular-nums; }
ul { list-style: none; margin: 0; padding: 4px; max-height: min(64vh, 560px); overflow-y: auto; }
li { display: flex; align-items: center; gap: 8px; padding: 6px; border-radius: 10px; }
li.active { background: #33384a; }
.row { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; cursor: pointer; }
.thumb { width: 40px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 5px; background: var(--panel); flex: none; }
.meta { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.meta b { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.small { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.star { width: 11px; height: 11px; color: var(--accent); }
.pill { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 700; padding: 1px 8px; border-radius: 99px; background: var(--panel); color: #c9cdd8; }
.pill img { width: 14px; height: 14px; border-radius: 3px; }
.pill .lucide { width: 12px; height: 12px; margin: 0; }
.pill.own { background: #123d2b; color: var(--ok); }
.pill.have { background: #000; color: #fff; }
.acts { display: flex; align-items: center; gap: 2px; flex: none; }
.add { padding: 5px 9px; font-size: 12.5px; white-space: nowrap; }
.msg { padding: 14px 16px; margin: 0; }
.foot { margin: 0; padding: 4px 6px 4px 12px; font-size: 11.5px; border-top: 1px solid #333949; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.adv { font-size: 12.5px; padding: 4px 8px; color: var(--accent); }
.sec { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; padding: 8px 8px 2px; }
.face { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; background: var(--panel); flex: none; }
.face.none { display: grid; place-items: center; font-size: 13px; font-weight: 700; color: var(--muted); }
.role { font-size: 11px; font-weight: 700; padding: 1px 7px; border-radius: 99px; background: #2d2547; color: #b9a6ff; margin-left: 4px; vertical-align: 1px; }

/* page « Rechercher » du mode TV */
.gs.big { max-width: none; width: 100%; }
.gs.big .field input { font-size: 18px; padding: 14px 44px; }
.gs.big .ico { left: 16px; width: 20px; height: 20px; }
.gs.big .drop { position: static; width: auto; margin-top: 14px; }
.gs.big ul { max-height: none; }
.gs.big .thumb { width: 54px; }
.gs.big .meta b { font-size: 16px; }

@media (max-width: 720px) {
  .gs { flex: none; min-width: 0; max-width: none; margin-left: auto; }
  .m-btn { display: inline-flex; }
  .m-btn .lucide { margin: 0; width: 20px; height: 20px; }
  .field { display: none; }
  .gs.m-open { position: fixed; inset: 0 0 auto 0; z-index: 46; background: var(--bg); padding: 10px 12px; border-bottom: 1px solid #222632; }
  .gs.m-open .m-btn { display: none; }
  .gs.m-open .field { display: flex; gap: 6px; }
  .gs.m-open .m-close { display: inline-flex; flex: none; color: var(--text); }
  .gs.m-open .clear, .gs.m-open .mini-spin { right: 78px; }
  .drop { position: fixed; top: 58px; left: 0; right: 0; width: auto; border-radius: 0 0 14px 14px; border-left: 0; border-right: 0; }
  ul { max-height: calc(100vh - 160px); }
  .foot span { display: none; }
  .foot { justify-content: flex-end; }
  .add .lbl { display: none; }
  .add .lucide { margin: 0; }
}
</style>
