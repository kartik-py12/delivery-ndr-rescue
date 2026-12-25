"""Call logic, kept apart from the LiveKit SDK so it can be tested with plain fakes.

The SDK hands us final user transcripts; this sends each one to the NDR API, speaks the replies,
covers slow answers with a short filler, nudges a silent caller once, and hangs up politely when
the conversation is finished. Code owns the call's state; the API owns every decision.

After a resolved conversation's last line the call stays open a few seconds: a caller who says
"wait, say that in Hindi", "what time?" or "thanks" over or after it is answered (the API replays
the booking, never writes twice), then the call ends.
"""

from __future__ import annotations

import asyncio
import logging
import re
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
FALLBACK_FILLER = {"en": "Okay, one second.", "hinglish": "Ji, ek second.", "hi": "जी, एक सेकंड।", "ta": "ஒரு நிமிடம்."}


# How long the agent's own words stay "recent" for the echo check, and how soon after the agent stops
# a user's speech still counts as starting over it (the tail of the agent's audio in the room).
ECHO_WINDOW_SEC = 12.0
OVERLAP_TAIL_SEC = 0.3
# After a resolved call's last line (it already ends with a goodbye), how long the line stays open
# for a last word; a caller still talking then gets LINGER_GRACE_SEC after they stop, up to
# LINGER_MAX_EXTRA_SEC in all. At most MAX_TURNS_AFTER_END turns are answered after the booking.
LINGER_SEC = 5.0
LINGER_GRACE_SEC = 3.5
LINGER_MAX_EXTRA_SEC = 10.0
MAX_TURNS_AFTER_END = 3
PLAYOUT_TIMEOUT_SEC = 30.0
_WORD = re.compile(r"[\w\u0900-\u097F\u0B80-\u0BFF]+", re.UNICODE)


def _words(text: str) -> list[str]:
    return [w.lower() for w in _WORD.findall(text)]


def is_echo(text: str, recent_agent_texts: list[str], *, over_agent: bool) -> bool:
    """True when a transcript is most likely the agent's own voice coming back through the mic.

    It must have started while the agent was talking, and then be either a blip of one or two words
    or mostly words the agent just said (the speaker played them and the mic heard them). A real
    barge-in ("no wait, make it Saturday") has more, new words and gets through.
    """
    words = _words(text)
    if not words:
        return True
    # Echo can only start while the agent's audio is playing: a reply that begins after the agent
    # stops is the customer, even when it repeats the agent's words ("Monday evening").
    if not over_agent:
        return False
    if len(words) < 3:
        return True
    agent = {w for t in recent_agent_texts for w in _words(t)}
    return bool(agent) and sum(1 for w in words if w in agent) / len(words) >= 0.6


_STOP = re.compile(r"[.!?।]$")


def join_utterance(texts: list[str]) -> str:
    """Joins reply parts into one string, each part ending with a sentence stop."""
    parts = [t.strip() for t in texts if t and t.strip()]
    return " ".join(p if i == len(parts) - 1 or _STOP.search(p) else f"{p}." for i, p in enumerate(parts))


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
        linger_sec: float = LINGER_SEC,
        linger_grace_sec: float = LINGER_GRACE_SEC,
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
        # Echo guard: what the agent said lately, whether it is speaking, and whether the user's
        # current speech began over it.
        self._recent: list[tuple[float, str]] = []
        self._agent_speaking = False
        self._agent_stopped_at: float | None = None
        self._user_over_agent = False
        self.echo_dropped = 0
        # Wrap-up after a resolved conversation: the last line is out, the line stays open briefly.
        self.linger_sec = linger_sec
        self.linger_grace_sec = linger_grace_sec
        self._wrapping = False
        self._wrap_task: asyncio.Task[Any] | None = None
        self.turns_after_end = 0
        self._user_speaking = False
        self._user_stopped_at: float | None = None

    @property
    def closing(self) -> bool:
        return self.end_reason is not None

    @property
    def wrapping(self) -> bool:
        """The conversation is resolved and its last line spoken; the call ends after a short window."""
        return self._wrapping and not self.closing

    @property
    def result_reason(self) -> str | None:
        """Why the call ended (or will): a caller who hangs up during the wrap-up still resolved it."""
        return self.end_reason or ("resolved" if self._wrapping else None)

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
        self._cancel_wrap()
        self.end_reason = reason
        task = asyncio.create_task(self._hangup(reason, last))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    # ------------------------------------------------------------ wrap-up

    def _wrap_up(self, last: Any) -> None:
        """Resolved: keep listening a few seconds after the last line, then hang up."""
        self._wrapping = True
        self._cancel_wrap()
        task = asyncio.create_task(self._linger(last))
        self._wrap_task = task
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _cancel_wrap(self) -> None:
        task, self._wrap_task = self._wrap_task, None
        if task is not None and task is not asyncio.current_task() and not task.done():
            task.cancel()

    def _caller_mid_turn(self) -> bool:
        if self._user_speaking:
            return True
        return self._user_stopped_at is not None and self._clock() - self._user_stopped_at < self.linger_grace_sec

    async def _linger(self, last: Any) -> None:
        wait = getattr(last, "wait_for_playout", None)
        if wait is not None:
            # Returns early when the caller interrupts the last line; their words then arrive as a turn.
            try:
                await asyncio.wait_for(wait(), timeout=PLAYOUT_TIMEOUT_SEC)
            except Exception:
                pass
        await asyncio.sleep(self.linger_sec)
        waited = 0.0
        while self._caller_mid_turn() and waited < LINGER_MAX_EXTRA_SEC:
            await asyncio.sleep(0.25)
            waited += 0.25
        self._wrap_task = None
        self._finish("resolved", None)

    def _speak(self, text: str) -> Any:
        self.on_spoken(text)
        return self._say(text)

    def _speak_all(self, texts: list[str]) -> Any:
        """Speaks a turn's replies as ONE utterance (the API already sends one; older API versions
        sent several, and a say() per part left a gap between "I'm sorry..." and the question)."""
        text = join_utterance(texts)
        return self._speak(text) if text else None

    # ------------------------------------------------------------ echo guard

    def on_spoken(self, text: str) -> None:
        now = self._clock()
        self._recent = [(t, x) for t, x in self._recent if now - t <= ECHO_WINDOW_SEC]
        self._recent.append((now, text))

    def on_agent_state(self, state: str) -> None:
        speaking = state == "speaking"
        if self._agent_speaking and not speaking:
            self._agent_stopped_at = self._clock()
        self._agent_speaking = speaking

    def _agent_audible(self) -> bool:
        if self._agent_speaking:
            return True
        return self._agent_stopped_at is not None and self._clock() - self._agent_stopped_at < OVERLAP_TAIL_SEC

    async def greet(self) -> None:
        """The customer picked up: opening line (AI + transcript notice), then the open question."""
        self.answered_at = self._clock()
        if self.voice_unavailable:
            self._finish("tts_unavailable", self._speak(VOICE_UNAVAILABLE))
            return
        try:
            r = await self.api.start(self.conversation_id)
        except ApiError:
            self._finish("api_down", self._speak(self._line("apiDown")))
            return
        self.lines = r.lines
        self._set_language(r.language)
        last = self._speak_all(r.greeting)
        if r.ended:
            self._finish("nothing_to_do", last)

    async def on_user_text(self, text: str) -> None:
        text = text.strip()
        over_agent, self._user_over_agent = self._user_over_agent, False
        if not text or self.closing:
            return
        if self.wrapping and self.turns_after_end >= MAX_TURNS_AFTER_END:
            return
        now = self._clock()
        recent = [x for t, x in self._recent if now - t <= ECHO_WINDOW_SEC]
        if is_echo(text, recent, over_agent=over_agent):
            # Never sent to the API, so the conversation never acts on the agent's own voice.
            self.echo_dropped += 1
            logger.info("dropped a transcript as echo", extra={"words": len(_words(text)), "over_agent": over_agent})
            return
        self._silences = 0
        wrapping = self.wrapping
        if wrapping:
            # Hold the hang-up while this turn is answered.
            self._cancel_wrap()
            self.turns_after_end += 1
        self.turns += 1
        turn_id = f"{self.conversation_id}:{self.turns}:{uuid.uuid4().hex[:8]}"
        call = asyncio.ensure_future(self.api.turn(self.conversation_id, text, turn_id=turn_id, language=self.language))
        try:
            # A short filler covers a slow turn (a TMS write can take seconds); silence sounds broken.
            done, _ = await asyncio.wait({call}, timeout=self.filler_after)
            if not done:
                self._speak(self._line("filler"))
            reply = await call
        except ApiError:
            if wrapping:
                # The booking already went through: no "trouble on our side" now, just end the call.
                self._finish("resolved", None)
            else:
                self._finish("api_down", self._speak(self._line("apiDown")))
            return
        if self.closing:
            return
        self._set_language(reply.language)
        last = self._speak_all(reply.replies)
        if not reply.ended:
            self._wrapping = False
        elif reply.status == "resolved" and self.turns_after_end < MAX_TURNS_AFTER_END:
            self._wrap_up(last)
        else:
            self._finish("resolved" if reply.status == "resolved" else (reply.status or "ended"), last)

    def on_user_speaking(self) -> None:
        self._silences = 0
        self._user_speaking = True
        self._user_over_agent = self._agent_audible()

    def on_user_listening(self) -> None:
        """The caller stopped talking (their transcript may still be on its way)."""
        if self._user_speaking:
            self._user_stopped_at = self._clock()
        self._user_speaking = False

    def on_silence(self) -> None:
        """Both sides have been quiet for a while: ask once, then say goodbye."""
        self._user_speaking = False
        if self.closing or self.answered_at is None or self.wrapping:
            return
        self._silences += 1
        if self._silences == 1:
            self._speak(self.lines.get("stillThere", "Are you still there?"))
        else:
            self._finish("no_response", self._speak(self.lines.get("goodbyeSilence", "Goodbye!")))

    def on_time_limit(self) -> None:
        if self.wrapping:
            self._finish("resolved", None)  # the goodbye was already said
        elif not self.closing:
            self._finish("max_duration", self._speak(self.lines.get("goodbye", "Thank you for your time. Goodbye!")))
