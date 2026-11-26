
FROM node:22-bookworm-slim

WORKDIR /app

# Copy package files first for efficient dependency installation
COPY package.json ./package.json
COPY server/package*.json ./server/

# Install production dependencies
RUN npm ci --omit=dev --prefix server

# Copy backend source code
COPY server/src ./server/src

WORKDIR /app/server

ENV NODE_ENV=production

EXPOSE 4000

CMD ["npm", "start"]
