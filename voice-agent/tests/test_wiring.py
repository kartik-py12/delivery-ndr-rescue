"""Smoke tests against the installed livekit-agents: our kwargs match the real SDK signatures."""

import asyncio

import pytest
from livekit.agents import StopResponse
from livekit.agents.llm import ChatContext, ChatMessage

from ndr_voice.metadata import default_profile
from ndr_voice.providers import ProviderUnavailable, build_stt, build_tts


@pytest.fixture(autouse=True)
def fake_keys(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key-not-real")
    monkeypatch.setenv("SARVAM_API_KEY", "test-key-not-real")


def test_builds_deepgram_stt_in_multi_mode_with_hints_and_keyterms():
    stt = build_stt(default_profile("hinglish").stt, ("Dellivery", "Snitch"))
    assert type(stt).__module__.startswith("livekit.plugins.deepgram")
    assert stt._opts.language == "multi"
    assert stt._opts.model == "nova-3"


def test_builds_deepgram_tts_for_english_and_sarvam_for_hindi_and_tamil():
    assert type(build_tts(default_profile("en").tts)).__module__.startswith("livekit.plugins.deepgram")
    assert type(build_tts(default_profile("hi").tts)).__module__.startswith("livekit.plugins.sarvam")
    assert type(build_tts(default_profile("ta").tts)).__module__.startswith("livekit.plugins.sarvam")


def test_tts_speed_and_pace_reach_the_plugins():
    from dataclasses import replace

    en = build_tts(replace(default_profile("en").tts, speed=1.1))
    assert en._opts.speed == 1.1
    assert build_tts(default_profile("en").tts)._opts.speed is None  # absent: Deepgram's own default
    hi = build_tts(replace(default_profile("hi").tts, pace=1.1))
    assert hi._opts.pace == 1.1
    assert build_tts(default_profile("ta").tts)._opts.pace == 1.0


def test_hindi_voice_without_a_sarvam_key_is_reported_not_faked(monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY")
    with pytest.raises(ProviderUnavailable):
        build_tts(default_profile("hi").tts)


def test_agent_module_registers_the_named_worker_and_stops_framework_replies(monkeypatch):
    import agent as worker

    assert worker.server._agent_name == "ndr-voice"

    seen = []

    class Ctrl:
        async def on_user_text(self, text):
            seen.append(text)

    a = worker.NdrCallAgent(Ctrl())  # type: ignore[arg-type]
    msg = ChatMessage(role="user", content=["tomorrow evening"])
    with pytest.raises(StopResponse):
        asyncio.run(a.on_user_turn_completed(ChatContext(), msg))
    assert seen == ["tomorrow evening"]


def test_session_accepts_our_turn_handling_options():
    from livekit.agents import AgentSession, inference

    async def build():
        return AgentSession(
            stt=build_stt(default_profile("hi").stt),
            tts=build_tts(default_profile("hi").tts),
            turn_handling={
                "turn_detection": inference.TurnDetector(),
                "endpointing": {"min_delay": 0.6, "max_delay": 3.0},
                "interruption": {"enabled": True, "resume_false_interruption": True},
                "preemptive_generation": {"enabled": False},
            },
            user_away_timeout=12.0,
        )

    s = asyncio.run(build())
    assert s.options.endpointing["min_delay"] == 0.6


def test_noise_cancellation_defaults_to_nc_and_can_be_switched_off(monkeypatch):
    from livekit.plugins import noise_cancellation

    from ndr_voice.providers import build_noise_cancellation

    monkeypatch.delenv("NOISE_CANCELLATION", raising=False)
    assert type(build_noise_cancellation()) is type(noise_cancellation.NC())
    monkeypatch.setenv("NOISE_CANCELLATION", "off")
    assert build_noise_cancellation() is None
