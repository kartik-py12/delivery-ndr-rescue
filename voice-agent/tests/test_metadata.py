import json

import pytest

from ndr_voice.metadata import MetadataError, parse_metadata


def meta(**over):
    base = {
        "conversationId": "cv_1",
        "language": "hi",
        "callbackUrl": "https://ndr.example.com/",
        "customerIdentity": "customer-cv_1",
        "voices": {
            "hi": {
                "lang": "hi",
                "stt": {
                    "provider": "deepgram",
                    "model": "nova-3",
                    "language": "multi",
                    "languageHint": ["hi", "en"],
                    "endpointingMs": 100,
                },
                "tts": {
                    "provider": "sarvam",
                    "model": "bulbul:v3",
                    "speaker": "shubh",
                    "languageCode": "hi-IN",
                    "pace": 1.2,
                },
            },
            "en": {"tts": {"provider": "deepgram", "model": "aura-2-apollo-en", "speed": 1.1}},
        },
        "keyterms": ["Dellivery", "Snitch", "x" * 61],
        "ringTimeoutSec": 60,
        "maxCallSec": 480,
    }
    base.update(over)
    return json.dumps(base)


def test_parses_the_apps_metadata():
    m = parse_metadata(meta())
    assert m.conversation_id == "cv_1"
    assert m.language == "hi"
    assert m.callback_url == "https://ndr.example.com"
    assert m.profile("hi").tts.speaker == "shubh"
    assert m.profile("hi").stt.language_hint == ("hi", "en")
    assert m.keyterms == ("Dellivery", "Snitch")  # over-long keyterms dropped
    assert m.profile("hi").tts.pace == 1.2
    assert m.profile("en").tts.speed == 1.1


def test_speed_and_pace_are_clamped_to_what_the_providers_accept_and_absent_means_provider_default():
    voices = {
        "en": {"tts": {"provider": "deepgram", "model": "aura-2-apollo-en", "speed": 9}},
        "hi": {"tts": {"provider": "sarvam", "model": "bulbul:v3", "pace": "fast"}},
        "ta": {"tts": {"provider": "sarvam", "model": "bulbul:v4-flash", "pace": 0.1}},
    }
    m = parse_metadata(meta(voices=voices))
    assert m.profile("en").tts.speed == 1.5
    assert m.profile("hi").tts.pace is None
    assert m.profile("ta").tts.pace == 0.5
    assert parse_metadata(meta(voices={})).profile("en").tts.speed is None
    assert parse_metadata(meta(voices={})).profile("en").tts.pace is None


def test_missing_profiles_fall_back_to_safe_defaults():
    m = parse_metadata(meta(voices={}))
    # English uses the Hindi speaker in Indian English, as the app now sends.
    assert m.profile("en").tts.provider == "sarvam"
    assert m.profile("en").tts.language_code == "en-IN"
    assert m.profile("en").tts.speaker == "shubh"
    assert m.profile("ta").tts.speaker == "gokul_ta_narration"
    assert m.profile("ta").tts.language_code == "ta-IN"
    assert m.profile("klingon").lang == "en"


def test_unknown_language_becomes_english():
    assert parse_metadata(meta(language="fr")).language == "en"


def test_rejects_plain_http_callback_unless_the_worker_pins_its_own_base():
    # The worker sends its shared secret to this URL: metadata alone may not downgrade it to http.
    with pytest.raises(MetadataError):
        parse_metadata(meta(callbackUrl="http://evil.example"))
    m = parse_metadata(meta(callbackUrl="http://evil.example"), api_base_override="http://localhost:3000")
    assert m.callback_url == "http://localhost:3000"


def test_rejects_garbage():
    for raw in (None, "", "not json", "[]", json.dumps({"language": "en"})):
        with pytest.raises(MetadataError):
            parse_metadata(raw)
