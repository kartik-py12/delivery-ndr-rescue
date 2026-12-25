"""Smoke tests against the installed livekit-agents: our kwargs match the real SDK signatures."""

import asyncio

import pytest
from livekit.agents import StopResponse
from livekit.agents.llm import ChatContext, ChatMessage

from ndr_voice.metadata import TtsProfile, default_profile
from ndr_voice.providers import ProviderUnavailable, build_stt, build_tts, build_tts_with_fallback


@pytest.fixture(autouse=True)
def fake_keys(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key-not-real")
    monkeypatch.setenv("SARVAM_API_KEY", "test-key-not-real")


def test_builds_deepgram_stt_in_multi_mode_with_hints_and_keyterms():
    stt = build_stt(default_profile("hinglish").stt, ("Dellivery", "Snitch"))
    assert type(stt).__module__.startswith("livekit.plugins.deepgram")
    assert stt._opts.language == "multi"
    assert stt._opts.model == "nova-3"


DEEPGRAM_EN = TtsProfile(provider="deepgram", model="aura-2-apollo-en")


def test_english_speaks_with_the_hindi_speaker_in_indian_english_and_hindi_tamil_with_sarvam():
    # "The guy speaking Hindi... use that voice in English as well" (Kartik, 25 Dec).
    en = build_tts(default_profile("en").tts)
    assert type(en).__module__.startswith("livekit.plugins.sarvam")
    assert str(en._opts.target_language_code) == "en-IN"
    assert en._opts.speaker == "shubh"
    assert en._opts.model == "bulbul:v3"
    assert type(build_tts(default_profile("hi").tts)).__module__.startswith("livekit.plugins.sarvam")
    assert type(build_tts(default_profile("ta").tts)).__module__.startswith("livekit.plugins.sarvam")
    # TTS_PROVIDER_EN=deepgram in Vercel sends a Deepgram profile: still buildable.
    assert type(build_tts(DEEPGRAM_EN)).__module__.startswith("livekit.plugins.deepgram")


def test_english_without_a_sarvam_key_falls_back_to_deepgram_but_hindi_is_reported(monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY")
    en = build_tts_with_fallback(default_profile("en").tts, "en")
    assert type(en).__module__.startswith("livekit.plugins.deepgram")
    with pytest.raises(ProviderUnavailable):
        build_tts_with_fallback(default_profile("hi").tts, "hi")


def test_tts_speed_and_pace_reach_the_plugins():
    from dataclasses import replace

    en = build_tts(replace(DEEPGRAM_EN, speed=1.1))
    assert en._opts.speed == 1.1
    assert build_tts(DEEPGRAM_EN)._opts.speed is None  # absent: Deepgram's own default
    assert build_tts(replace(default_profile("en").tts, pace=1.1))._opts.pace == 1.1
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
                "endpointing": {"min_delay": 0.45, "max_delay": 3.0},
                "interruption": {"enabled": True, "resume_false_interruption": True},
                "preemptive_generation": {"enabled": False},
            },
            user_away_timeout=12.0,
        )

    s = asyncio.run(build())
    assert s.options.endpointing["min_delay"] == 0.45


def test_noise_cancellation_defaults_to_nc_and_can_be_switched_off(monkeypatch):
    from livekit.plugins import noise_cancellation

    from ndr_voice.providers import build_noise_cancellation

    monkeypatch.delenv("NOISE_CANCELLATION", raising=False)
    assert type(build_noise_cancellation()) is type(noise_cancellation.NC())
    monkeypatch.setenv("NOISE_CANCELLATION", "off")
    assert build_noise_cancellation() is None


def test_every_line_is_said_interruptibly_and_user_states_reach_the_controller():
    import agent as worker

    class Session:
        def __init__(self):
            self.calls = []

        def say(self, text, **kw):
            self.calls.append((text, kw))
            return "handle"

    s = Session()
    assert worker.speak(s, "Your Kurta is booked. Goodbye!") == "handle"  # type: ignore[arg-type]
    assert s.calls == [("Your Kurta is booked. Goodbye!", {"allow_interruptions": True})]

    seen = []

    class Ctrl:
        def on_silence(self):
            seen.append("away")

        def on_user_speaking(self):
            seen.append("speaking")

        def on_user_listening(self):
            seen.append("listening")

    for state in ("speaking", "listening", "away"):
        worker.route_user_state(Ctrl(), state)  # type: ignore[arg-type]
    assert seen == ["speaking", "listening", "away"]


def test_session_say_accepts_allow_interruptions_on_the_installed_sdk():
    import inspect

    from livekit.agents import AgentSession

    assert "allow_interruptions" in inspect.signature(AgentSession.say).parameters
