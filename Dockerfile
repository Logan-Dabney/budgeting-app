# One image: builds the React app, then runs the server that also serves it.
FROM node:22-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=web /app/web/dist /app/web/dist
# The SQLite database lives on a mounted volume so it survives redeploys.
ENV DATABASE_PATH=/data/budget.db
# Inside a container the server must listen on all interfaces to be reachable.
ENV HOST=0.0.0.0
EXPOSE 8787
CMD ["node", "src/index.js"]
