"""The agent must not answer its own voice: on laptop speakers the mic hears the agent, and the
speech-to-text turns that echo into words ("One second." from the agent's own filler)."""

from test_controller import FakeApi, make

from ndr_voice.api import TurnReply
from ndr_voice.controller import is_echo


class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


async def test_the_agents_own_filler_heard_back_is_not_a_turn():
    api = FakeApi(turns=[TurnReply(["ok"], False, "active", "en")])
    clock = Clock()
    c, said, _, _ = make(api, clock=clock)
    await c.greet()
    c.on_agent_state("speaking")
    c.on_spoken("One moment, please.")
    c.on_user_speaking()  # the mic picks up the speaker while the agent talks
    await c.on_user_text("One moment please")
    assert api.seen == []
    assert c.turns == 0
    assert c.echo_dropped == 1


async def test_a_short_blip_over_the_agents_speech_is_dropped():
    api = FakeApi(turns=[TurnReply(["ok"], False, "active", "en")])
    c, *_ = make(api, clock=Clock())
    await c.greet()
    c.on_agent_state("speaking")
    c.on_user_speaking()
    await c.on_user_text("one second")
    assert api.seen == []


async def test_a_real_barge_in_with_several_words_still_goes_through():
    api = FakeApi(turns=[TurnReply(["Sure, Saturday then."], False, "active", "en")])
    c, *_ = make(api, clock=Clock())
    await c.greet()
    c.on_agent_state("speaking")
    c.on_user_speaking()
    await c.on_user_text("no wait make it Saturday morning instead")
    assert api.seen[0][0] == "no wait make it Saturday morning instead"


async def test_a_short_answer_after_the_agent_stops_is_a_real_turn():
    api = FakeApi(turns=[TurnReply(["Booked."], False, "resolved", "en")])
    clock = Clock()
    c, *_ = make(api, clock=clock)
    await c.greet()
    c.on_agent_state("speaking")
    c.on_spoken("Shall I book Saturday evening?")
    c.on_agent_state("listening")
    clock.t += 0.6
    c.on_user_speaking()
    await c.on_user_text("yes")
    assert api.seen[0][0] == "yes"


def test_echo_matches_recent_agent_words_across_punctuation_and_case():
    assert is_echo("शनिवार शाम को डिलीवरी", ["ठीक है, शनिवार शाम को डिलीवरी होगी।"], over_agent=True)
    assert not is_echo("haan shaam theek hai", ["Kaunsa din theek rahega?"], over_agent=True)


def test_a_reply_that_starts_after_the_agent_stops_is_never_echo():
    # The customer repeats the agent's words on purpose; it is not echo once the agent is quiet.
    asked = ["Which day: Friday to Monday? Morning, afternoon or evening?"]
    assert not is_echo("Monday evening", asked, over_agent=False)
    assert not is_echo("yes", ["Shall I book it?"], over_agent=False)
