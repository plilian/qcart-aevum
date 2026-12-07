# QCart — one image, three roles (server | providers | web), selected by the command in docker-compose.yml.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/providers/package.json apps/providers/
COPY apps/web/package.json apps/web/
COPY packages/mcp/package.json packages/mcp/
COPY examples/agent-ts/package.json examples/agent-ts/
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
# Next.js fixes the /api proxy target (rewrites) at build time, so it must point at the API container here.
ARG API_URL=http://server:4000
ENV NEXT_TELEMETRY_DISABLED=1 API_URL=${API_URL}
RUN npm run build -w apps/server && npm run build -w apps/providers && npm run build -w apps/web

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app /app
RUN cp apps/server/src/db/schema.sql apps/server/dist/db/schema.sql
EXPOSE 3000 4000 4100
CMD ["node", "apps/server/dist/index.js"]
