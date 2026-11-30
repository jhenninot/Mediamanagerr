# 🎬 Mediamanagerr

Application web auto-hébergée qui se connecte à **Jellyfin**, **Radarr**, **Sonarr** et **qBittorrent** pour vous suggérer des **séries** et des **films** à partir de ce que vous regardez, et les ajouter en un clic à Sonarr / Radarr.

- **Suggestions personnalisées** : historique Jellyfin (épisodes vus, films vus, favoris, récence), bibliothèque Radarr/Sonarr et vos goûts déclarés, croisés avec les recommandations de [TMDB](https://www.themoviedb.org/).
- **« Parce que vous avez aimé… »** : chaque suggestion indique les titres qui l'ont fait remonter.
- **Exclusion automatique** de ce que vous avez déjà (Jellyfin, Radarr, Sonarr) et des titres écartés (✕).
- **Ajout en un clic** dans Sonarr / Radarr (dossier, profil de qualité, épisodes à surveiller, recherche immédiate).
- **Détails** : résumé, saisons, chaîne, créateurs, plateformes de streaming disponibles en France.
- **Téléchargements** : suivi en direct des torrents qBittorrent.
- **Connexions** : état de chaque service pour diagnostiquer la configuration.
- Interface en français, responsive (utilisable sur téléphone).

Stack : Node.js 22 + Express (API), Vue 3 + Vite (interface), une seule image Docker.

## Installation (Docker / Dockhand)

1. Obtenez une clé TMDB (gratuite) : <https://www.themoviedb.org/settings/api> (clé v3 ou « jeton d'accès en lecture »).
2. Copiez `.env.example` en `.env` et renseignez les URL et clés API :
   - Jellyfin : *Tableau de bord → Clés API*
   - Radarr / Sonarr : *Settings → General → API Key*
   - qBittorrent : identifiants de la WebUI
3. Lancez :

   ```bash
   docker compose up -d --build
   ```

   Avec **Dockhand**, créez une stack à partir de ce dépôt Git (ou collez le `docker-compose.yml`) et renseignez les variables d'environnement de `.env.example` dans l'éditeur d'environnement de la stack.

4. Ouvrez `http://<ip-du-serveur-docker>:8085`, puis l'onglet **Connexions** pour vérifier que tout est vert.

### Derrière Nginx Proxy Manager

Créez un *Proxy Host* (ex. `media.mondomaine.fr`) vers `http://<ip-du-serveur-docker>:8085`. L'application n'a **pas d'authentification** : si elle est exposée sur Internet, protégez-la (Access List de NPM avec mot de passe, ou accès réseau local / VPN uniquement), car elle peut ajouter des contenus dans Radarr/Sonarr.

### Conseils réseau

Les URL doivent être joignables **depuis le conteneur** : utilisez les IP locales des VM/LXC (ex. `http://192.168.1.20:8096`) ou les noms de service si tout est sur le même réseau Docker. `localhost` désigne le conteneur lui-même.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `TMDB_API_KEY` | **Obligatoire.** Clé v3 ou jeton v4 |
| `JELLYFIN_URL`, `JELLYFIN_API_KEY`, `JELLYFIN_USER` | Historique et bibliothèque (utilisateur par défaut : premier administrateur) |
| `RADARR_URL`, `RADARR_API_KEY` | Films possédés + ajout |
| `SONARR_URL`, `SONARR_API_KEY` | Séries possédées + ajout (Sonarr v3 et v4) |
| `RADARR_ROOT_FOLDER`, `RADARR_QUALITY_PROFILE_ID`, `SONARR_ROOT_FOLDER`, `SONARR_QUALITY_PROFILE_ID` | Valeurs proposées par défaut à l'ajout |
| `SONARR_MONITOR` | `all`, `firstSeason`, `pilot`, `future`, `none` |
| `RADARR_SEARCH_ON_ADD`, `SONARR_SEARCH_ON_ADD` | Lancer la recherche après ajout (`true` par défaut) |
| `QBITTORRENT_URL`, `QBITTORRENT_USERNAME`, `QBITTORRENT_PASSWORD` | Onglet Téléchargements |
| `FAVORITE_SERIES`, `FAVORITE_MOVIES` | Titres aimés, séparés par des virgules (pratique tant que l'historique Jellyfin est maigre) |
| `LANGUAGE`, `REGION` | `fr-FR` / `FR` par défaut |
| `CACHE_MINUTES` | Durée de cache des suggestions (360) ; bouton « Actualiser » pour forcer |
| `MAX_SEEDS` | Nombre de titres « graines » utilisés (30) |
| `MIN_VOTE_COUNT` | Ignore les titres trop confidentiels sur TMDB (50) |

Les titres écartés sont conservés dans `./data/state.json`.

## Comment sont calculées les suggestions

1. **Profil** : chaque titre vu reçoit un poids. Série : 1 + nombre d'épisodes vus / 8 (plafonné à +3). Film : 2 (+ revisionnages). Bonus de récence (jusqu'à +1 si vu dans les 30 derniers jours), +2 si favori. Les titres de `FAVORITE_*` pèsent 4, ceux présents seulement dans la bibliothèque 0,6. On garde les `MAX_SEEDS` plus lourds.
2. **Candidats** : pour chaque graine, recommandations TMDB (poids plein) et titres similaires (×0,4), avec une décroissance selon le rang.
3. **Score** : somme des contributions × (0,5 + note TMDB / 10). Un titre recommandé par plusieurs séries que vous aimez remonte donc en tête.
4. **Filtrage** : on retire ce que vous possédez ou avez vu, ce que vous avez écarté, et les titres avec trop peu de votes.

## Développement

```bash
# API (port 8080)
cd server && npm install && npm run dev
# Interface (port 5173, proxy /api → 8080)
cd web && npm install && npm run dev
# Tests du moteur de suggestions
cd server && npm test
```

API : `GET /api/status`, `GET /api/suggestions/:type` (`tv` | `movie`, `?refresh=1`), `GET /api/details/:type/:id`, `GET /api/options/:type`, `POST /api/add/:type/:tmdbId`, `POST /api/dismiss/:type/:tmdbId`, `DELETE /api/dismiss/:type`, `GET /api/downloads`.
