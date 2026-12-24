# syntax=docker/dockerfile:1

# Build stage pinned to the Go 1.27.5 multi-arch OCI index matching go.mod.
# 构建阶段固定为与 go.mod 一致的 Go 1.27.5 多架构 OCI 索引摘要。
FROM golang:1.27.5-alpine@sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d AS builder

ARG TARGETOS=linux
ARG TARGETARCH
ARG GOPROXY=https://proxy.golang.org,direct

ENV CGO_ENABLED=0 \
  GOTOOLCHAIN=local \
  GOPROXY=${GOPROXY}

WORKDIR /src

# Download and verify module dependencies before copying source for reproducible builds.
# 先下载并校验模块依赖再复制源码，以保证可复现构建与层缓存复用。
COPY go.mod go.sum ./
RUN go mod download && go mod verify

COPY cmd ./cmd
COPY internal ./internal
COPY migrations ./migrations

# Compile static api, migrate, and xcactl binaries with immutable permissions for nonroot execution.
# 编译静态 api、migrate 与 xcactl 二进制，并设置供非 root 只读执行的权限。
RUN arch="${TARGETARCH:-$(go env GOARCH)}" \
  && mkdir -p /out /rootfs/etc/xca/certs /rootfs/var/lib/xca/images \
  && chmod 0700 /rootfs/var/lib/xca /rootfs/var/lib/xca/images \
  && GOOS="${TARGETOS}" GOARCH="${arch}" go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w" -o /out/ ./cmd/api ./cmd/migrate ./cmd/xcactl \
  && chmod 0555 /out/api /out/migrate /out/xcactl /rootfs/etc/xca /rootfs/etc/xca/certs

# Minimal distroless runtime image (Debian 13) with CA certificates, tzdata, and nonroot user (65532:65532).
# 最小化 distroless 运行镜像（Debian 13），包含 CA 证书、时区数据与非 root 用户（65532:65532）。
FROM gcr.io/distroless/static-debian13:nonroot@sha256:8ce6dd87e9823c5b48dcfb2c8604714ccb351ce59607327bcc4957448da279b5

ARG IMAGE_VERSION=dev
ARG VCS_REF=unknown
ARG BUILD_DATE=unknown

LABEL org.opencontainers.image.title="XCA Portal Backend" \
  org.opencontainers.image.description="XCA Portal Go authentication API, database migrator, and invitation CLI" \
  org.opencontainers.image.url="https://github.com/XAUFE-CA/XCA-Portal" \
  org.opencontainers.image.source="https://github.com/XAUFE-CA/XCA-Portal" \
  org.opencontainers.image.vendor="XAUFE-CA" \
  org.opencontainers.image.licenses="MIT" \
  org.opencontainers.image.version="${IMAGE_VERSION}" \
  org.opencontainers.image.revision="${VCS_REF}" \
  org.opencontainers.image.created="${BUILD_DATE}"

COPY --from=builder --chown=0:0 /out/api /out/migrate /out/xcactl /usr/local/bin/
COPY --from=builder --chown=0:0 /rootfs/etc/xca /etc/xca
COPY --from=builder --chown=65532:65532 /rootfs/var/lib/xca /var/lib/xca

USER 65532:65532
WORKDIR /
EXPOSE 8080
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["/usr/local/bin/api", "--healthcheck=readyz"]

CMD ["/usr/local/bin/api"]
