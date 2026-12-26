import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getTeamContext } from "@/lib/teamAuth";
import { MAX_AI_BODY_BYTES, MAX_AI_STILLS_BODY_BYTES } from "@/lib/aiInput";

/**
 * The one gate in front of every /api/ai/* route: signed in, on a running plan or trial, a request
 * of a sane size, and under a daily number of uses per person.
 */

/** Uses per person per UTC day. Far above normal use; they only stop runaway scripts. */
export const AI_DAILY_LIMITS = {
  caption: 100,
  suggest: 100,
  score: 100,
  // Loads by itself when the Analytics page opens or a filter changes.
  insights: 150,
} as const;

export type AiAction = keyof typeof AI_DAILY_LIMITS;

const NOUN: Record<AiAction, string> = {
  caption: "AI captions",
  suggest: "AI hashtag suggestions",
  score: "AI scores",
  insights: "AI insights",
};

const BODY_LIMITS: Record<AiAction, number> = {
  caption: MAX_AI_STILLS_BODY_BYTES,
  suggest: MAX_AI_STILLS_BODY_BYTES,
  score: MAX_AI_BODY_BYTES,
  insights: MAX_AI_BODY_BYTES,
};

type AiGuardResult =
  | {
      ok: true;
      userId: string;
      teamId: string;
      body: Record<string, unknown>;
      /** Call right before asking Claude: counts one use, and returns the answer to send when there are none left. */
      countUse: () => Promise<NextResponse | null>;
    }
  | { ok: false; error: NextResponse };

const refuse = (message: string, status: number) =>
  NextResponse.json({ ok: false, error: message }, { status });

export async function guardAiRequest(req: Request, action: AiAction): Promise<AiGuardResult> {
  const result = await getTeamContext(req);
  if (!result.ok) return result;
  const { userId, teamId } = result.ctx;

  // The same rule as scheduling, uploads and imports.
  const { data: team } = await supabaseAdmin.from("teams").select("plan_status").eq("id", teamId).maybeSingle();
  if (team?.plan_status !== "active" && team?.plan_status !== "trialing") {
    return { ok: false, error: refuse(`${NOUN[action]} need an active plan or trial. You can choose a plan in Settings.`, 402) };
  }

  const tooLarge = refuse("That's too much to send at once. Shorten your text, or reload the page and try again.", 413);
  const maxBytes = BODY_LIMITS[action];
  if (Number(req.headers.get("content-length")) > maxBytes) return { ok: false, error: tooLarge };
  const raw = await req.text();
  if (Buffer.byteLength(raw) > maxBytes) return { ok: false, error: tooLarge };

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: refuse("The request wasn't valid. Reload the page and try again.", 400) };
  }

  return {
    ok: true,
    userId,
    teamId,
    body: body as Record<string, unknown>,
    countUse: async () => {
      const limit = AI_DAILY_LIMITS[action];
      if ((await countAiUse(userId, action)) <= limit) return null;
      return refuse(`You've reached today's limit of ${limit} ${NOUN[action]}. It starts over at midnight UTC.`, 429);
    },
  };
}

// ── Counting ────────────────────────────────────────────────────────────────

/** Fallback counts for this server instance only, used while the database can't count. */
const memory = new Map<string, number>();
let memoryDay = "";
/** Until when to skip the database after it said the counter doesn't exist. */
let databaseOffUntil = 0;
const RECHECK_MS = 10 * 60 * 1000;

function countInMemory(userId: string, action: AiAction): number {
  const today = new Date().toISOString().slice(0, 10);
  if (memoryDay !== today) {
    memory.clear();
    memoryDay = today;
  }
  const key = `${userId}:${action}`;
  const uses = (memory.get(key) ?? 0) + 1;
  memory.set(key, uses);
  return uses;
}

/**
 * Adds one use and returns today's total for this person. Counted in the database
 * (supabase/migrations/20261225000001_ai_usage_daily.sql); without that migration, or when the
 * database doesn't answer, each server instance keeps its own count, so AI tools keep working.
 */
async function countAiUse(userId: string, action: AiAction): Promise<number> {
  const local = countInMemory(userId, action);
  if (Date.now() < databaseOffUntil) return local;
  try {
    const { data, error } = await supabaseAdmin.rpc("ai_usage_hit", { p_user_id: userId, p_action: action });
    if (!error && typeof data === "number") return data;
    // PGRST202: no such function, so the migration hasn't been applied yet.
    if (error?.code === "PGRST202") databaseOffUntil = Date.now() + RECHECK_MS;
    else console.error("[ai] usage count failed:", error?.message ?? "no number returned");
  } catch (e: any) {
    console.error("[ai] usage count failed:", e?.message);
  }
  return local;
}
