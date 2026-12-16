# Overhear, hosted (#118): one container serves the UI, the API and the SSE stream on port 8787.
# Run with OVERHEAR_MODEL=api and ANTHROPIC_API_KEY (no claude CLI inside); mount a volume at /app/data.

FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production PORT=8787 OVERHEAR_MODEL=api
# Debian security fixes newer than the base image (CI's Trivy scan fails on fixable HIGH/CRITICAL, #234).
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# npm is only needed to install: removing it drops its bundled packages (and their CVEs) from the image.
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src/does-not-exist ./src/shared
# data/ holds rooms and app data (#94); mount a persistent volume here.
RUN mkdir -p data && chown node:node data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Hosts mount volumes owned by root (Railway, Fly), hiding the chown above: start as root, hand data/ to node,
# then run the server as node (setpriv is in Debian's util-linux).
CMD ["sh", "-c", "chown -R node:node /app/data && exec setpriv --reuid=node --regid=node --init-groups node server/index.ts"]
