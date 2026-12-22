// Fictional demo data. Every company, person, e-mail address and amount here is invented; domains use
// the reserved .example TLD. The data is created through the real services (so it obeys the same rules
// as the API), with the clock moved back in time to build a year of history.
import type { Ctx, Env } from "../context.ts";
import { addDays } from "../context.ts";
import { createUser, publicUser, signup } from "../services/auth.ts";
import { createCompany, createContact, createLead, logActivity } from "../services/crm.ts";
import { createDeal, createTask, defaultPipeline, moveDeal, updateTask } from "../services/sales.ts";
import { enroll, saveSequence } from "../services/automation.ts";
import type { ActivityType, Role } from "../types.ts";

export const DEMO_PASSWORD = "demo-password";
export const DEMO_ACCOUNTS: { email: string; name: string; role: Role; company: string; note: string }[] = [
  { email: "nadia@helio.example", name: "Nadia Haddad", role: "admin", company: "Helio Freight Software", note: "Administrator: everything, including team, AI budget and audit log" },
  { email: "marcus@helio.example", name: "Marcus Lindqvist", role: "manager", company: "Helio Freight Software", note: "Sales manager: whole team's pipeline, reports, exports, sequences" },
  { email: "sofia@helio.example", name: "Sofia Reyes", role: "rep", company: "Helio Freight Software", note: "Sales rep: edits only her own deals, leads and tasks" },
  { email: "owen@brightlane.example", name: "Owen Achebe", role: "admin", company: "Brightlane Dental Supply", note: "A second, separate company: shows that tenants never see each other's data" },
];

/** Small deterministic random generator, so every visitor gets the same demo. */
function rng(seed: number) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
  };
}

const CUSTOMERS = [
  ["Coastline Cold Chain", "Logistics", 240, "United States"], ["Meridian Parcel Co.", "Logistics", 130, "United Kingdom"], ["Atlas Ridge Logistics", "Logistics", 520, "Canada"],
  ["Bluefin Couriers", "Logistics", 45, "Netherlands"], ["Kestrel Freight Lines", "Logistics", 860, "Germany"], ["Harborview 3PL", "Logistics", 310, "United States"],
  ["Silverline Distribution", "Retail", 1400, "United Arab Emirates"], ["Cedar Lane Grocers", "Retail", 95, "United Kingdom"], ["Ironbridge Manufacturing", "Manufacturing", 700, "Germany"],
  ["Polaris Medical Supply", "Healthcare", 180, "Canada"], ["Larkspur Retail Group", "Retail", 2300, "United States"], ["Quarry Point Building Supplies", "Manufacturing", 160, "United States"],
  ["Summit Pharma Logistics", "Healthcare", 420, "Saudi Arabia"], ["Tidewater Imports", "Logistics", 60, "United States"], ["Redwood Furniture Makers", "Manufacturing", 75, "Canada"],
  ["Lumen Auto Parts", "Retail", 260, "France"], ["Orchard Fresh Produce", "Logistics", 140, "Netherlands"], ["Vantage Cold Storage", "Logistics", 90, "United Arab Emirates"],
  ["Brightwater Beverages", "Manufacturing", 380, "United Kingdom"], ["Copperleaf Textiles", "Manufacturing", 220, "France"], ["Delta Crescent Shipping", "Logistics", 1100, "Saudi Arabia"],
  ["Evergreen Home Delivery", "Retail", 55, "United States"], ["Foxglove Pharmacy Chain", "Healthcare", 640, "United Kingdom"], ["Highland Timber", "Manufacturing", 120, "Canada"],
  ["Juniper Office Supply", "Retail", 35, "United States"], ["Keystone Chemicals", "Manufacturing", 950, "Germany"], ["Lighthouse Seafood", "Logistics", 70, "Canada"],
  ["Monarch Packaging", "Manufacturing", 300, "United States"], ["Northgate Builders Merchants", "Retail", 410, "United Kingdom"], ["Oasis Water Trading", "Logistics", 150, "Qatar"],
] as const;
const FIRST = ["Amelia", "Rahul", "Chloé", "Jonas", "Fatima", "Liam", "Mei", "Diego", "Hannah", "Omar", "Priya", "Lucas", "Sara", "Yusuf", "Elena", "Tom", "Aisha", "Noah", "Ingrid", "Mateo", "Leila", "Ben", "Zara", "Felix", "Grace", "Hamza", "Nina", "Paulo", "Rosa", "Victor"];
const LAST = ["Clarke", "Patel", "Dubois", "Becker", "Al-Mansouri", "O'Neill", "Chen", "Alvarez", "Fischer", "Haddad", "Iyer", "Martin", "Lindgren", "Kaya", "Rossi", "Walsh", "Rahman", "Bauer", "Nilsen", "Silva", "Farouk", "Hughes", "Ahmed", "Novak", "Kim", "Qureshi", "Petrov", "Santos", "Moreno", "Laurent"];
const TITLES = ["COO", "Head of Operations", "VP Logistics", "Transport Manager", "IT Director", "CFO", "Fleet Manager", "Supply Chain Director", "Warehouse Manager", "Founder & CEO", "Procurement Lead", "Operations Analyst"];
const SOURCES = ["Referral", "Inbound form", "Event", "Webinar", "Cold outreach", "Purchased list"];
const PRODUCTS = ["TMS rollout", "Route optimisation", "Carrier portal", "Fleet telematics add-on", "Dock scheduling", "Freight audit module", "Customer tracking page", "EDI integration"];
const LOST = ["Price", "Chose a competitor", "No budget this year", "No decision", "Timing"];
const NOTES: Record<ActivityType, string[]> = {
  call: ["Discovery call: current process is spreadsheets plus e-mail with carriers.", "Walked through pricing; they want a phased rollout.", "Checked in on the security questionnaire.", "Call with the IT lead about single sign-on."],
  meeting: ["On-site demo with the operations team.", "Workshop on route planning requirements.", "Commercial review with finance."],
  email: ["Sent the proposal and the implementation plan.", "Sent case study and reference call options.", "Shared the draft order form."],
  reply: ["They replied: reviewing internally, back next week.", "Reply: asked for a discount on the second year."],
  note: ["Budget confirmed for Q1.", "Champion is moving roles in March: find a second contact.", "Competitor also in the evaluation."],
};

export function seedDemo(env: Env, now: Date) {
  const r = rng(20261222);
  let clock = new Date(now.getTime() - 400 * 86_400_000);
  const timed: Env = { ...env, now: () => clock, config: { ...env.config, allowSignup: true } };
  const at = (daysAgo: number, hour = 10) => { const d = new Date(now.getTime() - daysAgo * 86_400_000); d.setUTCHours(hour, r.int(0, 59), 0, 0); clock = d; };

  return env.store.transaction(() => {
    // ---- company account and team ----
    const helio = signup(timed, { company: "Helio Freight Software", currency: "USD", name: "Nadia Haddad", email: "nadia@helio.example", password: DEMO_PASSWORD });
    const tenant = helio.tenant;
    const admin = helio.user;
    const adminCtx = (): Ctx => ({ ...timed, now: () => clock, tenant: env.store.get("tenants", tenant.id, tenant.id)!, user: admin });
    const team = [
      createUser(adminCtx(), { email: "marcus@helio.example", name: "Marcus Lindqvist", role: "manager", password: DEMO_PASSWORD, quotaMinor: 0 }),
      createUser(adminCtx(), { email: "sofia@helio.example", name: "Sofia Reyes", role: "rep", password: DEMO_PASSWORD, quotaMinor: 30_000_000 }),
      createUser(adminCtx(), { email: "karim@helio.example", name: "Karim Mansour", role: "rep", password: DEMO_PASSWORD, quotaMinor: 30_000_000 }),
      createUser(adminCtx(), { email: "ella@helio.example", name: "Ella Brooks", role: "rep", password: DEMO_PASSWORD, quotaMinor: 25_000_000 }),
    ];
    const manager = team[0]!;
    const reps = team.slice(1);
    const as = (u: { id: string }): Ctx => ({ ...adminCtx(), user: publicUser(env.store.get("users", tenant.id, u.id)!) });

    // ---- companies and contacts ----
    at(390);
    const companies = CUSTOMERS.map(([name, industry, employees, country], i) => {
      const owner = reps[i % reps.length]!;
      const domain = `${name.toLowerCase().replace(/[^a-z]+/g, "")}.example`;
      const co = createCompany(as(owner), { name, domain, industry, employees, country, notes: "", ownerId: owner.id });
      const contacts = Array.from({ length: r.int(1, 3) }, (_, j) => {
        const first = FIRST[(i * 3 + j) % FIRST.length]!;
        const last = LAST[(i * 7 + j * 3) % LAST.length]!;
        return createContact(as(owner), { firstName: first, lastName: last, email: `${first.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}.${last.toLowerCase().replace(/[^a-z]/g, "")}@${domain}`, phone: "", title: TITLES[(i + j * 5) % TITLES.length]!, companyId: co.id, doNotEmail: i === 7 && j === 0, ownerId: owner.id });
      });
      return { co, contacts, owner };
    });

    // ---- deals with a year of history ----
    const pipeline = defaultPipeline(adminCtx());
    const stage = Object.fromEntries(pipeline.stages.map((s) => [s.name, s.id]));
    const openStages = ["Qualification", "Discovery", "Proposal", "Negotiation"];
    for (let i = 0; i < 64; i++) {
      const { co, contacts, owner } = companies[i % companies.length]!;
      const ageDays = i < 40 ? r.int(60, 380) : r.int(3, 75);
      const amount = r.pick([18, 24, 36, 42, 55, 64, 80, 96, 120, 150, 210]) * 100_000 + r.int(0, 9) * 10_000;
      at(ageDays, 9);
      const closeIn = r.int(20, 110);
      const deal = createDeal(as(owner), { name: `${co.name.split(" ")[0]} ${r.pick(PRODUCTS)}`, amountMinor: amount, closeDate: addDays(clock.toISOString().slice(0, 10), closeIn), companyId: co.id, contactIds: contacts.slice(0, 2).map((c) => c.id), ownerId: owner.id });
      // Walk forward through stages, logging the activity that moved it.
      const closed = i < 40;
      const target = closed ? 4 : r.int(0, 3);
      let day = ageDays;
      let cur = deal;
      for (let s = 1; s <= Math.min(target, 3); s++) {
        day = Math.max(1, day - r.int(5, 18));
        at(day, 14);
        const type = r.pick<ActivityType>(["call", "meeting", "email"]);
        logActivity(as(owner), { type, subject: type === "meeting" ? "Meeting" : type === "call" ? "Call" : "E-mail", body: r.pick(NOTES[type]), dealId: cur.id, contactId: contacts[0]!.id, companyId: null, leadId: null });
        cur = moveDeal(as(owner), cur.id, { stageId: stage[openStages[s]!]! });
      }
      if (closed) {
        day = Math.max(1, day - r.int(4, 25));
        at(day, 16);
        const won = r.chance(0.45);
        cur = moveDeal(as(owner), cur.id, won ? { stageId: stage.Won! } : { stageId: stage.Lost!, lostReason: r.pick(LOST) });
      } else if (r.chance(0.7)) {
        at(Math.max(0, day - r.int(1, 30)), 11);
        logActivity(as(owner), { type: "note", subject: "Note", body: r.pick(NOTES.note), dealId: cur.id, contactId: null, companyId: null, leadId: null });
      }
      if (!closed && r.chance(0.6)) {
        at(1, 8);
        createTask(as(owner), { title: r.pick(["Send updated proposal", "Book security review", "Confirm decision date", "Prepare ROI summary", "Follow up on pricing"]), due: addDays(now.toISOString().slice(0, 10), r.int(-6, 10)), priority: r.pick(["normal", "high", "low"] as const), ownerId: owner.id, dealId: cur.id });
      }
    }

    // ---- leads ----
    for (let i = 0; i < 42; i++) {
      at(r.int(0, 60), 10);
      const owner = r.pick(reps);
      const first = FIRST[(i * 11) % FIRST.length]!;
      const last = LAST[(i * 13 + 5) % LAST.length]!;
      const companyName = `${r.pick(["Granite", "Harbor", "Sable", "Willow", "Crescent", "Pioneer", "Beacon", "Falcon", "Prairie", "Riverside", "Aspen", "Cobalt"])} ${r.pick(["Freight", "Foods", "Supply", "Logistics", "Retail", "Medical", "Movers", "Parts", "Distribution"])}`;
      const lead = createLead(as(owner), {
        firstName: first, lastName: last, email: r.chance(0.9) ? `${first.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")}@${companyName.toLowerCase().replace(/[^a-z]/g, "")}.example` : "",
        phone: "", title: r.pick(TITLES), companyName, industry: r.pick(["Logistics", "Logistics", "Retail", "Manufacturing", "Healthcare", "Education", "Hospitality"]),
        employees: r.pick([8, 25, 60, 140, 260, 600, 1800, null]), country: r.pick(["United States", "United Kingdom", "Germany", "Canada", "United Arab Emirates", "France"]),
        source: r.pick(SOURCES), ownerId: owner.id, ...(i % 9 === 0 ? { status: "unqualified" as const } : {}),
      });
      if (r.chance(0.45)) {
        at(r.int(0, 20), 15);
        logActivity(as(owner), { type: r.pick<ActivityType>(["call", "email", "meeting"]), subject: "Outreach", body: "First conversation.", leadId: lead.id, dealId: null, contactId: null, companyId: null });
      }
    }

    // ---- automation: a sequence with live enrollments ----
    at(30);
    const templates = env.store.find("templates", tenant.id);
    const seq = saveSequence(as(manager), { name: "Proposal follow-up", active: true, steps: [
      { day: 0, kind: "email", templateId: templates.find((t) => t.name === "Follow-up")!.id },
      { day: 3, kind: "task", taskTitle: "Call to discuss the proposal" },
      { day: 7, kind: "email", templateId: templates.find((t) => t.name === "Follow-up")!.id },
    ] });
    for (const { contacts, owner } of companies.slice(8, 12)) {
      at(r.int(1, 6), 9);
      const c = contacts.find((x) => !x.doNotEmail && x.email);
      if (c) enroll(as(owner), { sequenceId: seq.id, contactId: c.id });
    }

    // A few completed tasks for the record.
    at(2, 17);
    for (const t of env.store.find("tasks", tenant.id, { status: "open" }).slice(0, 4)) updateTask(as({ id: t.ownerId }), t.id, { status: "done" });

    // ---- a second, separate company (tenant isolation) ----
    at(120);
    const bright = signup(timed, { company: "Brightlane Dental Supply", currency: "EUR", name: "Owen Achebe", email: "owen@brightlane.example", password: DEMO_PASSWORD });
    const bctx: Ctx = { ...timed, now: () => clock, tenant: bright.tenant, user: bright.user };
    for (const [name, amt] of [["Lakeside Dental Group: imaging consumables", 1_250_000], ["Riverbend Orthodontics: annual supply", 860_000]] as const) {
      const co = createCompany(bctx, { name: name.split(":")[0]!, domain: "", industry: "Healthcare", employees: 40, country: "Ireland", notes: "", ownerId: bright.user.id });
      createDeal(bctx, { name, amountMinor: amt, closeDate: addDays(now.toISOString().slice(0, 10), 30), companyId: co.id, ownerId: bright.user.id });
    }
    clock = now;
    return { tenantId: tenant.id };
  });
}
