import asyncio

from ndr_voice.api import ApiError, StartReply, TurnReply
from ndr_voice.controller import VOICE_UNAVAILABLE, CallController

LINES = {
    "filler": "One moment, please.",
    "apiDown": "Sorry, trouble on our side.",
    "stillThere": "Are you still there?",
    "goodbyeSilence": "Bye for now.",
    "goodbye": "Thank you. Goodbye!",
}


class Handle:
    def __init__(self, text):
        self.text = text

    async def wait_for_playout(self):
        return None


class FakeApi:
    def __init__(self, start=None, turns=(), turn_delay=0.0):
        self.start_reply = start or StartReply(
            greeting=["Hello, this is Dellivery's automated assistant.", "When should we deliver?"],
            ended=False,
            status="active",
            language="en",
            lines=LINES,
        )
        self.turns = list(turns)
        self.turn_delay = turn_delay
        self.seen = []

    async def start(self, cid):
        if isinstance(self.start_reply, Exception):
            raise self.start_reply
        return self.start_reply

    async def turn(self, cid, text, *, turn_id, language=None):
        self.seen.append((text, turn_id, language))
        if self.turn_delay:
            await asyncio.sleep(self.turn_delay)
        item = self.turns.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def make(api, **kw):
    said, hung, voices = [], [], []

    def say(text):
        said.append(text)
        return Handle(text)

    async def hangup(reason, last):
        hung.append((reason, last.text if last else None))

    c = CallController(api, "cv_1", "en", say=say, hangup=hangup, switch_voice=voices.append, **kw)
    return c, said, hung, voices


async def settle():
    await asyncio.sleep(0)
    await asyncio.sleep(0)


async def test_greets_with_the_opening_then_the_open_question():
    c, said, hung, _ = make(FakeApi())
    await c.greet()
    # One say() for the whole greeting: separate calls left an audible gap between the parts.
    assert said == ["Hello, this is Dellivery's automated assistant. When should we deliver?"]
    assert hung == [] and not c.closing


async def test_a_turn_speaks_the_api_replies_and_hangs_up_after_the_last_one_when_done():
    api = FakeApi(
        turns=[
            TurnReply(
                replies=["Done! Delivery tomorrow evening.", "Thank you. Goodbye!"],
                ended=True,
                status="resolved",
                language="en",
            )
        ]
    )
    c, said, hung, _ = make(api)
    await c.greet()
    await c.on_user_text("  yes  ")
    await settle()
    assert api.seen[0][0] == "yes"
    assert said[-1] == "Done! Delivery tomorrow evening. Thank you. Goodbye!"
    assert hung == [("resolved", "Done! Delivery tomorrow evening. Thank you. Goodbye!")]
    assert c.turns == 1


async def test_every_turn_gets_its_own_id():
    api = FakeApi(turns=[TurnReply(["a"], False, "active", "en"), TurnReply(["b"], False, "active", "en")])
    c, *_ = make(api)
    await c.greet()
    await c.on_user_text("one")
    await c.on_user_text("two")
    assert api.seen[0][1] != api.seen[1][1]


async def test_a_slow_turn_is_covered_by_a_filler():
    api = FakeApi(turns=[TurnReply(["Booked."], False, "awaiting_confirmation", "en")], turn_delay=0.05)
    c, said, _, _ = make(api, filler_after=0.01)
    await c.greet()
    await c.on_user_text("tomorrow evening")
    assert said[-2:] == ["One moment, please.", "Booked."]


async def test_a_fast_turn_has_no_filler():
    api = FakeApi(turns=[TurnReply(["Booked."], False, "active", "en")])
    c, said, _, _ = make(api, filler_after=1.0)
    await c.greet()
    await c.on_user_text("tomorrow")
    assert "One moment, please." not in said


async def test_api_failure_apologises_and_hangs_up():
    api = FakeApi(turns=[ApiError("down")])
    c, said, hung, _ = make(api)
    await c.greet()
    await c.on_user_text("yes")
    await settle()
    assert said[-1] == "Sorry, trouble on our side."
    assert hung == [("api_down", "Sorry, trouble on our side.")]
    await c.on_user_text("hello?")  # nothing more is sent once closing
    assert len(api.seen) == 1


async def test_start_failure_uses_the_built_in_apology_in_the_call_language():
    c, said, hung, _ = make(FakeApi(start=ApiError("down")))
    c.language = "hi"
    await c.greet()
    await settle()
    assert said == ["माफ़ कीजिए, अभी हमारे सिस्टम में दिक्कत है। हमारी टीम आपसे चैट पर संपर्क करेगी।"]
    assert hung[0][0] == "api_down"


async def test_switches_voice_when_the_customer_switches_language():
    api = FakeApi(turns=[TurnReply(["कल शाम?"], False, "active", "hi")])
    c, said, _, voices = make(api)
    await c.greet()
    await c.on_user_text("kal shaam")
    assert voices == ["hi"] and c.language == "hi"


async def test_conversation_already_finished_says_so_and_hangs_up():
    api = FakeApi(
        start=StartReply(
            greeting=["Already taken care of. Goodbye!"], ended=True, status="resolved", language="en", lines=LINES
        )
    )
    c, said, hung, _ = make(api)
    await c.greet()
    await settle()
    assert hung == [("nothing_to_do", "Already taken care of. Goodbye!")]


async def test_silence_asks_once_then_says_goodbye():
    c, said, hung, _ = make(FakeApi())
    await c.greet()
    c.on_silence()
    assert said[-1] == "Are you still there?" and not c.closing
    c.on_user_speaking()
    c.on_silence()
    assert said[-1] == "Are you still there?"  # speaking reset the count
    c.on_silence()
    await settle()
    assert hung == [("no_response", "Bye for now.")]


async def test_empty_transcripts_are_ignored():
    api = FakeApi()
    c, *_ = make(api)
    await c.greet()
    await c.on_user_text("   ")
    assert api.seen == [] and c.turns == 0


async def test_no_voice_for_the_language_apologises_in_english_without_calling_the_api():
    api = FakeApi(start=ApiError("must not be called"))
    c, said, hung, _ = make(api, voice_unavailable=True)
    await c.greet()
    await settle()
    assert said == [VOICE_UNAVAILABLE]
    assert hung[0][0] == "tts_unavailable"


async def test_time_limit_ends_the_call_politely():
    c, said, hung, _ = make(FakeApi())
    await c.greet()
    c.on_time_limit()
    await settle()
    assert hung == [("max_duration", "Thank you. Goodbye!")]


async def test_a_turns_replies_are_one_utterance_with_sentence_stops_between_them():
    api = FakeApi(turns=[TurnReply(["I'm sorry about that", "  ", "Which day works for you?"], False, "active", "en")])
    c, said, _, _ = make(api, filler_after=1.0)
    await c.greet()
    before = len(said)
    await c.on_user_text("nobody called me")
    assert said[before:] == ["I'm sorry about that. Which day works for you?"]


async def test_a_joined_hindi_reply_keeps_the_danda():
    api = FakeApi(turns=[TurnReply(["माफ़ी चाहते हैं।", "किस दिन आएँ?"], False, "active", "hi")])
    c, said, _, _ = make(api, filler_after=1.0)
    await c.greet()
    await c.on_user_text("कोई कॉल नहीं आया")
    assert said[-1] == "माफ़ी चाहते हैं। किस दिन आएँ?"
