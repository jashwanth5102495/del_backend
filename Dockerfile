FROM node:22-alpine
WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml .npmrc ./
COPY vendor/ ./vendor/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm db:generate && pnpm build

ENV NODE_ENV=production
EXPOSE 4000
COPY start.sh ./start.sh
RUN chmod +x start.sh
CMD ["sh", "start.sh"]
