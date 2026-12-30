# Meal Planner

[![Tests](https://github.com/ChenMoskovitz/meal-planner-app/actions/workflows/tests.yml/badge.svg?branch=main&event=push)](https://github.com/ChenMoskovitz/meal-planner-app/actions/workflows/tests.yml)

A weekly dinner planner that turns a plan into a shopping list. Pick recipes for each day, set nutrition goals, and get the aggregated ingredient list for the week — scaled to how many people you're cooking for.

**[Live app](https://meal-planner-app-ruby-ten.vercel.app)** · React + Supabase · 260 automated tests

Try it without signing up — a demo household, already planned for the week:

> **Email:** `demo@mealplanner.app`
> **Password:** `MealPlannerDemo2026!`

It's a real account like any other, seeded with its own recipes, pantry and week — isolated from every other account by the same row-level security that backs the rest of the app, not by special-casing the demo. The credentials are public, so anything in it is fair game to edit; a [scheduled job](.github/workflows/reset-demo.yml) wipes and reseeds it daily, which also rolls the plan over to the new week every Sunday.

![The weekly plan: seven day cards with their meals, a leftovers badge, and the shopping manager below](docs/screenshot.png)

## What it does

- **Weekly plan** — a main, side and vegetable side per day, with leftovers shown when a recipe makes more than you planned for
- **Recipes** — ingredients, instructions, photos, and per-serving nutrition calculated from the ingredient data
- **Pantry** — ingredients with nutrition pulled from the [Edamam](https://developer.edamam.com/) food database
- **Nutrition goals** — daily targets, with a weekly summary showing average calories, protein, fibre and fat against them
- **Shopping list** — totals every ingredient across the week. A recipe cooked twice is bought for twice, and amounts scale by the recipe's serving count
- **MCP server** — lets an AI assistant read the planner, so you can ask *"what recipes do I have?"* in Claude Desktop (see below)

## Stack

| | |
|---|---|
| Frontend | React 18, Vite 6, React Router 7, Tailwind CSS 4 |
| Backend | Supabase — Postgres, Auth, Storage, and realtime subscriptions |
| External data | Edamam food database for ingredient nutrition |
| Hosting | Vercel |

Colour, type and spacing are defined as design tokens in `@theme` (`src/index.css`) rather than as utility classes picked per component, so the palette is one system instead of twenty local decisions.

## How it's tested

Three suites, each covering what the others can't, all gating every pull request — and all run again nightly on a schedule, so a dependency update or an external API change gets caught before a push does:

| Suite | Count | Tool | What it covers |
|---|---|---|---|
| Unit | 41 | Vitest | Shopping-list and nutrition arithmetic, week-date handling. Pure functions, extracted from components specifically so they could be tested without a database |
| End-to-end | 34 | Playwright (Python) | The real app against real Supabase — signing in, creating recipes, planning a week, building the list |
| Protocol | 185 | `node:test` | The MCP server, driven over JSON-RPC as a client would |

Two deliberate choices in there:

**Accessibility is a build gate, not a checklist.** `tests/tests/test_accessibility.py` runs axe-core against every route and fails CI on any WCAG 2.1 A/AA violation. When it was added it immediately caught 38 labels at 2.5:1 contrast where AA needs 4.5:1, two form fields whose visible `<label>` was never associated with its input, and seven identical unnamed `<select>` elements.

**The E2E suite signs in once.** It used to drive the login form in every test, which tripped Supabase's auth rate limit; now one session is captured and replayed, and the shared test account is cleaned at the *start* of each run so a crashed run is repaired by the next one rather than poisoning it.

**The nightly run isn't just a tripwire.** Besides catching drift between pushes, it exercises the real Supabase project daily, which keeps it from auto-pausing on the free tier when the repo goes quiet for a while.

## Running it

Requires Node 24 and a Supabase project.

```bash
npm install
cp .env.example .env    # then fill in the values below
npm run dev
```

`.env.example` lists every variable with a note on what reads it. The app needs the
Supabase pair plus two Edamam key pairs — one for the food database that backs
ingredient search, one for the nutrition analysis API.

```bash
npm test          # unit tests
npm run build     # production build
```

The Playwright suite additionally needs `TEST_USER_EMAIL` and `TEST_USER_PASSWORD` for a seeded Supabase account, and a dev server running:

```bash
pip install -r tests/requirements.txt
playwright install chromium
npm run dev &
pytest tests/ -v
```

> The E2E suite **deletes every row owned by `TEST_USER_*`** at the start of each run. Point it at a throwaway account, never your own.

## Error tracking

[Sentry](https://sentry.io) (free tier) reports crashes — both the ones React's
error boundary catches, and the ones caught around Supabase/Edamam calls
throughout the app — to a dashboard instead of only to whoever's browser console
happened to be open. It's entirely optional: without a `VITE_SENTRY_DSN` set,
error tracking is simply off and nothing else changes.

```bash
# .env
VITE_SENTRY_DSN=https://xxxxx@xxxxx.ingest.sentry.io/xxxxx
```

Get one by creating a free Sentry account, making a new project (platform:
React), and copying the DSN it gives you. No session replay and no
performance tracing are enabled — just exception reports — and no user
information (email, id, IP) is ever attached to them.

## Docker

Both packages have a Dockerfile — a second way to run either one that isn't Vercel or a bare `npm` install.

**The app.** Vite inlines every `VITE_*` variable into the built JS at build time, so they're passed in as build arguments rather than runtime ones:

```bash
docker build \
  --build-arg VITE_SUPABASE_URL=... \
  --build-arg VITE_SUPABASE_ANON_KEY=... \
  --build-arg VITE_EDAMAM_FOOD_ID=... \
  --build-arg VITE_EDAMAM_FOOD_KEY=... \
  -t meal-planner-app .
docker run --rm -p 8080:80 meal-planner-app
```

`http://localhost:8080` serves the app via nginx, with the same SPA fallback `vercel.json` already does for the live site — any path nginx doesn't recognize serves `index.html` so React Router can take over.

**The MCP server** (`cd mcp` first) takes its credentials at *run* time instead, since it's a long-running process rather than a static bundle:

```bash
docker build -t meal-planner-mcp .
docker run -i --rm --env-file ../.env meal-planner-mcp
```

That alone won't do much — MCP talks JSON-RPC over stdin/stdout, not HTTP, so there's no URL to open. To actually use it, an MCP client needs to run the container itself rather than `node` directly:

```json
{
  "mcpServers": {
    "meal-planner": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "--env-file", "/absolute/path/to/meal-planner-app/.env", "meal-planner-mcp"]
    }
  }
}
```

The `-i` flag is the important part: it keeps stdin open so the client's JSON-RPC messages actually reach the container. Without it, Docker closes stdin immediately and the server never receives anything.

## The MCP server

`mcp/` is a [Model Context Protocol](https://modelcontextprotocol.io) server — a separate Node package that exposes the planner to an AI assistant. Its own dependency tree, its own CI job.

Tools so far: `ping`, `list_recipes` (with an optional dish-type filter), `get_recipe`, `add_recipe`, `update_recipe`, `add_recipe_description`, `add_recipe_image`, `plan_meal`, `get_week_plan`, `repair_nutrition`, and `add_ingredient`, which adds an ingredient to a recipe — creating it in the pantry first if it is new, looking its nutrition up in Edamam, and adding to the existing amount rather than listing it twice if the recipe already has it.

It signs in with a dedicated Supabase account using email and password, not a service-role key, so row-level security keeps applying and the server has exactly the access that one user has. Sign-in is deferred to the first tool call, so a credentials problem surfaces as a readable tool error instead of a server that dies before the client can ask why.

```bash
cd mcp
npm install
npm run check      # verifies credentials and prints your recipes
npm run backfill   # fills in nutrition for any ingredient that has none
npm test
```

Edamam's free tier allows only a handful of requests before returning 429, with
no `Retry-After` header, so adding a dozen ingredients in one conversation will
rate-limit part way through. The tool retries briefly and then says plainly that
a value is missing *and repairable*, rather than reporting it as a food Edamam
has never heard of — `npm run backfill` retries those more patiently, and the `repair_nutrition`
tool does the same from inside a conversation, a few ingredients per call so the
reply comes back quickly.

Add `MEAL_PLANNER_EMAIL` and `MEAL_PLANNER_PASSWORD` to the project's `.env` first. Use a different account from `TEST_USER_*` — the E2E suite wipes that one.

Claude Code picks the server up from `.mcp.json` automatically. For Claude Desktop, add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "meal-planner": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/meal-planner-app/mcp/server.js"]
    }
  }
}
```

Both paths must be absolute — Claude Desktop doesn't inherit your shell's `PATH`.

## Next

- A shopping-list MCP tool reusing `sumWeeklyIngredients`
- "Generate Review" currently builds its ingredient list from the on-screen plan including unsaved changes, so a refresh can leave shopping-list items for a recipe that was never saved. Fix is a dirty-state flag that requires saving first
