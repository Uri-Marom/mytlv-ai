// One preview at a time, app-wide.
import { useSyncExternalStore } from "react";

let audio = null, playing = null;
const subs = new Set();
const emit = () => subs.forEach(f => f());

export function stop() {
  audio?.pause();
  playing = null; emit();
}

export function toggle(url) {
  if (playing === url) return stop();
  audio ||= new Audio();
  audio.onended = audio.onerror = stop;
  audio.src = url;
  playing = url; emit();
  audio.play().catch(() => { if (playing === url) stop(); });
}

export const usePlaying = () =>
  useSyncExternalStore(f => (subs.add(f), () => subs.delete(f)), () => playing);

// A clip plays inside the event's page: a tap on a card opens it and asks for the clip.
let wanted = null;
export const wantClip = id => { wanted = id; };
export const takeClip = id => { const yes = wanted === id; wanted = null; return yes; };
