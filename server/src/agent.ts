export type AgentStatus = "working" | "fixed" | "failed";
export interface AgentReport {
  status: AgentStatus;
  summary: string;
}

export interface AgentTask {
  event: "incident.opened";
  incident_id: string;
  policy: string;
  title: string;
  body: string;
  created_at: string;
  respond_by: string;
  callback: { url: string; token: string; expires_at: string };
}

export function validAgentUrl(raw: string) {
  if (typeof raw !== "string" || raw.length > 2048) return false;
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      !u.port &&
      !u.username &&
      !u.password &&
      !u.hash &&
      /^(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/.test(u.hostname) &&
      !/(^|\.)(localhost|internal|local|captern\.app|ringops\.link)$/.test(u.hostname)
    );
  } catch {
    return false;
  }
}

export function parseReport(data: Record<string, unknown>): AgentReport | null {
  const { status, summary } = data;
  if (status !== "working" && status !== "fixed" && status !== "failed") return null;
  if (typeof summary !== "string" || !summary.trim() || summary.length > 500) return null;
  return { status, summary: summary.trim() };
}

export async function dispatchAgent(url: string, task: AgentTask, send = fetch) {
  if (!validAgentUrl(url)) return false;
  const result = await send(url, {
    method: "POST",
    headers: { "content-type": "application/json", "Idempotency-Key": task.incident_id },
    redirect: "manual",
    signal: AbortSignal.timeout(6000),
    body: JSON.stringify(task),
  });
  await result.body?.cancel();
  return result.ok;
}
