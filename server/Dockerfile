# Build from the repository root: the server imports the generated program client from anchor/.
FROM node:24-slim
WORKDIR /app
COPY server/package.json server/pnpm-lock.yaml ./
RUN npx -y pnpm@11 install --prod --frozen-lockfile --ignore-workspace
COPY anchor/src/client/js anchor/src/client/js
COPY server/src server/src
RUN mkdir -p /data && chown node /data
USER node
WORKDIR /app/server
ENV NODE_ENV=production DB_PATH=/data/ekor.db PORT=8787
CMD ["node", "--import", "tsx", "src/index.ts"]
