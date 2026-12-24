"""Client for the NDR Rescue API: the voice worker's only brain.

Every customer turn goes to /api/voice/turn, where the same state machine as the chat decides
the reply and performs any TMS write. A retry reuses the turn id, so the API runs the turn once
and replays its replies (see src/lib/voice/agent-api.ts).
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

import aiohttp

logger = logging.getLogger("ndr-voice.api")

# (path, json body, timeout seconds) -> (status, json body). Injectable for tests.
PostFn = Callable[[str, dict[str, Any], float], Awaitable[tuple[int, dict[str, Any]]]]


class ApiError(Exception):
    def __init__(self, message: str, *, status: int | None = None, retryable: bool = True) -> None:
        super().__init__(message)
        self.status = status
        self.retryable = retryable


@dataclass
class StartReply:
    greeting: list[str]
    ended: bool
    status: str
    language: str
    lines: dict[str, str] = field(default_factory=dict)


@dataclass
class TurnReply:
    replies: list[str]
    ended: bool
    status: str
    language: str
    deduped: bool = False


class NdrApi:
    def __init__(
        self,
        base_url: str,
        secret: str,
        *,
        post: PostFn | None = None,
        start_timeout: float = 8.0,
        turn_timeout: float = 12.0,
    ) -> None:
        self._base = base_url.rstrip("/")
        self._secret = secret
        self._post_override = post
        self._session: aiohttp.ClientSession | None = None
        self.start_timeout = start_timeout
        self.turn_timeout = turn_timeout

    async def _post(self, path: str, body: dict[str, Any], timeout: float) -> tuple[int, dict[str, Any]]:
        if self._post_override is not None:
            return await self._post_override(path, body, timeout)
        if self._session is None:
            # Created lazily inside the job's event loop, never in prewarm.
            self._session = aiohttp.ClientSession()
        async with self._session.post(
            f"{self._base}{path}",
            json=body,
            headers={"authorization": f"Bearer {self._secret}"},
            timeout=aiohttp.ClientTimeout(total=timeout),
        ) as resp:
            try:
                data = await resp.json(content_type=None)
            except Exception:
                data = {}
            return resp.status, data if isinstance(data, dict) else {}

    async def _call(self, path: str, body: dict[str, Any], timeout: float, attempts: int = 2) -> dict[str, Any]:
        last: ApiError | None = None
        for attempt in range(1, attempts + 1):
            try:
                status, data = await self._post(path, body, timeout)
            except (TimeoutError, aiohttp.ClientError, OSError) as e:
                last = ApiError(f"{path} failed: {type(e).__name__}")
            else:
                if 200 <= status < 300:
                    return data
                # 4xx is our request's fault (auth, unknown conversation): retrying can't help.
                last = ApiError(f"{path} answered {status}", status=status, retryable=status >= 500 or status == 429)
            logger.warning("ndr api call failed", extra={"path": path, "attempt": attempt, "error": str(last)})
            if not last.retryable:
                break
            if attempt < attempts:
                await asyncio.sleep(0.3)
        assert last is not None
        raise last

    async def start(self, conversation_id: str) -> StartReply:
        d = await self._call("/api/voice/start", {"conversationId": conversation_id}, self.start_timeout)
        return StartReply(
            greeting=[str(x) for x in d.get("greeting") or [] if str(x).strip()],
            ended=bool(d.get("ended")),
            status=str(d.get("status") or ""),
            language=str(d.get("language") or "en"),
            lines={str(k): str(v) for k, v in (d.get("lines") or {}).items()},
        )

    async def turn(self, conversation_id: str, text: str, *, turn_id: str, language: str | None = None) -> TurnReply:
        body: dict[str, Any] = {"conversationId": conversation_id, "text": text, "turnId": turn_id}
        if language:
            body["language"] = language
        d = await self._call("/api/voice/turn", body, self.turn_timeout)
        return TurnReply(
            replies=[str(x) for x in d.get("replies") or [] if str(x).strip()],
            ended=bool(d.get("ended")),
            status=str(d.get("status") or ""),
            language=str(d.get("language") or language or "en"),
            deduped=bool(d.get("deduped")),
        )

    async def end(self, conversation_id: str, *, duration_sec: float, reason: str, turns: int) -> None:
        try:
            await self._call(
                "/api/voice/end",
                {
                    "conversationId": conversation_id,
                    "durationSec": round(max(0.0, duration_sec), 1),
                    "reason": reason,
                    "turns": turns,
                },
                self.start_timeout,
            )
        except ApiError:
            logger.warning("could not record the call end", extra={"reason": reason})

    async def aclose(self) -> None:
        if self._session is not None:
            await self._session.close()
            self._session = None
