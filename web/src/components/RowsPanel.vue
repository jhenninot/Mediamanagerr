<script setup>
import { ref, computed, onMounted } from 'vue';
import { loadStreaming, saveStreaming } from '../api.js';
import { useBackClose } from '../backClose.js';
import { X, Search, GripVertical, TriangleAlert } from 'lucide-vue-next';

// Panneau « Personnaliser les rangées » : quels services ont leur rangée « Populaire sur… », et dans quel ordre
const props = defineProps({
  providers: { type: Array, default: () => [] }, // rangées affichées actuellement, dans l'ordre
});
const emit = defineEmits(['close']);
useBackClose(() => emit('close'));

const MAX = 8; // même limite que le serveur
const catalog = ref([]);
const mine = ref(new Set());
const list = ref([]); // { key, name, logo, on }
const query = ref('');
const loading = ref(true);
const saving = ref(false);
const error = ref('');
const brokenLogo = ref(new Set());

onMounted(async () => {
  try {
    const r = await loadStreaming();
    catalog.value = r.providers;
    mine.value = new Set(r.selected);
    const byKey = new Map(r.providers.map((p) => [p.key, p]));
    const shown = props.providers.map((k) => byKey.get(k)).filter(Boolean);
    // puis vos autres services cochés (abonnements d'abord), désactivés
    const others = r.providers.filter((p) => mine.value.has(p.key) && !props.providers.includes(p.key)).sort((a, b) => a.free - b.free);
    list.value = [...shown.map((p) => item(p, true)), ...others.map((p) => item(p, false))];
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
});
const item = (p, on) => ({ key: p.key, name: p.name, logo: p.logo, on });

const onCount = computed(() => list.value.filter((i) => i.on).length);
const full = computed(() => onCount.value >= MAX);
function toggle(i) {
  if (!i.on && full.value) return;
  i.on = !i.on;
}

// Recherche d'un service à ajouter (même sans abonnement)
const matches = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return [];
  const have = new Set(list.value.map((i) => i.key));
  return catalog.value.filter((p) => !have.has(p.key) && p.name.toLowerCase().includes(q)).slice(0, 6);
});
function addService(p) {
  // ajouté juste après les rangées actives
  const n = list.value.filter((i) => i.on).length;
  list.value.splice(n, 0, item(p, !full.value));
  query.value = '';
}

// Glisser-déposer à la souris comme au doigt (poignée ⋮⋮)
const lis = []; // éléments <li>, dans l'ordre affiché
const dragging = ref(-1);
function dragStart(e, n) {
  dragging.value = n;
  e.currentTarget.setPointerCapture(e.pointerId);
}
function dragMove(e) {
  const from = dragging.value;
  if (from < 0) return;
  const els = lis.slice(0, list.value.length);
  let to = els.findIndex((el) => {
    const r = el.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  });
  if (to < 0) to = els.length - 1;
  else if (to > from) to -= 1;
  if (to !== from) {
    const [moved] = list.value.splice(from, 1);
    list.value.splice(to, 0, moved);
    dragging.value = to;
  }
}
function dragEnd() {
  dragging.value = -1;
}
// au clavier : flèches haut / bas sur la poignée
function nudge(n, dir) {
  const to = n + dir;
  if (to < 0 || to >= list.value.length) return;
  const [moved] = list.value.splice(n, 1);
  list.value.splice(to, 0, moved);
}

async function save(rows) {
  saving.value = true;
  error.value = '';
  try {
    await saveStreaming({ rows });
    emit('close');
  } catch (e) {
    error.value = e.message;
  } finally {
    saving.value = false;
  }
}
const submit = () => save(list.value.filter((i) => i.on).map((i) => i.key));
const reset = () => save(null);
</script>

<template>
  <div class="rp-backdrop" @click.self="emit('close')">
    <aside class="rp-panel" role="dialog" aria-modal="true" aria-label="Personnaliser les rangées">
      <div class="grab"></div>
      <header>
        <h2>Rangées « Populaire sur… »</h2>
        <button class="icon-only ghost" title="Fermer" @click="emit('close')"><X /></button>
      </header>
      <p class="muted intro">Activez les services à afficher et glissez-les pour choisir l'ordre. Vous pouvez ajouter un service même sans abonnement.</p>

      <div v-if="loading" class="spinner small"></div>
      <template v-else>
        <div class="search-wrap">
          <label class="search"><Search /><input v-model="query" type="search" placeholder="Ajouter un service…" /></label>
          <ul v-if="matches.length" class="matches">
            <li v-for="p in matches" :key="p.key">
              <button @click="addService(p)"><img v-if="p.logo" :src="p.logo" alt="" />{{ p.name }}</button>
            </li>
          </ul>
        </div>

        <ul class="list" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragEnd">
          <li v-for="(i, n) in list" :key="i.key" :ref="(el) => (lis[n] = el)" :class="{ off: !i.on, drag: dragging === n }">
            <button class="grip ghost" title="Glisser pour déplacer" aria-label="Déplacer" @pointerdown.prevent="dragStart($event, n)" @keydown.up.prevent="nudge(n, -1)" @keydown.down.prevent="nudge(n, 1)"><GripVertical /></button>
            <img v-if="i.logo && !brokenLogo.has(i.key)" :src="i.logo" alt="" class="logo" @error="brokenLogo = new Set([...brokenLogo, i.key])" />
            <span v-else class="logo ph">{{ i.name[0] }}</span>
            <span class="nm">{{ i.name }}<span v-if="mine.has(i.key)" class="muted tag"> · vos services</span></span>
            <button class="toggle" :class="{ on: i.on }" role="switch" :aria-checked="i.on" :disabled="!i.on && full" :title="!i.on && full ? `${MAX} rangées au plus` : ''" @click="toggle(i)"></button>
          </li>
        </ul>
        <p v-if="!list.length" class="muted">Cochez des services dans « Mes abonnements » ou ajoutez-en un ci-dessus.</p>
        <p class="muted small">{{ onCount }} rangée{{ onCount > 1 ? 's' : '' }} sur {{ MAX }} au plus. Les autres services restent dans Explorer.</p>
        <p v-if="error" class="error"><TriangleAlert /> {{ error }}</p>

        <footer>
          <button :disabled="saving" title="Revenir à vos services cochés" @click="reset">Réinitialiser</button>
          <span class="grow"></span>
          <button class="primary" :disabled="saving" @click="submit">{{ saving ? 'Enregistrement…' : 'Enregistrer' }}</button>
        </footer>
      </template>
    </aside>
  </div>
</template>

<style scoped>
.rp-backdrop { position: fixed; inset: 0; z-index: 30; background: #0009; display: flex; justify-content: flex-end; }
.rp-panel { width: 400px; max-width: 100%; height: 100%; overflow-y: auto; background: var(--panel); padding: 16px 18px 20px; box-shadow: -10px 0 40px #000a; display: flex; flex-direction: column; }
.grab { display: none; }
header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
h2 { font-size: 17px; margin: 0; }
.intro { font-size: 13px; margin: 6px 0 12px; }
.search-wrap { position: relative; margin-bottom: 10px; }
.search { display: flex; align-items: center; gap: 6px; background: var(--panel-2); border-radius: 8px; padding: 0 10px; color: var(--muted); }
.search input { background: none; border: 0; padding: 8px 0; flex: 1; outline: none; }
.matches { list-style: none; margin: 4px 0 0; padding: 4px; background: var(--panel-2); border-radius: 8px; position: absolute; left: 0; right: 0; z-index: 3; box-shadow: 0 8px 24px #000a; }
.matches button { width: 100%; display: flex; align-items: center; gap: 10px; background: none; padding: 7px 8px; text-align: left; }
.matches button:hover { background: #2e3340; }
.matches img { width: 26px; height: 26px; border-radius: 6px; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.list li { display: flex; align-items: center; gap: 10px; background: var(--panel-2); border-radius: 10px; padding: 7px 10px 7px 4px; transition: opacity .15s; user-select: none; }
.list li.off { opacity: .5; }
.list li.drag { outline: 2px solid var(--accent); opacity: 1; }
.grip { padding: 6px 2px; cursor: grab; touch-action: none; color: var(--muted); }
.grip .lucide { margin: 0; }
.logo { width: 34px; height: 34px; border-radius: 8px; flex: none; object-fit: cover; }
.ph { display: grid; place-items: center; background: #3a3f4d; font-weight: 800; }
.nm { flex: 1; min-width: 0; font-weight: 600; font-size: 14px; }
.tag { font-weight: 400; font-size: 12px; }
.toggle.on { background: var(--accent); }
.toggle:disabled { opacity: .4; }
.small { font-size: 12.5px; margin: 10px 0 0; }
footer { display: flex; gap: 8px; margin-top: auto; padding-top: 16px; }
.grow { flex: 1; }
.spinner.small { width: 22px; height: 22px; margin: 20px auto; }
@media (max-width: 720px) {
  .rp-backdrop { align-items: flex-end; }
  .rp-panel { width: 100%; height: auto; max-height: 88vh; border-radius: 18px 18px 0 0; padding-bottom: calc(18px + env(safe-area-inset-bottom)); }
  .grab { display: block; width: 40px; height: 4px; border-radius: 9px; background: #444a5a; margin: -6px auto 10px; flex: none; }
}
</style>
