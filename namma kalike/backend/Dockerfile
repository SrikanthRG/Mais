FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY backend/package.json ./backend/package.json
RUN npm install --prefix backend --omit=dev

COPY backend ./backend

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "backend/server.js"]
