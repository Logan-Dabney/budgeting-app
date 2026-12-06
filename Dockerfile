# syntax=docker/dockerfile:1
# One image: builds the React app, then runs the server that also serves it.

# 1) Build the web app.
FROM node:26-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# 2) Install the server's production dependencies.
FROM node:26-slim AS server-deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 3) The image that runs.
FROM node:26-slim
ENV NODE_ENV=production \
    PORT=8787 \
    # Inside a container the server must listen on all interfaces to be reachable.
    # compose.yaml publishes the port on 127.0.0.1 of the host only.
    HOST=0.0.0.0 \
    # The SQLite database lives on a volume so it survives rebuilds.
    DATABASE_PATH=/data/budget.db
WORKDIR /app/server
COPY --from=server-deps /app/server/node_modules ./node_modules
COPY server/ ./
COPY --from=web /app/web/dist /app/web/dist
# Run as the unprivileged "node" user. /data is created here so a new volume
# mounted on it is owned by that user.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "src/index.ts"]
