# Agent eval report

Clock: 2026-12-28T04:30:00.000Z (IST Monday 10:00 unless a case sets its own). Deterministic, no network.

## Sample conversations, split all (300)

- Conversations: 300
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `combined`, understander `stub`, split `all`
- LLM: 484 calls (0 failed) over 499 customer turns; est. 2057043 in / 82280 out tokens ≈ ₹33.3240 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 1 ms; every turn on the LLM ≈ ₹34.2793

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

Arbitration notes: llm_confirmation_ignored ×119

## Hand-written set "handwritten" (96)

- Conversations: 96
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `combined`, understander `stub`, split `handwritten`
- LLM: 189 calls (0 failed) over 197 customer turns; est. 802122 in / 32130 out tokens ≈ ₹12.9969 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 0 ms; every turn on the LLM ≈ ₹13.5331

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

Arbitration notes: llm_confirmation_ignored ×11

## Hand-written set "handwritten-2" (64)

- Conversations: 64
- Action accuracy: **100.0%**
- Reply-language accuracy: 100.0%
- Guard violations: 0
- Full pass (action + language + guard): 100.0%
- Understanding: mode `llm_first`, prompt `combined`, understander `stub`, split `handwritten-2`
- LLM: 138 calls (0 failed) over 139 customer turns; est. 585907 in / 23460 out tokens ≈ ₹9.4930 (deepseekv4.1-flash-1214); latency p50 0 ms, p95 0 ms; every turn on the LLM ≈ ₹9.5487

| Action | Total | Action OK | Full pass |
|---|---|---|---|
| reattempt | 50 | 50 (100.0%) | 50 |
| prepaid | 4 | 4 (100.0%) | 4 |
| address_update | 2 | 2 (100.0%) | 2 |
| rto | 5 | 5 (100.0%) | 5 |
| opt_out | 2 | 2 (100.0%) | 2 |
| close_politely | 1 | 1 (100.0%) | 1 |

| Language | Total | Action OK | Full pass |
|---|---|---|---|
| en | 39 | 39 (100.0%) | 39 |
| hinglish | 13 | 13 (100.0%) | 13 |
| ta | 6 | 6 (100.0%) | 6 |
| hi | 6 | 6 (100.0%) | 6 |

Arbitration notes: slot_llm_only ×7, confirmation_dropped_by_llm ×7, day_llm_only ×5, language_from_llm ×5, slot_from_llm ×3, prepaid:llm ×1, refusal:llm ×1, opt_out_from_llm ×1
