FROM node:24-alpine

WORKDIR /app

COPY api/lib/mobileconfig.js ./api/lib/mobileconfig.js
COPY api/lib/placeholder-root-ca.pem ./api/lib/placeholder-root-ca.pem
COPY assets/icon-locketgold.svg ./assets/icon-locketgold.svg
COPY assets/locket_gold.jpg ./assets/locket_gold.jpg
COPY assets/welcome_banner_wide.jpg ./assets/welcome_banner_wide.jpg
COPY portal ./portal

RUN mkdir -p /app/portal/data /app/ca && chown -R node:node /app

USER node

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0

EXPOSE 3000

CMD ["node", "portal/server.js"]
