FROM node:22-bookworm-slim

WORKDIR /app

# Build tools allow optional better-sqlite3 native build for local/volume SQLite mode.
# When deploying externally with DATABASE_URL (PostgreSQL), pg (pure JS) is used automatically.
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY backend/package.json ./backend/package.json
RUN npm install --prefix backend --omit=dev

COPY --chown=node:node backend ./backend

RUN mkdir -p /data /app/backend/data \
  && chown -R node:node /data /app/backend/data

ENV NODE_ENV=production
EXPOSE 3000
USER node

CMD ["node", "backend/server.js"]
