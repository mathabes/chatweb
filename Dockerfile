FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV VITE_HOSTED=true
RUN npm run build

FROM alpine:3.21
RUN apk add --no-cache libstdc++ ca-certificates
ENV NODE_ENV=production PORT=3000
WORKDIR /app
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=build /app/dist ./dist
COPY --from=build /app/server.mjs ./server.mjs
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
