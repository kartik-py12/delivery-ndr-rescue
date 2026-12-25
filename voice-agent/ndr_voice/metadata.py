"""Dispatch metadata from the Vercel app: who to call, in which language, with which voices.

The app is the source of truth for voice choices (src/lib/voice/config.ts). The defaults here
only cover a metadata field that is missing, so an older app version can't crash the worker.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlparse

LANGS = ("en", "hi", "hinglish", "ta")


@dataclass(frozen=True)
class SttProfile:
    model: str = "nova-3"
    language: str = "multi"
    language_hint: tuple[str, ...] = ()
    endpointing_ms: int = 100


@dataclass(frozen=True)
class TtsProfile:
    provider: str  # "deepgram" | "sarvam"
    model: str
    speaker: str | None = None
    language_code: str | None = None
    # Speaking rate from the app (config.ts): Deepgram `speed`, Sarvam `pace`. None = provider default.
    speed: float | None = None
    pace: float | None = None


@dataclass(frozen=True)
class VoiceProfile:
    lang: str
    stt: SttProfile
    tts: TtsProfile


def default_profile(lang: str) -> VoiceProfile:
    hints = {"en": ("en", "hi"), "hinglish": ("hi", "en"), "hi": ("hi", "en"), "ta": ("ta", "en")}[lang]
    if lang == "en":
        tts = TtsProfile(provider="deepgram", model="aura-2-apollo-en")
    else:
        tamil = lang == "ta"
        tts = TtsProfile(
            provider="sarvam",
            model="bulbul:v4-flash" if tamil else "bulbul:v3",
            speaker="gokul_ta_narration" if tamil else "shubh",
            language_code="ta-IN" if tamil else "hi-IN",
        )
    return VoiceProfile(lang=lang, stt=SttProfile(language_hint=hints), tts=tts)


@dataclass(frozen=True)
class CallMetadata:
    conversation_id: str
    language: str
    callback_url: str
    customer_identity: str
    voices: dict[str, VoiceProfile] = field(default_factory=dict)
    keyterms: tuple[str, ...] = ()
    ring_timeout_sec: float = 60.0
    max_call_sec: float = 480.0

    def profile(self, lang: str) -> VoiceProfile:
        return self.voices.get(lang) or default_profile(lang if lang in LANGS else "en")


class MetadataError(ValueError):
    pass


# What the plugins accept (livekit-plugins-deepgram / -sarvam 1.9.7); clamped, never rejected.
DEEPGRAM_SPEED = (0.7, 1.5)
SARVAM_PACE = (0.5, 2.0)


def _rate(value: Any, bounds: tuple[float, float]) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    lo, hi = bounds
    return min(hi, max(lo, float(value)))


def _profile(lang: str, raw: Any) -> VoiceProfile:
    if not isinstance(raw, dict):
        return default_profile(lang)
    base = default_profile(lang)
    stt_raw = raw.get("stt") if isinstance(raw.get("stt"), dict) else {}
    tts_raw = raw.get("tts") if isinstance(raw.get("tts"), dict) else {}
    stt = SttProfile(
        model=str(stt_raw.get("model") or base.stt.model),
        language=str(stt_raw.get("language") or base.stt.language),
        language_hint=tuple(str(h) for h in stt_raw.get("languageHint") or ()),
        endpointing_ms=int(stt_raw.get("endpointingMs") or base.stt.endpointing_ms),
    )
    provider = str(tts_raw.get("provider") or base.tts.provider)
    if provider not in ("deepgram", "sarvam"):
        provider = base.tts.provider
    tts = TtsProfile(
        provider=provider,
        model=str(tts_raw.get("model") or base.tts.model),
        speaker=tts_raw.get("speaker") or (base.tts.speaker if provider == "sarvam" else None),
        language_code=tts_raw.get("languageCode") or (base.tts.language_code if provider == "sarvam" else None),
        speed=_rate(tts_raw.get("speed"), DEEPGRAM_SPEED) if provider == "deepgram" else None,
        pace=_rate(tts_raw.get("pace"), SARVAM_PACE) if provider == "sarvam" else None,
    )
    return VoiceProfile(lang=lang, stt=stt, tts=tts)


def parse_metadata(raw: str | None, *, api_base_override: str | None = None) -> CallMetadata:
    try:
        data = json.loads(raw or "")
    except json.JSONDecodeError as e:
        raise MetadataError("dispatch metadata is not JSON") from e
    if not isinstance(data, dict):
        raise MetadataError("dispatch metadata must be an object")

    cid = data.get("conversationId")
    if not isinstance(cid, str) or not cid:
        raise MetadataError("conversationId missing")
    lang = data.get("language") if data.get("language") in LANGS else "en"

    # NDR_API_BASE (a worker secret) wins: the worker sends its shared secret to this URL, so it
    # should not depend on metadata alone. Without it, only an https callback is accepted.
    callback = api_base_override or data.get("callbackUrl") or ""
    parsed = urlparse(callback)
    if not api_base_override and parsed.scheme != "https":
        raise MetadataError("callbackUrl must be https (or set NDR_API_BASE)")
    if not parsed.netloc:
        raise MetadataError("callback URL has no host")

    voices_raw = data.get("voices") if isinstance(data.get("voices"), dict) else {}
    voices = {lng: _profile(lng, voices_raw.get(lng)) for lng in LANGS}
    keyterms = tuple(str(k) for k in data.get("keyterms") or () if isinstance(k, str) and 0 < len(k) <= 60)
    return CallMetadata(
        conversation_id=cid,
        language=lang,
        callback_url=callback.rstrip("/"),
        customer_identity=str(data.get("customerIdentity") or f"customer-{cid}"),
        voices=voices,
        keyterms=keyterms,
        ring_timeout_sec=float(data.get("ringTimeoutSec") or 60),
        max_call_sec=float(data.get("maxCallSec") or 480),
    )
