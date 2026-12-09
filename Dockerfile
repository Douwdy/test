# syntax=docker/dockerfile:1

# ---------- build ----------
# Image complète : python3/make/g++ déjà présents pour les modules natifs
FROM node:22-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build \
 && npm prune --omit=dev \
 # Allège onnxruntime : uniquement le binaire CPU de l'architecture cible (~500 Mo économisés)
 && ARCH="$(node -p process.arch)" \
 && cd node_modules/onnxruntime-node/bin/napi-v6 \
 && rm -rf darwin win32 \
 && find linux -mindepth 1 -maxdepth 1 ! -name "$ARCH" -exec rm -rf {} + \
 && rm -f linux/*/libonnxruntime_providers_cuda.so linux/*/libonnxruntime_providers_tensorrt.so \
 && rm -rf /app/node_modules/onnxruntime-web

# Optionnel : embarquer le modèle d'embeddings dans l'image (build hors-ligne ensuite)
#   docker build --build-arg PRELOAD_MODEL=1 .
ARG PRELOAD_MODEL=""
ARG EMBEDDINGS_MODEL="Xenova/multilingual-e5-small"
RUN mkdir -p /opt/models && if [ -n "$PRELOAD_MODEL" ]; then \
      MODELS_DIR=/opt/models EMBEDDINGS_MODEL="$EMBEDDINGS_MODEL" DATA_DIR=/tmp/cb node dist/index.js download-model; \
    fi

# ---------- runtime ----------
FROM node:22-bookworm-slim
ARG PRELOAD_MODEL=""
ENV NODE_ENV=production \
    DATA_DIR=/data \
    MCP_HTTP_PORT=8787 \
    MCP_HTTP_BIND=0.0.0.0 \
    ADMIN_PORT=8788 \
    ADMIN_BIND=0.0.0.0 \
    MODELS_DIR=${PRELOAD_MODEL:+/opt/models}
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /opt/models /opt/models
RUN mkdir -p /data && chown node:node /data && ln -s /app/dist/index.js /usr/local/bin/cross-brain
USER node
VOLUME ["/data"]
EXPOSE 8787 8788
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.MCP_HTTP_PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["node", "/app/dist/index.js"]
CMD ["serve"]
