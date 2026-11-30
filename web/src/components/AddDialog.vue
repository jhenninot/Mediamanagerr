<script setup>
import { ref, onMounted } from 'vue';
import { api, formatBytes } from '../api.js';

const props = defineProps({ type: String, item: Object, target: String });
const emit = defineEmits(['close', 'added']);

const opts = ref(null);
const error = ref('');
const busy = ref(false);
const form = ref({ rootFolderPath: '', qualityProfileId: '', search: true, monitor: 'all' });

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
    emit('added', await api.add(props.type, props.item.tmdbId, form.value));
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="dialog">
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
        <label class="check"><input v-model="form.search" type="checkbox" /> Lancer la recherche immédiatement</label>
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
    </div>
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
</style>
