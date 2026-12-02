# Playwright base image includes Chromium + system libs for headless URL scanning on Render
FROM mcr.microsoft.com/playwright:v1.49.0-noble

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV RENDER=true
ENV PORT=4000

EXPOSE 4000

CMD ["npm", "start"]
