FROM oven/bun:1-slim AS web
WORKDIR /web
COPY web/package.json web/bun.lock ./
RUN bun install --frozen-lockfile
COPY web/ ./
# Shown in the Cloudflare guide inside the app.
COPY worker/manual /worker/manual
RUN bun run build

# Alpine gives a static binary, so the same one works in this image and, through install.sh, on any distro.
FROM rust:1-alpine AS server
RUN apk add --no-cache musl-dev make perl
WORKDIR /app/server
COPY server/Cargo.toml server/Cargo.lock ./
# Dependencies are built separately so a code change does not rebuild everything.
RUN mkdir src && echo 'fn main(){}' > src/main.rs && cargo build --release --locked && rm -r src
COPY server/src ./src
COPY --from=web /web/dist /app/web/dist
# The release workflow sets this from the tag, without "v".
ARG VERSION=
RUN touch src/main.rs && MAILTO_VERSION=$VERSION cargo build --release --locked

FROM cloudflare/cloudflared:2026.12.2 AS cloudflared
FROM rustfs/rustfs:1.1.0 AS rustfs

# Packages for install.sh: docker build --target packages --output packages .
FROM alpine:3 AS pack
ARG TARGETARCH
RUN apk add --no-cache binutils
COPY --from=server /app/server/target/release/mailto-server /p/bin/mailto-server
COPY --from=cloudflared /usr/local/bin/cloudflared /p/bin/cloudflared
COPY --from=rustfs /usr/bin/rustfs /r/bin/rustfs
COPY LICENSE /p/
RUN strip /p/bin/mailto-server /r/bin/rustfs && mkdir /out \
  && tar -czf /out/mailto-linux-$TARGETARCH.tar.gz -C /p . && tar -czf /out/rustfs-linux-$TARGETARCH.tar.gz -C /r . \
  && cd /out && for f in *.tar.gz; do sha256sum "$f" > "$f.sha256"; done
FROM scratch AS packages
COPY --from=pack /out /

FROM alpine:3
LABEL org.opencontainers.image.title="Mailto" \
      org.opencontainers.image.authors="Gilang Adi S" \
      org.opencontainers.image.source="https://github.com/gilang-as/mailto" \
      org.opencontainers.image.url="https://apps.gilang.dev/apps/mailto" \
      org.opencontainers.image.licenses="MIT"
RUN apk add --no-cache ca-certificates
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY --from=server /app/server/target/release/mailto-server /usr/local/bin/mailto-server
# So a new volume on /data can be written right away.
RUN install -d -o 10002 -g 10002 /data
ENV HOME=/tmp MAILTO_INSTALL=docker
USER 10002
CMD ["mailto-server", "/etc/mailto/config.toml"]
