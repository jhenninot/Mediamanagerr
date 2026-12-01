# --- Étape 1 : compilation de l'interface Vue ---
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci || npm install
COPY web/ ./
RUN npm run build

# --- Étape 2 : serveur Express ---
FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data
WORKDIR /app
# ffmpeg pour « Optimiser l'espace » + pilotes VAAPI (Intel Quick Sync, AMD) pour la conversion par le GPU
RUN apk add --no-cache ffmpeg mesa-va-gallium libva-utils \
    && if [ "$(apk --print-arch)" = "x86_64" ]; then apk add --no-cache intel-media-driver libva-intel-driver; fi
COPY server/package*.json ./
RUN (npm ci --omit=dev || npm install --omit=dev) && npm cache clean --force
COPY server/src ./src
COPY --from=web /web/dist ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "src/index.js"]
