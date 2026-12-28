# A plain Node image. Unlike the frontend's Dockerfile, there's no build
# stage here — this package is plain JS with no bundler, so the source
# just runs as-is.
FROM node:24-alpine

# Everything below runs relative to /app inside the container.
WORKDIR /app

# Copy just the dependency manifests first, so Docker can cache this layer
# and skip reinstalling when only source code changes later.
COPY package.json package-lock.json ./

# Installs the exact versions pinned in package-lock.json.
RUN npm ci

# Now copy the rest of this package's source (server.js, create-server.js,
# supabase.js, and so on).
COPY . .

# No ARG/ENV for credentials here, unlike the frontend image: this is a
# running Node process, not a static bundle baked once at build time. It
# reads Supabase and Edamam credentials from the environment when it
# actually starts — supplied with "docker run -e" or "--env-file" — the
# same way it already reads them from process.env outside Docker.

# No EXPOSE either: there's no port to publish. An MCP server speaks
# JSON-RPC over stdin/stdout, not HTTP — the client (Claude Desktop,
# Claude Code) starts this process and talks to those pipes directly,
# the same way it would talk to "node server.js" run outside Docker.

# Starts the server. The base image runs this in the foreground, which
# is what keeps stdin/stdout free for the MCP client to use as the
# protocol channel.
CMD ["node", "server.js"]
