# Taskly Python API

FastAPI sits between the browser app and the local PocketBase server. It sends
account creation and sign-in to PocketBase's auth endpoints, and sends task
requests to PocketBase with the signed-in user's server-held token.

## Setup

From the project root:

```bash
cp .env.example .env
source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn backend.main:app --reload
```

Start PocketBase separately from `pocketbase_0.43.0_linux_amd64`:

```bash
./pocketbase serve --automigrate=true --http=127.0.0.1:8090
```

PocketBase auto migrations are enabled by default; the explicit flag keeps
that behavior clear. Collection changes made through PocketBase are captured
as migration files in `pb_migrations`, and pending migration files are applied
when PocketBase starts. Edit collections through PocketBase rather than
editing `pb_data/data.db` directly; raw SQLite edits are not tracked as
PocketBase migrations.

The browser app calls the API at `http://127.0.0.1:8000`. Configure its exact
origin in `WEB_ORIGINS` if it uses a different host or port. Browser requests
use an HttpOnly session cookie; keep the frontend and API on `127.0.0.1` for
local development so they are same-site.

To serve the separate login and dashboard files without exposing the project
folder to the static server, open another terminal in the project root:

```bash
mkdir -p /tmp/taskly-ui
cp main.html script.js style.css dashboard.html dashboard.js dashboard.css /tmp/taskly-ui/
python3 -m http.server 5173 --bind 127.0.0.1 --directory /tmp/taskly-ui
```

Open `http://127.0.0.1:5173/main.html`. The frontend links its separate CSS
and JavaScript files and redirects to `dashboard.html` after a successful
sign-in.

## PocketBase collections

Run the PocketBase migrations before registering users. The original `Users`
Base collection stored passwords as plain text; the migration refuses to
replace it if it contains records, then creates the auth collection named
`Users`. The app's only custom collections are `Users` and `Task_Data`. The
migration adds task ownership plus `Start_Date`, `Priority`, and `Progress` to
`Task_Data` for the dashboard form. The relation rules restrict each task
operation to its owner. Existing tasks have no owner, so they remain
inaccessible through the API until assigned to an account. New tasks are
always assigned by the API. Task fields include `Name`, `Content`, `Deadline`,
`Steps`, `Completed_State`, `Task_Status`, and `Deleted`.
The API derives `Task_Status` as `Not started` at 0% progress, `In-progress`
from 1% through 99%, and `Completed` at 100%; it keeps `Completed_State` in
sync with that value.

Passwords are sent only to PocketBase's auth endpoints. PocketBase hashes
them; the Python API never stores or returns a password. Use a password of at
least 8 characters rather than a short PIN. The API sets the PocketBase token
as an HttpOnly cookie so it is not accessible to frontend JavaScript.

The dashboard stores `Steps` as a JSON string in the existing PocketBase editor
field. Each item contains `text` and `completed`, so its checkbox state persists
independently. The UI escapes step text before rendering it.

## Routes

- `POST /api/auth/register` — `{ "username": "...", "password": "..." }`
- `POST /api/auth/login` — same body; sets an HttpOnly session cookie
- `POST /api/auth/logout` — clears the session cookie
- `GET /api/auth/me` — verifies the session cookie
- `GET /api/tasks?search=...` — query PocketBase for the current user's task
  names, content, and steps; results are limited to the signed-in user's records
- `POST /api/tasks` — create an owned task
- `PATCH /api/tasks/{id}` — update an owned task
- `DELETE /api/tasks/{id}` — mark an owned task as deleted in PocketBase so it
  is removed from active task views and retained in Task History
- `GET /api/health` — check API and PocketBase availability
