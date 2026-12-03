FROM node:24-alpine

WORKDIR /app
RUN install -d -o node -g node -m 0700 /data
COPY --chown=node:node package.json server.mjs store.mjs inputs.mjs demo.mjs ./
COPY --chown=node:node static ./static

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/data
USER node
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server.mjs"]
