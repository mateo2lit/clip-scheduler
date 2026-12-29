type Session = { user:{ id:string }; access_token:string } | null;

export async function readClipSession(read:()=>Promise<Session>, timeout=15_000) {
  let timer:ReturnType<typeof setTimeout> | undefined;
  const expired=new Promise<never>((_,reject)=>{
    timer=setTimeout(()=>reject(new Error("Couldn’t check your sign-in. Please retry.")),timeout);
  });
  try { return await Promise.race([read(),expired]); }
  finally { clearTimeout(timer); }
}

// A long render can outlive a token. Refresh only within the account that
// opened the project, even if another tab signs in while a read is pending.
export function clipSession(owner:string, read:()=>Promise<Session>, changed:()=>void) {
  let active=true;
  function accept(session:Session) {
    if(!active) return false;
    if(session?.user.id===owner && session.access_token) return true;
    active=false;
    changed();
    return false;
  }
  return {
    accept,
    close(){active=false;},
    async freshToken(){
      if(active){
        const session=await readClipSession(read);
        if(accept(session)) return session!.access_token;
      }
      throw new Error("Your sign-in changed. Reopen AI Clips to continue.");
    },
  };
}
