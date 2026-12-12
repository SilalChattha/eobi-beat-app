"use client";
import { SyncPill } from "./SyncStatus";

/** Sync state on Today (see SyncStatus): saved / waiting / offline / slow, tap for details. */
export function SyncBadge() {
  return <SyncPill compact />;
}
