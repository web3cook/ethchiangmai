# Holds the contracts and Foundry. It has no default action, so running it cannot deploy anything by accident.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM ghcr.io/foundry-rs/foundry:v1.5.1
USER root
RUN mkdir -p /app /deployments /keeper && chown foundry:foundry /app /deployments /keeper
USER foundry
WORKDIR /app
COPY --from=deps --chown=foundry:foundry /app/node_modules ./node_modules
COPY --chown=foundry:foundry . .
RUN mkdir -p deployments && forge build src script

ENTRYPOINT []
CMD ["forge", "--version"]
