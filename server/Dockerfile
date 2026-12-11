FROM node:20-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
ENV PORT=8080 TRUST_PROXY=1 CELULAP_DATA_DIR=/data
VOLUME /data
EXPOSE 8080
USER node
CMD ["node", "server.js"]
