// Which Pinterest board each selected account posts to on the upload page. A board belongs to one
// account, so the choice is kept per account. Client-safe and import-free, so it can be tested alone.

export type PinItem = { id: string; name: string };

/** A read list of boards or sections. Not there at all (undefined) while it is still being read. */
export type PinList =
  | { ok: true; items: PinItem[]; truncated: boolean }
  | { ok: false; error: string; code: string | null };

export type BoardChoice = {
  boardId: string;
  sectionId: string;
  /** Saved for several accounts at once, so it is only right for the ones that turn out to have it. */
  shared?: boolean;
};

/** By account id. The entry under ANY_ACCOUNT is used by accounts that have that board and no choice of their own. */
export type BoardChoices = Record<string, BoardChoice>;
export const ANY_ACCOUNT = "";

/** The board an account's post goes to. No boardId means it can't be posted yet. */
export type ResolvedBoard = { boardId: string; sectionId: string; savedBoardGone: boolean };

/** The accounts a Pin goes to: the picked ones, or the only connected one when none is picked. */
export function pinterestAccountIds(selected: string[] | undefined, connected: { id: string }[] | undefined): string[] {
  const ids = Array.from(new Set((selected ?? []).filter(Boolean)));
  if (ids.length > 0) return ids;
  return connected?.length === 1 ? [connected[0].id] : [];
}

/** Reads the answer of /api/pinterest/boards or /board-sections. */
export function readPinList(json: any, key: "boards" | "sections"): PinList {
  if (json?.ok === true && Array.isArray(json[key])) return { ok: true, items: json[key], truncated: json.truncated === true };
  const what = key === "boards" ? "boards" : "board sections";
  return { ok: false, error: json?.error || `Couldn't load your Pinterest ${what}. Please try again.`, code: json?.code ?? null };
}

const has = (list: PinList | undefined, id: string) => Boolean(list?.ok && list.items.some((b) => b.id === id));

/**
 * The account's own choice, else its first board. A saved board the account doesn't have is never
 * swapped for another one: the user has to choose.
 */
export function resolveBoard(choices: BoardChoices, accountId: string, boards: PinList | undefined): ResolvedBoard {
  const none = { boardId: "", sectionId: "", savedBoardGone: false };
  const own = choices[accountId];
  if (own?.boardId) {
    const chosen = { boardId: own.boardId, sectionId: own.sectionId, savedBoardGone: false };
    if (has(boards, own.boardId)) return chosen;
    // Not listed. Without the whole list that proves nothing, so a board saved for just this account stands.
    if (boards?.ok && !boards.truncated) return { ...none, savedBoardGone: true };
    if (!own.shared) return chosen;
    return { ...none, savedBoardGone: boards?.ok === true };
  }
  if (!boards?.ok) return none;
  const any = choices[ANY_ACCOUNT];
  if (any && has(boards, any.boardId)) return { boardId: any.boardId, sectionId: any.sectionId, savedBoardGone: false };
  return { ...none, boardId: boards.items[0]?.id ?? "" };
}

/** Why a Pin can't be scheduled yet, or null. `nameOf` gives an account's name when there are several. */
export function boardProblem(
  accountIds: string[],
  choices: BoardChoices,
  boards: Record<string, PinList>,
  nameOf: (accountId: string) => string | null
): string | null {
  for (const id of accountIds) {
    const list = boards[id];
    const board = resolveBoard(choices, id, list);
    if (board.boardId) continue;
    const name = nameOf(id);
    const who = name ? `Pinterest (${name})` : "Pinterest";
    if (!list) return `${who}: still loading your boards.`;
    if (!list.ok) return name ? `${who}: ${list.error}` : list.error;
    return board.savedBoardGone ? `${who}: choose a board.` : `${who}: this account has no boards. Create one on Pinterest first.`;
  }
  return null;
}

/** The board to save on the post. A draft keeps the saved board even when it can't be posted to yet. */
export function boardToSave(choices: BoardChoices, accountId: string, boards: PinList | undefined, asDraft: boolean): ResolvedBoard {
  const board = resolveBoard(choices, accountId, boards);
  const own = choices[accountId];
  if (board.boardId || !asDraft || !own) return board;
  return { boardId: own.boardId, sectionId: own.sectionId, savedBoardGone: board.savedBoardGone };
}

/** The section to save on the post. Posting needs one the board really has; a draft keeps what can't be checked. */
export function sectionToSave(board: ResolvedBoard, sections: PinList | undefined, asDraft: boolean): string | undefined {
  if (!board.sectionId) return undefined;
  if (sections?.ok) return has(sections, board.sectionId) ? board.sectionId : undefined;
  return asDraft ? board.sectionId : undefined;
}

/** The choices saved in a draft, which has one row per account. */
export function choicesFromDraft(
  rows: Array<{ platform_account_id?: string | null; pinterest_settings?: any }>
): BoardChoices {
  const saved = rows.flatMap((row) => {
    const s = row.pinterest_settings;
    if (typeof s?.board_id !== "string" || !s.board_id) return [];
    const sectionId = typeof s.board_section_id === "string" ? s.board_section_id : "";
    return [{ accountId: row.platform_account_id || ANY_ACCOUNT, boardId: s.board_id as string, sectionId }];
  });
  const choices: BoardChoices = {};
  for (const { accountId, boardId, sectionId } of saved) {
    // Older drafts put one account's board on every row.
    const shared = saved.some((other) => other.accountId !== accountId && other.boardId === boardId);
    choices[accountId] = shared ? { boardId, sectionId, shared } : { boardId, sectionId };
  }
  return choices;
}

/** Applies a template's one board to the accounts that have it. The others keep the board they had. */
export function applyTemplateBoard(
  choices: BoardChoices,
  accountIds: string[],
  boards: Record<string, PinList>,
  boardId: string,
  sectionId: string
): BoardChoices {
  if (!boardId) return choices;
  const next: BoardChoices = { ...choices, [ANY_ACCOUNT]: { boardId, sectionId } };
  for (const id of accountIds) if (has(boards[id], boardId)) next[id] = { boardId, sectionId };
  return next;
}

/** For the next post: the same boards, without their sections. */
export function withoutSections(choices: BoardChoices): BoardChoices {
  return Object.fromEntries(Object.entries(choices).map(([id, c]) => [id, { ...c, sectionId: "" }]));
}
