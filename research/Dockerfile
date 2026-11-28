FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit
COPY pi.mjs search.mjs store.mjs portal.mjs ./
COPY ui ./ui
RUN mkdir -p /var/lib/unlinux-research && chown node:node /var/lib/unlinux-research
USER node
CMD ["node", "portal.mjs"]
