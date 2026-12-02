# Repo-root image, so a Railway service needs no Root Directory setting: the
# Dockerfile is at the root, it copies only the game, and the start command is
# the default.
#
# The game is one static HTML file served by a zero-dependency Node server.
#
# One thing to keep true: conquest/data/world.json must be in the image. An
# unanchored "data" pattern in .dockerignore silently removed it, so the build
# succeeded and the container then crashed on the first request.
FROM node:22-alpine

WORKDIR /app
COPY conquest/ ./

# Fail the build, not the deployment, if the world data is missing.
RUN test -s /app/data/world.json || (echo "missing data/world.json" && exit 1)
RUN test -s /app/index.html || (echo "missing index.html" && exit 1)

ENV NODE_ENV=production
# Railway assigns PORT at runtime; 8080 is only the fallback for a local run.
ENV PORT=8080
EXPOSE 8080

# server.js binds 0.0.0.0 and reads PORT from the environment.
CMD ["node", "server.js"]
