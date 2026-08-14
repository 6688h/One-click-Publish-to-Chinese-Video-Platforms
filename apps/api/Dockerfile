FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/storage/package.json packages/storage/package.json
RUN pnpm install --no-frozen-lockfile
COPY apps/api apps/api
COPY packages packages
RUN pnpm --filter @original-video/core build && pnpm --filter @original-video/storage build && pnpm --filter @original-video/database build && pnpm --filter @original-video/api build

FROM node:22-alpine
RUN apk add --no-cache ffmpeg && corepack enable
WORKDIR /app
COPY --from=build /app /app
EXPOSE 4000
CMD ["sh", "-c", "pnpm --filter @original-video/database exec prisma db push && pnpm --filter @original-video/database seed && node apps/api/dist/main.js"]
