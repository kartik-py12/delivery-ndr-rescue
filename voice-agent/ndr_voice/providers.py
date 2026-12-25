"""Builds the speech models for a voice profile.

Facts these rest on (checked 2026-12-24 against livekit-agents 1.9.7 and the docs):
- deepgram.STT(model, language, endpointing_ms, smart_format, keyterm, language_hint):
  https://docs.livekit.io/agents/models/stt/deepgram.md ; keyterm is Nova-3 only.
- deepgram.TTS(model="aura-2-…-en"): Aura-2 has no Hindi or Tamil voices
  (https://developers.deepgram.com/docs/tts-models), so those languages use
- sarvam.TTS(target_language_code, model, speaker, pace): https://docs.livekit.io/agents/models/tts/sarvam.md
"""

from __future__ import annotations

import logging
import os
from typing import Any

from livekit.plugins import deepgram

from .metadata import SttProfile, TtsProfile

logger = logging.getLogger("ndr-voice.providers")


class ProviderUnavailable(RuntimeError):
    pass


def build_stt(profile: SttProfile, keyterms: tuple[str, ...] = ()) -> Any:
    kwargs: dict[str, Any] = {
        "model": profile.model,
        "language": profile.language,
        "endpointing_ms": profile.endpointing_ms,
        # Spoken digits and dates come back as numerals ("560001", "4 PM"): easier for the
        # state machine to read than words. Deepgram lists it for all languages.
        "smart_format": True,
        "filler_words": True,
    }
    if profile.language_hint and profile.language == "multi":
        kwargs["language_hint"] = list(profile.language_hint)
    if keyterms and profile.model.startswith("nova-3"):
        kwargs["keyterm"] = list(keyterms)
    return deepgram.STT(**kwargs)


def build_tts(profile: TtsProfile) -> Any:
    if profile.provider == "deepgram":
        # speed: Aura-2 speaking rate 0.7-1.5 (https://developers.deepgram.com/docs/tts-voice-controls);
        # left out when the app sent none, so Deepgram's own default applies.
        if profile.speed is not None:
            return deepgram.TTS(model=profile.model, speed=profile.speed)
        return deepgram.TTS(model=profile.model)
    if profile.provider == "sarvam":
        if not os.environ.get("SARVAM_API_KEY"):
            raise ProviderUnavailable("SARVAM_API_KEY is not set: Hindi, Hinglish and Tamil voices need Sarvam")
        from livekit.plugins import sarvam  # imported lazily: English-only deployments don't need it

        return sarvam.TTS(
            target_language_code=profile.language_code or "hi-IN",
            model=profile.model,
            speaker=profile.speaker or "shubh",
            speech_sample_rate=24000,
            pace=profile.pace if profile.pace is not None else 1.0,
        )
    raise ProviderUnavailable(f"unknown TTS provider {profile.provider!r}")


def build_noise_cancellation() -> Any:
    """Noise suppression on the caller's audio, chosen by NOISE_CANCELLATION: "nc" (default),
    "bvc" (also removes other voices; LiveKit bills voice isolation separately) or "off".

    Runs on LiveKit Cloud only (https://docs.livekit.io/transport/media/enhanced-noise-cancellation/,
    checked 2026-12-25). If the plugin is missing the call goes ahead without it.
    """
    choice = os.environ.get("NOISE_CANCELLATION", "nc").strip().lower()
    if choice in ("", "off", "none", "0"):
        return None
    try:
        from livekit.plugins import noise_cancellation
    except ImportError:
        logger.warning("noise cancellation plugin not installed, continuing without it")
        return None
    return noise_cancellation.BVC() if choice == "bvc" else noise_cancellation.NC()
