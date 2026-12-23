FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src/champions.js src/ddragon.js ./src/
COPY web/server.js ./web/
COPY web/dist/ ./web/dist/
USER 1000:1000
ENV TZ=Europe/Paris
EXPOSE 3013
CMD ["node","web/server.js"]
