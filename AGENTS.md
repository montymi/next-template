<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Helping someone join the montymi network

A fork joins as a member app when `src/config/network.json` says `{"track": "member"}` (the fork
button writes it when the person ticks "Join montymi"). Help them in this order:

1. **An account.** Publishing needs a montymi account. If they don't have one, they ask at
   https://charon.montymi.com/request with their Google account; the network's owner decides.
2. **Deploy** with a Postgres (on Vercel, add Neon under Storage). Nothing else to set: the id
   comes from Charon, the address from Vercel, and the state secret is kept in the database.
3. **Publish.** A person signs in at https://charon.montymi.com/publish, checks the fields and
   presses the button. You can't do this for them (it's a signed-in form, on purpose): give
   them the link and say what each field is for. `app_id` is a short name for links; `url` is
   the app's production address.
4. **Wait for approval.** Read where it stands without signing in:
   `GET https://charon.montymi.com/.well-known/montymi/signin?url=<the app's address>`. A 404's
   `status` is `none`, `waiting`, `setting_up`, `expired`, `not_approved` or `unpublished`, and
   `next` says what a person does next. A 200 is the signed sign-in: sign-in opens on the site
   within a minute. The app's server log says the same in words ("sign-in not available: …").

The page's header only ever tells visitors that sign-in is coming; where the app stands is for
the person who runs it.
