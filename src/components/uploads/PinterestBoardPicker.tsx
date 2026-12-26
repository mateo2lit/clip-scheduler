import type { PinList, ResolvedBoard } from "@/lib/pinterestBoardChoice";

const SELECT = "w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white outline-none focus:border-blue-300/40";

function LoadError({ list, onRetry }: { list: Extract<PinList, { ok: false }>; onRetry: () => void }) {
  return (
    <p role="status" className="text-xs text-amber-300">
      {list.error}{" "}
      {/* A new tab, so the post being written stays open. */}
      {list.code === "reconnect" && (
        <a href="/settings?tab=connected" target="_blank" rel="noopener" className="underline hover:text-amber-200">Open Settings</a>
      )}{" "}
      <button type="button" onClick={onRetry} className="underline hover:text-amber-200">Try again</button>
    </p>
  );
}

/** The board and optional section one Pinterest account posts to. */
export function PinterestBoardPicker({
  accountName,
  boards,
  sections,
  board,
  onBoard,
  onSection,
  onRetryBoards,
  onRetrySections,
}: {
  /** Shown when several Pinterest accounts are connected. */
  accountName: string | null;
  boards: PinList | undefined;
  sections: PinList | undefined;
  board: ResolvedBoard;
  onBoard: (boardId: string) => void;
  onSection: (sectionId: string) => void;
  onRetryBoards: () => void;
  onRetrySections: () => void;
}) {
  const suffix = accountName ? ` for ${accountName}` : "";
  if (!boards) return <p role="status" className="text-xs text-white/50">Loading boards{suffix}…</p>;
  if (boards.ok && boards.items.length === 0 && !board.boardId) {
    return (
      <p className="text-xs text-white/50">
        No boards found{suffix}. Make sure your Pinterest account has at least one board.
      </p>
    );
  }
  const items = boards.ok ? boards.items : [];
  return (
    <div>
      <label className="text-xs text-white/50 mb-1.5 block">Board{suffix}</label>
      {!boards.ok && <LoadError list={boards} onRetry={onRetryBoards} />}
      {!boards.ok && board.boardId && (
        <p className="mt-1 text-xs text-white/50">
          The board saved with this post will be used{board.sectionId && !sections?.ok ? ", without its section" : ""}.
        </p>
      )}
      {boards.ok && (
        <select aria-label={`Board${suffix}`} value={board.boardId} onChange={(e) => onBoard(e.target.value)} className={SELECT}>
          {!board.boardId && <option value="" disabled className="bg-neutral-900">Choose a board</option>}
          {board.boardId && !items.some((b) => b.id === board.boardId) && (
            <option value={board.boardId} className="bg-neutral-900">Saved board</option>
          )}
          {items.map((b) => (
            <option key={b.id} value={b.id} className="bg-neutral-900">{b.name}</option>
          ))}
        </select>
      )}
      {board.savedBoardGone && (
        <p className="mt-1 text-xs text-amber-300">The board saved with this post isn&apos;t on this account. Choose another one.</p>
      )}
      {boards.ok && boards.truncated && <p className="mt-1 text-xs text-white/50">Only the first {items.length} boards are listed.</p>}
      {boards.ok && board.boardId && sections && !sections.ok && (
        <div className="mt-3"><LoadError list={sections} onRetry={onRetrySections} /></div>
      )}
      {board.boardId && sections?.ok && sections.items.length > 0 && (
        <div className="mt-3">
          <label className="block text-xs text-white/50 mb-1.5">Board section{suffix}</label>
          <select
            aria-label={`Board section${suffix}`}
            value={sections.items.some((s) => s.id === board.sectionId) ? board.sectionId : ""}
            onChange={(e) => onSection(e.target.value)}
            className={SELECT}
          >
            <option value="" className="bg-neutral-900">No section</option>
            {sections.items.map((s) => (
              <option key={s.id} value={s.id} className="bg-neutral-900">{s.name}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
