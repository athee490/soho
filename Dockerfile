FROM node:22-slim AS workspace-build
WORKDIR /app
RUN npm install -g corepack@latest && corepack enable
COPY . .
RUN corepack pnpm install --frozen-lockfile
ARG VITE_AUTH_MODE=server
ARG VITE_API_BASE_URL=
ENV VITE_AUTH_MODE=${VITE_AUTH_MODE}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN test "$VITE_AUTH_MODE" = "server" || { echo "Refusing a production image without VITE_AUTH_MODE=server." >&2; exit 1; }
RUN corepack pnpm build

FROM node:22-slim AS api-runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
COPY --from=workspace-build /app/node_modules ./node_modules
COPY --from=workspace-build /app/package.json ./package.json
COPY --from=workspace-build /app/apps/api/package.json ./apps/api/package.json
COPY --from=workspace-build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=workspace-build /app/apps/api/dist ./apps/api/dist
COPY --from=workspace-build /app/apps/api/migrations ./apps/api/migrations
COPY --from=workspace-build /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=workspace-build /app/packages/contracts/dist ./packages/contracts/dist
USER node
EXPOSE 8080
CMD ["node", "apps/api/dist/server.js"]

FROM api-runtime AS worker-runtime
COPY --from=workspace-build /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=workspace-build /app/apps/worker/dist ./apps/worker/dist
USER node
CMD ["node", "apps/worker/dist/index.js"]

FROM nginx:1.27-alpine AS web-runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=workspace-build /app/apps/web/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -qO- http://127.0.0.1/healthz || exit 1
CMD ["nginx", "-g", "daemon off;"]
