FROM node:26-slim AS deps

WORKDIR /app

RUN npm install -g pnpm@11.3.0

COPY package.json ./

RUN pnpm install --prod --ignore-scripts

FROM node:26-slim

WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node . .

# Cloud Run injects the PORT environment variable, defaulting to 8080
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

USER node

CMD ["node", "main.js"]
