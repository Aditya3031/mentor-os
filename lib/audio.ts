"use client";

import { useEffect, useRef } from "react";
import { useStore, type CompletionSoundId } from "./store";
import { audioContext, startAmbience, tick, type Voice } from "./ambience-synth";
import type { AmbienceId } from "./themes";

const FADE_MS = 600;

export const COMPLETION_SOUNDS: Array<{
  id: CompletionSoundId;
  name: string;
  description: string;
}> = [
  { id: "soft-bell", name: "Soft Bell", description: "Warm and calm" },
  { id: "singing-bowl", name: "Singing Bowl", description: "Long mindful ring" },
  { id: "bright-ding", name: "Bright Ding", description: "Clear and quick" },
  { id: "digital", name: "Digital Pulse", description: "Clean app alert" },
];

/**
 * Ambience engine. Each category (lofi, rain, cafe, ...) is synthesized live
 * by lib/ambience-synth.ts: no audio files, nothing to download.
 *
 * - Lazy: a soundscape is only built when its toggle is switched on
 * - Smooth: 600 ms fade in/out, and the volume slider glides
 * - Autoplay-safe: browsers start the AudioContext suspended until the first
 *   user gesture, so we resume it on the first click, key press or touch
 */
export function useAmbienceEngine() {
  const ambience = useStore((s) => s.ambience);
  const voicesRef = useRef<Map<AmbienceId, Voice>>(new Map());

  useEffect(() => {
    const voices = voicesRef.current;
    return () => {
      voices.forEach((v) => v.stop());
      voices.clear();
    };
  }, []);

  useEffect(() => {
    const resume = () => void audioContext()?.resume();
    const opts: AddEventListenerOptions = { once: true };
    document.addEventListener("click", resume, opts);
    document.addEventListener("keydown", resume, opts);
    document.addEventListener("touchstart", resume, opts);
    return () => {
      document.removeEventListener("click", resume);
      document.removeEventListener("keydown", resume);
      document.removeEventListener("touchstart", resume);
    };
  }, []);

  useEffect(() => {
    const ctx = audioContext();
    if (!ctx) return;
    const tau = FADE_MS / 1000 / 4; // setTargetAtTime reaches ~98% after 4 time constants
    ambience.forEach((track) => {
      let voice = voicesRef.current.get(track.id);
      if (track.enabled) {
        if (!voice) {
          const started = startAmbience(track.id);
          if (!started) return;
          voice = started;
          voicesRef.current.set(track.id, voice);
          if (ctx.state === "suspended") void ctx.resume().catch(() => {});
        }
        voice.output.gain.setTargetAtTime(Math.max(0, Math.min(1, track.volume)), ctx.currentTime, tau);
      } else if (voice) {
        const fading = voice;
        voicesRef.current.delete(track.id);
        fading.output.gain.setTargetAtTime(0, ctx.currentTime, tau);
        window.setTimeout(() => fading.stop(), FADE_MS + 100);
      }
    });
  }, [ambience]);
}

/**
 * Optional clock-tick sfx during focus sessions.
 * Bails when settings.ticking is off or mode isn't focus.
 */
export function useTickEngine() {
  const running = useStore((s) => s.running);
  const mode = useStore((s) => s.mode);
  const ticking = useStore((s) => s.settings.ticking);

  useEffect(() => {
    if (!running || !ticking || mode !== "focus") return;
    const id = window.setInterval(() => tick(0.15), 1000);
    return () => window.clearInterval(id);
  }, [running, ticking, mode]);
}

/**
 * Plays one calm bell-like chime when the timer naturally reaches zero.
 * It is synthesized with Web Audio so the app does not depend on a
 * missing mp3 asset and the tone stays consistent across installs.
 */
export function useCompletionChimeEngine() {
  const timerCompletedAt = useStore((s) => s.timerCompletedAt);
  const sfx = useStore((s) => s.settings.sfx);
  const completionSound = useStore((s) => s.settings.completionSound);
  const notifications = useStore((s) => s.settings.notifications);
  const lastPlayedRef = useRef<number | null>(null);

  useEffect(() => {
    if (!timerCompletedAt || lastPlayedRef.current === timerCompletedAt) return;
    lastPlayedRef.current = timerCompletedAt;
    if (sfx) playCompletionSound(completionSound);
    if (notifications) {
      notify("Timer complete", "Your study session is ready for the next step.");
    }
  }, [timerCompletedAt, sfx, completionSound, notifications]);
}

/* ============================================================
   Sound effects + browser notifications
   ============================================================ */

export function playCompletionSound(sound: CompletionSoundId = "soft-bell") {
  if (typeof window === "undefined") return;
  const AudioContextClass =
    window.AudioContext ||
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return;

  const ctx = new AudioContextClass();
  const now = ctx.currentTime;
  const master = ctx.createGain();
  const envelope = completionEnvelope(sound);
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(envelope.volume, now + envelope.attack);
  master.gain.exponentialRampToValueAtTime(0.0001, now + envelope.duration);
  master.connect(ctx.destination);

  const partials = completionPartials(sound);

  partials.forEach(({ frequency, gain, decay, type = "sine", delay = 0 }, i) => {
    const start = now + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    osc.detune.setValueAtTime(i * 3, start);
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.02);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    osc.connect(amp);
    amp.connect(master);
    osc.start(start);
    osc.stop(start + decay + 0.1);
  });

  window.setTimeout(() => void ctx.close(), Math.ceil(envelope.duration * 1000) + 250);
}

function completionEnvelope(sound: CompletionSoundId) {
  switch (sound) {
    case "digital":
      return { attack: 0.01, duration: 0.95, volume: 0.32 };
    case "bright-ding":
      return { attack: 0.012, duration: 1.25, volume: 0.42 };
    case "singing-bowl":
      return { attack: 0.04, duration: 3.1, volume: 0.48 };
    case "soft-bell":
    default:
      return { attack: 0.025, duration: 2.2, volume: 0.55 };
  }
}

function completionPartials(sound: CompletionSoundId): Array<{
  frequency: number;
  gain: number;
  decay: number;
  type?: OscillatorType;
  delay?: number;
}> {
  switch (sound) {
    case "digital":
      return [
        { frequency: 880, gain: 0.42, decay: 0.18, type: "square" },
        { frequency: 1174.66, gain: 0.3, decay: 0.16, type: "triangle", delay: 0.16 },
        { frequency: 1567.98, gain: 0.22, decay: 0.16, type: "sine", delay: 0.32 },
      ];
    case "bright-ding":
      return [
        { frequency: 1046.5, gain: 0.58, decay: 0.85 },
        { frequency: 1318.51, gain: 0.22, decay: 0.65 },
        { frequency: 2093, gain: 0.12, decay: 0.5 },
      ];
    case "singing-bowl":
      return [
        { frequency: 261.63, gain: 0.54, decay: 2.9 },
        { frequency: 392, gain: 0.2, decay: 2.5 },
        { frequency: 523.25, gain: 0.1, decay: 2.2, type: "triangle" },
      ];
    case "soft-bell":
    default:
      return [
        { frequency: 523.25, gain: 0.8, decay: 1.9 },
        { frequency: 659.25, gain: 0.36, decay: 1.55, type: "triangle" },
        { frequency: 783.99, gain: 0.2, decay: 1.25, type: "triangle" },
      ];
  }
}

export function notify(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  try {
    new Notification(title, {
      body,
      icon: "/icons/icon-192.png",
      tag: "mentor-os-session",
    });
  } catch {
    // Some contexts (iframes, insecure origins) reject — ignore.
  }
}
