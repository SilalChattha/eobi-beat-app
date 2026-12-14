import * as XLSX from "xlsx";

export type Grid = { headers: string[]; rows: string[][]; sections: string[] };

/** A link that points at a place: a Google Maps address or short link, or plain coordinates. */
export const isMapLink = (s: string) =>
  /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|(?:www\.)?google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|(?:www\.)?openstreetmap\.org)/i.test(s.trim())
  || /^-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}$/.test(s.trim());

/** Cell text that is only a label for its link ("open", "map", "view"), so the link is the real value. */
const LABEL = /^(open|link|map|maps|view|location|directions|click( here)?|google maps|see on map|📍)?$/i;

/**
 * A sheet as rows of text, the way the importer has always read it (first row with two or more cells is the
 * header; empty rows dropped), plus the web address behind each cell, if it has one. Sheets exported from
 * Google Maps tools often show "open" with the place's link behind it; reading only the text loses it.
 */
export function gridOf(ws: XLSX.WorkSheet): Grid & { links: string[][] } {
  const raw = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "", blankrows: true });
  const rows = raw.map((r) => r.map((c) => (c ?? "").toString().trim()));
  const ref = ws["!ref"] ? XLSX.utils.decode_range(ws["!ref"]) : null;
  const links: string[][] = rows.map((r) => r.map(() => ""));
  if (ref) {
    for (const addr of Object.keys(ws)) {
      if (addr.startsWith("!")) continue;
      const cell = ws[addr] as XLSX.CellObject & { l?: { Target?: string } };
      const target = cell.l?.Target ?? (typeof cell.f === "string" ? /HYPERLINK\(\s*"([^"]+)"/i.exec(cell.f)?.[1] : undefined);
      if (!target || !/^https?:\/\//i.test(target)) continue;
      const { r, c } = XLSX.utils.decode_cell(addr);
      const ri = r - ref.s.r, ci = c - ref.s.c;
      if (links[ri]) links[ri][ci] = target;
    }
  }
  const hi = rows.findIndex((r) => r.filter(Boolean).length >= 2);
  if (hi < 0) return { headers: [], rows: [], sections: [], links: [] };
  const body: number[] = [];
  for (let i = hi + 1; i < rows.length; i++) if (rows[i].some(Boolean)) body.push(i);
  return { headers: rows[hi], rows: body.map((i) => rows[i]), sections: body.map(() => ""), links: body.map((i) => links[i] ?? []) };
}

/** For importing: a cell that only labels a map link ("open") takes the link itself as its value. */
export function withLinks(g: Grid & { links: string[][] }): Grid {
  return {
    headers: g.headers, sections: g.sections,
    // a map link always wins (it's the position); any other link only when the text is just a label for it,
    // so a business name linked to its website stays the name
    rows: g.rows.map((r, i) => r.map((v, c) => {
      const l = g.links[i]?.[c];
      return l && (isMapLink(l) || LABEL.test(v.trim())) ? l : v;
    })),
  };
}

/** The first map link in a row: behind a cell, or typed into one. */
export function mapLinkOf(row: string[], links: string[]): string {
  for (const l of links) if (l && isMapLink(l)) return l;
  for (const v of row) if (v && isMapLink(v)) return v;
  return "";
}
