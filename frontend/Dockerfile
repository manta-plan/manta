# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

#   docker build -t manta-frontend frontend
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public public
COPY src src
# The commit and date shown in the About dialog (see vite.config.ts). The build
# context has no .git, so .github/workflows/publish-images.yml passes them in;
# unset, the dialog shows "unknown".
ARG GIT_COMMIT
ARG GIT_COMMIT_DATE
RUN pnpm build

# Serves the static build, forwards /v1 to BACKEND_URL and checks and forwards
# the Quack requests of a datarecord session (see Caddyfile).
FROM caddy:2.11-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
ENV BACKEND_URL=http://backend:8000
EXPOSE 80
