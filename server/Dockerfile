FROM node:22-slim

WORKDIR /app

COPY package.json ./

RUN corepack enable && corepack prepare pnpm@11.3.0 --activate

RUN pnpm install --prod --ignore-scripts

COPY . .

# Cloud Run injects the PORT environment variable, defaulting to 8080
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "main.js"]
