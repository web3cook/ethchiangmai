FROM node:24-alpine

WORKDIR /app

RUN apk add --no-cache postgresql-client

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node openapi.yaml tsconfig.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

USER node
EXPOSE 3001

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--import", "tsx", "src/index.ts"]
