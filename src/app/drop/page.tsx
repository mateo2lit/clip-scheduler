"use client";

// No-login drop page: /drop#<token>. The token is the only credential; it is sent nowhere except
// the `Authorization: Drop` header of the two drop endpoints. No video preview is rendered.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { CheckCircle, UploadSimple, WarningCircle } from "@phosphor-icons/react/dist/ssr";
import {
  DROP_ACCEPT,
  INCOMPLETE_LINK,
  NETWORK_PROBLEM,
  ONE_FILE_ONLY,
  UPLOAD_TIMEOUT_MS,
  checkDropFile,
  dropProblem,
  dropReducer,
  receivedAfterComplete,
  takeDropToken,
  uploadHeaders,
  uploadProblem,
  warnBeforeLeaving,
  type DropProblem,
  type DropSessionView,
} from "@/lib/dropFile";

type DropAnswer = { ok: true; data: unknown } | { ok: false; problem: DropProblem };

async function callDrop(path: "/api/drop/session" | "/api/drop/complete", token: string): Promise<DropAnswer> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { Authorization: `Drop ${token}` },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch {
    return { ok: false, problem: NETWORK_PROBLEM };
  }
  const body: unknown = await res.json().catch(() => null);
  if (res.ok && body && typeof body === "object" && (body as { ok?: unknown }).ok === true) {
    return { ok: true, data: (body as { data: unknown }).data };
  }
  return { ok: false, problem: dropProblem(res.status, body) };
}

type PutOutcome = "ok" | "network" | "timeout" | number;

/** PUTs the file to the signed URL; XHR because fetch reports no upload progress. */
function putFile(url: string, headers: Record<string, string>, file: File, onProgress: (loaded: number, total: number) => void): Promise<PutOutcome> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300 ? "ok" : xhr.status || "network");
    xhr.onerror = () => resolve("network");
    xhr.onabort = () => resolve("network");
    xhr.ontimeout = () => resolve("timeout");
    xhr.send(file);
  });
}

function formatMb(bytes: number): string {
  return `${Math.round(bytes / 1048576)} MB`;
}

function formatTime(iso: string): string | null {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
}

const primaryButton =
  "rounded-full bg-white px-6 py-3 text-sm font-semibold text-black transition-colors hover:bg-white/90 disabled:opacity-60";

export default function DropPage() {
  const [state, dispatch] = useReducer(dropReducer, { phase: "loading" });
  const [dragging, setDragging] = useState(false);
  // undefined = not read yet; the ref keeps it across React's double effect run in development.
  const token = useRef<string | null | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // Set once /api/drop/complete has been called: a later "link already used" then means received.
  const completeAttempted = useRef(false);

  const fail = useCallback((problem: DropProblem) => {
    dispatch(receivedAfterComplete(problem, completeAttempted.current) ? { type: "done" } : { type: "failed", problem });
  }, []);

  const openSession = useCallback(async () => {
    const t = token.current;
    if (!t) {
      fail(INCOMPLETE_LINK);
      return;
    }
    const answer = await callDrop("/api/drop/session", t);
    if (answer.ok) dispatch({ type: "session", session: answer.data as DropSessionView });
    else fail(answer.problem);
  }, [fail]);

  const finish = useCallback(async () => {
    dispatch({ type: "checking" });
    completeAttempted.current = true;
    const answer = await callDrop("/api/drop/complete", token.current ?? "");
    if (answer.ok) dispatch({ type: "done" });
    else fail(answer.problem);
  }, [fail]);

  useEffect(() => {
    if (token.current !== undefined) return;
    token.current = takeDropToken(window);
    void openSession();
  }, [openSession]);

  const uploading = state.phase === "uploading";
  useEffect(() => {
    if (!uploading) return;
    const timer = window.setInterval(() => dispatch({ type: "tick", now: Date.now() }), 5_000);
    return () => window.clearInterval(timer);
  }, [uploading]);

  const warn = warnBeforeLeaving(state);
  useEffect(() => {
    if (!warn) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [warn]);

  async function sendFiles(files: FileList | null) {
    if (state.phase !== "ready" || !files || files.length === 0) return;
    if (files.length > 1) {
      dispatch({ type: "file_refused", message: ONE_FILE_ONLY });
      return;
    }
    const file = files[0];
    const upload = state.session.upload;
    const refused = checkDropFile(file, state.session);
    if (refused) {
      dispatch({ type: "file_refused", message: refused });
      return;
    }
    if (!upload) return; // "ready" always has an upload URL
    dispatch({ type: "upload_started", fileName: file.name, at: Date.now() });
    const outcome = await putFile(upload.url, uploadHeaders(upload.headers, file), file, (loaded, total) =>
      dispatch({ type: "progress", loaded, total, at: Date.now() }),
    );
    if (outcome !== "ok") {
      dispatch({ type: "failed", problem: uploadProblem(outcome) });
      return;
    }
    await finish();
  }

  function retry() {
    dispatch({ type: "retry" });
    void openSession();
  }

  let body: React.ReactNode;
  switch (state.phase) {
    case "loading":
      body = <p className="text-center text-sm text-white/50">Opening your upload link…</p>;
      break;
    case "ready": {
      const { session } = state;
      const until = formatTime(session.expires_at);
      body = (
        <>
          <h1 className="text-2xl font-bold tracking-tight">Upload a video</h1>
          <p className="mt-2 text-sm text-white/50">
            {session.team_name ? <span className="text-white/80">{session.team_name}</span> : "A Clip Dash workspace"} is waiting
            for <span className="break-all text-white/80">{session.filename}</span>.
          </p>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void sendFiles(e.dataTransfer.files);
            }}
            className={`mt-6 flex flex-col items-center rounded-2xl border border-dashed px-6 py-10 text-center transition-colors ${
              dragging ? "border-white/40 bg-white/[0.06]" : "border-white/15 bg-white/[0.02]"
            }`}
          >
            <UploadSimple className="h-8 w-8 text-white/50" weight="duotone" />
            <p className="mt-3 text-sm text-white/60">Drag your video here, or</p>
            <button type="button" onClick={() => input.current?.click()} className={`mt-3 ${primaryButton}`}>
              Choose a video
            </button>
            <input
              ref={input}
              type="file"
              accept={DROP_ACCEPT}
              className="hidden"
              onChange={(e) => {
                const files = e.target.files;
                void sendFiles(files).finally(() => {
                  e.target.value = "";
                });
              }}
            />
            <p className="mt-4 text-xs text-white/35">
              MP4, MOV, M4V or WebM · up to {formatMb(session.max_bytes)}
            </p>
          </div>
          {state.fileError && (
            <p role="alert" className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-200">
              {state.fileError}
            </p>
          )}
          {until && <p className="mt-4 text-xs text-white/35">This link works until {until}.</p>}
        </>
      );
      break;
    }
    case "already_uploaded":
      body = (
        <>
          <h1 className="text-2xl font-bold tracking-tight">A video is already uploaded to this link.</h1>
          <p className="mt-2 text-sm text-white/50">Press Finish so Clip Dash can check it and hand it to your assistant.</p>
          <button type="button" onClick={() => void finish()} className={`mt-6 ${primaryButton}`}>
            Finish
          </button>
        </>
      );
      break;
    case "uploading":
      body = (
        <>
          <h1 className="text-2xl font-bold tracking-tight">Uploading…</h1>
          <p className="mt-2 break-all text-sm text-white/50">{state.fileName}</p>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={state.percent}
            className="mt-6 h-2 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div className="h-full rounded-full bg-white transition-[width]" style={{ width: `${state.percent}%` }} />
          </div>
          <p className="mt-3 text-sm text-white/60">{state.percent}%</p>
          <p className="mt-4 text-xs text-white/35">
            {state.stalled
              ? "Still trying… the connection seems slow. Keep this tab open; the upload continues when it recovers."
              : "Keep this tab open until the upload finishes."}
          </p>
        </>
      );
      break;
    case "checking":
      body = (
        <>
          <h1 className="text-2xl font-bold tracking-tight">Checking your video…</h1>
          <p className="mt-2 text-sm text-white/50">This takes a few seconds.</p>
        </>
      );
      break;
    case "done":
      body = (
        <div className="text-center">
          <CheckCircle className="mx-auto h-10 w-10 text-emerald-400" weight="duotone" />
          <h1 className="mt-4 text-2xl font-bold tracking-tight">Uploaded</h1>
          <p className="mt-2 text-sm text-white/60">You can close this tab and go back to your assistant; it can now see the video.</p>
        </div>
      );
      break;
    case "error":
      body = (
        <div className="text-center">
          <WarningCircle className="mx-auto h-10 w-10 text-red-400" weight="duotone" />
          <p className="mt-4 text-sm text-white/80">{state.message}</p>
          {state.canRetry && (
            <button type="button" onClick={retry} className={`mt-6 ${primaryButton}`}>
              Try again
            </button>
          )}
        </div>
      );
      break;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#050505] px-6 py-16 text-white">
      <div className="w-full max-w-lg">
        <p className="mb-6 text-center text-sm font-semibold tracking-tight text-white/60">Clip Dash</p>
        <div aria-live="polite" className="rounded-3xl border border-white/10 bg-white/[0.03] p-8">
          {body}
        </div>
        <p className="mt-6 text-center text-xs text-white/30">This page only sends the one video this link was made for. No account needed.</p>
      </div>
    </main>
  );
}
