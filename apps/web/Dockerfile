# Build from the repository root after building apps/client/dist-web.
# Both stages use the target platform selected by docker buildx.
FROM rust:1.98.1-bookworm AS build
WORKDIR /src
COPY Cargo.toml release-version.json release-source.txt release-public-key.txt release-redirect-hosts.json ./
COPY crates/ ./crates/
COPY apps/web/Cargo.toml apps/web/Cargo.lock apps/web/build.rs ./apps/web/
COPY apps/web/src/ ./apps/web/src/
COPY apps/client/dist-web/ ./apps/client/dist-web/
RUN cargo build --manifest-path apps/web/Cargo.toml --release --features embed-web --locked

FROM debian:bookworm-slim
RUN echo docker > /etc/iori-web-install-mode \
    && chmod 0444 /etc/iori-web-install-mode \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 0700 -o 10001 -g 10001 /data
COPY --from=build /src/apps/web/target/release/iori-web /usr/local/bin/iori-web
ENV XDG_DATA_HOME=/data
USER 10001:10001
VOLUME ["/data"]
EXPOSE 8787
ENTRYPOINT ["iori-web"]
CMD ["serve"]
