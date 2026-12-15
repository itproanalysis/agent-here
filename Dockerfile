FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src ./src
COPY public ./public
USER node
ENV NODE_ENV=production PORT=8080 AGENT_HERE_BIND=0.0.0.0 AGENT_HERE_TRUST_PROXY=1
CMD ["node","src/http.js"]
