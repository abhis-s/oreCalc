FROM node:26-slim AS builder

WORKDIR /app

RUN npm install -g pnpm@11.3.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
# Copy server's package.json since pnpm workspace requires it to build dependency graph
COPY server/package.json ./server/
COPY scripts/ensure-pnpm.js ./scripts/

# Only frontend dependencies are needed here because Stage 2 serves built static assets
RUN pnpm install --filter . --prod --frozen-lockfile

COPY . .

ARG TAG_NAME
ARG COMMIT_SHA
ENV TAG_NAME=$TAG_NAME
ENV COMMIT_SHA=$COMMIT_SHA
ENV VERBOSE=true
ENV I18N_STRICT_DE=0
RUN pnpm run build

FROM nginx:stable-alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
