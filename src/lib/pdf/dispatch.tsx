import React from "react";
import { Document, Page, Text, View, StyleSheet, Font } from "@react-pdf/renderer";
import { dmy } from "@/lib/dates";

Font.registerHyphenationCallback((word) => [word]);

export type DispatchRow = { refNo: string; issueDate: string; letter: string; name: string; address: string; officer: string };
export type DispatchMeta = { office: string; refPrefix: string; title?: string };

const W = { sno: 30, ref: 52, date: 58, letter: 64, name: 200, address: 268, remarks: 110 }; // landscape A4, 782pt wide
const s = StyleSheet.create({
  page: { paddingTop: 26, paddingBottom: 34, paddingHorizontal: 30, fontFamily: "Times-Roman", fontSize: 9.5, color: "#000" },
  h1: { fontFamily: "Times-Bold", fontSize: 13, textAlign: "center" },
  h2: { fontSize: 10.5, textAlign: "center", marginTop: 1 },
  h3: { fontFamily: "Times-Bold", fontSize: 12, textAlign: "center", marginTop: 6, textDecoration: "underline" },
  info: { flexDirection: "row", justifyContent: "space-between", marginTop: 8, marginBottom: 6, fontSize: 9.5 },
  row: { flexDirection: "row", borderLeftWidth: 0.7, borderColor: "#000" },
  head: { backgroundColor: "#E8E8E8", fontFamily: "Times-Bold", borderTopWidth: 0.7 },
  cell: { borderRightWidth: 0.7, borderBottomWidth: 0.7, borderColor: "#000", paddingHorizontal: 3, paddingVertical: 3.5 },
  foot: { position: "absolute", bottom: 14, left: 30, right: 30, flexDirection: "row", justifyContent: "space-between", fontSize: 8.5, color: "#333" },
});

const Cells = ({ v, bold }: { v: string[]; bold?: boolean }) => (
  <>
    {[W.sno, W.ref, W.date, W.letter, W.name, W.address, W.remarks].map((w, i) => (
      <Text key={i} style={[s.cell, { width: w, textAlign: i < 3 ? "center" : "left" }, bold ? { fontFamily: "Times-Bold" } : {}]}>{v[i] ?? ""}</Text>
    ))}
  </>
);

/** Dispatch register to print: S.No, ref no., date, letter, establishment, address, and a blank column for remarks/receipt. */
export function DispatchDoc({ rows, meta }: { rows: DispatchRow[]; meta: DispatchMeta }) {
  const dates = rows.map((r) => r.issueDate).sort();
  const span = dates.length ? (dates[0] === dates.at(-1) ? dmy(dates[0]) : `${dmy(dates[0])} to ${dmy(dates.at(-1))}`) : "";
  const officers = [...new Set(rows.map((r) => r.officer).filter(Boolean))];
  const printed = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Karachi" }).format(new Date());
  return (
    <Document title={meta.title ?? "Dispatch register"}>
      <Page size="A4" orientation="landscape" style={s.page}>
        <Text style={s.h1}>EMPLOYEES’ OLD-AGE BENEFITS INSTITUTION</Text>
        {meta.office ? <Text style={s.h2}>{meta.office}</Text> : null}
        <Text style={s.h3}>DISPATCH REGISTER</Text>
        <View style={s.info}>
          <Text>Ref. No. prefix: {meta.refPrefix || "—"}{officers.length === 1 ? `   ·   Area officer: ${officers[0]}` : ""}</Text>
          <Text>Letters: {rows.length.toLocaleString("en-US")}{span ? `   ·   Dated: ${span}` : ""}</Text>
        </View>
        <View style={[s.row, s.head]} fixed>
          <Cells v={["S.No", "Ref. No.", "Dated", "Letter", "M/S (Establishment)", "Address", "Remarks / Receipt"]} bold />
        </View>
        {rows.map((r, i) => (
          <View key={i} style={s.row} wrap={false}>
            <Cells v={[String(i + 1), r.refNo, dmy(r.issueDate), r.letter, r.name, r.address, ""]} />
          </View>
        ))}
        <View style={s.foot} fixed>
          <Text>Printed {printed}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}
