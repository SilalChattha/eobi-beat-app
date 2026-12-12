import React from "react";
import { Document, Page, Text, View, Image, StyleSheet, Font } from "@react-pdf/renderer";

// Official letters: never hyphenate words.
Font.registerHyphenationCallback((word) => [word]);
import { dmy } from "@/lib/dates";
import type { LetterKey } from "@/lib/constants";

export type LetterData = {
  type: LetterKey;
  refNo: string;
  issueDate: string;
  firmName: string;
  firmAddress: string;
  eobiNo?: string;
  cites: { type: LetterKey; refNo: string; issueDate: string }[];
  office: { name: string; addressLines: string; phone: string; refPrefix: string; templateSet: string };
  signature?: { dataUrl: string | null; width: number; line: string };
  footer?: { officerName: string; officerCell: string } | null;
};

/**
 * The EOBI logo on the letterhead. On the server it's the file's bytes (set by ./lettersServer); on a phone
 * making letters offline it's the app's own copy of the image, which the service worker keeps.
 */
type LogoSrc = { data: Buffer | Uint8Array; format: "png" } | string;
let logo: LogoSrc = "/eobi-logo.png";
export function setLetterLogo(src: LogoSrc) { logo = src; }

const s = StyleSheet.create({
  page: { paddingTop: 26, paddingBottom: 26, paddingHorizontal: 48, fontFamily: "Times-Roman", fontSize: 11, lineHeight: 1.3, color: "#000" },
  head: { flexDirection: "row", alignItems: "center", marginBottom: 6 },
  logo: { width: 46, height: 59 },
  headText: { flex: 1, alignItems: "center", paddingRight: 46 },
  h1: { fontFamily: "Times-Bold", fontSize: 15 },
  h2: { fontFamily: "Times-Bold", fontSize: 11 },
  rule: { borderBottomWidth: 1.2, borderBottomColor: "#000", marginVertical: 6 },
  meta: { flexDirection: "row", justifyContent: "space-between", fontSize: 10, lineHeight: 1.25, marginBottom: 8 },
  bold: { fontFamily: "Times-Bold" },
  firm: { marginBottom: 8 },
  subject: { fontFamily: "Times-Bold", textDecoration: "underline", marginBottom: 7 },
  para: { textAlign: "justify", marginBottom: 5, textIndent: 28 },
  quote: { textAlign: "justify", marginBottom: 5, marginLeft: 28, marginRight: 14, fontFamily: "Times-Italic", fontSize: 10.5 },
  signBlock: { alignSelf: "flex-end", alignItems: "center", marginTop: 6, minWidth: 160 },
  footer: { marginTop: 4, fontFamily: "Times-Bold", fontSize: 9.5 },
});

const ACT = "EMPLOYEES’ OLD-AGE BENEFITS ACT, 1976.";
const cite = (c: LetterData["cites"], t: LetterKey) => c.find((x) => x.type === t);

/** "Letter no 3145, dated: 29/10/2025 followed by First reminder no 5370, dated: 18/12/2025, & Final reminder no 6600 dated: 07/08/2026" */
function showCauseRefs(c: LetterData["cites"]) {
  const l1 = cite(c, "letter1"), r1 = cite(c, "reminder1"), f = cite(c, "final");
  const parts: string[] = [];
  if (l1) parts.push(`Letter no ${l1.refNo}, dated: ${dmy(l1.issueDate)}`);
  const follow: string[] = [];
  if (r1) follow.push(`First reminder no ${r1.refNo}, dated: ${dmy(r1.issueDate)}`);
  if (f) follow.push(`Final reminder no ${f.refNo} dated: ${dmy(f.issueDate)}`);
  if (!parts.length && follow.length) return follow.join(", & ");
  return parts.join("") + (follow.length ? ` followed by ${follow.join(", & ")}` : "");
}

function Body({ d }: { d: LetterData }) {
  const c = d.cites;
  const l1 = cite(c, "letter1"), r1 = cite(c, "reminder1");
  if (d.type === "letter1") {
    return (
      <>
        <Text style={s.subject}>SUB: - REGISTRATION OF ESTABLISHMENT U/S 11 OF {ACT}</Text>
        <Text style={{ marginBottom: 5 }}>Dear Sir (s)!</Text>
        <Text style={s.para}>The Federal Government of Pakistan was conscious of its onerous responsibilities enunciated vide article 38(c) of the constitution of the Islamic Republic of Pakistan 1973, “to provide social security for all persons employed in the services of public as well as private sector of Pakistan or otherwise by compulsory social insurance or other means.” Consequently to discharge these responsibilities, EOB Act, 1976 was promulgated and the EOB Scheme was introduced to ameliorate the lot of working class.</Text>
        <Text style={s.para}>Provisions of the Employees’ Old-Age Benefits Act, 1976 cater for the disbursement of Old-Age, Invalidity, Survivor’s Pension and Old-age Grant through Employees’ Old-Age Benefits Institution, a federally administered organization under the aegis of the Federal Ministry of Human Resource Development (Govt. of Pakistan).</Text>
        <Text style={s.para}>All establishments be it industrial, commercial, profitable, non-profitable, charitable institutions working for any types of noble, social welfare, educational and humanitarian cases, clubs, hostels, trusts, schools, colleges, hospitals, NGOs etc and employing 05 or more workers directly and indirectly come under the ambit of the said Act.</Text>
        <Text style={s.para}>The Honorable Superior Courts of the country also decided while disposing various petitions that the EOB Act is a beneficial statute; hence a liberal and wide meaning should be given to the act to advance the remedy and not to throttle it.</Text>
        <Text style={s.para}>Organizations drawing their finances from different types of charities are more duty bound to get them registered with the scheme. In this connection, the directives of the superior courts were further substantiated by the Islamic Ideological Council of Pakistan’s comments; “that recipients of EOB benefits are rightful claimants of zakat according to Quran and Sunnah; if these organizations shirk their responsibilities to EOB Scheme they cannot claim any donations from zakat and charities.”</Text>
        <Text style={s.para}>It is, therefore, your legal and sacred responsibility to get your organization and workers registered, pay regular contribution for your employees and work together with zeal and religious spirit for this noble cause of labor social-welfare as envisaged in EOB Act, 1976. Please contact us for registration of your establishment, workers payment of due contributions and kind of benefits/pension available or any other information regarding the EOB Scheme.</Text>
        <Text style={[s.bold, { marginTop: 4 }]}>Expecting Prompt Response</Text>
      </>
    );
  }
  if (d.type === "reminder1") {
    return (
      <>
        <Text style={s.subject}>SUB: - REGISTRATION OF ESTABLISHMENT U/S 11 OF {ACT}</Text>
        <Text style={{ marginBottom: 5 }}>Dear Sir (s),</Text>
        <Text style={s.para}>Your kind attention is invited to section 11 of the Employees’ Old-Age Benefits Act, 1976 which requires that establishments should get themselves registered with the Employees’ Old-Age Benefits Institution (EOBI) within 30 days of the Act becoming applicable to them.{l1 ? ` In this connection you were issued letter no.${l1.refNo} & dated: ${dmy(l1.issueDate)}` : ""}</Text>
        <Text style={s.para}>Our records show that you have not so far complied with the registration requirements prescribed under the Employees’ Old-Age Benefits Act, 1976 and the relevant rules.</Text>
        <Text style={s.para}>Section 37 reveals that non-compliance with any of the provisions of this Act is liable to be punished with imprisonment for a term which may extend to two years, or with fine which may extend to ten thousand rupees or with both.</Text>
        <Text style={s.para}>To avoid penal action under the aforesaid Act, we once again advise you to get your establishment registered with the Employees’ Old-Age Benefits Institution (EOBI) without further delay and pay the arrears of contribution due against you and also ensure regular payment of contributions in future.</Text>
      </>
    );
  }
  if (d.type === "final") {
    if (d.office.templateSet === "karimabad") {
      const prior = c.filter((x) => x.type === "letter1" || x.type === "reminder1");
      return (
        <>
          <Text style={[s.bold, { textAlign: "center", textDecoration: "underline", marginBottom: 8 }]}>FINAL REMINDER</Text>
          <Text style={s.subject}>SUBJECT: REGISTRATION OF ESTABLISHMENT UNDER SECTION 11 OF THE EMPLOYEES’ OLD–AGE BENEFITS ACT, 1976.</Text>
          <Text style={{ marginBottom: 5 }}>Dear Sir,</Text>
          {prior.length ? (
            <Text style={s.para}>Kindly refer to our reminders / Notices No. {prior.map((p) => d.office.refPrefix + p.refNo).join(" and ")} dated {prior.map((p) => dmy(p.issueDate)).join(", and ")}{prior.length > 1 ? " respectively" : ""}.</Text>
          ) : null}
          <Text style={s.para}>We regret to note that you have failed to comply with the provisions of the Employees’ Old-Age Benefits Act, 1976 and the relevant Rules.</Text>
          <Text style={s.para}>You are finally called upon to get your establishment registered with EOBI and pay the contribution due against you together with the statutory increase within fourteen (14) days of the receipt hereof.</Text>
          <Text style={s.para}>This may please be treated as final reminder. Thereafter action shall be initiated as per law on the basis of survey or available evidences.</Text>
        </>
      );
    }
    const asked = [l1 ? `notice no.${l1.refNo}, dated: ${dmy(l1.issueDate)}` : null, r1 ? `subsequent reminder no.${r1.refNo}, dated: ${dmy(r1.issueDate)}` : null].filter(Boolean);
    return (
      <>
        <Text style={s.subject}>SUB: - REGISTRATION OF ESTABLISHMENT U/S 11 OF {ACT}</Text>
        <Text style={{ marginBottom: 5 }}>Dear Sir (s)!</Text>
        <Text style={s.para}>Your attention is invited to Section 11 of the Employees’ Old-Age Benefits Act, 1976 which reveals that every employer should get his establishment registered with EOBI within 30-days of its incorporation or when this act becomes applicable to it.</Text>
        <Text style={s.para}>Section 37 reveals that non-compliance with any of the provisions of this Act is liable to be punished with imprisonment for a term which may extend to two years, or with fine which may extend to ten thousand rupees or with both.</Text>
        <Text style={s.para}>In this connection, you were asked to get your establishment registered with EOBI{asked.length ? ` vide ${asked.join(" & ")}${asked.length > 1 ? " respectively" : ""}` : ""} but we regret to note that you have failed to comply with the provisions of the Employees’ Old-Age Benefits Act, 1976 and the relevant Rules.</Text>
        <Text style={s.para}>You are hereby finally called upon to get your establishment registered with EOBI without further delay to avoid penal actions under section 37 of the EOB Act, 1976 and pay the contributions due against you together with the statutory increase within fourteen (14) days of the receipt hereof, failing which the institution shall be constrained to assess the amount of due contributions and to recover the same as Arrears of Land Revenue Act, 1967.</Text>
      </>
    );
  }
  // show cause
  const refs = showCauseRefs(c);
  return (
    <>
      <Text style={s.subject}>SUB: - SHOW CAUSE NOTICE-REGISTRATION OF ESTABLISHMENT U/S 11 OF {ACT}</Text>
      <Text style={{ marginBottom: 5 }}>Dear Sir (s),</Text>
      <Text style={s.para}>Please refer to notice for registration u/s (11) of the EOB Act, 1976{refs ? `, ${refs}` : ""}.</Text>
      <Text style={s.para}>We understand that your organization is employing five (05) or more persons and thus attracts the provisions of Employees’ Old-Age Benefits Act, 1976 since its inception. We draw your attention to section 1 Sub Section 4(1) of the act which reads as such:-</Text>
      <Text style={s.quote}>“It applies to every industry or establishment where in five (05) or more persons are employed by the employer, directly or through any other person whether on behalf of himself or any other person or were so employed on any date during the preceding twelve months and shall continue to apply to every such industry or establishment even if the number of persons employed therein is, at any time after this act becomes applicable to it, reduced to less than five.”</Text>
      <Text style={s.para}>Section 11 subsection (1) of the act reads as such:-</Text>
      <Text style={s.quote}>“Registration of establishment, etc. (1) Every employer shall before the expiration of thirty days from the day on which this act becomes applicable to the industry or establishment in respect of which he is the employer, communicate to the institution the name and other prescribed particulars of the industry or establishment and of every insured person employed in the industry or establishment.”</Text>
      <Text style={s.para}>We are sorry to say that you have been indifferent to discharge your legal liabilities under the act. In this connection section 37 and 38 of the act are also referred which deal with the offences and prosecution. You are hereby provided an opportunity to show cause within a week that why your establishment may not be registered with the institution and the due contribution, together with the statutory increase thereon may not be received from you. We have provision under section 12 &amp; 13 of the act that if you fail to produce the record, the contribution may be assessed and the same along with statutory increase thereon will be recovered as arrears under Land Revenue Act, 1967.</Text>
    </>
  );
}

export function Letter({ d }: { d: LetterData }) {
  const sig = d.signature;
  return (
    <Page size="A4" style={s.page}>
      <View style={s.head}>
        {/* eslint-disable-next-line jsx-a11y/alt-text */}
        <Image style={s.logo} src={logo as never} /* keyed (data / url), so it is embedded once per file, not per page */ />
        <View style={s.headText}>
          <Text style={s.h1}>EMPLOYEES’ OLD-AGE BENEFITS INSTITUTION</Text>
          <Text style={s.h2}>MINISTRY OF HUMAN RESOURCE DEVELOPMENT</Text>
          <Text style={s.h2}>GOVERNMENT OF PAKISTAN</Text>
        </View>
      </View>
      <View style={s.rule} />
      <View style={s.meta}>
        <View>
          <Text>Regional Office:</Text>
          {d.office.addressLines.split("\n").map((l, i) => <Text key={i}>{l}</Text>)}
          <Text>{d.office.name}</Text>
          <Text>Phone No. {d.office.phone}</Text>
        </View>
        <View style={{ alignItems: "flex-end", justifyContent: "space-between" }}>
          <Text>Ref. No. {d.office.refPrefix}{d.refNo}</Text>
          <Text>Dated: {dmy(d.issueDate)}</Text>
        </View>
      </View>
      <View style={s.firm}>
        <Text style={s.bold}>M/S {d.firmName.toUpperCase()}{d.eobiNo ? ` (${d.eobiNo})` : ""},</Text>
        {d.firmAddress ? <Text>{d.firmAddress}</Text> : null}
      </View>
      <Body d={d} />
      <View style={s.signBlock} wrap={false}>
        <Text>Yours’ faithfully</Text>
        {sig?.dataUrl ? (
          // eslint-disable-next-line jsx-a11y/alt-text
          <Image src={sig.dataUrl} style={{ width: sig.width * 0.75, maxHeight: 46, objectFit: "contain", marginVertical: 1 }} />
        ) : (
          <View style={{ height: 30 }} />
        )}
        <Text style={s.bold}>{sig?.line || "REGIONAL HEAD"}</Text>
      </View>
      {d.footer ? (
        <View style={s.footer}>
          <Text>AREA OFFICER: {d.footer.officerName.toUpperCase()}</Text>
          {d.footer.officerCell ? <Text>CELL NUMBER: {d.footer.officerCell}</Text> : null}
        </View>
      ) : null}
    </Page>
  );
}

export function LettersDoc({ letters }: { letters: LetterData[] }) {
  return (
    <Document title="EOBI notices" author="EOBI Beat App">
      {letters.map((d, i) => <Letter key={i} d={d} />)}
    </Document>
  );
}
