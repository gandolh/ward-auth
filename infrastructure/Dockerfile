FROM node:26.15.0-alpine AS deps
# better-sqlite3 13 ships Node-API prebuilds including linuxmusl-x64, so this is
# a fallback rather than the normal path — but a version bump that drops the
# musl prebuild would otherwise fail the build with a cryptic node-gyp error.
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY api/package.json ./api/
COPY ui/package.json ./ui/
# The lockfile links domutils to this folder; without it npm ci leaves a link that leads nowhere.
COPY vendor/domutils-compat ./vendor/domutils-compat
RUN npm ci -w @ward/api --include-workspace-root

FROM deps AS builder
COPY api ./api
RUN npm run build -w @ward/api

FROM node:26.15.0-alpine AS proddeps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json ./api/
COPY ui/package.json ./ui/
COPY vendor/domutils-compat ./vendor/domutils-compat
RUN npm ci --omit=dev -w @ward/api --include-workspace-root
# Drop native build intermediates and the prebuilds for operating systems this
# image can never be.
#
# Deliberately a BLACKLIST of foreign platforms rather than a whitelist of the
# ones to keep. The first version of this was a whitelist, and it silently
# deleted everything: better-sqlite3 ships prebuilds as FILES
# (`prebuilds/linuxmusl-x64.node`), not as directories, so a `case` matching
# bare names like `linux-x64` matched nothing and the else-branch removed the
# lot. The image built clean and then crash-looped on
# `Cannot find module .../build/Release/better_sqlite3.node`, because with no
# prebuild left the loader falls back to a compiled binding that was never
# built. Keeping every linux prebuild costs a few megabytes; getting this wrong
# costs a boot.
RUN cd node_modules \
 && find . -name '*.o' -delete \
 && find . -type d -name obj.target -prune -exec rm -rf {} + \
 && rm -rf better-sqlite3/deps better-sqlite3/src \
 && find . -type d -name prebuilds -exec sh -c \
      'rm -f "$1"/darwin-*.node "$1"/win32-*.node "$1"/android-*.node' _ {} \;

FROM node:26.15.0-alpine AS prod
LABEL org.opencontainers.image.title="Ward" \
      org.opencontainers.image.description="The estate's identity service"
WORKDIR /app
COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=builder /app/api/dist ./api/dist
COPY package.json ./
COPY api/package.json ./api/
RUN find ./api/dist -name '*.test.js' -delete \
 && find ./api/dist -name '*.test.js.map' -delete \
 && rm -f ./api/dist/db/test-support.js ./api/dist/db/test-support.js.map \
 && rm -rf ./api/dist/integration
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8791 \
    WARD_DB_PATH=/data/ward.db \
    WARD_SIGNING_KEY_PATH=/data/signing-key.pem \
    WARD_MAIL_FILE_DIR=/data/mail
VOLUME /data
EXPOSE 8791
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD wget -qO- "http://127.0.0.1:${PORT}/health" || exit 1
CMD ["node", "api/dist/server.js"]
