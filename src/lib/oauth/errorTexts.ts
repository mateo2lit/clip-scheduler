// What /oauth/error says, by reason code. Fixed texts: the page never shows anything from the request.
// Import-free: the page uses it too.
export const ERROR_TEXTS = {
  bad_request: { title: "This sign-in link is broken", text: "Your AI app sent a request we can't read. Go back to the app and start connecting again." },
  bad_address: { title: "We stopped this sign-in", text: "The app asked us to send you to an address it has not registered. Nothing was shared. Go back to the app and start again; if it keeps happening, tell our support." },
  unknown_app: { title: "We don't know this app", text: "The app's sign-in has expired or is not valid. Remove Clip Dash from the app, add it again, and press Connect." },
  unsupported_app: { title: "This app isn't supported yet", text: "You can sign in from Claude, Claude Code, ChatGPT, Codex, Cursor, Visual Studio Code and Grok. For another app, create an API key in Settings, under AI & API." },
  blocked_app: { title: "This app can't connect right now", text: "We have paused sign-in for this app. Nothing was shared. You can use an API key from Settings, under AI & API, or contact support." },
  app_unreachable: { title: "We couldn't check this app", text: "The app's own site did not answer the way we expect, so we stopped. Wait a minute and start connecting again." },
  busy: { title: "Too many tries", text: "There were too many sign-in tries from your network. Wait an hour, then start connecting again from your app." },
  server: { title: "Something went wrong on our side", text: "Nothing was shared. Go back to your app and start connecting again." },
} as const;

export type ErrorReason = keyof typeof ERROR_TEXTS;
export const errorTextFor = (reason: unknown) =>
  ERROR_TEXTS[typeof reason === "string" && Object.prototype.hasOwnProperty.call(ERROR_TEXTS, reason) ? (reason as ErrorReason) : "bad_request"];
