#!/usr/bin/env node
// Join the montymi network: write this app's network settings to .env.local and say what's next.
//
//   npm run network -- owner  --app notes --url https://notes.montymi.com
//   npm run network -- member --app birds --url https://birds.example.com
//
// owner: the network owner's app, admitted to Styx; it serves a card and a language.
// member: a member's own app, published to Lethe (signed-in members of Styx publish theirs).
// The state secret is made here if missing and never printed. .env.local is Git-ignored and
// private (mode 600). On a host (Railway, Vercel), set the same variables there.
import { randomBytes } from 'node:crypto'
import { APP_ID } from '@montymi/authkit/id'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const usage =
	'npm run network -- owner|member --app <id> --url <https://address> [--database-url <postgres url>]'
const args = process.argv.slice(2)
const track = args[0]
const flag = (name) => {
	const i = args.indexOf(`--${name}`)
	return i > 0 ? args[i + 1] : undefined
}
const app = flag('app')
const url = (flag('url') ?? '').replace(/\/+$/, '')
const fail = (why) => {
	console.error(`${why}\nusage: ${usage}`)
	process.exit(2)
}
if (track !== 'owner' && track !== 'member')
	fail('say owner (your own network) or member (publishing to Lethe)')
// A member's app needn't name its id: Charon gives it out and the app reads it by its address.
if (
	(app !== undefined || track === 'owner') &&
	!APP_ID.test(app ?? '')
)
	fail('--app: 2 to 31 lowercase letters, digits or -')
let parsed
try {
	parsed = new URL(url)
} catch {
	fail('--url: the app’s address, https://…')
}
const local =
	parsed.hostname === 'localhost' || parsed.hostname.endsWith('.localhost')
if (parsed.origin !== url) fail('--url must be an origin without a path, query or credentials')
if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:'))
	fail('--url must be https (http only on localhost)')
if (track === 'owner' && !local && !parsed.hostname.endsWith('.montymi.com')) {
	fail('an owner app lives at https://<name>.montymi.com')
}

const file = '.env.local'
const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
const env = new Map(
	lines
		.filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
		.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
)
const set = { MONTYMI_TRACK: track, PUBLIC_URL: url }
if (app) set.MONTYMI_APP_ID = app
if (flag('database-url')) set.DATABASE_URL = flag('database-url')
const made = !env.get('AUTH_STATE_SECRET')
if (made) set.AUTH_STATE_SECRET = randomBytes(32).toString('hex')
const kept = lines.filter((l) => {
	const key = l.match(/^([A-Z_][A-Z0-9_]*)=/)?.[1]
	return l.trim() !== '' && !(key && key in set)
})
const out =
	[...kept, ...Object.entries(set).map(([k, v]) => `${k}=${v}`)].join('\n') +
	'\n'
writeFileSync(file, out, { mode: 0o600 })
chmodSync(file, 0o600)

const has = (k) => set[k] ?? env.get(k)
console.log(
	`.env.local: MONTYMI_TRACK=${track}, ${app ? `MONTYMI_APP_ID=${app}, ` : ''}PUBLIC_URL=${url}, AUTH_STATE_SECRET ${made ? 'made' : 'kept'}${has('DATABASE_URL') ? '' : ' (DATABASE_URL still missing: a Postgres for sessions)'}.`,
)
console.log(
	track === 'owner'
		? '\nSet GATEWAY_CLIENTS to the gateway client ids for this environment in .env.local. On your host set its own GATEWAY_CLIENTS before admission, plus MONTYMI_TRACK, MONTYMI_APP_ID, PUBLIC_URL, AUTH_STATE_SECRET and DATABASE_URL.'
		: '\nOn your host, only MONTYMI_TRACK=member (or commit {"track": "member"} in src/config/network.json) and DATABASE_URL. On Vercel the address is its production address; elsewhere set PUBLIC_URL. The state secret is made and kept in the database.',
)
if (track === 'owner') {
	console.log(`
Next, from a charon checkout:
  1. python3 scripts/new_app.py ${app} --project <railway project id> --service <service> --template
     (the address, the settings above, DNS, one redeploy)
  2. python3 scripts/check_app.py ${url} --before-admission
     It prints the link to propose it; approve it with your passkey. Sign-in opens within a minute.`)
} else {
	console.log(`
Next:
  1. Deploy it at ${url}.
  2. Its header shows "Publish to montymi": Charon's publish form, filled in. Sign in there,
     check the fields and ask. Once the network's owner approves, sign-in opens within a minute.`)
}
