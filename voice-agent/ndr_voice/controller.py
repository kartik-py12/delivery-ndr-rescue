"""Call logic, kept apart from the LiveKit SDK so it can be tested with plain fakes.

The SDK hands us final user transcripts; this sends each one to the NDR API, speaks the replies,
covers slow answers with a short filler, nudges a silent caller once, and hangs up politely when
the conversation is finished. Code owns the call's state; the API owns every decision.
"""

from __future__ import annotations

import asyncio
import logging
import time
import uuid
from collections.abc import Awaitable, Callable
from typing import Any, Protocol

from .api import ApiError, NdrApi

logger = logging.getLogger("ndr-voice.controller")

# Used only when the API can't even give us the call's lines.
FALLBACK_API_DOWN = {
    "en": "Sorry, I'm having trouble on my side. Our team will follow up with you on chat.",
    "hinglish": "Sorry, abhi hamare system mein dikkat hai. Hamari team aapse chat par baat karegi.",
    "hi": "माफ़ कीजिए, अभी हमारे सिस्टम में दिक्कत है। हमारी टीम आपसे चैट पर संपर्क करेगी।",
    "ta": "மன்னிக்கவும், எங்கள் பக்கம் சிக்கல் உள்ளது. எங்கள் குழு உங்களை சாட்டில் தொடர்புகொள்ளும்.",
}
# Spoken in English with the English voice, when the worker has no voice for the caller's language.
VOICE_UNAVAILABLE = "Sorry, voice calls in your language aren't available right now. Please continue on chat. Goodbye!"
FALLBACK_FILLER = {"en": "One moment, please.", "hinglish": "Ek second.", "hi": "एक पल रुकिए।", "ta": "ஒரு நிமிடம்."}


class SpeechHandle(Protocol):
    async def wait_for_playout(self) -> None: ...


SayFn = Callable[[str], Any]  # returns a speech handle (or None in tests)
HangupFn = Callable[[str, Any], Awaitable[None]]  # (reason, last handle to wait for)
SwitchVoiceFn = Callable[[str], None]


class CallController:
    def __init__(
        self,
        api: NdrApi,
        conversation_id: str,
        language: str,
        *,
        say: SayFn,
        hangup: HangupFn,
        switch_voice: SwitchVoiceFn,
        filler_after: float = 1.8,
        clock: Callable[[], float] = time.monotonic,
        voice_unavailable: bool = False,
    ) -> None:
        self.api = api
        self.conversation_id = conversation_id
        self.language = language
        self._say = say
        self._hangup = hangup
        self._switch_voice = switch_voice
        self.filler_after = filler_after
        self._clock = clock
        self.lines: dict[str, str] = {}
        self.turns = 0
        self.answered_at: float | None = None
        self.end_reason: str | None = None
        self._silences = 0
        self._tasks: set[asyncio.Task[Any]] = set()
        self.voice_unavailable = voice_unavailable

    @property
    def closing(self) -> bool:
        return self.end_reason is not None

    def duration(self) -> float:
        return 0.0 if self.answered_at is None else max(0.0, self._clock() - self.answered_at)

    def _line(self, key: str) -> str:
        if key in self.lines:
            return self.lines[key]
        if key == "apiDown":
            return FALLBACK_API_DOWN.get(self.language, FALLBACK_API_DOWN["en"])
        if key == "filler":
            return FALLBACK_FILLER.get(self.language, FALLBACK_FILLER["en"])
        return ""

    def _set_language(self, lang: str) -> None:
        if lang and lang != self.language:
            self.language = lang
            self._switch_voice(lang)

    def _finish(self, reason: str, last: Any) -> None:
        if self.closing:
            return
        self.end_reason = reason
        task = asyncio.create_task(self._hangup(reason, last))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _speak_all(self, texts: list[str]) -> Any:
        last = None
        for t in texts:
            if t.strip():
                last = self._say(t)
        return last

    async def greet(self) -> None:
        """The customer picked up: opening line (AI + transcript notice), then the open question."""
        self.answered_at = self._clock()
        if self.voice_unavailable:
            self._finish("tts_unavailable", self._say(VOICE_UNAVAILABLE))
            return
        try:
            r = await self.api.start(self.conversation_id)
        except ApiError:
            self._finish("api_down", self._say(self._line("apiDown")))
            return
        self.lines = r.lines
        self._set_language(r.language)
        last = self._speak_all(r.greeting)
        if r.ended:
            self._finish("nothing_to_do", last)

    async def on_user_text(self, text: str) -> None:
        text = text.strip()
        if not text or self.closing:
            return
        self._silences = 0
        self.turns += 1
        turn_id = f"{self.conversation_id}:{self.turns}:{uuid.uuid4().hex[:8]}"
        call = asyncio.ensure_future(self.api.turn(self.conversation_id, text, turn_id=turn_id, language=self.language))
        try:
            # A short filler covers a slow turn (a TMS write can take seconds); silence sounds broken.
            done, _ = await asyncio.wait({call}, timeout=self.filler_after)
            if not done:
                self._say(self._line("filler"))
            reply = await call
        except ApiError:
            self._finish("api_down", self._say(self._line("apiDown")))
            return
        self._set_language(reply.language)
        last = self._speak_all(reply.replies)
        if reply.ended:
            self._finish("resolved" if reply.status == "resolved" else (reply.status or "ended"), last)

    def on_user_speaking(self) -> None:
        self._silences = 0

    def on_silence(self) -> None:
        """Both sides have been quiet for a while: ask once, then say goodbye."""
        if self.closing or self.answered_at is None:
            return
        self._silences += 1
        if self._silences == 1:
            self._say(self.lines.get("stillThere", "Are you still there?"))
        else:
            self._finish("no_response", self._say(self.lines.get("goodbyeSilence", "Goodbye!")))

    def on_time_limit(self) -> None:
        if not self.closing:
            self._finish("max_duration", self._say(self.lines.get("goodbye", "Thank you for your time. Goodbye!")))
