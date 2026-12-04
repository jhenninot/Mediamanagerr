<script setup>
import { ref, onMounted } from 'vue';
import { api, session } from '../api.js';
import { useBackClose } from '../backClose.js';
import PinPad from './PinPad.vue';

// Rail du mode TV : code PIN du profil connecté sur cette TV
const emit = defineEmits(['close']);
useBackClose(() => emit('close'));

const state = ref(null); // { remembered, hasPin }
const step = ref('menu'); // menu | new | confirm
const first = ref('');
const error = ref('');
const msg = ref('');
const busy = ref(false);

onMounted(async () => {
  try {
    state.value = await api.tvState();
  } catch {
    state.value = { remembered: false, hasPin: false };
  }
  if (!state.value.hasPin) step.value = 'new';
});

function onPin(pin) {
  error.value = '';
  if (step.value === 'new') {
    first.value = pin;
    step.value = 'confirm';
  } else if (pin !== first.value) {
    error.value = 'Les deux codes sont différents, recommencez';
    step.value = 'new';
  } else save(pin);
}
async function save(pin) {
  busy.value = true;
  try {
    const r = await api.tvSetPin(pin);
    state.value.hasPin = r.hasPin;
    msg.value = pin ? 'Code PIN enregistré : il sera demandé pour ouvrir votre profil sur cette TV.' : 'Code PIN retiré.';
    step.value = 'menu';
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="overlay" role="dialog" aria-modal="true" @click.self="emit('close')">
    <div class="box">
      <div v-if="!state" class="spinner"></div>
      <template v-else-if="step === 'menu'">
        <h2>Code PIN de {{ session.user.name }}</h2>
        <p class="muted">{{ msg || (state.hasPin ? 'Votre profil est protégé par un code PIN sur cette TV.' : 'Aucun code PIN : votre profil s’ouvre directement.') }}</p>
        <div class="acts">
          <button class="primary" @click="step = 'new'">{{ state.hasPin ? 'Changer le code' : 'Ajouter un code PIN' }}</button>
          <button v-if="state.hasPin" class="btn-danger" :disabled="busy" @click="save(null)">Retirer le code</button>
          <button @click="emit('close')">Fermer</button>
        </div>
      </template>
      <PinPad v-else :title="step === 'new' ? 'Nouveau code PIN' : 'Confirmez le code'" :sub="step === 'new' ? '4 chiffres, demandés pour ouvrir votre profil sur cette TV' : 'Saisissez-le une deuxième fois'" :error="error" :busy="busy" @submit="onPin" @cancel="state.hasPin ? (step = 'menu') : emit('close')" />
    </div>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; background: #000c; display: grid; place-items: center; z-index: 60; }
.box { background: var(--panel); border-radius: 18px; padding: 26px 30px; min-width: 340px; max-width: 440px; text-align: center; }
h2 { margin: 0 0 8px; font-size: 21px; }
p { margin: 0; }
.acts { display: flex; flex-direction: column; gap: 10px; margin-top: 20px; }
.acts button { padding: 11px; }
</style>
