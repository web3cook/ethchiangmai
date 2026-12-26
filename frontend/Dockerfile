FROM node:24-alpine AS base
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
# The wallet packages ship native websocket addons that are optional, so skip their build scripts.
RUN npm ci --ignore-scripts

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# `next build` writes NEXT_PUBLIC_* values into the browser code, so pass them as build arguments.
ARG NEXT_PUBLIC_DATA_MODE
ARG NEXT_PUBLIC_API_BASE_URL
ARG NEXT_PUBLIC_DEMO_MODE
ARG NEXT_PUBLIC_CHAIN_ID
ARG NEXT_PUBLIC_RPC_URL
ARG NEXT_PUBLIC_USDC_ADDRESS
ARG NEXT_PUBLIC_ESCROW_ADDRESS
ARG NEXT_PUBLIC_MOCK_ARBITRATOR_ADDRESS
ARG NEXT_PUBLIC_WC_PROJECT_ID
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM base
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=builder --chown=node:node /app ./
USER node
EXPOSE 3000
CMD ["npm", "run", "start"]
