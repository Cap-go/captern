const links = new Set(["plink_1UnOuqL3LOdgivG1ixFZeH5t", "plink_1UnOurL3LOdgivG1VFOM8t0O"]);
const prices = new Set(["price_1UnOtyL3LOdgivG1vDf366C6", "price_1UnOtyL3LOdgivG1RIKHGV3R"]);
const encoder = new TextEncoder();

const paymentLinks = {
  month: "https://buy.stripe.com/dRmfZi5QB77m84ZfWq83C00",
  year: "https://buy.stripe.com/bJeeVe7YJ77mbhb39E83C01",
};

export function checkout(workspace: string, interval: unknown, verified: boolean, until: number) {
  if (interval !== "month" && interval !== "year") return null;
  if (until > Date.now()) return { active: true };
  if (!verified) return { verificationRequired: true };
  return { url: paymentLinks[interval] + "?client_reference_id=ro_" + workspace };
}

export async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function validSignature(raw: string, header: string, secret: string, now: number) {
  const parts = header.split(",").map((x) => x.trim());
  const timestamp = Number(parts.find((x) => x.startsWith("t="))?.slice(2));
  if (!secret || !Number.isInteger(timestamp) || Math.abs(now / 1000 - timestamp) > 300) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  for (const part of parts) {
    if (!/^v1=[a-f0-9]{64}$/.test(part)) continue;
    const bytes = Uint8Array.from(part.slice(3).match(/../g)!, (x) => parseInt(x, 16));
    if (await crypto.subtle.verify("HMAC", key, bytes, encoder.encode(timestamp + "." + raw))) return true;
  }
  return false;
}

interface StripeEvent {
  type: string;
  livemode: boolean;
  data: {
    object: {
      id: string;
      payment_link?: string;
      client_reference_id?: string;
      subscription?: string;
      parent?: { subscription_details?: { subscription?: string } };
      lines?: {
        data: {
          pricing?: { price_details?: { price?: string } };
          price?: { id: string };
          period: { end: number };
        }[];
      };
    };
  };
}

export async function applyBilling(db: D1Database, event: StripeEvent) {
  if (!event.livemode) return;
  const obj = event.data.object;
  const sub = obj.subscription ?? obj.parent?.subscription_details?.subscription;
  if (event.type.startsWith("checkout.session.") && links.has(obj.payment_link ?? "") && sub) {
    const ref = obj.client_reference_id;
    if (!ref || !/^ro_[a-f0-9]{64}$/.test(ref)) throw new Error("Missing workspace reference");
    await db
      .prepare(
        `INSERT INTO team_subscriptions(subscription,workspace) VALUES (?,?)
      ON CONFLICT(subscription) DO UPDATE SET workspace=excluded.workspace WHERE workspace IS NULL`,
      )
      .bind(sub, ref.slice(3))
      .run();
  } else if (event.type === "invoice.paid" && sub) {
    for (const line of obj.lines?.data ?? []) {
      if (!prices.has(line.pricing?.price_details?.price ?? line.price?.id ?? "")) continue;
      await db
        .prepare(
          `INSERT INTO team_subscriptions(subscription,paid_through) VALUES (?,?)
        ON CONFLICT(subscription) DO UPDATE SET paid_through=max(paid_through,excluded.paid_through)`,
        )
        .bind(sub, line.period.end * 1000)
        .run();
    }
  } else if (event.type === "customer.subscription.deleted") {
    await db
      .prepare(
        `INSERT INTO team_subscriptions(subscription,ended) VALUES (?,1)
      ON CONFLICT(subscription) DO UPDATE SET ended=1`,
      )
      .bind(obj.id)
      .run();
  }
}

export async function teamAccess(db: D1Database, workspace: string) {
  const row = await db
    .prepare(
      `SELECT coalesce((SELECT max(paid_through) FROM team_subscriptions WHERE workspace=?1 AND ended=0),0) AS paidUntil,
        g.kind AS grantKind, g.trial_until AS trialUntil,
        EXISTS(SELECT 1 FROM team_admins WHERE workspace=?1) AS isAdmin
       FROM (SELECT ?1 AS workspace) w LEFT JOIN team_access_grants g USING(workspace)`,
    )
    .bind(workspace)
    .first<{
      paidUntil: number;
      grantKind: "team" | "trial" | null;
      trialUntil: number | null;
      isAdmin: number;
    }>();
  if (!row) throw new Error("Cannot determine Team access");
  const { paidUntil, grantKind: grant, trialUntil, isAdmin } = row;
  // Keep the numeric deadline for older clients. Permanent grants have no
  // stored expiry and the dashboard displays them without a calendar date.
  const trial = trialUntil && trialUntil > Date.now() ? trialUntil : 0;
  const until = grant === "team" ? Number.MAX_SAFE_INTEGER : Math.max(paidUntil, trial);
  return { until, paidUntil, grant, trialUntil, admin: !!isAdmin };
}
