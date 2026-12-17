FROM node:20-alpine
WORKDIR /app
COPY server/package.json server/
RUN npm --prefix server install --omit=dev
COPY server server
COPY client/dist client/dist
ENV PORT=4000
EXPOSE 4000
CMD ["node","server/src/index.js"]
