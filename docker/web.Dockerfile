# Built from the monorepo root: `docker build -f docker/web.Dockerfile .`
FROM node:22-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* ./
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm install --workspaces --include-workspace-root

FROM deps AS build
COPY . .
# Empty means browsers call "/api/..." on whatever address they used to reach
# the app. API_PROXY_TARGET is where this server forwards those calls (it is
# baked in at build time) and where server-rendered pages fetch from.
ARG NEXT_PUBLIC_API_URL=
ARG API_PROXY_TARGET=http://api:4000
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL API_PROXY_TARGET=$API_PROXY_TARGET
RUN npm run build:web

FROM base AS runner
ENV NODE_ENV=production HOSTNAME=0.0.0.0
ENV API_PROXY_TARGET=http://api:4000
COPY --from=build /app/apps/web/public ./apps/web/public
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static

EXPOSE 3000
CMD ["node", "apps/web/server.js"]
