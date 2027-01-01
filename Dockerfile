FROM oven/bun:1-slim AS web
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
# Ditampilkan di panduan Cloudflare pada Console.
COPY worker/manual /worker/manual
RUN bun run build

FROM rust:1-slim-trixie AS server
WORKDIR /app/server
COPY server/Cargo.toml server/Cargo.lock ./
# Dependensi di-build terpisah supaya perubahan kode tidak mengulang semuanya.
RUN mkdir src && echo 'fn main(){}' > src/main.rs && cargo build --release --locked && rm -r src
COPY server/src ./src
COPY --from=web /web/dist /app/web/dist
RUN touch src/main.rs && cargo build --release --locked

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=cloudflare/cloudflared:2026.12.2 /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY --from=server /app/server/target/release/mailto-server /usr/local/bin/mailto-server
ENV HOME=/tmp
USER 10002
CMD ["mailto-server", "/etc/mailto/config.toml"]
