# syntax=docker/dockerfile:1
# The built app on nginx (unprivileged, port 8080). Build-time settings, both optional (docs/deploy.md):
#   docker build -t smart-snack-web --build-arg VITE_API_URL=http://localhost:7860 --build-arg BASE_PATH=/ .
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Empty VITE_API_URL: the API is on the app's own origin.
ARG BASE_PATH=/
ARG VITE_API_URL=
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.31.7-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e
# Alpine security fixes released after the base image (Trivy fails the build on fixable HIGH/CRITICAL).
USER root
RUN apk upgrade --no-cache
USER 101
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
