# Working on Clip Dash

Read this before changing anything people see. It is for every AI and every person working here.

## Every public page is in five languages

The home page, `/platforms`, each `/platforms/<name>` page, `/support` and the list of articles at `/blog` exist
in English, Spanish (`/es`), Brazilian Portuguese (`/pt`), French (`/fr`) and German (`/de`).
**Any change to one of them must be made in every language, in the same change.** Don't wait to be asked.

- Text is in `src/lib/i18n/messages/<language>/`, never in the components.
- The pages are in `src/components/public/`. One component draws every language.
- Changed or added English text: write the other languages too. TypeScript fails when one is missing, but
  it can't tell when a translation is out of date, so check that yourself.
- New public page: copy how `/support` does it: a function in `src/components/public/routes/`, a route
  file in `src/app/` and in each language's folder, the text in every language, and the address in
  `TRANSLATED_PATHS` (`src/lib/i18n/locales.ts`). The sitemap and language links then follow.
- New language: the steps are at the top of `src/lib/i18n/locales.ts`.
- Links on public pages go through `localePath`, so a page links to pages in its own language.
- Prices come from `src/lib/planPrices.ts`, which also writes them the way each language does.
- Run `npm test -- i18n public-claims ui-basics blog`, and look at the page in every language on a phone width.

English only for now, on purpose: the app after login, login and sign-up, emails, Terms and Privacy.
Translating Terms or Privacy is the owner's decision.
When one of these gets a translation, update the "(in English)" notes in each language's `common.ts`.

## Blog articles

Each language has its own articles, written for what people search for in that language. They are not
translations of each other: an article doesn't need versions in the other languages, and the English posts
are still not to be translated.

- English posts are in `src/content/blog/`, the others in `src/content/blog/<language>/`. The file name is the
  `slug`, in that language. Copy the frontmatter of an existing article.
- Write it the way the table below says. Links to our own pages stay in the language (`/es/platforms/tiktok`).
- Facts, numbers and dates need a source you have opened. Link to it in the article.
- Say about Clip Dash only what is true on the home page. Each new workspace gets three posts once, without a card. A cross-posted video or text post counts once. Failures do not count. AI Clips and links on X require a plan. The separate trial asks for a card.
- Run `npm test -- blog i18n`. The page, the sitemap and `llms.txt` pick up the new file by themselves.

## How the translations should sound

Natural, short sentences a creator would write, not word for word. No claims, numbers or features the
English doesn't have. Shorts, Reels, Stories, clips, streaming, hashtags, AI Clips, Creator and Team stay as
they are. Names of buttons inside the app stay in English with the translation in brackets:
"Settings → Connected Accounts (cuentas conectadas)". Translations run longer than English: check buttons,
badges and the top bar on a phone.

| Language | Speaks to the reader as | Good to know |
|---|---|---|
| Spanish | tú, never usted or vos | Neutral Latin American, works in Mexico and the US |
| Portuguese | você | Brazilian words only |
| French | vous, never tu | Non-breaking space before : ; ! ? %. Write "vidéo sur X": "vidéo X" means porn |
| German | du, never Sie | No very long words in headings and buttons. "Video auf X", never "X-Video" |

## Going live

`main` is the live site: a push there is live within minutes. Work on your own branch, share its Vercel
preview link, and put it on `main` only after the owner says so. Don't open pull requests.

## AI apps and the API are not open to customers yet

They work only for the teams in `API_ACCESS_TEAM_IDS`. Before any customer gets them, the Privacy Policy and Terms
must cover AI apps, and customers must get 30 days' notice. The text is ready. Follow
`docs/open-ai-apps-to-customers.md`, and don't announce the feature on public pages before then.
