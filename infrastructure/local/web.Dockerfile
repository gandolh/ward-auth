FROM node:26.15.0-alpine AS ui
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY api/package.json ./api/
COPY ui/package.json ./ui/
RUN npm ci -w @ward/ui --include-workspace-root
COPY ui ./ui
RUN npm run build -w @ward/ui

FROM caddy:2-alpine
COPY infrastructure/local/Caddyfile /etc/caddy/Caddyfile
COPY --from=ui /app/ui/dist /srv/ward
