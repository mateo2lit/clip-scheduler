// The image runs the same reviewed steps as the hosted workers. Each invocation
// has an isolated filesystem and runs one job. Child processes receive only
// credentials declared by their individual step.
const {readFileSync,writeFileSync} = require("node:fs");
const {spawnSync} = require("node:child_process");
const yaml = require("js-yaml");
const {join} = require("node:path");

function steps(workflow, job) {
  const def = yaml.load(readFileSync(join(".github/workflows",workflow+".yml"),"utf8"));
  return def.jobs[job].steps.filter(s=>s.run && ![
    "Install dependencies","Install minimal deps","Install fonts","Install static ffmpeg (cache miss only)",
    "Put ffmpeg on PATH","Mask the team and user in the logs"
  ].includes(s.name));
}

function readOutputs(content) {
  const result = {}, lines=content.split(/\r?\n/);
  for(let i=0;i<lines.length;i++) {
    const m=lines[i].match(/^([A-Z_a-z0-9]+)(=|<<)(.*)$/);
    if(!m) continue;
    if(m[2]==="=") result[m[1]]=m[3];
    else {
      const end=lines.indexOf(m[3],i+1);
      if(end<0) throw Error("Invalid step result");
      result[m[1]]=lines.slice(i+1,end).join("\n");i=end;
    }
  }
  return result;
}

function command(step) {
  return step.run.split("\n").filter(line=>!line.trim().startsWith("pip install ")).join("\n");
}

class StepFailure extends Error {}

function run(workflow,job,vars) {
  let failure=false;
  for(const step of steps(workflow,job)){
    if(step.if==="failure() || cancelled()" && !failure) continue;
    if(failure && !["always()","failure() || cancelled()"].includes(step.if)) continue;
    if(step.if?.includes("portrait_auto") && vars.mode!=="portrait_auto") continue;
    const env={...vars};
    for(const [key,expr] of Object.entries(step.env||{})){
      if(key==="CLIP_SPEECH") env[key]=process.env.CLIP_SPEECH || "";
      const secret=expr.match(/secrets\.([A-Z_]+)/);
      if(secret) env[key]=process.env[secret[1]] || "";
      if(expr.includes("job.status")) env[key]=failure?"failure":"success";
    }
    writeFileSync(env.GITHUB_ENV,"");
    writeFileSync(env.GITHUB_OUTPUT,"");
    const proc=spawnSync("/bin/bash",["-eo","pipefail","-c",command(step)],{
      env,stdio:"ignore",timeout:(step["timeout-minutes"] || 90)*60*1000,killSignal:"SIGKILL"
    });
    if(proc.status!==0 && !step["continue-on-error"]) {
      console.error("Step failed:",step.name);
      failure=true;
    }
    for(const name of ["GITHUB_ENV","GITHUB_OUTPUT"]){
      Object.assign(vars,readOutputs(readFileSync(env[name],"utf8")));
    }
  }
  if(failure) throw new StepFailure("Job failed");
}

async function main(kind,id){
  if(!["generate","large","burn"].includes(kind)|| !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw Error("Invalid job");
  const env={HOME:process.env.HOME,PATH:process.env.PATH,LANG:"C.UTF-8",GITHUB_ENV:"/tmp/step-env",
    GITHUB_OUTPUT:"/tmp/step-out",GITHUB_WORKSPACE:process.cwd(),JOB_ID:id};
  async function row(query){
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    const r=await fetch(process.env.SUPABASE_URL+"/rest/v1/"+query,{headers:{apikey:key,Authorization:"Bearer "+key}});
    if(!r.ok) throw Error("Job unavailable");
    return (await r.json())[0];
  }
  if(kind==="burn"){
    const upload=await row("uploads?render_job_id=eq."+id+"&render_status=eq.rendering&select=*");
    if(!upload) return;
    Object.assign(env,{BURN_JOB_ID:id,UPLOAD_ID:upload.id,TEAM_ID:upload.team_id,USER_ID:upload.user_id,OUTPUT_PATH:upload.file_path});
    if(!upload.file_path.startsWith(upload.team_id+"/ai_burned_") || !/^[a-f0-9-]{36}\/ai_burned_[a-f0-9-]{36}\.mp4$/i.test(upload.file_path)) throw Error("Unknown destination");
    run("ai-clip-burn","burn",env);
    return;
  }
  const project=await row("ai_clip_jobs?id=eq."+id+"&select=*");
  if(!project || ["failed","done"].includes(project.status)) return;
  if ((project.processing_path==="large") !== (kind==="large")) throw Error("Wrong project type");
  if(kind==="generate"){
    if(project.status!=="uploading") return;
    run("ai-clips","generate",env);
    return;
  }
  if(project.status!=="transcribing") return;
  env.CHUNKS_TOTAL=String(project.audio_chunks_total);
  await runLarge(id, env, row, run);
}

async function runLarge(id, env, row, execute) {
  try {
    execute("ai-clips-transcribe-chunk","build-matrix",env);
    for(const batch of JSON.parse(env.batches)){
      if(!(await row("ai_clip_jobs?id=eq."+id+"&status=eq.transcribing&select=id"))) return;
      try {
        execute("ai-clips-transcribe-chunk","transcribe",{...env,AUDIO_LANGUAGE:env.language||"en",
          BATCH_FIRST:String(batch.first),BATCH_LAST:String(batch.last)});
      } catch (error) {
        // Like the hosted matrix, keep the results saved by always() and let
        // merge decide if coverage is sufficient after *all* batches finish.
        if (!(error instanceof StepFailure)) throw error;
      }
    }
  } finally {
    const latest=await row("ai_clip_jobs?id=eq."+id+"&select=status");
    if (latest?.status==="transcribing") execute("ai-clips-merge","merge",env);
  }
}

module.exports={steps,readOutputs,command,runLarge,StepFailure};
if(require.main===module) main(...process.argv.slice(2)).catch(()=>{console.error("Video processing stopped");process.exitCode=1;});
