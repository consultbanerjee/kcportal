FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package*.json server.js store.js push.js sites.json ./
COPY public ./public
ENV NODE_ENV=production DATA_DIR=/data PORT=3400
VOLUME /data
USER node
EXPOSE 3400
CMD ["node", "server.js"]
