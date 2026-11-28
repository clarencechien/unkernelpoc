FROM node:24-bookworm AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY scripts/build.mjs ./scripts/build.mjs
COPY public ./public
RUN npm run build && sed -i '/<head>/a\    <meta name="unlinux-local-relay" content="/wisp/" />' dist/index.html && sed -i '/<div class="top-actions">/a\        <a class="tutorial-link" href="/research/">研究筆記</a>' dist/index.html

FROM caddy:2-alpine
COPY --from=builder /app/dist /srv/unlinux
COPY docker/web/Caddyfile /etc/caddy/Caddyfile
