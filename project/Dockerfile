FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /usr/src/app
COPY package.json ./
COPY shared/package.json shared/package.json
COPY backend/package.json backend/package.json
COPY backend/prisma backend/prisma
RUN npm install --production=false
COPY shared shared
COPY backend backend
RUN npm run build --workspace=shared
RUN npm run build --workspace=backend
EXPOSE 3000
CMD ["sh","-c","npx prisma migrate deploy --schema backend/prisma/schema.prisma && node backend/dist/main"]
