# Working on Clip Dash

Read this before changing anything people see. It is for every AI and every person working here.

## Every public page is in English and Spanish

The home page, `/platforms`, each `/platforms/<name>` page and `/support` also exist in Spanish at `/es`.
**Any change to one of them must be made in both languages, in the same change.** Don't wait to be asked.

- Text is in `src/lib/i18n/messages/en/` and `src/lib/i18n/messages/es/`, never in the components.
- The pages are in `src/components/public/`. One component draws both languages.
- Changed or added English text: write the Spanish too. TypeScript fails when it is missing, but it can't
  tell when Spanish text is out of date, so check that yourself.
- New public page: add its Spanish version. Copy how `/support` does it: a route in `src/app/`, one in
  `src/app/es/`, the text in both languages, and the address in `TRANSLATED_PATHS`
  (`src/lib/i18n/locales.ts`). The sitemap and language links then follow.
- Links on public pages go through `localePath`, so Spanish pages link to Spanish pages.
- Run `npm test -- i18n public-claims ui-basics`, and look at the page in both languages on a phone width.

English only for now, on purpose: the app after login, login and sign-up, emails, the blog, Terms and
Privacy. Don't translate the English blog posts. Translating Terms or Privacy is the owner's decision.
When one of these gets a Spanish version, update the "(en inglés)" notes in `messages/es/common.ts`.

## How the Spanish should sound

- Neutral Latin American Spanish that works in Mexico and the US. Always "tú", never "usted" or "vos".
- Natural, short sentences, not word for word. No claims, numbers or features the English doesn't have.
- publicar, programar, subir, cuenta, miniatura, link, prueba gratis, tarjeta. Shorts, Reels, Stories,
  clips, streaming, hashtags, AI Clips, Creator and Team stay as they are.
- Names of buttons inside the app stay in English with the Spanish in brackets:
  "Settings → Connected Accounts (cuentas conectadas)".
- Prices are in US dollars, written US$9.99.
- Spanish runs longer. Check buttons, badges and the top bar on a phone.

## Going live

`main` is the live site: a push there is live within minutes. Work on your own branch, share its Vercel
preview link, and put it on `main` only after the owner says so. Don't open pull requests.
