# progres-bot (PROGRES client + automation)

## What this is

- Express API that wraps PROGRES endpoints behind a clean `ProgresClient`
- Static dashboard UI (login + semester cards)
- Telegram bot (`/check`) with Markdown output
- Auto-checker every 3 hours that notifies only when **new grades** appear

## Setup

1. Install deps

```bash
npm install
```

2. Create `.env`

Use `.env.example` as a template.

3. Run

```bash
npm start
```

Open: `http://localhost:3000`

## API

- `GET /api/health`
- `POST /api/progres/login` `{ username, password }` → `{ token }`
- `POST /api/progres/summary` `{ uuid, username, password, diaId? }` → normalized results

## CLI

Run a single check (no notifications):

```bash
npm run check
```

## Docker

```bash
docker compose up --build
```
