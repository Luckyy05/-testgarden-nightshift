/** Pin the quality decision to the latest branch analysis and exact Git revision. */
export const PROJECT = "Luckyy05_testgarden-nightshift";
type Fetcher = (url: URL, init: RequestInit) => Promise<Response>;
type Verdict = {
  status: "PASS" | "FAIL" | "UNKNOWN";
  reason: string;
  branch: string;
  revision: string;
  metrics: string[];
};

export async function quality(branch: string, revision: string, request: Fetcher = fetch,
                              token?: string): Promise<Verdict> {
  const result = (status: Verdict["status"], reason: string, metrics: string[] = []): Verdict =>
    ({ status, reason, branch, revision, metrics });
  if (!branch.trim() || !/^[0-9a-f]{40}$/i.test(revision))
    return result("UNKNOWN", "Supply a branch and a full Git revision");
  async function read(path: string, query: Record<string,string>) {
    const url = new URL(path, "https://sonarcloud.io/api/");
    url.search = new URLSearchParams(query).toString();
    const response = await request(url, {
      signal: AbortSignal.timeout(12000), redirect: "error",
      headers: token ? { Authorization: "Bearer " + token } : {},
    });
    if (!response.ok) throw new Error("unavailable");
    return await response.json() as {analyses?: unknown; projectStatus?: {status?: unknown; conditions?: unknown}} | null;
  }
  try {
    const history = await read("project_analyses/search", {project: PROJECT, branch, ps: "1"});
    const latest = Array.isArray(history?.analyses) ? history.analyses[0] : undefined;
    if (typeof latest?.key !== "string" || !latest.key || typeof latest?.revision !== "string")
      return result("UNKNOWN", "Analysis or revision unavailable");
    if (latest.revision.toLowerCase() !== revision.toLowerCase())
      return result("UNKNOWN", "Latest branch analysis covers a different commit");
    const gate = (await read("qualitygates/project_status", {analysisId: latest.key}))?.projectStatus;
    if (gate?.status === "ERROR") {
      const metrics = Array.isArray(gate.conditions) ? gate.conditions
        .filter((c: {status?:string}) => c?.status === "ERROR")
        .map((c:{metricKey?:string}) => c.metricKey)
        .filter((name:unknown): name is string => typeof name === "string" && /^[a-z_0-9]+$/i.test(name)) : [];
      return result("FAIL", "Inspect the failing conditions before release", metrics);
    }
    if (gate?.status === "OK") return result("PASS", "Analysis matches the requested revision");
    return result("UNKNOWN", "No definitive quality gate");
  } catch {
    return result("UNKNOWN", "Cloud request failed or response was invalid");
  }
}


