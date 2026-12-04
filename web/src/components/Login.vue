<script setup>
import { ref } from 'vue';
import { api, session } from '../api.js';
import { tv } from '../tv.js';

// back : bouton « Retour » (écran de connexion de la TV)
defineProps({ back: Function });

const username = ref('');
const password = ref('');
const error = ref('');
const busy = ref(false);

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    await api.login(username.value, password.value);
    // sur la TV : le compte est retenu (écran « Qui regarde ? »)
    if (tv.on) await api.tvRemember().catch(() => {});
    const me = await api.me();
    session.user = me.user;
    session.permissions = me.permissions;
  } catch (e) {
    error.value = e.message;
    password.value = '';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wrap">
    <form class="box" @submit.prevent="submit">
      <div class="brand"><img class="brand-logo" src="/icons/icon.svg" alt="" />Mediamanagerr</div>
      <p class="muted">Connectez-vous avec votre compte <strong>Jellyfin</strong>.</p>
      <label>Nom d'utilisateur
        <input v-model="username" autocomplete="username" autocapitalize="none" required autofocus />
      </label>
      <label>Mot de passe
        <input v-model="password" type="password" autocomplete="current-password" />
      </label>
      <p v-if="error" class="error">{{ error }}</p>
      <button class="primary" :disabled="busy || !username">{{ busy ? 'Connexion…' : 'Se connecter' }}</button>
      <button v-if="back" type="button" class="ghost" @click="back">Retour</button>
    </form>
  </div>
</template>

<style scoped>
.wrap { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
.box { width: 100%; max-width: 360px; background: var(--panel); border-radius: var(--radius); padding: 28px 24px; display: flex; flex-direction: column; gap: 14px; }
.brand { font-size: 22px; font-weight: 700; text-align: center; }
.box p { margin: 0; text-align: center; font-size: 14px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--muted); }
button { padding: 10px; }
</style>
