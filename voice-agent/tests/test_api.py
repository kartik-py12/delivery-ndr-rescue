import pytest

from ndr_voice.api import ApiError, NdrApi


class FakeServer:
    def __init__(self, script):
        self.script = list(script)  # each item: (status, body) | Exception
        self.calls = []

    async def post(self, path, body, timeout):
        self.calls.append((path, dict(body), timeout))
        item = self.script.pop(0)
        if isinstance(item, BaseException):
            raise item
        return item


def api(server, **kw):
    return NdrApi("https://ndr.example", "s3cret-s3cret-s3cret", post=server.post, **kw)


async def test_turn_sends_the_transcript_and_parses_the_reply():
    s = FakeServer([(200, {"replies": ["Done.", " "], "ended": True, "status": "resolved", "language": "hi"})])
    r = await api(s).turn("cv_1", "haan", turn_id="cv_1:1:ab", language="hinglish")
    assert s.calls[0][0] == "/api/voice/turn"
    assert s.calls[0][1] == {"conversationId": "cv_1", "text": "haan", "turnId": "cv_1:1:ab", "language": "hinglish"}
    assert r.replies == ["Done."]
    assert r.ended is True and r.status == "resolved" and r.language == "hi"


async def test_a_timeout_is_retried_once_with_the_same_turn_id():
    s = FakeServer(
        [
            TimeoutError(),
            (200, {"replies": ["ok"], "ended": False, "status": "active", "language": "en", "deduped": True}),
        ]
    )
    r = await api(s).turn("cv_1", "tomorrow", turn_id="T1")
    assert [c[1]["turnId"] for c in s.calls] == ["T1", "T1"]
    assert r.replies == ["ok"] and r.deduped


async def test_server_errors_are_retried_then_raised():
    s = FakeServer([(502, {}), (503, {})])
    with pytest.raises(ApiError) as e:
        await api(s).turn("cv_1", "x", turn_id="T")
    assert e.value.status == 503
    assert len(s.calls) == 2


async def test_client_errors_are_not_retried():
    s = FakeServer([(401, {"error": "unauthorized"})])
    with pytest.raises(ApiError) as e:
        await api(s).turn("cv_1", "x", turn_id="T")
    assert e.value.status == 401 and not e.value.retryable
    assert len(s.calls) == 1


async def test_start_and_end():
    s = FakeServer(
        [
            (
                200,
                {
                    "greeting": ["Hello", "When should we deliver?"],
                    "ended": False,
                    "status": "active",
                    "language": "en",
                    "lines": {"filler": "One moment, please."},
                },
            ),
            (500, {}),
            (500, {}),
        ]
    )
    a = api(s)
    st = await a.start("cv_1")
    assert st.greeting == ["Hello", "When should we deliver?"] and st.lines["filler"] == "One moment, please."
    await a.end("cv_1", duration_sec=-3, reason="customer_hung_up", turns=2)  # failure is logged, not raised
    assert s.calls[1][1] == {"conversationId": "cv_1", "durationSec": 0.0, "reason": "customer_hung_up", "turns": 2}
