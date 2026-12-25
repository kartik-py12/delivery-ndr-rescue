"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Room, RoomEvent, DisconnectReason } from "livekit-client";
import { RoomAudioRenderer, RoomContext } from "@livekit/components-react";
import { MIC_CONSTRAINTS } from "@/lib/voice/mic";
import { ArrowLeft, ArrowUpRight, Phone, PhoneOff } from "lucide-react";
import { callCopy } from "./copy";
import { LiveCall } from "./LiveCall";

export interface CallBlock {
  code: string;
  message: string;
}

type Phase = "ringing" | "connecting" | "live" | "ended" | "declined" | "missed" | "unavailable" | "mic_blocked";

interface Session {
  url: string;
  token: string;
  room: string;
}

/** The ringing screen gives up a little before the agent stops waiting (RING_TIMEOUT_SEC = 60). */
const RING_MS = 55_000;
/** A free-plan agent can take 10–20 s to wake; past this the call is reported as not connected. */
const WAKE_MS = 45_000;

export function IncomingCall(props: { token: string; brand: string; item: string; demo?: boolean; block: CallBlock | null }) {
  const { token, brand, item, demo, block } = props;
  const t = callCopy();
  const [phase, setPhase] = useState<Phase>(block ? "unavailable" : "ringing");
  const [message, setMessage] = useState<string | null>(block?.message ?? null);
  const [endedBy, setEndedBy] = useState<"you" | "agent" | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [endedAt, setEndedAt] = useState<number | null>(null);
  // On laptop speakers the mic hears the agent: ask the browser for its echo canceller, noise
  // suppression and gain control (and voice isolation where it has one) on every capture.
  const [room] = useState(() => new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: MIC_CONSTRAINTS }));
  const session = useRef<Promise<Session | null> | null>(null);
  const sessionValue = useRef<Session | null>(null);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const fail = useCallback((msg: string) => {
    setMessage(msg);
    setPhase("unavailable");
  }, []);

  // Dispatch the agent as soon as the phone rings, so its cold start hides behind the ringing.
  useEffect(() => {
    if (block) return;
    let cancelled = false;
    session.current = (async () => {
      try {
        const res = await fetch("/api/voice/session", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as Partial<Session> & { message?: string };
        if (!res.ok || !data.url || !data.token || !data.room) {
          if (!cancelled) fail(data.message ?? t.noWake);
          return null;
        }
        const s = { url: data.url, token: data.token, room: data.room };
        sessionValue.current = s;
        // Warm DNS/TLS to the media server while the phone is still ringing.
        room.prepareConnection(s.url, s.token).catch(() => {});
        return s;
      } catch {
        if (!cancelled) fail(t.noWake);
        return null;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [block, token, room, fail, t.noWake]);

  // Missed call when nobody answers.
  useEffect(() => {
    if (phase !== "ringing") return;
    const timer = setTimeout(() => setPhase("missed"), RING_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  // The agent never showed up.
  useEffect(() => {
    if (phase !== "connecting") return;
    const timer = setTimeout(() => {
      if (phaseRef.current !== "connecting") return;
      void room.disconnect();
      fail(t.noWake);
    }, WAKE_MS);
    return () => clearTimeout(timer);
  }, [phase, room, fail, t.noWake]);

  // The room closing ends the call (the agent deletes the room when it hangs up).
  useEffect(() => {
    const onDisconnected = (reason?: DisconnectReason) => {
      if (phaseRef.current !== "live" && phaseRef.current !== "connecting") return;
      setEndedAt(Date.now());
      setEndedBy(reason === DisconnectReason.CLIENT_INITIATED ? "you" : "agent");
      setPhase("ended");
    };
    room.on(RoomEvent.Disconnected, onDisconnected);
    return () => {
      room.off(RoomEvent.Disconnected, onDisconnected);
    };
  }, [room]);

  useEffect(
    () => () => {
      void room.disconnect();
    },
    [room],
  );

  const accept = async () => {
    setPhase("connecting");
    // Both must start inside the tap: iOS Safari unlocks audio playback and shows the
    // microphone prompt only from a user gesture.
    const unlock = room.startAudio().catch(() => {});
    let probe: MediaStream | null = null;
    try {
      probe = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
    } catch {
      setPhase("mic_blocked");
      return;
    } finally {
      probe?.getTracks().forEach((tr) => tr.stop());
    }
    const s = sessionValue.current ?? (await session.current);
    if (!s) return; // fail() already showed why
    try {
      await room.connect(s.url, s.token);
      await unlock;
      await room.localParticipant.setMicrophoneEnabled(true, MIC_CONSTRAINTS);
    } catch {
      fail(t.noWake);
    }
  };

  const decline = async () => {
    setPhase("declined");
    const s = sessionValue.current ?? (await session.current?.catch(() => null));
    if (!s) return;
    await fetch("/api/voice/session", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, room: s.room }),
      keepalive: true,
    }).catch(() => {});
  };

  const hangUp = async () => {
    setEndedBy("you");
    setEndedAt(Date.now());
    setPhase("ended");
    await room.disconnect();
  };

  const onAgentLive = useCallback(() => {
    if (phaseRef.current !== "connecting") return;
    setStartedAt(Date.now());
    setPhase("live");
  }, []);

  // A judge-mode demo goes back to the split view (chat beside the live ops console).
  const chatHref = demo ? `/demo/${encodeURIComponent(token)}` : `/c/${encodeURIComponent(token)}`;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-[#0b0b12] font-chat text-white">
      <Backdrop active={phase === "ringing" || phase === "connecting"} />
      <nav aria-label="Leave the call" className="relative z-10 mx-auto flex w-full max-w-md items-center justify-between px-4 pt-[max(env(safe-area-inset-top),0.75rem)] text-[13px]">
        <Link href={chatHref} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 font-medium text-white/80 hover:bg-white/10 hover:text-white">
          <ArrowLeft className="size-4" aria-hidden /> {t.backToChat}
        </Link>
        {demo && (
          <Link href="/ops" className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 font-medium text-white/80 hover:bg-white/10 hover:text-white">
            Ops console <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        )}
      </nav>
      <main className="relative mx-auto flex w-full max-w-md flex-1 flex-col px-6 pt-6 pb-[max(env(safe-area-inset-bottom),1.5rem)]">
        <CallerHeader brand={brand} subtitle={t.assistant(item)} ringing={phase === "ringing"} label={phaseLabel(phase, t)} />

        <RoomContext.Provider value={room}>
          {phase === "live" || phase === "connecting" ? (
            <>
              <RoomAudioRenderer />
              <LiveCall
                copy={t}
                connecting={phase === "connecting"}
                startedAt={startedAt}
                onAgentLive={onAgentLive}
                onHangUp={hangUp}
              />
            </>
          ) : null}
        </RoomContext.Provider>

        {phase === "ringing" && (
          <div className="mt-auto">
            <p className="mx-auto mb-8 max-w-xs text-center text-[13px] leading-relaxed text-white/55">{t.micNote}</p>
            <div className="flex items-start justify-around">
              <RoundButton label={t.decline} tone="bad" onClick={decline} icon={<PhoneOff className="size-7" aria-hidden />} />
              <RoundButton label={t.accept} tone="ok" onClick={accept} icon={<Phone className="size-7" aria-hidden />} pulse />
            </div>
          </div>
        )}

        {phase === "mic_blocked" && (
          <Notice title={t.micBlocked} body={t.micBlockedHelp}>
            <button onClick={accept} className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#0b0b12] active:scale-[0.98]">
              {t.retry}
            </button>
            <Link href={chatHref} className="text-sm font-medium text-indigo-300">
              {t.backToChat}
            </Link>
          </Notice>
        )}

        {(phase === "ended" || phase === "declined" || phase === "missed" || phase === "unavailable") && (
          <Notice
            title={phase === "ended" ? `${t.ended} · ${formatDuration(startedAt, endedAt)}` : phaseLabel(phase, t)}
            body={
              phase === "ended"
                ? endedBy === "agent"
                  ? t.endedByAgent
                  : null
                : phase === "declined"
                  ? t.declined
                  : phase === "missed"
                    ? t.missed
                    : message
            }
          >
            <Link href={chatHref} className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-[#0b0b12]">
              {t.backToChat}
            </Link>
          </Notice>
        )}
      </main>
    </div>
  );
}

function phaseLabel(phase: Phase, t: ReturnType<typeof callCopy>): string {
  switch (phase) {
    case "ringing":
      return t.incoming;
    case "connecting":
      return t.connecting;
    case "live":
      return t.live;
    case "ended":
    case "declined":
    case "missed":
      return t.ended;
    case "mic_blocked":
      return t.micBlocked;
    default:
      return t.ended;
  }
}

export function formatDuration(from: number | null, to: number | null): string {
  if (!from || !to || to < from) return "0:00";
  const s = Math.floor((to - from) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function CallerHeader({ brand, subtitle, ringing, label }: { brand: string; subtitle: string; ringing: boolean; label: string }) {
  return (
    <header className="flex flex-col items-center text-center">
      <p className="text-[13px] font-medium tracking-wide text-white/60 uppercase" aria-live="polite">
        {label}
      </p>
      <div className="relative mt-8 grid size-28 place-items-center">
        {ringing && (
          <>
            <span className="absolute inset-0 animate-ping rounded-full bg-indigo-500/25 [animation-duration:1.8s]" />
            <span className="absolute -inset-3 animate-ping rounded-full bg-indigo-500/10 [animation-delay:0.4s] [animation-duration:1.8s]" />
          </>
        )}
        <div className="relative grid size-28 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-600 text-4xl font-semibold shadow-[0_10px_40px_-8px_rgb(99_102_241/0.7)]">
          D
        </div>
      </div>
      <h1 className="mt-6 text-[26px] leading-tight font-semibold">
        Dellivery <span className="text-white/50">·</span> {brand}
      </h1>
      <p className="mt-1.5 text-sm text-white/60">{subtitle}</p>
    </header>
  );
}

function RoundButton(props: { label: string; tone: "ok" | "bad"; onClick: () => void; icon: React.ReactNode; pulse?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2.5">
      <button
        type="button"
        onClick={props.onClick}
        aria-label={props.label}
        className={`grid size-[74px] place-items-center rounded-full shadow-lg transition active:scale-95 focus-visible:ring-4 focus-visible:ring-white/40 focus-visible:outline-none ${
          props.tone === "ok" ? "bg-emerald-500 hover:bg-emerald-400" : "bg-rose-500 hover:bg-rose-400"
        } ${props.pulse ? "motion-safe:animate-[callpulse_1.6s_ease-in-out_infinite]" : ""}`}
      >
        {props.icon}
      </button>
      <span className="text-sm text-white/80">{props.label}</span>
    </div>
  );
}

function Notice({ title, body, children }: { title: string; body: string | null; children: React.ReactNode }) {
  return (
    <div className="mt-auto flex flex-col items-center gap-4 pb-6 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {body && <p className="max-w-xs text-sm leading-relaxed text-white/65">{body}</p>}
      <div className="mt-2 flex flex-col items-center gap-3">{children}</div>
    </div>
  );
}

function Backdrop({ active }: { active: boolean }) {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div
        className={`absolute -top-40 left-1/2 size-[560px] -translate-x-1/2 rounded-full bg-indigo-600/25 blur-[120px] transition-opacity duration-1000 ${active ? "opacity-100" : "opacity-50"}`}
      />
      <div className="absolute bottom-[-200px] left-[-120px] size-[420px] rounded-full bg-violet-700/15 blur-[120px]" />
      <style>{`@keyframes callpulse{0%,100%{box-shadow:0 0 0 0 rgb(16 185 129/.55)}50%{box-shadow:0 0 0 14px rgb(16 185 129/0)}}`}</style>
    </div>
  );
}

