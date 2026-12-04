<script setup>
import { ref, nextTick, onMounted } from 'vue';
import { Plus, Lock, Trash2, Settings2 } from 'lucide-vue-next';
import { api, session } from '../api.js';
import { avatarStyle } from '../util.js';
import { focusEl } from '../tv.js';
import { useBackClose } from '../backClose.js';
import Login from './Login.vue';
import TvPair from './TvPair.vue';
import PinPad from './PinPad.vue';

// Mode TV, non connecté : « Qui regarde ? » (profils retenus sur cette TV), ajout par téléphone, ou mot de passe
const mode = ref('loading'); // loading | profiles | pair | password
const profiles = ref([]);
const manage = ref(false);
const pinFor = ref(null); // { profile, forget }
const pinError = ref('');
const busy = ref(false);
const error = ref('');
const root = ref(null);

async function load() {
  try {
    profiles.value = (await api.tvProfiles()).profiles;
  } catch {
    profiles.value = [];
  }
  mode.value = profiles.value.length ? 'profiles' : 'pair';
  if (mode.value === 'profiles') focusFirst();
}
async function focusFirst() {
  await nextTick();
  focusEl(root.value?.querySelector('.pr'));
}
onMounted(load);

async function finish(user) {
  session.user = user;
  try {
    const me = await api.me();
    session.user = me.user;
    session.permissions = me.permissions;
  } catch {}
}

async function choose(p, pin) {
  if (manage.value && !pin) {
    if (p.hasPin) return openPin(p, true);
    return forget(p);
  }
  if (p.hasPin && !pin) return openPin(p, false);
  busy.value = true;
  error.value = '';
  try {
    const r = await api.tvSwitch(p.id, pin);
    pinFor.value = null;
    await finish(r.user);
  } catch (e) {
    if (e.status === 401 && pinFor.value) pinError.value = e.message;
    else {
      pinFor.value = null;
      error.value = e.message;
      if (e.status === 404 || e.status === 410) load();
    }
  } finally {
    busy.value = false;
  }
}

async function forget(p, pin) {
  busy.value = true;
  try {
    await api.tvForget(p.id, pin);
    pinFor.value = null;
    profiles.value = profiles.value.filter((x) => x.id !== p.id);
    if (!profiles.value.length) {
      manage.value = false;
      mode.value = 'pair';
    } else focusFirst();
  } catch (e) {
    if (pinFor.value) pinError.value = e.message;
    else error.value = e.message;
  } finally {
    busy.value = false;
  }
}

function openPin(p, isForget) {
  pinError.value = '';
  pinFor.value = { profile: p, forget: isForget };
}
function onPin(pin) {
  const { profile, forget: isForget } = pinFor.value;
  pinError.value = '';
  if (isForget) forget(profile, pin);
  else choose(profile, pin);
}
function closePin() {
  pinFor.value = null;
  focusFirst();
}
function back() {
  mode.value = 'profiles';
  focusFirst();
}
// touche Retour : ferme le pavé PIN, ou revient aux profils
useBackClose(closePin, () => !!pinFor.value);
useBackClose(back, () => (mode.value === 'pair' || mode.value === 'password') && profiles.value.length > 0);
</script>

<template>
  <div ref="root" class="tvlogin">
    <div v-if="mode !== 'password'" class="logo"><img src="/icons/icon.svg" alt="" />Mediamanagerr</div>
    <div v-if="mode === 'loading'" class="spinner"></div>

    <div v-else-if="mode === 'profiles'" class="who">
      <h1>{{ manage ? 'Retirer un profil de cette TV' : 'Qui regarde ?' }}</h1>
      <div class="ps">
        <button v-for="p in profiles" :key="p.id" class="pr" :class="{ manage }" :disabled="busy" @click="choose(p)">
          <span class="av" :style="avatarStyle(p.id)">{{ p.name.slice(0, 1).toUpperCase() }}<span v-if="p.hasPin && !manage" class="lock"><Lock /></span><span v-if="manage" class="del"><Trash2 /></span></span>
          <span class="nm">{{ p.name }}</span>
        </button>
        <button v-if="!manage" class="pr add" @click="mode = 'pair'"><span class="av"><Plus /></span><span class="nm">Ajouter</span></button>
      </div>
      <p v-if="error" class="error">{{ error }}</p>
      <button class="ghost manage-btn" @click="manage = !manage"><Settings2 />{{ manage ? 'Terminé' : 'Gérer les profils' }}</button>
    </div>

    <TvPair v-else-if="mode === 'pair'" :can-back="profiles.length > 0" @done="finish" @password="mode = 'password'" @back="back" />

    <div v-else class="pwd">
      <Login :back="profiles.length > 0 ? back : () => (mode = 'pair')" />
    </div>

    <div v-if="pinFor" class="overlay" role="dialog" aria-modal="true">
      <PinPad :title="pinFor.forget ? `Retirer ${pinFor.profile.name}` : pinFor.profile.name" sub="Saisissez le code PIN du profil" :error="pinError" :busy="busy" @submit="onPin" @cancel="closePin">
        <span class="av big" :style="avatarStyle(pinFor.profile.id)">{{ pinFor.profile.name.slice(0, 1).toUpperCase() }}</span>
      </PinPad>
    </div>
  </div>
</template>

<style scoped>
.tvlogin { min-height: 100vh; display: flex; align-items: center; justify-content: center; position: relative; }
.logo { position: absolute; top: 24px; left: 32px; display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 19px; }
.logo img { width: 30px; height: 30px; }
.who { display: flex; flex-direction: column; align-items: center; }
h1 { font-size: 32px; margin: 0 0 30px; }
.ps { display: flex; gap: 26px; flex-wrap: wrap; justify-content: center; padding: 12px; }
.pr { background: none; padding: 0; display: flex; flex-direction: column; align-items: center; gap: 12px; width: 130px; color: var(--muted); border-radius: 22px; }
.pr:hover { filter: none; }
.av { width: 120px; height: 120px; border-radius: 22px; display: grid; place-items: center; font-size: 50px; font-weight: 800; color: #fff; position: relative; transition: transform .15s; }
.av.big { width: 76px; height: 76px; font-size: 32px; border-radius: 18px; }
.add .av { border: 3px dashed #4a4f5c; color: #6b7280; }
.add .av .lucide { width: 44px; height: 44px; margin: 0; }
.lock { position: absolute; right: 7px; bottom: 7px; background: #000a; border-radius: 99px; padding: 4px 7px; display: grid; }
.lock .lucide { width: 14px; height: 14px; margin: 0; }
.del { position: absolute; inset: 0; background: #000a; border-radius: inherit; display: grid; place-items: center; }
.del .lucide { width: 38px; height: 38px; margin: 0; color: #ff9b9b; }
.nm { font-size: 16px; }
/* sélection à la télécommande : l'avatar s'entoure, pas le bouton entier */
.pr:focus { outline: none !important; filter: none !important; }
.pr:focus .av, .pr:hover .av { outline: 4px solid #fff; outline-offset: 4px; transform: scale(1.06); }
.pr:focus .nm, .pr:hover .nm { color: #fff; font-weight: 700; }
.manage-btn { margin-top: 26px; }
.error { margin: 14px 0 0; }
.pwd { width: 100%; }
.pwd :deep(.wrap) { min-height: 0; }
.overlay { position: fixed; inset: 0; background: #0b0c10f2; display: grid; place-items: center; z-index: 50; }
</style>
