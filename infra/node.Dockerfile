# API and worker. Build from the root of the repository:
#   docker build -f infra/node.Dockerfile --target api -t civique-api .
FROM node:22-alpine AS build
WORKDIR /app
RUN apk add --no-cache openssl
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY services/api/package.json services/api/
COPY services/worker/package.json services/worker/
COPY packages packages
RUN npm ci
COPY services services
COPY tsconfig*.json ./
RUN npm run prisma:generate --workspace=services/api && npm run build:api && npm run build:worker && npm prune --omit=dev && rm -rf apps

FROM node:22-alpine AS base
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache openssl
COPY --from=build --chown=node:node /app ./
USER node

FROM base AS worker
CMD ["node", "services/worker/dist/index.js"]

FROM base AS api
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:5000/health || exit 1
CMD ["node", "services/api/dist/server.js"]
