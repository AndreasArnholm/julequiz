# The only dependency is plain JavaScript, so it is installed once for all processor types.
FROM --platform=$BUILDPLATFORM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:22-alpine
ARG VERSION=dev
ENV NODE_ENV=production VERSION=$VERSION SAVE_FILE=/data/spill.json
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json server.js questions.json questions-nyttar.json ./
COPY public ./public
# The saved game must survive a new version, so /data is a volume that the node user can write to.
COPY --chown=node:node deploy/data /data
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
