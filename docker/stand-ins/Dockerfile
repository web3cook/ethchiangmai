FROM node:24-alpine
RUN mkdir /data && chown node:node /data
COPY server.mjs /app/server.mjs
USER node
EXPOSE 3002
CMD ["node", "/app/server.mjs"]
