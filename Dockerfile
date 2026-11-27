# BolKhata needs no npm packages, so there is no install step to fail.
FROM node:22-alpine

WORKDIR /app

COPY package.json server.js llm.js ./
COPY public ./public

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

EXPOSE 3000

# Run as the unprivileged user that ships with the node image.
USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
