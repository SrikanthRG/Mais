# Namma Kalike — School Portal

A clean, lightweight academic portal for **Students**, **Lecturers**, and **Administrators** with dual **PostgreSQL / SQLite** database support for reliable local and external deployment.

## Features

- **Role portals**: Student, Lecturer, and Administrator workspaces with clean original Namma Kalike styling.
- **Core academics**: Curriculum & electives (2 per semester), course registrations, timetable (list & weekly grid toggle, `08:00–14:00` conflict check), attendance with per-subject `<75%` warnings, marks & grade report PDF, and student advising roster.
- **School essentials**: Notice board (pinned/priority notices), shared school calendar (Month & Agenda views + `.ics` export), exam schedules (room clash detection + Hall Ticket PDF), simple semester fee ledger (`₹` INR + Receipt PDF), and weekly course materials with downloadable Syllabus PDF.
- **Administration**: Public course registration / inquiry review, account CRUD, lecturer course assignments, password reset, elective window toggle, and portal branding/announcement settings.

## Docker Compose (SQLite Default)

Copy `.env.example` to `.env`, replace `JWT_SECRET` with a strong random value, then start the application:

```powershell
Copy-Item .env.example .env
```

Edit `.env`, then run:

```shell
docker compose up --build -d
```

- Frontend: `http://localhost:8080`
- Backend API: `http://localhost:3000/api/health`

The frontend is built as a production static site and served by Nginx. SQLite data persists in the `sqlite-data` Docker volume. The API port is bound to localhost; browser API requests are proxied through the frontend.

Create the first administrator:

```shell
docker compose exec api node backend/server.js create-admin ADM001 "Portal Administrator" "strong-password-12-chars+"
```

### Demo Accounts (local testing only)

Set `SEED_DEMO_ACCOUNTS=true` in `.env` before starting the application to create these accounts:

| Role | Portal ID | Password |
| --- | --- | --- |
| Student | `4NK25IM001` or `4NK25IM002` | `student123` |
| Lecturer | `BLEC001` or `MLEC001` | `lecturer123` |
| Admin | `ADMIN001` | `admin123` |

## External Deployment & SQL Fix

For a self-contained PostgreSQL deployment, set `POSTGRES_PASSWORD` in `.env` to a URL-safe value and run:

```shell
docker compose -f docker-compose.yaml -f compose.postgres.yaml up --build -d
```

PostgreSQL data persists in the `postgres-data` Docker volume. To use an external PostgreSQL database instead, set `DATABASE_URL` and `PGSSLMODE` in `.env`; do not use the bundled PostgreSQL override.

This project now supports **both** cleanly via [`backend/db.js`](backend/db.js):

### Option 1: External PostgreSQL (Recommended for Render, Railway, Neon, Supabase, Fly.io, Cloud Run)
Set `DATABASE_URL` in your host's environment variables (see [`backend/.env.example`](backend/.env.example)):

```env
DATABASE_URL=postgresql://user:password@host:5432/namma_kalike?sslmode=require
JWT_SECRET=your-long-random-secret-at-least-32-chars
SEED_DEMO_ACCOUNTS=false
CORS_ORIGIN=https://your-frontend-domain.example
```

- Uses pure-JS `pg` (no native SQLite C++ build required when connecting to Postgres).
- Automatically enables TLS for remote hosts, retries cold connections, creates schema tables, and shuts down cleanly on `SIGTERM`/`SIGINT`.
- Run with Docker PostgreSQL locally using:
  ```powershell
  docker compose -f docker-compose.yaml -f compose.postgres.yaml up --build -d
  ```

### Option 2: SQLite on Persistent Disk
Leave `DATABASE_URL` unset and mount a persistent disk to `DATABASE_PATH`:
- Enables `busy_timeout = 5000` to prevent `SQLITE_BUSY` lock errors.
- Uses `SQLITE_JOURNAL_MODE=WAL` by default and automatically falls back to `DELETE` mode on restricted/NFS/FUSE mounts.
- Checkpoints WAL cleanly during graceful shutdown.

### Split Frontend / Backend Hosting
When deploying the frontend separately (e.g. Vercel / Netlify) from the API (e.g. Render / Railway):
- Set `VITE_API_URL=https://your-api-domain.example` when building the frontend.
- Set `CORS_ORIGIN=https://your-frontend-domain.example` on the API.

## Verification

```powershell
# Run API tests inside the running container
docker compose exec -T api npm --prefix backend test

# Check service status
docker compose ps
```
