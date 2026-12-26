FROM node:24-slim

WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node tsconfig.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node sandbox ./sandbox
COPY --chown=node:node skills ./skills
RUN mkdir -p /data /out && chown node:node /data /out

ENV DATA_DIR=/data OUT_DIR=/out
USER node
CMD ["node", "--import", "tsx", "src/main.ts"]
