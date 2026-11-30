# Imagen del puente: Node sin dependencias, que ejecuta el TypeScript directamente, con el usuario node (sin root).
FROM node:24-alpine
WORKDIR /app
COPY src ./src
ENV PORTS=80,443
EXPOSE 80 443
USER node
CMD ["node", "src/main.mts"]
