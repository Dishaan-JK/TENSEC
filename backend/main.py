"""Taskly API: a small, user-scoped mediator between the web app and PocketBase."""

from __future__ import annotations

import os
from datetime import date
from typing import Any

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Path, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()

POCKETBASE_URL = os.getenv("POCKETBASE_URL", "http://127.0.0.1:8090").rstrip("/")
USERS_COLLECTION = os.getenv("PB_USERS_COLLECTION", "Users")
TASKS_COLLECTION = os.getenv("PB_TASKS_COLLECTION", "Task_Data")
WEB_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "WEB_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(",")
    if origin.strip()
]
SESSION_COOKIE_NAME = os.getenv("SESSION_COOKIE_NAME", "taskly_session")
SESSION_COOKIE_SECURE = os.getenv("SESSION_COOKIE_SECURE", "false").lower() == "true"
SESSION_MAX_AGE_SECONDS = 3600

app = FastAPI(title="Taskly API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=WEB_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)

PB_TIMEOUT = httpx.Timeout(10.0, connect=3.0)
PB_ID_PATTERN = r"^[a-z0-9]{15}$"


class Credentials(BaseModel):
    username: str = Field(min_length=4, max_length=50, pattern=r"^[A-Za-z0-9_.-]+$")
    # PocketBase hashes passwords. Short numeric PINs are not accepted as passwords.
    password: str = Field(min_length=8, max_length=128)


class TaskCreate(BaseModel):
    Name: str = Field(min_length=1, max_length=200)
    Content: str = Field(default="", max_length=20_000)
    Start_Date: date | None = None
    Deadline: date | None = None
    Steps: str = Field(default="", max_length=20_000)
    Deleted: bool = False
    Priority: str = Field(default="Medium", pattern=r"^(Low|Medium|High)$")
    Progress: int = Field(default=0, ge=0, le=100)


class TaskUpdate(BaseModel):
    Name: str | None = Field(default=None, min_length=1, max_length=200)
    Content: str | None = Field(default=None, max_length=20_000)
    Start_Date: date | None = None
    Deadline: date | None = None
    Steps: str | None = Field(default=None, max_length=20_000)
    Deleted: bool | None = None
    Priority: str | None = Field(default=None, pattern=r"^(Low|Medium|High)$")
    Progress: int | None = Field(default=None, ge=0, le=100)


def task_state_from_progress(progress: int) -> str:
    if progress >= 100:
        return "Completed"
    if progress > 0:
        return "In-progress"
    return "Not started"


def set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=SESSION_MAX_AGE_SECONDS,
        path="/api",
        secure=SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="lax",
    )


def task_data_for_pocketbase(data: dict[str, Any]) -> dict[str, Any]:
    for field in ("Start_Date", "Deadline"):
        if data.get(field):
            data[field] = f"{data[field]}T00:00:00.000Z"
    return data


async def pb_request(
    method: str,
    path: str,
    *,
    token: str | None = None,
    body: dict[str, Any] | None = None,
    params: dict[str, Any] | None = None,
) -> Any:
    headers = {"Authorization": token} if token else {}
    try:
        async with httpx.AsyncClient(timeout=PB_TIMEOUT) as client:
            result = await client.request(
                method,
                f"{POCKETBASE_URL}{path}",
                headers=headers,
                json=body,
                params=params,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="PocketBase is unavailable") from exc

    if result.is_error:
        # Do not forward PocketBase's internal error body to the web client.
        if result.status_code in (400, 401, 403, 404, 409, 422):
            status = result.status_code
        else:
            status = 502
        raise HTTPException(status_code=status, detail="PocketBase request failed")
    if result.status_code == 204 or not result.content:
        return None
    return result.json()


def collection_path(collection: str) -> str:
    return f"/api/collections/{collection}/records"


def quote_pocketbase_filter_value(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


async def current_user(
    request: Request,
    response: Response,
) -> tuple[dict[str, Any], str]:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Sign in required")
    session = await pb_request(
        "POST",
        f"/api/collections/{USERS_COLLECTION}/auth-refresh",
        token=token,
    )
    refreshed_token = session["token"]
    set_session_cookie(response, refreshed_token)
    return session["record"], refreshed_token


@app.get("/api/health")
async def health() -> dict[str, str]:
    await pb_request("GET", "/api/health")
    return {"status": "ok", "pocketbase": "connected"}


@app.post("/api/auth/register", status_code=201)
async def register(credentials: Credentials, response: Response) -> dict[str, Any]:
    try:
        await pb_request(
            "POST",
            collection_path(USERS_COLLECTION),
            body={
                "username": credentials.username,
                "password": credentials.password,
                "passwordConfirm": credentials.password,
            },
        )
        session = await pb_request(
            "POST",
            f"/api/collections/{USERS_COLLECTION}/auth-with-password",
            body={"identity": credentials.username, "password": credentials.password},
        )
    except HTTPException as exc:
        if exc.status_code in (400, 409, 422):
            raise HTTPException(status_code=400, detail="Could not create account") from exc
        raise
    set_session_cookie(response, session["token"])
    return {"user": session["record"]}


@app.post("/api/auth/login")
async def login(credentials: Credentials, response: Response) -> dict[str, Any]:
    try:
        session = await pb_request(
            "POST",
            f"/api/collections/{USERS_COLLECTION}/auth-with-password",
            body={"identity": credentials.username, "password": credentials.password},
        )
    except HTTPException as exc:
        if exc.status_code in (400, 401, 403, 404):
            raise HTTPException(status_code=401, detail="Invalid username or password") from exc
        raise
    set_session_cookie(response, session["token"])
    return {"user": session["record"]}


@app.post("/api/auth/logout", status_code=204)
async def logout(response: Response) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/api",
        secure=SESSION_COOKIE_SECURE,
        httponly=True,
        samesite="lax",
    )
    response.status_code = 204


@app.get("/api/auth/me")
async def me(user_and_token: tuple[dict[str, Any], str] = Depends(current_user)) -> dict[str, Any]:
    user, _ = user_and_token
    return {"id": user["id"], "username": user.get("username", "")}


@app.get("/api/tasks")
async def list_tasks(
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=50, ge=1, le=100),
    search: str = Query(default="", max_length=100),
    user_and_token: tuple[dict[str, Any], str] = Depends(current_user),
) -> dict[str, Any]:
    _, token = user_and_token
    params: dict[str, Any] = {"page": page, "perPage": per_page, "sort": "-created"}
    query = "".join(char for char in search if char.isprintable()).strip()
    if query:
        value = quote_pocketbase_filter_value(query)
        params["filter"] = f'(Name ~ {value} || Content ~ {value} || Steps ~ {value})'
    return await pb_request(
        "GET",
        collection_path(TASKS_COLLECTION),
        token=token,
        params=params,
    )


@app.post("/api/tasks", status_code=201)
async def create_task(
    task: TaskCreate,
    user_and_token: tuple[dict[str, Any], str] = Depends(current_user),
) -> Any:
    user, token = user_and_token
    data = task_data_for_pocketbase(task.model_dump(mode="json"))
    data["Task_Status"] = task_state_from_progress(task.Progress)
    data["Completed_State"] = task.Progress >= 100
    data["owner"] = user["id"]
    return await pb_request("POST", collection_path(TASKS_COLLECTION), token=token, body=data)


@app.patch("/api/tasks/{record_id}")
async def update_task(
    task: TaskUpdate,
    record_id: str = Path(pattern=PB_ID_PATTERN),
    user_and_token: tuple[dict[str, Any], str] = Depends(current_user),
) -> Any:
    _, token = user_and_token
    data = task_data_for_pocketbase(task.model_dump(mode="json", exclude_unset=True))
    if not data:
        raise HTTPException(status_code=400, detail="No task changes provided")
    if "Progress" in data:
        data["Task_Status"] = task_state_from_progress(data["Progress"])
        data["Completed_State"] = data["Progress"] >= 100
    return await pb_request(
        "PATCH", f"{collection_path(TASKS_COLLECTION)}/{record_id}", token=token, body=data
    )


@app.delete("/api/tasks/{record_id}", status_code=204)
async def delete_task(
    response: Response,
    record_id: str = Path(pattern=PB_ID_PATTERN),
    user_and_token: tuple[dict[str, Any], str] = Depends(current_user),
) -> None:
    _, token = user_and_token
    # Keep the record in PocketBase so it remains visible in the user's history.
    await pb_request(
        "PATCH",
        f"{collection_path(TASKS_COLLECTION)}/{record_id}",
        token=token,
        body={"Deleted": True},
    )
    response.status_code = 204
