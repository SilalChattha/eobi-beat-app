"use client";
import { useSyncExternalStore } from "react";

/** What the sync is doing, for the status pill and the sync sheet. */
export type SyncState = {
  /** a request actually got through recently (not just "the phone has signal") */
  online: boolean;
  /** the connection works but is slow (the last check took over ~2.5 s) */
  slow: boolean;
  syncing: boolean;
  waiting: number;   // changes on the phone not yet saved on the server
  failed: number;    // changes the server refused (shown with Retry / Discard)
  lastSync: string | null;
  signedOut: boolean;
  /** first download / directory download progress, e.g. "Directory 12,000 of 48,210" */
  progress: string;
  ready: boolean;    // the phone has a copy
  /** when the server last answered quickly (ms), 0 if not yet */
  fastAt?: number;
};

/** What the server draws, and what the first render in the browser must match (the real state follows right after). */
const SERVER: SyncState = { online: true, slow: false, syncing: false, waiting: 0, failed: 0, lastSync: null, signedOut: false, progress: "", ready: false };
let state: SyncState = { ...SERVER, online: typeof navigator === "undefined" ? true : navigator.onLine };
const subs = new Set<() => void>();

export function setSync(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
}
export const getSync = () => state;
/** A page of the live app, opened even if the phone recently fell back to the saved copy for slowness. */
export const liveHref = (path: string) => path.replace(/^([^#]*?)(\?[^#]*)?(#.*)?$/, (_m, p: string, q = "", h = "") => `${p}${q ? `${q}&` : "?"}_live=1${h}`);

export function useSync(): SyncState {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => SERVER);
}

/** Changes to the phone's copy (after a sync, or a change saved): screens reading it re-read. */
export const LOCAL_CHANGED = "beat-local-changed";
export function localChanged(leadIds?: number[]) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(LOCAL_CHANGED, { detail: { leadIds } }));
}
