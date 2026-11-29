# Repo-root image so a Railway/GitHub deploy needs no settings at all.
#
# The game lives in conquest/ and is a single static HTML file served by a
# zero-dependency Node server. Copying that folder to /app means the service
# root, the Dockerfile and the start command are all the defaults, which is the
# difference between a one-click deploy and a "find Root Directory" hunt.
FROM node:22-alpine
WORKDIR /app
COPY conquest/ ./
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
# One replica on purpose: rooms live in memory, so every player has to reach the
# same process.
CMD ["node", "server.js"]
