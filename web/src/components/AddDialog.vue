<script setup>
import { ref, onMounted } from 'vue';
import { useBackClose } from '../backClose.js';
import { api, formatBytes } from '../api.js';
import InteractiveSearch from './InteractiveSearch.vue';
import { ListFilter, ExternalLink, CircleCheck } from 'lucide-vue-next';

const props = defineProps({ type: String, item: Object, target: String });
const emit = defineEmits(['close', 'added']);
useBackClose(() => emit('close'));

const opts = ref(null);
const error = ref('');
const busy = ref(false);
const result = ref(null);
const interactive = ref(false);
const form = ref({ rootFolderPath: '', qualityProfileId: '', search: true, monitor: 'all' });
// « auto » : Sonarr/Radarr choisissent ; « interactive » : on choisit soi-même la release après l'ajout ; « none » : rien
const searchMode = ref('auto');

onMounted(async () => {
  try {
    opts.value = await api.options(props.type);
    if (!opts.value.configured) {
      error.value = `${props.target} n'est pas configuré (voir les variables d'environnement).`;
      return;
    }
    form.value.rootFolderPath = opts.value.defaults.rootFolderPath || opts.value.rootFolders[0]?.path || '';
    form.value.qualityProfileId = opts.value.defaults.qualityProfileId || opts.value.qualityProfiles[0]?.id || '';
  } catch (e) {
    error.value = e.message;
  }
});

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    result.value = await api.add(props.type, props.item.tmdbId, { ...form.value, search: searchMode.value === 'auto' });
    emit('added', result.value);
    if (searchMode.value === 'interactive' && result.value.id) interactive.value = true;
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="dialog" role="dialog" aria-modal="true">
      <template v-if="result">
        <h2>{{ result.already ? `« ${result.title} » est déjà dans ${target}` : `« ${result.title} » ajouté à ${target}` }}</h2>
        <p class="muted">Vous pouvez choisir vous-même une release avec la recherche interactive, ou ouvrir sa fiche dans {{ target }}.</p>
        <div class="actions">
          <button type="button" @click="emit('close')">Fermer</button>
          <button v-if="result.id" type="button" @click="interactive = true"><ListFilter />Recherche interactive</button>
          <a v-if="result.link" class="button primary" :href="result.link" target="_blank" rel="noopener" @click="emit('close')"><ExternalLink />Ouvrir dans {{ target }}</a>
        </div>
      </template>
      <template v-else>
      <h2>Ajouter « {{ item.title }} » à {{ target }}</h2>
      <div v-if="!opts && !error" class="spinner"></div>
      <form v-if="opts?.configured" @submit.prevent="submit">
        <label>Dossier
          <select v-model="form.rootFolderPath">
            <option v-for="r in opts.rootFolders" :key="r.path" :value="r.path">{{ r.path }} ({{ formatBytes(r.freeSpace) }} libres)</option>
          </select>
        </label>
        <label>Profil de qualité
          <select v-model="form.qualityProfileId">
            <option v-for="q in opts.qualityProfiles" :key="q.id" :value="q.id">{{ q.name }}</option>
          </select>
        </label>
        <label v-if="type === 'tv'">Épisodes à surveiller
          <select v-model="form.monitor">
            <option value="all">Tous</option>
            <option value="firstSeason">Première saison</option>
            <option value="pilot">Pilote uniquement</option>
            <option value="future">Futurs épisodes</option>
            <option value="none">Aucun</option>
          </select>
        </label>
        <label>Recherche après l'ajout
          <select v-model="searchMode">
            <option value="auto">Automatique ({{ target }} choisit la meilleure release)</option>
            <option value="interactive">Interactive (je choisis la release)</option>
            <option value="none">Aucune pour l'instant</option>
          </select>
        </label>
        <p v-if="error" class="error">{{ error }}</p>
        <div class="actions">
          <button type="button" @click="emit('close')">Annuler</button>
          <button class="primary" :disabled="busy">{{ busy ? 'Ajout…' : 'Ajouter' }}</button>
        </div>
      </form>
      <template v-else-if="error">
        <p class="error">{{ error }}</p>
        <div class="actions"><button @click="emit('close')">Fermer</button></div>
      </template>
      </template>
    </div>
    <InteractiveSearch v-if="interactive && result?.id" :type="type" :id="result.id" :title="result.title" @close="interactive = false" />
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; background: #000a; display: grid; place-items: center; z-index: 40; padding: 16px; }
.dialog { background: var(--panel); border-radius: var(--radius); padding: 20px; width: 100%; max-width: 440px; }
h2 { font-size: 17px; margin: 0 0 14px; }
form { display: flex; flex-direction: column; gap: 12px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); }
label.check { flex-direction: row; align-items: center; gap: 8px; color: var(--text); }
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 6px; }
.button { display: inline-flex; align-items: center; border-radius: 8px; padding: 7px 12px; text-decoration: none; }
.button.primary { background: var(--accent); color: #1a1300; font-weight: 600; }
p { font-size: 14px; }
</style>
