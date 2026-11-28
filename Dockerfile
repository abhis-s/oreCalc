FROM node:22-slim AS builder

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@11.3.0 --activate

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
# Copy server's package.json since pnpm workspace requires it to build dependency graph
COPY server/package.json ./server/
COPY scripts/ensure-pnpm.js ./scripts/

RUN pnpm install --frozen-lockfile

COPY . .

ARG TAG_NAME
ENV TAG_NAME=$TAG_NAME
ENV VERBOSE=true
ENV IMAGE_OPTIMIZER_CACHE=false
RUN pnpm run build -- --no-cache

FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
