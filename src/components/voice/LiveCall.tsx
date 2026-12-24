"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useLocalParticipant, useTrackVolume, useTranscriptions, useVoiceAssistant } from "@livekit/components-react";
import { Track, type LocalAudioTrack } from "livekit-client";
import { Mic, MicOff, PhoneOff } from "lucide-react";
import type { CallCopy } from "./copy";

const LIVE_STATES = new Set(["listening", "thinking", "speaking"]);

export interface Caption {
  id: string;
  who: "you" | "agent";
  text: string;
  at: number;
  final: boolean;
}

/** Live captions from LiveKit transcription text streams, oldest first, last few only. */
export function toCaptions(
  streams: { text: string; participantInfo: { identity: string }; streamInfo: { id: string; timestamp: number; attributes?: Record<string, string> } }[],
  localIdentity: string,
  limit = 6,
): Caption[] {
  return streams
    .filter((s) => s.text.trim())
    .map((s) => ({
      id: s.streamInfo.id,
      who: s.participantInfo.identity === localIdentity ? ("you" as const) : ("agent" as const),
      text: s.text.trim(),
      at: s.streamInfo.timestamp,
      final: s.streamInfo.attributes?.["lk.transcription_final"] === "true",
    }))
    .sort((a, b) => a.at - b.at)
    .slice(-limit);
}

export function LiveCall(props: {
  copy: CallCopy;
  connecting: boolean;
  startedAt: number | null;
  onAgentLive: () => void;
  onHangUp: () => void;
}) {
  const { copy: t, connecting, startedAt, onAgentLive, onHangUp } = props;
  const { state, audioTrack } = useVoiceAssistant();
  const { localParticipant, isMicrophoneEnabled, microphoneTrack } = useLocalParticipant();
  const transcriptions = useTranscriptions();
  const agentLevel = useTrackVolume(audioTrack);
  const micTrack = microphoneTrack?.track as LocalAudioTrack | undefined;
  const micLevel = useTrackVolume(micTrack?.kind === Track.Kind.Audio ? micTrack : undefined);

  useEffect(() => {
    if (LIVE_STATES.has(state)) onAgentLive();
  }, [state, onAgentLive]);

  const captions = useMemo(() => toCaptions(transcriptions, localParticipant.identity), [transcriptions, localParticipant.identity]);

  const status = state === "speaking" ? t.speaking : state === "thinking" ? t.thinking : state === "listening" ? t.listening : t.connecting;

  if (connecting) {
    return (
      <div className="mt-10 flex flex-col items-center gap-5 text-center">
        <Dots />
        <p className="max-w-xs text-sm leading-relaxed text-white/65">{t.coldStart}</p>
        <div className="mt-auto pt-10">
          <HangUp label={t.end} onClick={onHangUp} />
        </div>
      </div>
    );
  }

  return (
    <div className="mt-6 flex flex-1 flex-col">
      <div className="flex items-center justify-center gap-3 text-sm text-white/70">
        <Timer startedAt={startedAt} />
        <span className="text-white/30">·</span>
        <span className="flex items-center gap-2" aria-live="polite">
          <Level value={state === "speaking" ? agentLevel : micLevel} tone={state === "speaking" ? "agent" : "you"} />
          {status}
        </span>
      </div>

      <Captions captions={captions} t={t} />

      <div className="mt-auto flex items-start justify-around pt-6">
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={() => void localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)}
            aria-pressed={!isMicrophoneEnabled}
            aria-label={isMicrophoneEnabled ? t.mute : t.unmute}
            className={`grid size-16 place-items-center rounded-full transition active:scale-95 focus-visible:ring-4 focus-visible:ring-white/40 focus-visible:outline-none ${
              isMicrophoneEnabled ? "bg-white/12 hover:bg-white/18" : "bg-white text-[#0b0b12]"
            }`}
          >
            {isMicrophoneEnabled ? <Mic className="size-6" aria-hidden /> : <MicOff className="size-6" aria-hidden />}
          </button>
          <span className="text-xs text-white/70">{isMicrophoneEnabled ? t.mute : t.unmute}</span>
        </div>
        <HangUp label={t.end} onClick={onHangUp} />
      </div>
    </div>
  );
}

function Captions({ captions, t }: { captions: Caption[]; t: CallCopy }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: "smooth" });
  }, [captions]);
  return (
    <div
      ref={box}
      className="mt-6 max-h-[42dvh] min-h-40 flex-1 space-y-3 overflow-y-auto rounded-3xl border border-white/8 bg-white/[0.04] p-4 backdrop-blur-sm"
      aria-live="polite"
      aria-label="Live captions"
    >
      {captions.length === 0 ? (
        <p className="pt-10 text-center text-sm text-white/40">{t.captionsEmpty}</p>
      ) : (
        captions.map((c) => (
          <div key={c.id} className={c.who === "you" ? "flex flex-col items-end" : "flex flex-col items-start"}>
            <span className="mb-1 text-[11px] font-medium tracking-wide text-white/45 uppercase">{c.who === "you" ? t.you : t.agent}</span>
            <p
              className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[15px] leading-snug ${
                c.who === "you" ? "rounded-br-md bg-indigo-500/90 text-white" : "rounded-bl-md bg-white/10 text-white/95"
              } ${c.final ? "" : "opacity-75"}`}
            >
              {c.text}
            </p>
          </div>
        ))
      )}
    </div>
  );
}

function Timer({ startedAt }: { startedAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  return <span className="font-mono tabular-nums">{`${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`}</span>;
}

/** Five bars driven by the speaking side's audio level (0..1). */
function Level({ value, tone }: { value: number; tone: "agent" | "you" }) {
  const v = Math.min(1, value * 3);
  const shape = [0.45, 0.75, 1, 0.75, 0.45];
  return (
    <span className="flex h-4 items-center gap-[3px]" aria-hidden>
      {shape.map((k, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-full transition-[height] duration-100 ${tone === "agent" ? "bg-indigo-300" : "bg-emerald-300"}`}
          style={{ height: `${Math.max(3, Math.round(16 * k * Math.max(0.15, v)))}px` }}
        />
      ))}
    </span>
  );
}

function Dots() {
  return (
    <span className="flex gap-1.5" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span key={i} className="size-2 animate-bounce rounded-full bg-white/70" style={{ animationDelay: `${i * 150}ms` }} />
      ))}
    </span>
  );
}

function HangUp({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2.5">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className="grid size-16 place-items-center rounded-full bg-rose-500 shadow-lg transition hover:bg-rose-400 active:scale-95 focus-visible:ring-4 focus-visible:ring-white/40 focus-visible:outline-none"
      >
        <PhoneOff className="size-6" aria-hidden />
      </button>
      <span className="text-xs text-white/70">{label}</span>
    </div>
  );
}
