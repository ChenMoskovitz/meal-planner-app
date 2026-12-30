# ---- Build stage ----
# A full Node image, used only to install dependencies and run the build.
# Nothing from this stage ships in the final image — it's discarded once
# the build output is copied out of it below.
FROM node:24-alpine AS build

# Every instruction below runs relative to /app inside the container.
WORKDIR /app

# Copy just the dependency manifests first, before the rest of the source.
# Docker caches each layer: as long as these two files don't change, the
# "npm ci" layer below is reused instead of reinstalling on every build.
COPY package.json package-lock.json ./

# Installs the exact versions pinned in package-lock.json. Faster and more
# reproducible than "npm install", which can shift versions.
RUN npm ci

# Now copy the rest of the source — components, utils, index.html, etc.
COPY . .

# Vite inlines every VITE_* variable into the built JavaScript at build
# time (import.meta.env.VITE_X becomes a literal string in the bundle).
# There's no server reading them at runtime, so they can't be passed as
# plain container environment variables — they have to be available here,
# before "npm run build" runs. ARG makes them settable from the
# "docker build --build-arg" command.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_EDAMAM_FOOD_ID
ARG VITE_EDAMAM_FOOD_KEY
# Optional: Sentry error tracking. Leave it unset and the app just doesn't
# report errors — nothing checks for it, so an empty value is never an error.
ARG VITE_SENTRY_DSN

# Vite's build step reads process.env, not Docker's ARG values directly —
# ARG only exists at build time and isn't automatically exported as a
# shell environment variable, so each one is re-declared as ENV here.
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_EDAMAM_FOOD_ID=$VITE_EDAMAM_FOOD_ID \
    VITE_EDAMAM_FOOD_KEY=$VITE_EDAMAM_FOOD_KEY \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN

# Produces the static site (HTML/CSS/JS) in /app/dist.
RUN npm run build

# ---- Serve stage ----
# A fresh, much smaller image. None of Node, npm, or node_modules from the
# build stage above end up here — only nginx and the static files it serves.
FROM nginx:alpine

# Pulls just the build output from the "build" stage by name — nothing
# else from that stage crosses over.
COPY --from=build /app/dist /usr/share/nginx/html

# This is a single-page app: React Router handles routes like /recipes or
# /pantry entirely in the browser. nginx's default config has no idea
# those paths exist and would 404 a direct request or a page refresh on
# them. This file (added below) tells nginx to serve index.html for any
# path it doesn't recognize, and lets the app's own router take it from
# there — the same fallback Vercel already does for the live deployment.
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Documents which port the app listens on inside the container. This line
# alone doesn't publish anything — "docker run -p 8080:80" does that.
EXPOSE 80

# No CMD needed: the base nginx:alpine image already starts nginx in the
# foreground when the container runs.
