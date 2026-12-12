# One image for every process. The command selects the role:
#   all      web app and worker (default)
#   web      web app only (port 3000)
#   worker   background jobs, such as the directory sync
#   migrate  apply database migrations, then exit

FROM node:26.14.0-bookworm-slim AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS deps
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY . .
RUN npm run build
# Release builds upload the source maps of the server and the web app to
# Sentry, which finds them by the debug IDs the build wrote into the bundles
# (scripts/inject-debug-ids.mjs). Without the token, nothing is uploaded.
ARG SENTRY_ORG=""
ARG SENTRY_PROJECT=""
RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
    if [ -n "$SENTRY_AUTH_TOKEN" ]; then \
      export SENTRY_CLI_NO_TELEMETRY=1 SENTRY_CLI_NO_UPDATE_CHECK=1 \
      && node_modules/.bin/sentry sourcemap upload apps/server/dist \
      && node_modules/.bin/sentry sourcemap upload apps/web/dist; \
    fi \
    && find apps/web/dist -type f -name '*.map' -delete

FROM base AS prod-deps
RUN npm ci --omit=dev --workspace @hub/server --include-workspace-root=false --no-audit --no-fund

FROM node:26.14.0-bookworm-slim AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat \
    FILES_DIR=/data/files
WORKDIR /app
# The Handbook's uploads; mount a volume here (compose.yaml). The only
# place the app writes, besides /tmp.
RUN mkdir -p /data/files && chown -R node:node /data
# The code stays owned by root: the app runs as node and cannot change it,
# so a flaw that lets it write files cannot plant code that runs next start.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/server/package.json ./apps/server/package.json
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/drizzle ./apps/server/drizzle
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
# The release workflow sets the version; images built from source have none.
ARG APP_VERSION=""
ENV APP_VERSION=${APP_VERSION}
USER node
EXPOSE 3000
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["all"]
