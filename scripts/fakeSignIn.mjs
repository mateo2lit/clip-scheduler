// In-memory versions of the SQL functions and tables of supabase/migrations/20261228000001_ai_app_sign_in.sql,
// for fakeSupabase (not a test itself). scripts/test-ai-app-sign-in-sql.mjs runs the same list of cases on
// these and, when PGLITE points at @electric-sql/pglite, on the real SQL in a real Postgres, so the two
// cannot drift apart unnoticed.
const SECOND = 1000, HOUR = 3600 * SECOND, DAY = 24 * HOUR;
const past = (iso, now) => !(Date.parse(iso) > now);

export const SIGN_IN_COLUMNS = {
  oauth_clients: ["client_id", "kind", "name", "redirect_uris", "fetched_at", "cache_until", "blocked_at", "created_at", "last_used_at"],
  oauth_requests: ["request_hash", "browser_hash", "client_id", "redirect_uri", "state", "code_challenge", "scope", "resource", "expires_at", "decided_at", "created_at"],
  oauth_connections: ["id", "team_id", "user_id", "client_id", "client_name", "redirect_host", "mode", "allowed_account_ids", "allow_chat_approval",
    "consent_version", "consented_at", "scope", "resource", "activated_at", "last_used_at", "expires_at", "revoked_at", "revoked_reason", "created_at"],
  oauth_codes: ["code_hash", "connection_id", "client_id", "redirect_uri", "code_challenge", "resource", "expires_at", "used_at", "created_at"],
  oauth_tokens: ["token_hash", "kind", "connection_id", "parent_hash", "expires_at", "used_at", "rotated_at", "repeated_at", "next_hash", "next_salt", "created_at"],
  oauth_chat_tickets: ["ticket_hash", "user_id", "team_id", "connection_id", "upload_id", "group_id", "content_version", "expires_at", "used_at", "created_at"],
};
export const SIGN_IN_UNIQUE = {
  oauth_clients: [["client_id"]], oauth_requests: [["request_hash"]], oauth_codes: [["code_hash"]], oauth_tokens: [["token_hash"]], oauth_chat_tickets: [["ticket_hash"]],
};

const token = (ctx, kind, hash, connection, ms, parent = null) => ({
  token_hash: hash, kind, connection_id: connection.id, parent_hash: parent,
  expires_at: new Date(Math.min(ctx.now() + ms, Date.parse(connection.expires_at))).toISOString(),
  used_at: null, rotated_at: null, repeated_at: null, next_hash: null, next_salt: null, created_at: ctx.iso(),
});
const connectionOf = (ctx, id) => ctx.rows("oauth_connections").find((c) => c.id === id);

export const SIGN_IN_RPCS = {
  oauth_approve: {
    required: ["p_request_hash", "p_browser_hash", "p_user_id", "p_team_id", "p_client_name", "p_redirect_host", "p_mode", "p_account_ids",
      "p_consent_version", "p_code_hash", "p_code_seconds", "p_connection_days", "p_max_connections"],
    optional: [],
    run(ctx, p) {
      const live = ctx.rows("oauth_connections").filter((c) => c.user_id === p.p_user_id && c.team_id === p.p_team_id && c.activated_at && !c.revoked_at && !past(c.expires_at, ctx.now()));
      if (live.length >= p.p_max_connections) return [{ result: "limit", connection_id: null }];
      const q = ctx.rows("oauth_requests").find((r) => r.request_hash === p.p_request_hash && r.browser_hash === p.p_browser_hash && !r.decided_at && !past(r.expires_at, ctx.now()));
      if (!q) return [{ result: "gone", connection_id: null }];
      q.decided_at = ctx.iso();
      const id = ctx.nextId();
      ctx.rows("oauth_connections").push({
        id, team_id: p.p_team_id, user_id: p.p_user_id, client_id: q.client_id, client_name: p.p_client_name, redirect_host: p.p_redirect_host, mode: p.p_mode,
        allowed_account_ids: p.p_account_ids, allow_chat_approval: false, consent_version: p.p_consent_version, consented_at: ctx.iso(), scope: q.scope, resource: q.resource,
        activated_at: null, last_used_at: null, expires_at: new Date(ctx.now() + p.p_connection_days * DAY).toISOString(), revoked_at: null, revoked_reason: null, created_at: ctx.iso(),
      });
      ctx.rows("oauth_codes").push({ code_hash: p.p_code_hash, connection_id: id, client_id: q.client_id, redirect_uri: q.redirect_uri, code_challenge: q.code_challenge,
        resource: q.resource, expires_at: new Date(ctx.now() + p.p_code_seconds * SECOND).toISOString(), used_at: null, created_at: ctx.iso() });
      return [{ result: "ok", connection_id: id }];
    },
  },
  oauth_redeem_code: {
    required: ["p_code_hash", "p_client_id", "p_redirect_uri", "p_challenge", "p_resource", "p_access_hash", "p_refresh_hash", "p_access_seconds", "p_refresh_days", "p_max_per_client"],
    optional: [],
    run(ctx, p) {
      const invalid = [{ result: "invalid", connection_id: null, scope: null }];
      const k = ctx.rows("oauth_codes").find((r) => r.code_hash === p.p_code_hash);
      if (!k || k.client_id !== p.p_client_id || k.code_challenge !== p.p_challenge || k.resource !== p.p_resource || (p.p_redirect_uri !== null && k.redirect_uri !== p.p_redirect_uri)) return invalid;
      const c = connectionOf(ctx, k.connection_id);
      if (k.used_at) {
        const result = c.revoked_at ? "invalid" : "replayed";
        if (!c.revoked_at) Object.assign(c, { revoked_at: ctx.iso(), revoked_reason: "code_reuse" });
        return [{ result, connection_id: k.connection_id, scope: null }];
      }
      if (past(k.expires_at, ctx.now()) || c.revoked_at) return invalid;
      k.used_at = ctx.iso();
      c.activated_at = ctx.iso();
      ctx.rows("oauth_tokens").push(token(ctx, "access", p.p_access_hash, c, p.p_access_seconds * SECOND), token(ctx, "refresh", p.p_refresh_hash, c, p.p_refresh_days * DAY));
      ctx.rows("oauth_connections")
        .filter((o) => o.user_id === c.user_id && o.team_id === c.team_id && o.client_id === c.client_id && o.id !== c.id && o.activated_at && !o.revoked_at)
        .sort((a, b) => Date.parse(b.last_used_at ?? b.created_at) - Date.parse(a.last_used_at ?? a.created_at) || (a.id < b.id ? -1 : 1))
        .slice(Math.max(p.p_max_per_client - 1, 0))
        .forEach((o) => Object.assign(o, { revoked_at: ctx.iso(), revoked_reason: "replaced" }));
      return [{ result: "ok", connection_id: c.id, scope: c.scope }];
    },
  },
  oauth_refresh: {
    required: ["p_old_hash", "p_client_id", "p_new_hash", "p_salt", "p_access_hash", "p_access_seconds", "p_refresh_days", "p_grace_seconds", "p_lost_hours"],
    optional: [],
    run(ctx, p) {
      const invalid = [{ result: "invalid", connection_id: null, scope: null, salt: null }];
      const tokens = ctx.rows("oauth_tokens");
      const t = tokens.find((r) => r.token_hash === p.p_old_hash && r.kind === "refresh");
      if (!t) return invalid;
      const c = connectionOf(ctx, t.connection_id);
      if (c.client_id !== p.p_client_id || c.revoked_at || past(c.expires_at, ctx.now()) || past(t.expires_at, ctx.now())) return invalid;
      const access = () => token(ctx, "access", p.p_access_hash, c, p.p_access_seconds * SECOND, p.p_old_hash);
      if (!t.rotated_at) {
        Object.assign(t, { rotated_at: ctx.iso(), next_hash: p.p_new_hash, next_salt: p.p_salt });
        tokens.push(token(ctx, "refresh", p.p_new_hash, c, p.p_refresh_days * DAY, p.p_old_hash), access());
        return [{ result: "ok", connection_id: c.id, scope: c.scope, salt: p.p_salt }];
      }
      const age = ctx.now() - Date.parse(t.rotated_at);
      const recent = ctx.now() - Date.parse(t.repeated_at ?? t.rotated_at) < p.p_grace_seconds * SECOND;
      const used = tokens.some((r) => r.parent_hash === p.p_old_hash && (r.used_at || r.rotated_at));
      if (recent || (age < p.p_lost_hours * HOUR && !used)) {
        if (!recent) {
          for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i].parent_hash === p.p_old_hash && tokens[i].kind === "access") tokens.splice(i, 1);
          t.repeated_at ??= ctx.iso();
        }
        tokens.push(access());
        return [{ result: "repeat", connection_id: c.id, scope: c.scope, salt: t.next_salt }];
      }
      Object.assign(c, { revoked_at: ctx.iso(), revoked_reason: "token_reuse" });
      return [{ result: "reused", connection_id: c.id, scope: null, salt: null }];
    },
  },
  oauth_access: {
    required: ["p_access_hash"],
    optional: [],
    run(ctx, p) {
      const t = ctx.rows("oauth_tokens").find((r) => r.token_hash === p.p_access_hash && r.kind === "access");
      if (!t) return [];
      t.used_at ??= ctx.iso();
      const c = connectionOf(ctx, t.connection_id);
      if (!past(t.expires_at, ctx.now()) && !c.revoked_at && (!c.last_used_at || Date.parse(c.last_used_at) < ctx.now() - 60 * SECOND)) c.last_used_at = ctx.iso();
      return [{
        connection_id: c.id, team_id: c.team_id, user_id: c.user_id, client_id: c.client_id, client_name: c.client_name, mode: c.mode, allowed_account_ids: c.allowed_account_ids,
        resource: c.resource, token_expires_at: t.expires_at, connection_expires_at: c.expires_at, revoked_at: c.revoked_at,
        client_blocked: ctx.rows("oauth_clients").some((k) => k.client_id === c.client_id && k.blocked_at),
      }];
    },
  },
  oauth_chat_ticket_claim: {
    required: ["p_ticket_hash", "p_user_id", "p_team_id", "p_connection_id", "p_upload_id", "p_group_id", "p_content_version"],
    optional: [],
    run(ctx, p) {
      const c = connectionOf(ctx, p.p_connection_id);
      if (!c || c.user_id !== p.p_user_id || c.team_id !== p.p_team_id || !c.allow_chat_approval || c.mode === "read" || c.revoked_at || past(c.expires_at, ctx.now())) return false;
      const t = ctx.rows("oauth_chat_tickets").find((r) => r.ticket_hash === p.p_ticket_hash);
      if (!t || t.user_id !== p.p_user_id || t.team_id !== p.p_team_id || t.connection_id !== p.p_connection_id || (t.upload_id ?? null) !== p.p_upload_id
        || (t.group_id ?? null) !== p.p_group_id || t.content_version !== p.p_content_version || t.used_at || past(t.expires_at, ctx.now())) return false;
      t.used_at = ctx.iso();
      return true;
    },
  },
};
