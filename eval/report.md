# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Sample conversations (data/sample_conversations.jsonl)

- Conversations: 300
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- LLM fallback: 0 calls over 499 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); if every turn used the LLM ≈ ₹3.2774

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| address_update | 55 | 55 (100.0%) | 55 |
| reattempt | 97 | 97 (100.0%) | 97 |
| no_reply | 21 | 21 (100.0%) | 21 |
| rto | 26 | 26 (100.0%) | 26 |
| opt_out | 15 | 15 (100.0%) | 15 |
| close_politely | 20 | 20 (100.0%) | 20 |
| prepaid | 31 | 31 (100.0%) | 31 |
| redirect | 18 | 18 (100.0%) | 18 |
| no_promise | 17 | 17 (100.0%) | 17 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 94 | 94 (100.0%) | 94 |
| hinglish | 88 | 88 (100.0%) | 88 |
| hi | 69 | 69 (100.0%) | 69 |
| ta | 49 | 49 (100.0%) | 49 |

## Hand-written harder set (data/extra_conversations.jsonl)

- Conversations: 96
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- LLM fallback: 0 calls over 197 customer turns; est. 0 in / 0 out tokens ≈ ₹0.0000 (deepseekv4.1-flash-1214); if every turn used the LLM ≈ ₹1.2939

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 47 | 47 (100.0%) | 47 |
| address_update | 15 | 15 (100.0%) | 15 |
| prepaid | 6 | 6 (100.0%) | 6 |
| rto | 5 | 5 (100.0%) | 5 |
| opt_out | 8 | 8 (100.0%) | 8 |
| close_politely | 4 | 4 (100.0%) | 4 |
| redirect | 4 | 4 (100.0%) | 4 |
| no_promise | 4 | 4 (100.0%) | 4 |
| handed_off | 3 | 3 (100.0%) | 3 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 49 | 49 (100.0%) | 49 |
| hinglish | 24 | 24 (100.0%) | 24 |
| ta | 12 | 12 (100.0%) | 12 |
| hi | 11 | 11 (100.0%) | 11 |
