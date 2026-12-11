<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { onMyServices } from '../util.js';
import { useBackClose } from '../backClose.js';
import { api, session, streaming, saveStreaming } from '../api.js';
import RowsPanel from './RowsPanel.vue';
import PosterTile from './PosterTile.vue';
import TvHero from './TvHero.vue';
import FavButton from './FavButton.vue';
import { ChevronLeft, ChevronRight, Compass, TriangleAlert, X, Star, Plus, Info, Check, SlidersHorizontal, Ellipsis, EyeOff, ArrowUp, ArrowDown, Flame } from 'lucide-vue-next';

// Écran « Populaires en France » : rangées défilantes, Explorer et liste « Tout voir »
const props = defineProps({
  type: { type: String, required: true },
  target: String,
  mine: { type: Set, default: () => new Set() },
  filter: { type: String, default: 'all' }, // filtre « Mes services » partagé avec « Pour vous »
  tv: Boolean, // mode TV : bannière du titre sélectionné, réglages repliés dans « Options »
});
const emit = defineEmits(['open', 'add']);

const home = ref(null);
const loading = ref(false);
const error = ref('');
const hideOwned = ref(readPref());
const explored = ref(null); // rangée d'Explorer affichée
const exploring = ref('');
const full = ref(null); // liste « Tout voir » : { key, title, subtitle, rank, page, totalPages, items }
useBackClose(() => closeAll(), () => full.value);
const fullLoading = ref(false);
const badThumb = reactive(new Set());
// « Tout voir » : Populaires (ordre TMDB) ou Mieux notés (TMDB trie par note) ; dernier choix retenu
const fullSort = ref(readSort());
function readSort() {
  try {
    return localStorage.getItem('mm-all-sort') === 'rating' ? 'rating' : 'popularity';
  } catch {
    return 'popularity';
  }
}
watch(fullSort, (v) => {
  try {
    localStorage.setItem('mm-all-sort', v);
  } catch {}
});

function readPref() {
  try {
    return localStorage.getItem('mm-hide-owned') !== '0';
  } catch {
    return true;
  }
}
watch(hideOwned, (v) => {
  try {
    localStorage.setItem('mm-hide-owned', v ? '1' : '0');
  } catch {}
});

async function load() {
  loading.value = true;
  error.value = '';
  try {
    home.value = await api.popular(props.type);
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}
onMounted(load);
// Abonnements ou rangées choisies modifiés (la page reste en mémoire) : on recharge les rangées « Populaire sur… »
watch(
  () => [...props.mine].sort().join('|') + '#' + JSON.stringify(streaming.rows),
  (now, before) => {
    if (home.value && now !== before) load();
  },
);

const onMine = (i) => onMyServices(i, props.mine);
/** Garde le rang d'origine, puis applique « Masquer ce que j'ai déjà » et le filtre « Mes services » */
function visible(row, limit, keepOrder = false) {
  let list = row.items.map((item, n) => ({ item, rank: row.rank ? (row.page - 1) * 20 + n + 1 : null }));
  if (row.rank && limit) list = list.slice(0, 10);
  // par note décroissante, sauf le Top 10 (son propre classement) et « Prochainement » (pas encore noté) ;
  // « Tout voir » garde l'ordre de TMDB pour que « Afficher plus » ajoute en bas sans tout réordonner
  if (!keepOrder && !row.rank && row.key !== 'upcoming') list = [...list].sort((a, b) => (b.item.rating || 0) - (a.item.rating || 0));
  if (hideOwned.value) list = list.filter(({ item }) => !item.owned);
  if (props.filter === 'off') list = list.filter(({ item }) => !onMine(item));
  else if (props.filter === 'on') list = list.filter(({ item }) => onMine(item));
  return list;
}
const hiddenCount = (row) => (row.rank ? Math.min(row.items.length, 10) : row.items.length) - visible(row, true).length;

const scrollers = reactive({});
function scroll(key, dir) {
  const el = scrollers[key];
  if (el) el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
}

async function explore(key) {
  if (exploring.value) return;
  if (explored.value?.key === key) {
    explored.value = null;
    return;
  }
  exploring.value = key;
  try {
    explored.value = await api.popularRow(props.type, key, 1);
  } catch (e) {
    error.value = e.message;
  } finally {
    exploring.value = '';
  }
}

function openAll(row) {
  full.value = { ...row, items: [...row.items], sort: 'popularity' };
  document.body.style.overflow = 'hidden';
  if (row.sortable && fullSort.value === 'rating') setSort('rating');
}
async function setSort(sort) {
  const f = full.value;
  if (!f || !f.sortable) return;
  fullSort.value = sort;
  if (f.sort === sort && f.items.length) return;
  fullLoading.value = true;
  f.items = [];
  f.sort = sort;
  try {
    const r = await api.popularRow(props.type, f.key, 1, sort === 'rating' ? 'rating' : '');
    if (full.value !== f || f.sort !== sort) return;
    Object.assign(f, { subtitle: r.subtitle, page: r.page, totalPages: r.totalPages, items: r.items });
  } catch (e) {
    error.value = e.message;
  } finally {
    fullLoading.value = false;
  }
}
function closeAll() {
  full.value = null;
  document.body.style.overflow = '';
}
async function more() {
  const f = full.value;
  if (!f || fullLoading.value || f.page >= f.totalPages) return;
  fullLoading.value = true;
  try {
    const next = await api.popularRow(props.type, f.key, f.page + 1, f.sort === 'rating' ? 'rating' : '');
    if (full.value !== f) return;
    const seen = new Set(f.items.map((i) => i.tmdbId));
    f.items.push(...next.items.filter((i) => !seen.has(i.tmdbId)));
    f.page = next.page;
    f.totalPages = next.totalPages;
  } catch (e) {
    error.value = e.message;
  } finally {
    fullLoading.value = false;
  }
}
const fullList = computed(() => (full.value ? visible({ ...full.value, page: 1 }, false, true) : []));

/** Badge de disponibilité, plus compact que celui des cartes « Pour vous » */
function avail(item, rowKey = '') {
  if (item.owned) return { kind: 'own', label: item.owned };
  const s = item.watch?.stream || [];
  // dans « Populaire sur X », on montre X en priorité
  const prefer = rowKey.startsWith('p-') ? rowKey.slice(2) : '';
  const have = s.find((p) => p.key === prefer && props.mine.has(p.key)) || s.find((p) => props.mine.has(p.key));
  if (!have && prefer) {
    const own = s.find((p) => p.key === prefer);
    if (own) return { kind: 'other', label: `Sur ${own.name}`, logo: own.logo };
  }
  if (have) return { kind: 'have', label: `${have.free ? 'Gratuit sur' : 'Sur'} ${have.name}`, logo: have.logo };
  if (s.length) return { kind: 'other', label: `Sur ${s[0].name}` };
  if (item.watch?.rent) return { kind: 'other', label: 'Location / achat' };
  return null;
}
const year = (i) => i.year || (i.date ? i.date.slice(0, 4) : '');
const soon = (i) => i.date && i.date > new Date().toISOString().slice(0, 10);
const frDate = (d) => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
/** Après un ajout : le titre passe « Dans Sonarr / Radarr » partout où il apparaît */
function markOwned(tmdbId, label) {
  const rows = [...(home.value?.rows || []), explored.value, full.value].filter(Boolean);
  for (const r of rows) for (const i of r.items) if (i.tmdbId === tmdbId) i.owned = label;
}

// ─── Rangées « Populaire sur… » choisies par l'utilisateur ───
const customizing = ref(false);

// ─── Mode TV ───
const heroPick = ref(null); // { item, row }
const hero = computed(() => {
  if (heroPick.value) return heroPick.value;
  const row = home.value?.rows?.find((r) => visible(r, true).length);
  return row ? { item: visible(row, true)[0].item, row, rank: visible(row, true)[0].rank } : null;
});
const heroKick = computed(() => {
  const h = hero.value;
  if (!h) return '';
  return h.rank ? `${h.row.title} · n° ${h.rank}` : h.row.title;
});
const optsOpen = ref(false);
useBackClose(() => (optsOpen.value = false), () => optsOpen.value);
const menuFor = ref(''); // rangée dont le menu ⋯ est ouvert
const provKey = (row) => (row.key.startsWith('p-') ? row.key.slice(2) : '');
function toggleMenu(row) {
  menuFor.value = menuFor.value === row.key ? '' : row.key;
}
async function rowAction(row, action) {
  menuFor.value = '';
  const keys = [...(home.value?.providers || [])];
  const n = keys.indexOf(provKey(row));
  if (n < 0) return;
  if (action === 'hide') keys.splice(n, 1);
  else {
    const to = n + (action === 'up' ? -1 : 1);
    if (to < 0 || to >= keys.length) return;
    [keys[n], keys[to]] = [keys[to], keys[n]];
  }
  try {
    await saveStreaming({ rows: keys }); // la mise à jour de streaming.rows recharge les rangées
  } catch (e) {
    error.value = e.message;
  }
}
const provIndex = (row) => (home.value?.providers || []).indexOf(provKey(row));
const closeMenu = (e) => {
  if (!e.target.closest?.('.rowmenu')) menuFor.value = '';
};
onMounted(() => window.addEventListener('click', closeMenu));
onBeforeUnmount(() => window.removeEventListener('click', closeMenu));

defineExpose({ reload: load, markOwned });
</script>

<template>
  <div class="popular" :class="{ tvp: tv }">
    <TvHero v-if="tv" :item="hero?.item" :type="type" :kick="heroKick" :mine="mine" :dim="loading">
      <slot name="corner" />
      <button class="opts-btn" @click="optsOpen = true"><SlidersHorizontal />Options</button>
    </TvHero>
    <div v-if="tv && optsOpen" class="backdrop" @click.self="optsOpen = false">
      <div class="opts" role="dialog" aria-modal="true" aria-label="Options">
        <h2>Options</h2>
        <slot name="options" />
        <label class="hide-owned">
          <button class="toggle" :class="{ on: hideOwned }" role="switch" :aria-checked="hideOwned" @click="hideOwned = !hideOwned"></button>
          <span>Masquer ce que j'ai déjà <span class="muted">(vu, dans Jellyfin ou dans {{ target }})</span></span>
        </label>
        <div class="opts-acts">
          <button v-if="home" @click="(optsOpen = false), (customizing = true)"><SlidersHorizontal />Personnaliser les rangées</button>
          <button class="primary" data-tv-focus @click="optsOpen = false">Fermer</button>
        </div>
      </div>
    </div>
    <div v-if="!tv" class="topbar">
      <label class="hide-owned">
        <button class="toggle" :class="{ on: hideOwned }" role="switch" :aria-checked="hideOwned" @click="hideOwned = !hideOwned"></button>
        <span>Masquer ce que j'ai déjà <span class="muted">(vu, dans Jellyfin ou dans {{ target }})</span></span>
      </label>
      <button v-if="home" class="custom" @click="customizing = true"><SlidersHorizontal /><span>Personnaliser les rangées</span></button>
    </div>

    <div v-if="loading && !home" class="spinner"></div>
    <p v-else-if="error && !home" class="error"><TriangleAlert /> {{ error }}</p>

    <template v-if="home">
      <section v-for="row in home.rows" :key="row.key" class="row">
        <header>
          <div>
            <h2>{{ row.title }}</h2>
            <span class="muted sub">{{ row.subtitle }}<template v-if="hiddenCount(row)"> · {{ hiddenCount(row) }} masqué{{ hiddenCount(row) > 1 ? 's' : '' }}</template></span>
          </div>
          <div class="nav">
            <button class="icon-only ghost arrow" title="Précédent" @click="scroll(row.key, -1)"><ChevronLeft /></button>
            <button class="icon-only ghost arrow" title="Suivant" @click="scroll(row.key, 1)"><ChevronRight /></button>
            <a href="#" class="all" @click.prevent="openAll(row)">Tout voir</a>
            <div v-if="provIndex(row) >= 0" class="rowmenu">
              <button class="icon-only ghost" title="Options de la rangée" :aria-expanded="menuFor === row.key" @click="toggleMenu(row)"><Ellipsis /></button>
              <div v-if="menuFor === row.key" class="menu" role="menu">
                <button role="menuitem" @click="rowAction(row, 'hide')"><EyeOff />Masquer cette rangée</button>
                <button role="menuitem" :disabled="provIndex(row) === 0" @click="rowAction(row, 'up')"><ArrowUp />Monter</button>
                <button role="menuitem" :disabled="provIndex(row) === home.providers.length - 1" @click="rowAction(row, 'down')"><ArrowDown />Descendre</button>
                <button role="menuitem" @click="(menuFor = ''), (customizing = true)"><SlidersHorizontal />Personnaliser…</button>
              </div>
            </div>
          </div>
        </header>
        <div :ref="(el) => (scrollers[row.key] = el)" class="strip" :class="{ ranked: row.rank }">
          <PosterTile
            v-for="{ item, rank } in visible(row, true)"
            :key="item.tmdbId"
            :item="item"
            :rank="rank"
            :badge="avail(item, row.key)"
            :soon="soon(item)"
            data-tv-align="start"
            @focusin="heroPick = { item, row, rank }"
            @open="emit('open', item)"
            @add="emit('add', item)"
          />
          <p v-if="!visible(row, true).length" class="muted empty">Tout est masqué par vos filtres.</p>
        </div>
      </section>

      <section class="explore">
        <h2><Compass />Explorer</h2>
        <div class="chips">
          <button v-for="c in home.explore" :key="c.key" class="chipbtn" :class="{ active: explored?.key === c.key }" :disabled="exploring === c.key" @click="explore(c.key)">{{ c.title }}</button>
        </div>
        <div v-if="exploring" class="spinner small"></div>
        <section v-else-if="explored" class="row">
          <header>
            <div>
              <h2>{{ explored.title }}</h2>
              <span class="muted sub">{{ explored.subtitle }}</span>
            </div>
            <div class="nav">
              <button class="icon-only ghost arrow" title="Précédent" @click="scroll('explored', -1)"><ChevronLeft /></button>
              <button class="icon-only ghost arrow" title="Suivant" @click="scroll('explored', 1)"><ChevronRight /></button>
              <a href="#" class="all" @click.prevent="openAll(explored)">Tout voir</a>
            </div>
          </header>
          <div :ref="(el) => (scrollers.explored = el)" class="strip">
            <PosterTile v-for="{ item } in visible(explored, true)" :key="item.tmdbId" :item="item" :badge="avail(item, explored.key)" :soon="soon(item)" data-tv-align="start" @focusin="heroPick = { item, row: explored }" @open="emit('open', item)" @add="emit('add', item)" />
            <p v-if="!visible(explored, true).length" class="muted empty">Tout est masqué par vos filtres.</p>
          </div>
        </section>
      </section>
    </template>

    <RowsPanel v-if="customizing" :providers="home?.providers || []" @close="customizing = false" />

    <!-- Liste complète, classée -->
    <div v-if="full" class="backdrop" @click.self="closeAll">
      <div class="sheet" role="dialog" aria-modal="true">
        <header class="sheet-head">
          <div>
            <h2>{{ full.title }}</h2>
            <span class="muted sub">{{ full.subtitle }}</span>
          </div>
          <button class="icon-only ghost" title="Fermer" @click="closeAll"><X /></button>
        </header>
        <div v-if="full.sortable" class="seg" role="tablist">
          <button role="tab" :aria-selected="full.sort !== 'rating'" :class="{ on: full.sort !== 'rating' }" @click="setSort('popularity')"><Flame /> Populaires</button>
          <button role="tab" :aria-selected="full.sort === 'rating'" :class="{ on: full.sort === 'rating' }" @click="setSort('rating')"><Star /> Mieux notés</button>
        </div>
        <ol class="list">
          <li v-for="({ item, rank }, n) in fullList" :key="item.tmdbId">
            <span class="num">{{ rank || n + 1 }}</span>
            <img v-if="item.poster && !badThumb.has(item.tmdbId)" :src="item.poster" alt="" loading="lazy" class="thumb" @click="emit('open', item)" @error="badThumb.add(item.tmdbId)" />
            <div class="thumb" v-else></div>
            <div class="meta" tabindex="0" @click="emit('open', item)">
              <b class="ttl">{{ item.title }}</b>
              <span class="muted small">
                {{ year(item) }}<template v-if="soon(item)"> · sortie le {{ frDate(item.date) }}</template><template v-if="item.genres?.length"> · {{ item.genres.slice(0, 2).join(', ') }}</template>
                <template v-if="item.rating"> · <Star class="fill star" /> {{ item.rating }}</template>
              </span>
              <span v-if="avail(item, full.key)" class="pill" :class="avail(item, full.key).kind"><Check v-if="avail(item, full.key).kind === 'own'" /><img v-else-if="avail(item, full.key).logo" :src="avail(item, full.key).logo" alt="" />{{ avail(item, full.key).label }}</span>
            </div>
            <div class="acts">
              <FavButton class="ghost" :type="item.type" :tmdb-id="item.tmdbId" />
              <button v-if="session.permissions.canAdd && !item.owned" class="primary addbtn" :title="`Ajouter à ${target}`" @click="emit('add', item)"><Plus /><span class="lbl">{{ target }}</span></button>
            </div>
          </li>
        </ol>
        <p v-if="!fullList.length && !fullLoading && full.items.length" class="muted pad">Tout est masqué par vos filtres.</p>
        <div class="pad center">
          <div v-if="fullLoading" class="spinner small"></div>
          <button v-else-if="full.page < full.totalPages" @click="more">Afficher plus</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tvp .row { position: relative; z-index: 1; margin-top: 6px; }
.tvp .row header { margin-bottom: 0; }
.tvp .explore { position: relative; z-index: 1; }
.tvp :deep(.poster) { scroll-margin-top: calc(46vh / var(--zoom, 1) + 64px); }
.opts-btn { position: absolute; top: 66px; right: 10px; z-index: 2; display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; }
.opts-btn .lucide { margin: 0; width: 16px; height: 16px; }
.opts { width: min(640px, 100%); background: var(--panel); border-radius: 16px; padding: 22px 24px; display: flex; flex-direction: column; gap: 16px; align-self: center; }
.opts h2 { margin: 0; font-size: 20px; }
.opts-acts { display: flex; gap: 10px; justify-content: flex-end; }
.opts-acts button { display: inline-flex; align-items: center; gap: 6px; }
.opts-acts .lucide { margin: 0; width: 16px; height: 16px; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; margin: 0 0 6px; }
.hide-owned { display: inline-flex; align-items: center; gap: 10px; font-size: 13.5px; cursor: pointer; }
.custom { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; padding: 6px 12px; }
.custom .lucide { width: 16px; height: 16px; margin: 0; }
.rowmenu { position: relative; margin-left: 4px; }
.rowmenu > button { padding: 4px; }
.menu { position: absolute; right: 0; top: 100%; z-index: 12; min-width: 210px; background: var(--panel-2); border: 1px solid #333949; border-radius: 10px; padding: 4px; box-shadow: 0 10px 30px #000b; display: flex; flex-direction: column; }
.menu button { display: flex; align-items: center; gap: 9px; background: none; padding: 8px 10px; text-align: left; font-size: 13.5px; border-radius: 7px; }
.menu button:hover:not(:disabled) { background: #2e3340; }
.menu button:disabled { opacity: .4; }
.menu .lucide { width: 16px; height: 16px; margin: 0; color: var(--muted); }
.row { margin: 18px 0 8px; }
.row header { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; margin-bottom: 8px; }
h2 { font-size: 18px; margin: 0; display: flex; align-items: center; gap: 8px; }
h2 .lucide { color: var(--accent); }
.sub { font-size: 13px; }
.nav { display: flex; align-items: center; gap: 2px; flex: none; }
.arrow { padding: 5px; }
.all { font-size: 14px; font-weight: 600; margin-left: 8px; white-space: nowrap; }
.strip { display: flex; gap: 12px; overflow-x: auto; scroll-snap-type: x proximity; padding: 4px 2px 10px; scrollbar-width: thin; }
.strip > * { scroll-snap-align: start; }
@media (hover: hover) and (min-width: 721px) { .strip { scrollbar-width: none; } .strip::-webkit-scrollbar { display: none; } }
.strip.ranked { gap: 6px; }
.empty { padding: 30px 0; }
.explore { margin-top: 28px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 4px; }
.spinner.small { width: 22px; height: 22px; margin: 20px auto; }

.backdrop { position: fixed; inset: 0; z-index: 30; background: #000b; display: flex; justify-content: center; align-items: flex-start; padding: 32px 16px; overflow-y: auto; }
.sheet { width: 100%; max-width: 760px; background: var(--panel); border-radius: 16px; box-shadow: 0 20px 60px #000c; }
.sheet-head { position: sticky; top: 0; z-index: 2; background: var(--panel); border-radius: 16px 16px 0 0; display: flex; justify-content: space-between; align-items: flex-start; padding: 18px 18px 12px 22px; border-bottom: 1px solid #2c303b; }
.list { list-style: none; margin: 0; padding: 6px 10px; }
.seg { display: inline-flex; gap: 2px; margin: 10px 22px 4px; padding: 3px; background: var(--bg); border-radius: 99px; }
.seg button { display: inline-flex; align-items: center; gap: 6px; background: none; color: var(--muted); font-size: 13.5px; font-weight: 600; padding: 6px 14px; border-radius: 99px; }
.seg button .lucide { width: 14px; height: 14px; margin: 0; }
.seg button.on { background: var(--accent); color: #111; }
.list li { display: flex; align-items: center; gap: 12px; padding: 8px; border-radius: 10px; }
.list li:hover { background: var(--panel-2); }
.num { width: 30px; text-align: right; font-size: 20px; font-weight: 800; color: var(--muted); flex: none; font-variant-numeric: tabular-nums; }
.thumb { width: 54px; aspect-ratio: 2 / 3; object-fit: cover; border-radius: 6px; background: var(--panel-2); flex: none; cursor: pointer; }
.meta { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; cursor: pointer; }
.ttl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.small { font-size: 12.5px; }
.star { color: var(--accent); width: 12px; height: 12px; }
.pill { align-self: flex-start; display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 99px; background: var(--panel-2); color: #c9cdd8; }
.pill img { width: 16px; height: 16px; border-radius: 4px; }
.pill .lucide { width: 13px; height: 13px; margin: 0; }
.pill.own { background: #123d2b; color: var(--ok); }
.pill.have { background: #0008; color: var(--text); }
.acts { display: flex; align-items: center; gap: 4px; flex: none; }
.addbtn { white-space: nowrap; padding: 6px 10px; font-size: 13px; }
.pad { padding: 12px 22px 20px; }
.center { text-align: center; }

@media (max-width: 720px) {
  .arrow { display: none; }
  .backdrop { padding: 0; }
  .sheet { border-radius: 0; min-height: 100%; }
  .sheet-head { border-radius: 0; }
  .list { padding: 4px; }
  .list li { gap: 10px; padding: 8px 6px; }
  .num { width: 24px; font-size: 17px; }
  .addbtn { padding: 7px 9px; }
  .addbtn .lbl { display: none; }
  .addbtn .lucide { margin: 0; }
}
</style>
