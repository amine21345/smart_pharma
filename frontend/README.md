# SmartPharma frontend

Next.js 16 (App Router, React 19, Tailwind 4, shadcn/ui). Talks only to `../backend`, and only from the server (Server Components / Server Actions), so the browser never calls the API.

## Install and run

```bash
pnpm install
pnpm dev                        # http://localhost:3000 (backend on :3001 must be running)
```

Env: `API_URL` (default `http://localhost:3001/api`), read at runtime on the server. No `NEXT_PUBLIC_*` variables.

## Test

```bash
pnpm lint
pnpm build                      # also the type-check
```

## Docker

```bash
docker build -t smartpharma-frontend .
docker run -p 3000:3000 -e API_URL=http://host.docker.internal:3001/api smartpharma-frontend
```

Uses `output: "standalone"` (`node server.js`). Note: the image runs with `NODE_ENV=production`, so the session cookie is `secure` and only sent over HTTPS (browsers do allow it on `http://localhost`).

Whole stack and demo data: "Run locally" in `../backend/README.md`.
