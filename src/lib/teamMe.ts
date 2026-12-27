// A paused workspace keeps its membership. Do not fall back to another workspace.
export async function teamMe(init: RequestInit) {
  const res = await fetch("/api/team/me", init);
  if (res.status === 403) {
    const body = await res.clone().json().catch(()=>null);
    if (body?.code === "team_paused") window.location.replace("/dashboard/paused");
  }
  return res;
}
