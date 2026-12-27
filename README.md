This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Testing

Use Node 24. The tests need no keys, database or network.

```bash
npm test                      # every scripts/test-*.mjs and scripts/test_*.py file
npm test -- youtube stripe    # only files with "youtube" or "stripe" in the name
npm run typecheck
```

- Each file has 240 seconds. Files run up to four at a time; on a slow computer use `npm test -- --concurrency=1`.
- The Python tests are skipped, with a note, when Python 3 is not installed.
- A new `scripts/test-<name>.mjs` or `scripts/test_<name>.py` file is picked up without any setup.
- GitHub runs the type check and the tests on every pull request and every push to `main` (`.github/workflows/tests.yml`).

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## The box in AI chats

Claude, ChatGPT and other apps draw a Clip Dash box in the chat to choose a post's options (`open_post_box`).
Its source is `src/mcp-box`; `npm run box` builds it into one file, and build, dev, test and typecheck do that by themselves.
`npm run box:host` shows it in a small local chat with made-up accounts: http://127.0.0.1:8790/. Options are at the top of `scripts/box-host/server.mjs` and `page.mjs`.
