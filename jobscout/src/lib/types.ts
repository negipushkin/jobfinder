import { z } from "zod";

export const SeniorityBand = z.enum([
  "intern",
  "junior",
  "mid",
  "senior",
  "staff",
  "principal",
  "director",
  "vp",
  "cxo",
]);
export type SeniorityBand = z.infer<typeof SeniorityBand>;

export const ProfileSchema = z.object({
  name: z.string().nullable(),
  seniority_band: SeniorityBand.nullable(),
  years_experience: z.number().nullable(),
  domains: z.array(z.string()),
  skills: z.array(z.string()),
  target_roles: z.array(z.string()).max(5),
  locations: z.array(z.string()),
  notable_signals: z.array(z.string()),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const SourceKind = z.enum(["company", "portal", "niche_board"]);
export type SourceKind = z.infer<typeof SourceKind>;

export const AdapterKind = z.enum([
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
  "workable",
  "workday",
  "jsonld",
  "playwright",
  "search",
  "unresolved",
]);
export type AdapterKind = z.infer<typeof AdapterKind>;

export const SourceProposalSchema = z.object({
  name: z.string(),
  kind: SourceKind,
  why: z.string(),
  career_url_guess: z.string(),
});
export type SourceProposal = z.infer<typeof SourceProposalSchema>;

export type SourcePlanItem = SourceProposal & {
  resolved_url: string | null;
  adapter: AdapterKind;
  ats_slug: string | null;
  pinned?: boolean;
};

export type CanonicalJob = {
  id: string;
  title: string;
  company: string;
  location: string | null;
  remote_flag: boolean;
  description_text: string;
  apply_url: string;
  source: string;
  source_tier: 1 | 1.5 | 2 | 3 | 4;
  via_search: boolean;
  posted_at: string | null;
};

export const Verdict = z.enum(["apply", "stretch", "skip"]);
export type Verdict = z.infer<typeof Verdict>;

export const ScoredJobSchema = z.object({
  job_id: z.string(),
  score: z.number().min(0).max(100),
  reasons: z.array(z.string()).max(3),
  gaps: z.array(z.string()),
  verdict: Verdict,
});
export type ScoredJob = z.infer<typeof ScoredJobSchema>;

export type RankedJob = CanonicalJob & ScoredJob;

export type PerSourceStatus = {
  source_name: string;
  adapter: AdapterKind;
  status:
    | "queued"
    | "fetching"
    | "parsed"
    | "scored"
    | "failed"
    | "pending_scrape";
  listings_count?: number;
  error?: string;
};

export type RunStatus =
  | "parsing"
  | "discovering"
  | "fetching"
  | "scoring"
  | "done"
  | "failed";

export type RunLogEntry = {
  ts: string;
  level: "info" | "warn" | "error";
  message: string;
  source?: string;
};

export type Run = {
  id: string;
  created_at: string;
  status: RunStatus;
  profile: Profile;
  sources: SourcePlanItem[];
  per_source_status: PerSourceStatus[];
  results?: RankedJob[];
  run_log: RunLogEntry[];
};
