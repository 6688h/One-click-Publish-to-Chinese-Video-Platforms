FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/worker/package.json apps/worker/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/storage/package.json packages/storage/package.json
RUN pnpm install --no-frozen-lockfile
COPY apps/worker apps/worker
COPY packages packages
RUN pnpm --filter @original-video/core build && pnpm --filter @original-video/storage build && pnpm --filter @original-video/database build && pnpm --filter @original-video/worker build

FROM node:22-alpine
RUN apk add --no-cache ffmpeg && corepack enable
WORKDIR /app
COPY --from=build /app /app
CMD ["node", "apps/worker/dist/main.js"]

