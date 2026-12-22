// Entity shapes. Money is stored as integer minor units (cents) in the tenant's currency.

export type Role = "admin" | "manager" | "rep";
export const ROLES: readonly Role[] = ["admin", "manager", "rep"];

export interface Doc { id: string; tenantId: string; version: number; createdAt: string; updatedAt: string }

export interface ScoringWeights {
  /** Points when the lead's industry is in the target list. */
  industryMatch: number;
  targetIndustries: string[];
  /** Points by company size band. */
  size: { "1-10": number; "11-50": number; "51-200": number; "201-1000": number; "1000+": number };
  /** Points when the job title contains a seniority keyword. */
  seniority: number;
  seniorityKeywords: string[];
  targetCountries: string[];
  countryMatch: number;
  /** Points per logged activity in the last 30 days, up to `engagementCap`. */
  perActivity: number;
  engagementCap: number;
  /** Points by lead source. */
  sources: Record<string, number>;
}

export interface Tenant extends Doc {
  name: string;
  currency: string;
  scoring: ScoringWeights;
  ai: { enabled: boolean; monthlyBudgetMicros: number; perUserHourlyLimit: number };
}

export interface User extends Doc {
  email: string;
  name: string;
  role: Role;
  active: boolean;
  /** Quarterly quota in minor units, used for attainment. */
  quotaMinor: number;
  passwordHash: string;
}
export type PublicUser = Omit<User, "passwordHash">;

export interface Session extends Doc { userId: string; expiresAt: string }

export interface Company extends Doc {
  name: string; domain: string; industry: string; employees: number | null; country: string; ownerId: string; notes: string;
}

export interface Contact extends Doc {
  firstName: string; lastName: string; email: string; phone: string; title: string;
  companyId: string | null; ownerId: string; doNotEmail: boolean;
}

export type LeadStatus = "new" | "working" | "qualified" | "unqualified" | "converted";
export interface Lead extends Doc {
  firstName: string; lastName: string; email: string; phone: string; title: string;
  companyName: string; industry: string; employees: number | null; country: string;
  source: string; status: LeadStatus; ownerId: string;
  score: number; grade: "A" | "B" | "C" | "D"; scoreReasons: { label: string; points: number }[];
  converted: { companyId: string; contactId: string; dealId: string | null } | null;
}

export type StageKind = "open" | "won" | "lost";
export interface Stage { id: string; name: string; probability: number; kind: StageKind }
export interface Pipeline extends Doc { name: string; stages: Stage[]; isDefault: boolean }

export type ForecastCategory = "pipeline" | "best_case" | "commit" | "omitted";
export interface Deal extends Doc {
  name: string; pipelineId: string; stageId: string; status: StageKind;
  amountMinor: number; closeDate: string; ownerId: string;
  companyId: string | null; contactIds: string[];
  /** null means "from the stage probability". */
  forecastOverride: ForecastCategory | null;
  lostReason: string;
  stageHistory: { stageId: string; at: string; by: string }[];
  lastActivityAt: string | null;
  closedAt: string | null;
}

export type ActivityType = "call" | "meeting" | "email" | "reply" | "note";
export interface Activity extends Doc {
  type: ActivityType; subject: string; body: string; at: string; userId: string;
  dealId: string | null; contactId: string | null; companyId: string | null; leadId: string | null;
}

export interface Task extends Doc {
  title: string; due: string; status: "open" | "done"; priority: "low" | "normal" | "high";
  ownerId: string; dealId: string | null; contactId: string | null; leadId: string | null;
  /** Where the task came from: manual, a follow-up rule, a sequence step or an accepted AI suggestion. */
  origin: string; doneAt: string | null;
}

export interface Template extends Doc { name: string; subject: string; body: string }
export interface SequenceStep { id: string; day: number; kind: "email" | "task"; templateId: string | null; taskTitle: string }
export interface Sequence extends Doc { name: string; active: boolean; steps: SequenceStep[] }
export interface Enrollment extends Doc {
  sequenceId: string; contactId: string; dealId: string | null; ownerId: string;
  startedAt: string; status: "active" | "completed" | "stopped"; stopReason: string; doneSteps: string[];
}

export type EmailStatus = "draft" | "queued" | "sent" | "failed" | "not_sent";
export interface Email extends Doc {
  to: string; toName: string; subject: string; body: string; status: EmailStatus;
  contactId: string | null; dealId: string | null; enrollmentId: string | null; stepId: string | null;
  createdBy: string; origin: "manual" | "sequence" | "ai"; sentAt: string | null; error: string;
}

export type RuleKind = "stalled_deal" | "uncontacted_lead" | "close_date_passed";
export interface Rule extends Doc { name: string; kind: RuleKind; active: boolean; days: number; taskTitle: string }

export interface Notification extends Doc { userId: string; kind: string; text: string; link: string; read: boolean }

export interface AuditEntry extends Doc {
  actorId: string; actorName: string; action: "create" | "update" | "delete" | "login" | "export" | "ai" | "convert" | "settings";
  entity: string; entityId: string; summary: string; changes: { field: string; from: unknown; to: unknown }[];
}

export type AiFeature = "deal_coach" | "email_draft" | "assistant";
export interface AiUsage extends Doc {
  userId: string; feature: AiFeature; model: string; inputTokens: number; outputTokens: number;
  /** Cost in millionths of a US dollar, or null when no price is configured for the model. */
  costMicros: number | null; latencyMs: number; status: "ok" | "error" | "blocked"; error: string;
}

export interface AiThread extends Doc {
  userId: string; title: string;
  messages: { role: "user" | "assistant"; content: string; at: string; tools?: string[] }[];
}

/** Automation bookkeeping: which rule fired for which record, so a rule never creates the same task twice. */
export interface RuleFiring extends Doc { ruleId: string; targetId: string }

export interface TableMap {
  tenants: Tenant; users: User; sessions: Session;
  companies: Company; contacts: Contact; leads: Lead; pipelines: Pipeline; deals: Deal;
  activities: Activity; tasks: Task; templates: Template; sequences: Sequence; enrollments: Enrollment;
  emails: Email; rules: Rule; rule_firings: RuleFiring; notifications: Notification; audit: AuditEntry;
  ai_usage: AiUsage; ai_threads: AiThread;
}
export type Table = keyof TableMap;
export const TABLES = [
  "tenants", "users", "sessions", "companies", "contacts", "leads", "pipelines", "deals", "activities", "tasks",
  "templates", "sequences", "enrollments", "emails", "rules", "rule_firings", "notifications", "audit", "ai_usage", "ai_threads",
] as const satisfies readonly Table[];
