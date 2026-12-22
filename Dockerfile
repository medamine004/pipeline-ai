# syntax=docker/dockerfile:1
# Pipeline AI: one container serving the REST API and the web app, with SQLite on a volume.

# ---- build the web app (talks to this server, not the in-browser demo) ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN VITE_BACKEND=server npx vite build

# ---- runtime: production dependencies only, non-root ----
FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 DATABASE_PATH=/data/pipeline-ai.db STATIC_DIR=/app/dist
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY src/core ./src/core
COPY --from=build /app/dist ./dist
RUN rm -f server/*.test.ts && mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -qO- http://127.0.0.1:8080/api/v1/health || exit 1
CMD ["node", "server/main.ts"]
