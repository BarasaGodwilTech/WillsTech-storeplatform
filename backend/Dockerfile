# Build this from the PROJECT ROOT (not the backend folder), e.g.:
#   docker build -f backend/Dockerfile -t willstechstore-backend .
# docker-compose.yml at the project root already does this for you.
FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

# Install backend dependencies first (better layer caching). `npm ci` = exactly the versions in package-lock.json.
COPY backend/package*.json backend/
RUN cd backend && npm ci --omit=dev && npm cache clean --force

# Copy the whole project (frontend + backend): server.js serves both.
COPY . .

# Run as the unprivileged "node" user (never as root). It needs to write uploaded photos / banner media when R2 is not used.
RUN mkdir -p public/hero public/images/products && chown -R node:node /app/public
USER node

WORKDIR /app/backend
EXPOSE 4000

# Docker restarts / stops routing to the container if the app stops answering.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# One process per container (scale by running more containers). On a plain server use `npm run start:cluster` or PM2 instead.
CMD ["node", "server.js"]
