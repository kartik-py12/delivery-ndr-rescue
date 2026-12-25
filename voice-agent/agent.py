"""Dellivery NDR voice agent: a LiveKit worker that rings customers in the browser.

The worker owns audio only: speech-to-text, turn-taking, barge-in and text-to-speech. It has no
LLM. Each final transcript goes to the NDR Rescue API (/api/voice/turn), which runs the same state
machine, guards and idempotent TMS write-back as the chat, and answers with what to say.

Run locally:   python agent.py dev      (needs .env.local; see README.md)
Production:    python agent.py start    (what the Dockerfile runs on LiveKit Cloud)
"""

from __future__ import annotations

import asyncio
import logging
import os

from dotenv import load_dotenv
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    AgentStateChangedEvent,
    JobContext,
    JobProcess,
    StopResponse,
    UserStateChangedEvent,
    cli,
    inference,
    room_io,
)
from livekit.agents.llm import ChatContext, ChatMessage
from livekit.plugins import silero

from ndr_voice.api import NdrApi
from ndr_voice.controller import CallController
from ndr_voice.metadata import CallMetadata, MetadataError, parse_metadata
from ndr_voice.providers import ProviderUnavailable, build_noise_cancellation, build_stt, build_tts_with_fallback

load_dotenv(".env.local")
logger = logging.getLogger("ndr-voice")

AGENT_NAME = os.environ.get("LIVEKIT_AGENT_NAME", "ndr-voice")


class NdrCallAgent(Agent):
    """Hands each finished user turn to the controller; the framework generates nothing itself."""

    def __init__(self, controller: CallController, **kwargs: object) -> None:
        super().__init__(
            instructions="Voice channel for Dellivery NDR Rescue. Replies come from the NDR API, not a model.",
            **kwargs,  # type: ignore[arg-type]
        )
        self.controller = controller

    async def on_enter(self) -> None:
        await self.controller.greet()

    async def on_user_turn_completed(self, turn_ctx: ChatContext, new_message: ChatMessage) -> None:
        # With no LLM configured the session would skip the reply anyway; StopResponse says so
        # explicitly. User hooks run one at a time, so turns reach the API in order.
        await self.controller.on_user_text(new_message.text_content or "")
        raise StopResponse()


def speak(session: AgentSession, text: str) -> object:
    """Every line the agent says can be interrupted, the last one too: a caller who talks over
    "your Kurta is booked..." is heard (the controller keeps the call open for them)."""
    return session.say(text, allow_interruptions=True)


def route_user_state(controller: CallController, state: str) -> None:
    if state == "away":
        controller.on_silence()
    elif state == "speaking":
        controller.on_user_speaking()
    elif state == "listening":
        controller.on_user_listening()


server = AgentServer()


def prewarm(proc: JobProcess) -> None:
    # Loaded once in the parent process and inherited by every call.
    proc.userdata["vad"] = silero.VAD.load()


server.setup_fnc = prewarm


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    try:
        meta: CallMetadata = parse_metadata(ctx.job.metadata, api_base_override=os.environ.get("NDR_API_BASE") or None)
    except MetadataError as e:
        logger.error("bad dispatch metadata, leaving", extra={"error": str(e)})
        return
    ctx.log_context_fields = {"conversation_id": meta.conversation_id, "room": ctx.room.name}

    secret = os.environ.get("VOICE_AGENT_SECRET", "")
    api = NdrApi(meta.callback_url, secret)
    session: AgentSession | None = None
    controller: CallController | None = None

    async def record_end(reason: str) -> None:
        r = (controller.result_reason if controller else None) or reason
        await api.end(
            meta.conversation_id,
            duration_sec=controller.duration() if controller else 0.0,
            reason=r,
            turns=controller.turns if controller else 0,
        )
        await api.aclose()

    async def on_shutdown(reason: str) -> None:
        answered = controller is not None and controller.answered_at is not None
        if answered:
            await record_end("customer_hung_up")
        else:
            await record_end("no_answer" if reason == "no_answer" else "not_answered")

    ctx.add_shutdown_callback(on_shutdown)

    await ctx.connect()
    try:
        await asyncio.wait_for(ctx.wait_for_participant(identity=meta.customer_identity), timeout=meta.ring_timeout_sec)
    except TimeoutError:
        logger.info("customer did not pick up")
        ctx.shutdown("no_answer")
        return

    profile = meta.profile(meta.language)
    voice_unavailable = False
    try:
        tts = build_tts_with_fallback(profile.tts, meta.language)
    except ProviderUnavailable as e:
        # No voice for this language: apologise in English and hang up rather than read Hindi
        # or Tamil text with an English voice.
        logger.error("tts unavailable", extra={"error": str(e)})
        tts = build_tts_with_fallback(meta.profile("en").tts, "en")
        voice_unavailable = True

    tts_cache = {meta.language: tts}

    async def hangup(reason: str, last: object) -> None:
        wait = getattr(last, "wait_for_playout", None)
        if wait is not None:
            try:
                await asyncio.wait_for(wait(), timeout=30)
            except Exception:
                pass
        await asyncio.sleep(0.4)  # let the last syllable leave the jitter buffer
        await ctx.delete_room()  # disconnects the customer: their screen shows "call ended"

    def switch_voice(lang: str) -> None:
        if lang not in tts_cache:
            try:
                tts_cache[lang] = build_tts_with_fallback(meta.profile(lang).tts, lang)
            except ProviderUnavailable as e:
                logger.warning("no voice for language, keeping the current one", extra={"lang": lang, "error": str(e)})
                return
        agent.update_options(tts=tts_cache[lang])

    def say(text: str) -> object:
        assert session is not None
        return speak(session, text)

    controller = CallController(
        api,
        meta.conversation_id,
        meta.language,
        say=say,
        hangup=hangup,
        switch_voice=switch_voice,
        voice_unavailable=voice_unavailable,
    )
    agent = NdrCallAgent(controller)

    session = AgentSession(
        stt=build_stt(profile.stt, meta.keyterms),
        tts=tts,
        vad=ctx.proc.userdata["vad"],
        turn_handling={
            # Multimodal end-of-turn model (en and hi among its languages); runs on LiveKit
            # Inference when deployed to LiveKit Cloud, locally otherwise.
            "turn_detection": inference.TurnDetector(),
            # The turn detector already waits when a caller pauses mid-address or mid-pincode (up to
            # max_delay), so the floor can be low: Kartik found the agent slow to answer (25 Dec).
            # 0.45 s sits between the framework's defaults (0.3 streaming, 0.5 otherwise).
            "endpointing": {"min_delay": 0.45, "max_delay": 3.0},
            # On laptop speakers the mic hears the agent. A blip of echo must not cut the agent off:
            # an interruption needs 0.8 s of speech and two words; if the caller then goes quiet,
            # the agent picks up where it stopped. The controller also drops echo transcripts.
            "interruption": {
                "enabled": True,
                "min_duration": 0.8,
                "min_words": 2,
                "resume_false_interruption": True,
                "false_interruption_timeout": 1.5,
            },
            # No LLM, so nothing to pre-generate; a pre-sent turn would also duplicate API side effects.
            "preemptive_generation": {"enabled": False},
        },
        user_away_timeout=12.0,
    )

    @session.on("user_state_changed")
    def _on_user_state(ev: UserStateChangedEvent) -> None:
        route_user_state(controller, ev.new_state)

    @session.on("agent_state_changed")
    def _on_agent_state(ev: AgentStateChangedEvent) -> None:
        controller.on_agent_state(ev.new_state)

    @session.on("close")
    def _on_close(_ev: object) -> None:
        # The customer hung up (or we did): end the job so the worker frees this slot.
        ctx.shutdown("session_closed")

    async def time_limit() -> None:
        await asyncio.sleep(meta.max_call_sec)
        controller.on_time_limit()

    limiter = asyncio.create_task(time_limit())

    async def stop_limiter() -> None:
        limiter.cancel()

    ctx.add_shutdown_callback(stop_limiter)

    await session.start(
        agent=agent,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            participant_identity=meta.customer_identity,
            close_on_disconnect=True,
            text_input=False,
            # Noise suppression on the caller's audio before VAD and speech-to-text (LiveKit Cloud).
            audio_input=room_io.AudioInputOptions(noise_cancellation=build_noise_cancellation()),
        ),
        # Transcripts live in our own database; customer audio is not uploaded anywhere.
        record=False,
    )


if __name__ == "__main__":
    cli.run_app(server)
