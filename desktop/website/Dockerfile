FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
WORKDIR /app
COPY --chown=root:root package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --chown=root:root server.mjs ./
COPY --chown=root:root docs/THIRD-PARTY-LICENSES.md ./
COPY --chown=root:root lib ./lib
COPY --chown=root:root public ./public
COPY --chown=root:root scripts/backup.mjs ./scripts/
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node
ENV NODE_ENV=production PORT=8000 MORSE_SYNC_PATH=/data/sync.sqlite
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=5s --start-period=5s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:8000/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "--disable-proto=throw", "server.mjs"]
