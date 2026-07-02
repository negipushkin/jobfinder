export type SearchResult = {
  title: string;
  url: string;
  snippet: string;
  score?: number;
};

export type SearchOptions = {
  maxResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
};

export interface SearchProvider {
  search(query: string, opts?: SearchOptions): Promise<SearchResult[]>;
}

type TavilyResponse = {
  results: Array<{
    title: string;
    url: string;
    content: string;
    score?: number;
  }>;
};

export class TavilySearchProvider implements SearchProvider {
  constructor(private readonly apiKey: string) {
    if (!apiKey) throw new Error("TAVILY_API_KEY is not set");
  }

  async search(query: string, opts: SearchOptions = {}): Promise<SearchResult[]> {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: this.apiKey,
        query,
        max_results: opts.maxResults ?? 5,
        include_domains: opts.includeDomains,
        exclude_domains: opts.excludeDomains,
        search_depth: "basic",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Tavily ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as TavilyResponse;
    return data.results.map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.content,
      score: r.score,
    }));
  }
}

let cached: SearchProvider | null = null;
export function getSearchProvider(): SearchProvider {
  if (!cached) {
    cached = new TavilySearchProvider(process.env.TAVILY_API_KEY ?? "");
  }
  return cached;
}
