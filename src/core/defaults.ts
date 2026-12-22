// What a new company account starts with. All of it can be changed in Settings.
import type { Ctx } from "./context.ts";
import { insert } from "./context.ts";
import type { ScoringWeights, Stage } from "./types.ts";

export const DEFAULT_SCORING: ScoringWeights = {
  industryMatch: 20,
  targetIndustries: ["Logistics", "Manufacturing", "Healthcare", "Retail"],
  size: { "1-10": 2, "11-50": 8, "51-200": 15, "201-1000": 20, "1000+": 12 },
  seniority: 15,
  seniorityKeywords: ["founder", "owner", "ceo", "cto", "coo", "chief", "vp", "vice president", "head", "director"],
  targetCountries: [],
  countryMatch: 5,
  perActivity: 4,
  engagementCap: 20,
  sources: { Referral: 15, "Inbound form": 12, Event: 8, Webinar: 8, "Cold outreach": 2, "Purchased list": 0 },
};

export const DEFAULT_STAGES: Omit<Stage, "id">[] = [
  { name: "Qualification", probability: 10, kind: "open" },
  { name: "Discovery", probability: 25, kind: "open" },
  { name: "Proposal", probability: 50, kind: "open" },
  { name: "Negotiation", probability: 75, kind: "open" },
  { name: "Won", probability: 100, kind: "won" },
  { name: "Lost", probability: 0, kind: "lost" },
];

export function seedTenantDefaults(ctx: Ctx) {
  insert(ctx, "pipelines", "pip", { name: "New business", isDefault: true, stages: DEFAULT_STAGES.map((s) => ({ ...s, id: ctx.newId("stg") })) });
  insert(ctx, "rules", "rul", { name: "Deal with no activity for 14 days", kind: "stalled_deal", active: true, days: 14, taskTitle: "Re-engage: no activity for 14 days" });
  insert(ctx, "rules", "rul", { name: "New lead not contacted within 2 days", kind: "uncontacted_lead", active: true, days: 2, taskTitle: "Contact new lead" });
  insert(ctx, "rules", "rul", { name: "Close date passed on an open deal", kind: "close_date_passed", active: true, days: 1, taskTitle: "Update close date or close the deal" });
  insert(ctx, "templates", "tpl", {
    name: "Introduction",
    subject: "{{company.name}} and {{me.company}}",
    body: "Hello {{contact.firstName}},\n\nI'm {{me.name}} from {{me.company}}. I'd like to understand how {{company.name}} handles this today and whether we can help.\n\nWould a 20-minute call next week work?\n\nBest regards,\n{{me.name}}",
  });
  insert(ctx, "templates", "tpl", {
    name: "Follow-up",
    subject: "Following up",
    body: "Hello {{contact.firstName}},\n\nI wanted to follow up on my last message. Is this a priority for {{company.name}} this quarter?\n\nBest regards,\n{{me.name}}",
  });
}
