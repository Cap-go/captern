FROM oven/bun:1-alpine

WORKDIR /app

COPY package.json tsconfig.json ./
COPY src ./src
COPY migrations ./migrations

RUN mkdir -p /data

ENV PORT=8080 \
    HOST=0.0.0.0 \
    RINGOPS_DB_PATH=/data/ringops.sqlite

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1

CMD ["bun", "run", "src/bun-server.ts"]
