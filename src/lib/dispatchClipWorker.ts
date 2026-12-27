// Empty keeps existing jobs on their original workflows. The configured destination
// accepts only job identifiers and reads settings on the worker.
export async function dispatchClipWorker(kind:"generate"|"large"|"burn", id:string) {
  const target = process.env.AI_CLIPS_RUNNER;
  if (!target || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error("Invalid worker configuration");
  let res:Response;
  if(target==="github-container") {
    const repo = process.env.GITHUB_REPO || "mateo2lit/clip-scheduler";
    res = await fetch("https://api.github.com/repos/"+repo+"/actions/workflows/ai-clips-container.yml/dispatches",{
      method:"POST", headers:{Authorization:"Bearer "+process.env.GITHUB_PAT,"Content-Type":"application/json"},
      body:JSON.stringify({ref:"main",inputs:{kind,job_id:id}}),
    });
  } else if(/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/jobs\/[a-z0-9-]+$/.test(target)){
    const {GoogleAuth} = await import("google-auth-library");
    const auth = new GoogleAuth({scopes:["https://www.googleapis.com/auth/cloud-platform"],
      credentials:process.env.CLIP_RUN_CREDENTIALS ? JSON.parse(process.env.CLIP_RUN_CREDENTIALS) : undefined});
    const token = await auth.getAccessToken();
    res = await fetch("https://run.googleapis.com/v2/"+target+":run",{
      method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify({overrides:{containerOverrides:[{args:[kind,id]}]}}),
    });
  } else throw new Error("Unknown video worker");
  if (!res.ok) throw new Error("Could not start video processing");
}
