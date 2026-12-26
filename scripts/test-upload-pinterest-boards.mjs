// Run: node --test scripts/test-upload-pinterest-boards.mjs
// Upload page: every Pinterest account posts to one of its own boards, and saved drafts and
// templates keep the board they were saved with.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadTs, root } from "./harness.mjs";

const require = createRequire(import.meta.url);
const lib = loadTs("src/lib/pinterestBoardChoice.ts");
const page = fs.readFileSync(path.join(root, "src/app/uploads/page.tsx"), "utf8").replace(/\r\n/g, "\n");
const plain = (v) => JSON.parse(JSON.stringify(v));
const list = (...ids) => ({ ok: true, items: ids.map((id) => ({ id, name: `Board ${id}` })), truncated: false });
const failed = { ok: false, error: "Couldn't load your Pinterest boards. Please try again.", code: "unavailable" };
const row = (account, board, section) => ({ platform_account_id: account, pinterest_settings: { board_id: board, board_section_id: section } });
const boardOf = (choices, account, boards) => lib.resolveBoard(choices, account, boards).boardId;
const noName = () => null;

test("with nothing chosen, each account starts on its own first board", () => {
  assert.equal(boardOf({}, "A", list("a1", "a2")), "a1");
  assert.equal(boardOf({}, "B", list("b1")), "b1");
  assert.equal(boardOf({ A: { boardId: "a2", sectionId: "" } }, "A", list("a1", "a2")), "a2");
  assert.equal(boardOf({ A: { boardId: "a2", sectionId: "" } }, "B", list("b1")), "b1", "one account's choice is not the other's");
});

test("pins go to the picked accounts, or to the only connected one", () => {
  assert.deepEqual(plain(lib.pinterestAccountIds(["A", "B", "A"], [{ id: "A" }, { id: "B" }])), ["A", "B"]);
  assert.deepEqual(plain(lib.pinterestAccountIds([], [{ id: "A" }])), ["A"]);
  assert.deepEqual(plain(lib.pinterestAccountIds(undefined, [{ id: "A" }, { id: "B" }])), []);
});

test("a draft with a board per account restores each", () => {
  const choices = lib.choicesFromDraft([row("A", "a2", "s1"), row("B", "b2")]);
  assert.deepEqual(plain(lib.resolveBoard(choices, "A", list("a1", "a2"))), { boardId: "a2", sectionId: "s1", savedBoardGone: false });
  assert.equal(boardOf(choices, "B", list("b1", "b2")), "b2");
  assert.equal(boardOf(choices, "A", failed), "a2", "a failed read doesn't lose the account's own board");
});

test("an older draft with one board for two accounts keeps it where it belongs and asks for the other", () => {
  const choices = lib.choicesFromDraft([row("A", "a2"), row("B", "a2")]);
  assert.equal(boardOf(choices, "A", list("a1", "a2")), "a2");
  assert.deepEqual(plain(lib.resolveBoard(choices, "B", list("b1"))), { boardId: "", sectionId: "", savedBoardGone: true });
  assert.equal(boardOf(choices, "B", failed), "", "not used until it is known to be this account's");
  assert.equal(lib.boardToSave(choices, "B", failed, true).boardId, "a2", "saving the draft again keeps it");
  assert.equal(lib.boardToSave(choices, "B", failed, false).boardId, "");
});

test("a draft row without an account restores its board to the account that has it", () => {
  const choices = lib.choicesFromDraft([row(null, "a2", "s1")]);
  assert.equal(boardOf(choices, "A", list("a1", "a2")), "a2");
  assert.equal(boardOf(choices, "B", list("b1")), "b1");
});

test("draft rows without a board restore nothing", () => {
  assert.deepEqual(plain(lib.choicesFromDraft([row("A", ""), { platform_account_id: "B", pinterest_settings: null }])), {});
});

test("a saved board that is gone is never swapped for another one", () => {
  const choices = lib.choicesFromDraft([row("A", "old")]);
  assert.deepEqual(plain(lib.resolveBoard(choices, "A", list("a1"))), { boardId: "", sectionId: "", savedBoardGone: true });
  assert.equal(boardOf(choices, "A", { ...list("a1"), truncated: true }), "old", "it may be among the boards that weren't read");
});

test("a template's board goes to the account that has it, and the others keep theirs", () => {
  const boards = { A: list("a1", "a2"), B: list("b1", "b2") };
  const before = { B: { boardId: "b2", sectionId: "" } };
  const choices = lib.applyTemplateBoard(before, ["A", "B"], boards, "a2", "s1");
  assert.deepEqual(plain(lib.resolveBoard(choices, "A", boards.A)), { boardId: "a2", sectionId: "s1", savedBoardGone: false });
  assert.equal(boardOf(choices, "B", boards.B), "b2");
  const early = lib.applyTemplateBoard({}, ["A"], {}, "a2", "");
  assert.equal(boardOf(early, "A", list("a1", "a2")), "a2", "also when the boards load after the template");
  assert.equal(boardOf(lib.applyTemplateBoard({}, ["A"], boards, "deleted", ""), "A", boards.A), "a1");
});

test("scheduling waits for a board on every account and says which one lacks it", () => {
  const problem = (ids, choices, boards, name = noName) => lib.boardProblem(ids, choices, boards, name);
  assert.equal(problem(["A"], {}, { A: list("a1") }), null);
  assert.match(problem(["A"], {}, {}), /still loading/);
  assert.equal(problem(["A"], {}, { A: failed }), failed.error);
  assert.match(problem(["A"], {}, { A: list() }), /has no boards/);
  assert.match(problem(["A", "B"], {}, { A: list("a1"), B: list() }, (id) => `Name ${id}`), /^Pinterest \(Name B\)/);
  assert.match(problem(["A"], { A: { boardId: "old", sectionId: "" } }, { A: list("a1") }), /choose a board/);
  assert.equal(problem([], {}, {}), null);
});

test("only a section the board has is posted, and a draft keeps one that couldn't be checked", () => {
  const board = { boardId: "a1", sectionId: "s1", savedBoardGone: false };
  assert.equal(lib.sectionToSave(board, list("s1"), false), "s1");
  assert.equal(lib.sectionToSave(board, list("s2"), false), undefined);
  assert.equal(lib.sectionToSave(board, undefined, false), undefined);
  assert.equal(lib.sectionToSave(board, undefined, true), "s1");
  assert.equal(lib.sectionToSave({ ...board, sectionId: "" }, list("s1"), true), undefined);
});

test("the next post keeps the boards but not the sections", () => {
  assert.deepEqual(plain(lib.withoutSections({ A: { boardId: "a1", sectionId: "s1" } })), { A: { boardId: "a1", sectionId: "" } });
});

test("a failed answer keeps its reason, and an unreadable one gets a plain one", () => {
  const expired = { ok: false, error: "Your Pinterest login has expired.", code: "reconnect" };
  assert.deepEqual(plain(lib.readPinList(expired, "boards")), expired);
  assert.equal(lib.readPinList(null, "sections").error, "Couldn't load your Pinterest board sections. Please try again.");
  assert.equal(lib.readPinList({ ok: true, boards: [] }, "boards").ok, true);
});

// Just enough of React to run the page's list-reading hook: effects run after each render.
async function runHook(hook, args, answers) {
  const urls = [];
  const slots = [];
  let i, effects;
  const react = {
    useState: (init) => { const n = i++; slots[n] ??= { v: init }; return [slots[n].v, (f) => { slots[n].v = typeof f === "function" ? f(slots[n].v) : f; }]; },
    useRef: (init) => { const n = i++; slots[n] ??= { current: init }; return slots[n]; },
    useCallback: (f) => f,
    useEffect: (f) => { effects.push(f); },
  };
  const mod = loadTs("src/lib/usePinterestBoards.ts", {
    mocks: { react, "@/app/login/supabaseClient": { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } } } },
    fetch: async (url, options) => { urls.push(url); assert.equal(options.headers.Authorization, "Bearer tok"); return Response.json(answers(url)); },
  });
  const render = async () => {
    i = 0; effects = [];
    const result = mod[hook](args);
    effects.forEach((f) => f());
    await new Promise((r) => setTimeout(r, 10));
    return result;
  };
  return { render, urls };
}

test("boards are asked for once per account, with its id, and again after a retry", async () => {
  const h = await runHook("usePinterestBoards", ["A", "B"], (url) => (url.endsWith("B") ? failed : { ok: true, boards: [{ id: "a1", name: "x" }] }));
  await h.render();
  const { lists, retry } = await h.render();
  assert.deepEqual(h.urls, ["/api/pinterest/boards?accountId=A", "/api/pinterest/boards?accountId=B"]);
  assert.equal(lists.A.ok, true);
  assert.equal(lists.B.ok, false);
  retry("B");
  await h.render();
  assert.deepEqual(h.urls.slice(2), ["/api/pinterest/boards?accountId=B"]);
});

test("sections are asked for with the board and its account", async () => {
  const h = await runHook("usePinterestSections", [{ accountId: "A", boardId: "7" }, { accountId: "B", boardId: "" }], () => ({ ok: true, sections: [] }));
  await h.render();
  assert.deepEqual(h.urls, ["/api/pinterest/board-sections?boardId=7&accountId=A"]);
});

function renderPicker(props) {
  const { PinterestBoardPicker } = loadTs("src/components/uploads/PinterestBoardPicker.tsx", { mocks: { "react/jsx-runtime": require("react/jsx-runtime") } });
  const { renderToStaticMarkup } = require("react-dom/server");
  const board = lib.resolveBoard(props.choices ?? {}, "A", props.boards);
  return renderToStaticMarkup(require("react").createElement(PinterestBoardPicker, { accountName: null, board, ...props }));
}

test("the picker tells no boards, a failed read and an expired login apart", () => {
  assert.match(renderPicker({ boards: list("a1") }), /aria-label="Board".*Board a1/);
  assert.match(renderPicker({ boards: list() }), /No boards found/);
  const down = renderPicker({ boards: failed });
  assert.doesNotMatch(down, /No boards found|settings/);
  assert.match(down, /Try again/);
  assert.match(renderPicker({ boards: { ...failed, code: "reconnect" } }), /href="\/settings\?tab=connected"/);
  assert.doesNotMatch(renderPicker({ boards: undefined }), /No boards found/);
  assert.match(renderPicker({ boards: list("a1"), accountName: "Shop" }), /Board for Shop/);
  assert.match(renderPicker({ boards: list("a1"), choices: { A: { boardId: "old", sectionId: "" } } }), /Choose a board/);
});

test("the page uses these rules", () => {
  assert.match(page, /usePinterestBoards\(pinAccountIds\)/);
  assert.match(page, /const board = boardToSave\(pinBoardChoices, pinAccountId, pinBoards\[pinAccountId\], asDraft\);\n\s*body\.pinterest_settings = \{\n\s*board_id: board\.boardId,/);
  assert.match(page, /setPinBoardChoices\(choicesFromDraft\(draftPosts\.filter\(/);
  assert.match(page, /applyTemplateBoard\(prev, allPinIds, pinBoards,/);
  assert.match(page, /if \(!asDraft && pinBoardProblem\)/);
  assert.match(page, /const publishBlocked = .*!!pinBoardProblem/);
});
