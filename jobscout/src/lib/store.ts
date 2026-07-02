import { Redis } from "@upstash/redis";
import type { CanonicalJob, Run } from "./types";

export interface RunStore {
  create(run: Run): Promise<void>;
  get(id: string): Promise<Run | null>;
  update(id: string, mutate: (run: Run) => Run): Promise<Run>;
  putScrapedJobs(companySlug: string, jobs: CanonicalJob[]): Promise<void>;
  getScrapedJobs(companySlug: string): Promise<CanonicalJob[]>;
}

const RUN_KEY = (id: string) => `run:${id}`;
const SCRAPE_KEY = (slug: string) => `scrape:${slug}`;
const RUN_TTL_SECONDS = 60 * 60 * 24 * 7;

function makeRedis(): Redis {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token =
    process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error(
      "Missing Redis env vars: set KV_REST_API_URL and KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_*)",
    );
  }
  return new Redis({ url, token });
}

export class UpstashRunStore implements RunStore {
  private readonly redis = makeRedis();

  async create(run: Run): Promise<void> {
    await this.redis.set(RUN_KEY(run.id), run, { ex: RUN_TTL_SECONDS });
  }

  async get(id: string): Promise<Run | null> {
    return (await this.redis.get<Run>(RUN_KEY(id))) ?? null;
  }

  async update(id: string, mutate: (run: Run) => Run): Promise<Run> {
    const existing = await this.get(id);
    if (!existing) throw new Error(`Run ${id} not found`);
    const next = mutate(existing);
    await this.redis.set(RUN_KEY(id), next, { ex: RUN_TTL_SECONDS });
    return next;
  }

  async putScrapedJobs(companySlug: string, jobs: CanonicalJob[]): Promise<void> {
    await this.redis.set(SCRAPE_KEY(companySlug), {
      scraped_at: new Date().toISOString(),
      jobs,
    });
  }

  async getScrapedJobs(companySlug: string): Promise<CanonicalJob[]> {
    const entry = await this.redis.get<{ scraped_at: string; jobs: CanonicalJob[] }>(
      SCRAPE_KEY(companySlug),
    );
    return entry?.jobs ?? [];
  }
}

let cached: RunStore | null = null;
export function getRunStore(): RunStore {
  if (!cached) cached = new UpstashRunStore();
  return cached;
}
