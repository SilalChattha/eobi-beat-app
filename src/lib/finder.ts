/** Lead Finder labels shared by the app's screens (the search itself runs on the office PC helper). */
export const SECTOR_LABEL: Record<string, string> = {
  it: "Software houses & IT", bpo: "Call centres & BPO", health: "Private hospitals & clinics",
  education: "Private schools & colleges", hospitality: "Restaurants, hotels & cafés",
};
export const MODE_LABEL: Record<string, string> = {
  quick: "Quick: one search per term", standard: "Standard: ~700 m tiles (recommended)", thorough: "Thorough: smaller tiles, misses least",
};
export const STEP_LABEL: Record<string, string> = {
  maps: "Searching Google Maps", details: "Reading business pages", cba: "Checking CBA", report: "Finishing",
};
export type JobView = {
  id: number; label: string; status: string; wanted: string; message: string; cbaPending: boolean;
  progress: { step?: string; done?: number; total?: number; note?: string };
  params: { center: [number, number]; radius: number; sectors: string[]; mode: string; cba: boolean };
  createdAt: string; updatedAt: string; helperOnline: boolean; counts: { found: number; leads: number; possible: number; registered: number; added: number };
};

/** What to show for a job's state, in plain words. */
export function jobState(j: Pick<JobView, "status" | "wanted" | "helperOnline" | "cbaPending">, anyHelper: boolean) {
  if (j.status === "running" && !j.helperOnline) return { label: "Waiting for the office PC", tone: "wait" };
  if (j.status === "running" && j.wanted === "pause") return { label: "Pausing…", tone: "wait" };
  if (j.status === "running" && j.wanted === "stop") return { label: "Stopping…", tone: "wait" };
  if (j.status === "running") return { label: "Running", tone: "run" };
  if (j.status === "queued") return { label: anyHelper ? "Starting…" : "Waiting for the office PC", tone: "wait" };
  if (j.status === "paused") return { label: "Paused", tone: "idle" };
  if (j.status === "stopped") return { label: "Stopped", tone: "idle" };
  if (j.status === "error") return { label: "Needs attention", tone: "bad" };
  if (j.status === "done" && j.cbaPending) return { label: "Done · CBA check waiting for the EOBI network", tone: "wait" };
  return { label: "Done", tone: "good" };
}
