FROM denoland/deno:alpine-2.8.0
WORKDIR /app
COPY deno.json main.ts ./
RUN deno cache main.ts
COPY . .
EXPOSE 3000
CMD ["deno", "task", "start"]
