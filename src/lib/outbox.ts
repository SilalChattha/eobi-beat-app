"use client";
import { get, set } from "idb-keyval";
import type { LogInput } from "./server";

const KEY = "beat-outbox";

export async function queueLog(item: LogInput) {
  const cur = ((await get(KEY)) as LogInput[] | undefined) ?? [];
  cur.push(item);
  await set(KEY, cur);
  window.dispatchEvent(new Event("outbox-change"));
}

export async function pending(): Promise<LogInput[]> {
  return ((await get(KEY)) as LogInput[] | undefined) ?? [];
}

export async function removeDone(ids: string[]) {
  const cur = await pending();
  await set(KEY, cur.filter((c) => !c.clientId || !ids.includes(c.clientId)));
  window.dispatchEvent(new Event("outbox-change"));
}

export function newClientId() {
  return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).toString();
}
