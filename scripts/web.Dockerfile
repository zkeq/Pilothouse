FROM node:22-bookworm
WORKDIR /opt/pilothouse-web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
