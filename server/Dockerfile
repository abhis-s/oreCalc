FROM node:26-alpine AS deps

WORKDIR /repo

RUN npm install -g pnpm@11.3.0

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY scripts/ensure-pnpm.js ./scripts/
COPY server/package.json ./server/

RUN pnpm --filter clashcalc-server deploy --prod --frozen-lockfile --ignore-scripts --legacy /prod

FROM node:26-alpine

WORKDIR /app

# Strip runtime package managers not needed to execute node main.js
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

COPY --from=deps /prod/node_modules ./node_modules
COPY server/ ./

# Cloud Run injects the PORT environment variable, defaulting to 8080
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

USER node

CMD ["node", "main.js"]
