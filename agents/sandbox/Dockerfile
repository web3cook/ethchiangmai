# A browser and nothing else. No keys are ever passed to this image.
FROM node:24-slim

RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY tsconfig.json ./
COPY sandbox ./sandbox

ENV CHROMIUM_PATH=/usr/bin/chromium SANDBOX_HOST=0.0.0.0
USER node
EXPOSE 3900
CMD ["node", "--import", "tsx", "sandbox/server.ts"]
