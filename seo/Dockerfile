FROM node:22-alpine AS build
WORKDIR /site
COPY package.json site.config.json pricing.snapshot.json ./
COPY scripts ./scripts
COPY src ./src
COPY assets ./assets
RUN node scripts/build.mjs

FROM nginx:stable-alpine
COPY deploy/nginx-container.conf /etc/nginx/conf.d/default.conf
COPY --from=build /site/dist/ /usr/share/nginx/html/
EXPOSE 80