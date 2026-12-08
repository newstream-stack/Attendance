FROM node:20-alpine AS base
WORKDIR /app
COPY package*.json ./

# Development stage — Vite dev server with hot reload
FROM base AS development
RUN npm install
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "3000"]

# Build stage
FROM base AS build
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm ci
COPY . .
RUN npm run build

# Production stage — serve SPA + reverse proxy /api via nginx
FROM nginx:alpine AS production
ENV NGINX_PORT=80 \
    BACKEND_UPSTREAM=http://attendance-backend:4000 \
    NGINX_ENVSUBST_FILTER="^(NGINX_PORT|BACKEND_UPSTREAM)$"
COPY --from=build /app/dist /usr/share/nginx/html
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/templates/default.conf.template
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD sh -c 'wget -qO- http://127.0.0.1:${NGINX_PORT:-80}/nginx-health >/dev/null 2>&1 || exit 1'
CMD ["nginx", "-g", "daemon off;"]
