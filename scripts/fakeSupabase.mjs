// In-memory Supabase stand-in for scripts/test-*.mjs (not a test itself).
import crypto from "node:crypto";

const CMP = {
  eq: (v, x) => v === x, neq: (v, x) => v !== x,
  gt: (v, x) => v !== null && v > x, gte: (v, x) => v !== null && v >= x,
  lt: (v, x) => v !== null && v < x, lte: (v, x) => v !== null && v <= x,
  in: (v, xs) => xs.includes(v),
  is: (v, x) => (x === null ? v === null : v === x),
};
const norm = (v) => (v === undefined ? null : v);

function orTerms(expr) {
  return expr.split(",").map((term) => {
    const [col, op, ...rest] = term.split(".");
    const raw = rest.join(".");
    const val = raw === "null" ? null : raw;
    if (!CMP[op]) throw new Error(`fakeSupabase: unsupported or() operator ${op}`);
    return (row) => CMP[op](norm(row[col]), val);
  });
}

export function fakeSupabase(seed = {}, { now = Date.now(), unique = {}, objects = {}, users = {}, sessions = {} } = {}) {
  const tables = Object.fromEntries(Object.entries(seed).map(([t, rows]) => [t, rows.map((r) => ({ ...r }))]));
  const calls = [];
  const counters = new Map();
  const storage = { objects: new Map(Object.entries(objects)), removed: [], signedUploads: [] };
  const rows = (t) => (tables[t] ??= []);
  const iso = () => new Date(now).toISOString();

  function from(table) {
    const q = { table, op: "select", args: [], filters: [], orders: [], limit: null, range: null, values: null, count: false, head: false, returning: false, single: null };
    calls.push(q);
    const finish = (list) => {
      if (q.head) return { data: null, error: null, count: list.length };
      const data = list.map((r) => structuredClone(r));
      if (q.single === "single") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" } };
      if (q.single === "maybe") return { data: data[0] ?? null, error: null };
      return { data: q.op === "select" || q.returning ? data : null, error: null, count: q.count ? list.length : null };
    };
    const exec = () => {
      const all = rows(table);
      if (q.op === "insert") {
        // Clone like update does: values built in a vm sandbox keep that realm's prototypes otherwise.
        const list = (Array.isArray(q.values) ? q.values : [q.values]).map((v) => ({ id: crypto.randomUUID(), created_at: iso(), ...structuredClone(v) }));
        for (const r of list) {
          for (const cols of unique[table] ?? []) {
            if ([...all, ...list.filter((x) => x !== r)].some((e) => cols.every((c) => norm(e[c]) === norm(r[c])))) {
              return { data: null, error: { code: "23505", message: `duplicate key value violates unique constraint (${table}: ${cols.join(", ")})` } };
            }
          }
        }
        all.push(...list);
        return finish(list);
      }
      const hit = all.filter((r) => q.filters.every((f) => f(r)));
      if (q.op === "update") { hit.forEach((r) => Object.assign(r, structuredClone(q.values))); return finish(hit); }
      if (q.op === "delete") { tables[table] = all.filter((r) => !hit.includes(r)); return finish(hit); }
      let list = [...hit];
      for (const [col, asc] of [...q.orders].reverse()) {
        list.sort((a, b) => (norm(a[col]) === norm(b[col]) ? 0 : (norm(a[col]) ?? "") < (norm(b[col]) ?? "") ? (asc ? -1 : 1) : (asc ? 1 : -1)));
      }
      if (q.head) return finish(list);
      if (q.range) list = list.slice(q.range[0], q.range[1] + 1);
      if (q.limit !== null) list = list.slice(0, q.limit);
      return finish(list);
    };
    const api = new Proxy({}, {
      get(_, prop) {
        if (prop === "then") return (resolve, reject) => Promise.resolve().then(exec).then(resolve, reject);
        return (...a) => {
          q.args.push([prop, ...a]);
          switch (prop) {
            case "select":
              if (q.op === "select") { q.count = !!a[1]?.count; q.head = !!a[1]?.head; } else q.returning = true;
              break;
            case "insert": case "update": q.op = prop; q.values = a[0]; break;
            case "delete": q.op = "delete"; q.count = !!a[0]?.count; break; // .delete({ count: "exact" })
            case "eq": case "neq": case "gt": case "gte": case "lt": case "lte": case "in": case "is":
              q.filters.push((r) => CMP[prop](norm(r[a[0]]), a[1])); break;
            case "not": {
              const val = a[1] === "in" ? String(a[2]).replace(/[()]/g, "").split(",").filter(Boolean) : a[2];
              q.filters.push((r) => !CMP[a[1]](norm(r[a[0]]), val)); break;
            }
            case "or": { const terms = orTerms(a[0]); q.filters.push((r) => terms.some((t) => t(r))); break; }
            case "contains": q.filters.push((r) => a[1].every((v) => (r[a[0]] ?? []).includes(v))); break;
            case "order": q.orders.push([a[0], a[1]?.ascending !== false]); break;
            case "limit": q.limit = a[0]; break;
            case "range": q.range = a; break;
            case "single": q.single = "single"; break;
            case "maybeSingle": q.single = "maybe"; break;
            default: throw new Error(`fakeSupabase: unsupported ${String(prop)}`);
          }
          return api;
        };
      },
    });
    return api;
  }

  async function rpc(name, params) {
    calls.push({ table: `rpc:${name}`, op: "rpc", args: [["rpc", params]] });
    if (name === "api_rate_hit") {
      const { p_actor, p_bucket, p_window_seconds, p_max, p_cost = 1 } = params;
      const start = Math.floor(now / 1000 / p_window_seconds) * p_window_seconds;
      const key = `${p_actor}|${p_bucket}|${start}`;
      const used = counters.get(key) ?? 0;
      const allowed = used + p_cost <= p_max;
      if (allowed) counters.set(key, used + p_cost);
      const after = allowed ? used + p_cost : used;
      return { data: [{ allowed, remaining: Math.max(p_max - after, 0), reset_at: new Date((start + p_window_seconds) * 1000).toISOString() }], error: null };
    }
    if (name === "upload_ticket_claim") {
      const t = rows("upload_tickets").find((r) => r.id === params.p_ticket_id
        && (r.status === "pending" || (r.status === "uploaded" && Date.parse(r.claimed_at) < now - 5 * 60_000)));
      if (t) Object.assign(t, { status: "uploaded", claimed_at: iso() });
      return { data: t ? [structuredClone(t)] : [], error: null };
    }
    if (name === "api_approve_rows") {
      // All-or-nothing, like the SQL function: check every row first, then write.
      const targets = params.p_rows.map((p) => [p, rows("scheduled_posts").find((r) => r.id === p.id && r.team_id === params.p_team_id
        && r.status === "pending_approval" && r.pending_since === p.pending_since)]);
      if (targets.some(([, r]) => !r)) return { data: false, error: null };
      for (const [p, r] of targets) {
        Object.assign(r, { status: "scheduled", approved_at: iso(), approved_by: params.p_approved_by, needs_choices: [], scheduled_for: p.scheduled_for });
        if (p.privacy_status != null) r.privacy_status = p.privacy_status;
        for (const col of ["youtube_settings", "tiktok_settings", "pinterest_settings"]) if (col in p) r[col] = structuredClone(p[col]);
      }
      return { data: true, error: null };
    }
    return { data: null, error: { message: `fakeSupabase: unknown rpc ${name}` } };
  }

  const bucketApi = (bucket) => ({
    async createSignedUploadUrl(p) {
      if (storage.objects.has(`${bucket}/${p}`)) return { data: null, error: { message: "The resource already exists", statusCode: "409" } };
      const token = `tok-${storage.signedUploads.push(`${bucket}/${p}`)}`;
      return { data: { signedUrl: `https://supabase.test/storage/v1/object/upload/sign/${bucket}/${p}?token=${token}`, token, path: p }, error: null };
    },
    async info(p) {
      const o = storage.objects.get(`${bucket}/${p}`);
      return o ? { data: { size: o.size ?? o.bytes.length, contentType: o.contentType ?? null, createdAt: o.createdAt ?? iso() }, error: null }
        : { data: null, error: { message: "Object not found", statusCode: "404" } };
    },
    async createSignedUrl(p, seconds) {
      return { data: { signedUrl: `https://supabase.test/signed/${bucket}/${p}?expires=${seconds}` }, error: null };
    },
    async remove(paths) {
      for (const p of paths) { storage.removed.push(`${bucket}/${p}`); storage.objects.delete(`${bucket}/${p}`); }
      return { data: [], error: null };
    },
  });

  async function fetch(url, init = {}) {
    const m = /^https:\/\/supabase\.test\/signed\/([^/]+)\/(.+?)\?/.exec(String(url));
    const o = m && storage.objects.get(`${m[1]}/${m[2]}`);
    if (!o) return new Response("not found", { status: 404 });
    const r = /bytes=(\d+)-(\d+)/.exec(new Headers(init.headers).get("range") ?? "");
    return r ? new Response(o.bytes.slice(Number(r[1]), Number(r[2]) + 1), { status: 206 }) : new Response(o.bytes, { status: 200 });
  }

  const client = {
    from, rpc,
    storage: { from: bucketApi },
    auth: {
      async getUser(token) {
        const user = sessions[token];
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "invalid JWT" } };
      },
      admin: {
        async getUserById(uid) {
          const user = users[uid] ?? null;
          return { data: { user }, error: user ? null : { message: "User not found" } };
        },
      },
    },
  };
  return { client, tables, calls, storage, fetch };
}
