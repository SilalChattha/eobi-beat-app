"use client";
import { createContext, useContext } from "react";
import { useRouter } from "next/navigation";

/** True inside screens drawn from the phone's copy (no server round trips there). */
const LocalMode = createContext(false);
export const LocalModeProvider = ({ children }: { children: React.ReactNode }) => <LocalMode.Provider value={true}>{children}</LocalMode.Provider>;
export const useLocalMode = () => useContext(LocalMode);

/**
 * After saving: online screens re-fetch from the server once it has the change; screens drawn from the phone's
 * copy re-read it by themselves.
 */
export function useAfterSave() {
  const router = useRouter();
  const local = useLocalMode();
  return (r?: { saved: boolean }) => { if (!local && (!r || r.saved)) router.refresh(); };
}
