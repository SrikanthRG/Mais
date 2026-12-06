FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY backend/package.json ./backend/package.json
RUN npm install --prefix backend --omit=dev

COPY backend/curriculum-data.js ./backend/curriculum-data.js
COPY backend/server.js ./backend/server.js
COPY backend/demo-accounts.js ./backend/demo-accounts.js
COPY backend/tests ./backend/tests

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "backend/server.js"]
