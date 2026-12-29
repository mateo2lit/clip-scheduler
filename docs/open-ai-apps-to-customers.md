# Before AI apps and the API open to customers

Since December 2026 the connector (Claude, ChatGPT and other AI apps, and API keys) works only for the teams
listed in `API_ACCESS_TEAM_IDS`. Do all of this before customers get it, whether that is everyone (`*`) or
their team ids added one by one. The code blocks `*` until step 4. It can't tell when a listed team is a customer's,
so for a small beta these steps are on you.

1. **Get the legal text back.** The wording is written, and was taken out on purpose for the first launch:
   `git revert 65eec6e` brings it back to `src/app/privacy/page.tsx` and `src/app/terms/page.tsx`. Read it
   against what the connector does by then, set both "Last updated" dates to the day it is published, and
   get the owner's OK on the text.
2. **Publish it and tell customers.** Both pages promise 30 days' notice of material changes. Publish the text,
   email customers, and write the date here: ____.
3. **Wait the 30 days**, unless the owner decides otherwise. Use them for the checks below.
4. **Set `LEGAL_PAGES_COVER_AI_APPS` to `true`** in `src/lib/apiV1/rollout.ts`.
   `scripts/test-ai-apps-legal.mjs` fails if the pages were not updated.
5. **Set `API_ACCESS_TEAM_IDS`** in Vercel (Production) and redeploy.

## Checks during those 30 days

- [ ] One real sign-in with each AI app we name: Claude, Claude Code, ChatGPT, Codex, Cursor, VS Code, Grok.
- [ ] "Let me approve in chat" tried for real in Claude and in ChatGPT.
- [ ] YouTube: real daily upload limit read in Google Cloud, OAuth app verified, and Google asked whether this
      use is allowed. Until then YouTube stays off for customers.
- [ ] YouTube: a daily check for people who remove our access on Google's own page (their YouTube data must be
      deleted within 7 days). Not built yet.
- [ ] LinkedIn: which API product we have, and whether approved scheduled posts are fine. Until then LinkedIn
      stays off for customers.
- [ ] TikTok: audit passed, and the app resubmitted with this flow.
- [ ] X: use-case description updated.
- [ ] Pinterest: Standard access confirmed.
- [ ] Public pages that mention AI apps, in every language (see `AGENTS.md`).
