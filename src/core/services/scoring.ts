// Lead scoring you can explain: each rule adds points and says why. Weights are set per company in Settings.
import type { Activity, Lead, ScoringWeights } from "../types.ts";

export function sizeBand(employees: number | null): keyof ScoringWeights["size"] | null {
  if (employees === null) return null;
  if (employees <= 10) return "1-10";
  if (employees <= 50) return "11-50";
  if (employees <= 200) return "51-200";
  if (employees <= 1000) return "201-1000";
  return "1000+";
}

export function scoreLead(lead: Pick<Lead, "industry" | "employees" | "title" | "country" | "source" | "email">, activities: Pick<Activity, "at">[], w: ScoringWeights, now: Date) {
  const reasons: { label: string; points: number }[] = [];
  const has = (list: string[], v: string) => list.some((x) => x.trim().toLowerCase() === v.trim().toLowerCase());
  if (lead.industry && has(w.targetIndustries, lead.industry)) reasons.push({ label: `Target industry (${lead.industry})`, points: w.industryMatch });
  const band = sizeBand(lead.employees);
  if (band && w.size[band]) reasons.push({ label: `Company size ${band} employees`, points: w.size[band] });
  const title = lead.title.toLowerCase();
  const kw = w.seniorityKeywords.find((k) => k && new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(title));
  if (kw) reasons.push({ label: `Decision-maker title ("${kw}")`, points: w.seniority });
  if (lead.country && has(w.targetCountries, lead.country)) reasons.push({ label: `Target country (${lead.country})`, points: w.countryMatch });
  const src = Object.entries(w.sources).find(([k]) => k.toLowerCase() === lead.source.toLowerCase());
  if (src && src[1]) reasons.push({ label: `Source: ${src[0]}`, points: src[1] });
  const since = now.getTime() - 30 * 86_400_000;
  const recent = activities.filter((a) => Date.parse(a.at) >= since).length;
  if (recent) reasons.push({ label: `${recent} activit${recent === 1 ? "y" : "ies"} in the last 30 days`, points: Math.min(w.engagementCap, recent * w.perActivity) });
  if (!lead.email) reasons.push({ label: "No e-mail address", points: -10 });
  const score = Math.max(0, Math.min(100, reasons.reduce((s, r) => s + r.points, 0)));
  const grade: Lead["grade"] = score >= 70 ? "A" : score >= 50 ? "B" : score >= 30 ? "C" : "D";
  return { score, grade, scoreReasons: reasons };
}
