FROM node:22-alpine AS client
WORKDIR /src/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

FROM golang:1.26-alpine AS server
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/ligacoes ./cmd/server

FROM alpine:3.22
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=server /out/ligacoes ./ligacoes
COPY --from=client /src/client/dist ./client/dist
VOLUME /data
EXPOSE 8080
CMD ["./ligacoes", "-db", "/data/wacalls.db", "-recordings", "/data/gravacoes"]
