// A paused workspace keeps its membership. Do not fall back to another workspace.
export async function teamMe(init: RequestInit) {
  return leaveWhenPaused(await fetch("/api/team/me", init));
}

/** Opens the page that explains a paused workspace when any workspace route answers with it. */
export async function leaveWhenPaused(res: Response) {
  if (res.status === 403) {
    const body = await res.clone().json().catch(()=>null);
    if (body?.code === "team_paused") window.location.replace("/dashboard/paused");
  }
  return res;
}
