// Who is making a request: an API key (or, in Phase 2, an OAuth client) on /api/v1, or a
// signed-in website user on a session route. Types only for now; the resolver comes later.

export type ActorMode = "read" | "prepare" | "auto";

/** REST routes set channel "rest"; Phase 1b sets "mcp"; website actors leave it unset. */
export type RequestMeta = { ip: string | null; userAgent: string | null; requestId: string; channel?: "rest" | "mcp" };

export type Actor = RequestMeta & {
  kind: "api_key" | "oauth";
  userId: string;
  teamId: string;
  role: "owner" | "admin" | "member";
  keyId?: string; // api_key actors
  clientId?: string; // oauth actors (Phase 2)
  keyName: string | null;
  keyExpiresAt: string | null;
  mode: ActorMode;
  allowedAccountIds: string[] | null; // null = every account this user connected in this team
  plan: "creator" | "team";
};

export type WebActor = RequestMeta & { kind: "web"; userId: string; teamId: string; role: "owner" | "admin" | "member" };
