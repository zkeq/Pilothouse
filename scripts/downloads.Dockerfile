FROM node:22-bookworm AS fetch
RUN apt-get update && apt-get install -y --no-install-recommends aria2
WORKDIR /opt/cache
COPY . .
RUN bash scripts/cache-downloads.sh fetch

FROM node:22-bookworm
COPY --from=fetch /opt/cache/download-index/ /opt/pilothouse-downloads/
