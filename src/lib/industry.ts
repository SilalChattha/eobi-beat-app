/**
 * What line of business a business is in, for filtering: from Google's category (Lead Finder) when there is
 * one, else from a "category / industry / nature of business" column in the sheet, else from words in its
 * name ("… Restaurant", "… Technologies", "… Pharma"). A guess from the name is often right, never certain.
 */
const GROUPS: [string, RegExp][] = [
  ["Restaurants & food", /\b(restaurants?|cafe|café|caf[eé]s|coffee|bakery|bakers?|bake ?shop|bake ?house|sweets?|foods?|kitchen|grill|bbq|pizza|burgers?|tea|dhaba|catering|caterers|juice|ice ?cream|eatery|diner|biryani|karahi|shawarma|fast ?food|meal|bistro|takeaway)\b/i],
  ["Software & IT", /\b(software|tech|technolog(y|ies)|it|i\.t\.|solutions?|digital|systems|web|apps?|cyber|data|cloud|computers?|ai|devs?|developers? (house|studio)|labs|saas|coworking|co-working|internet|isp|networks?)\b/i],
  ["Marketing & media", /\b(marketing|media|advertis(ing|ers)|ads|creatives?|branding|agency|productions?|films?|studios?|pr|events?|printing|printers|publishers?|publications)\b/i],
  ["Healthcare & pharma", /\b(clinic|hospitals?|medical|medicare|pharma(cy|ceuticals?)?|chemists?|dental|dentists?|health(care)?|laborator(y|ies)|diagnostics?|physio|surgical|opticians?|optics|veterinary|vet)\b/i],
  ["Education", /\b(schools?|academy|academies|college|institutes?|education(al)?|tuition|universit(y|ies)|learning|campus|training|montessori|coaching)\b/i],
  ["Real estate & construction", /\b(real ?estate|estates?|propert(y|ies)|builders?|construction|constructors|developers|architects?|interiors?|contractors?|realtors?|housing|marble|tiles|sanitary|hardware)\b/i],
  ["Textile & fashion", /\b(textiles?|garments?|fabrics?|apparel|clothing|cloth(es)?|fashions?|boutique|tailors?|designer wear|shoes?|footwear|leather|hosiery|knitwear)\b/i],
  ["Finance, law & consulting", /\b(bank|banking|finance|financial|insurance|takaful|law|lawyers?|advocates?|legal|solicitors|consult(ants?|ancy|ing)|tax|accountants?|chartered|audit(ors)?|exchange|investments?|securities|leasing)\b/i],
  ["Beauty & fitness", /\b(salons?|beauty|spa|gym|fitness|parlou?r|barbers?|cosmetics?|skin ?care|makeover|nails?)\b/i],
  ["Travel & transport", /\b(travels?|tours?|tourism|logistics|couriers?|cargo|transport(ers|ation)?|rent ?a ?car|movers|freight|shipping|aviation|airlines?|visa)\b/i],
  ["Hotels & guest houses", /\b(hotels?|guest ?houses?|inn|resorts?|motels?|hostels?|lodges?|suites)\b/i],
  ["Manufacturing & industry", /\b(industr(y|ies)|manufactur(ing|ers)|chemicals?|steel|engineering|mills|factory|plastics?|packaging|machinery|metals?|polymers?|paints?|fertili[sz]ers?)\b/i],
  ["Motors & auto", /\b(motors|auto(mobiles?|motive)?|cars?|tyres?|tires|bikes?|vehicles?|showroom)\b/i],
  ["Electronics & mobile", /\b(mobiles?|electronics?|electricals?|communications?|telecom|cellular|gadgets?|appliances|solar)\b/i],
  ["Shops & trading", /\b(store|stores|mart|shop|shops|traders?|trading|enterprises|general store|super ?market|imports?|exports?|distributors?|wholesale|retail|corporation|company)\b/i],
];
export const INDUSTRIES = GROUPS.map(([g]) => g);
export const OTHER = "Other / not known";

const COL = /(categor|industr|nature|sector|business.?type|type.?of|line.?of|trade)/i;

export function industryOf(l: { name: string; category?: string | null; extra?: Record<string, string> | null }): string {
  const tryText = (t: string) => { for (const [g, re] of GROUPS) if (re.test(t)) return g; return ""; };
  if (l.category?.trim()) { const g = tryText(l.category); if (g) return g; }
  for (const [k, v] of Object.entries(l.extra ?? {})) if (COL.test(k) && v) { const g = tryText(String(v)); if (g) return g; }
  return tryText(l.name) || OTHER;
}
