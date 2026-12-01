/**
 * The network's routes, as plain `Request -> Response` functions (the files under src/app only
 * call these), so they are tested without a server: tests/network/handlers.test.ts.
 *
 *   GET  /api/auth/start              to Styx or Lethe (503 until Charon serves this app's ids)
 *   GET  /api/auth/callback           back from it: a session, or turned away
 *   POST /api/auth/logout             end this browser's session
 *   POST /api/auth/backchannel-logout Styx/Lethe ending a session after a sign-out there
 *   GET  /api/auth/me                 what the page shows: off, closed, signed in or out
 * Owner apps only (the gateway reaches them; 404 for a member's app):
 *   GET  /.well-known/montymi.json    the card propose_admit reads
 *   GET  /api/grammar, /api/check?q=  the language (no sign-in)
 *   POST /api/run                     run one sentence: signed in, or the gateway's token
 */
import type { NetworkConfig } from './config.ts'
import { CHARON_URL, type Status } from './signin.ts'
import { answer, check, grammar } from './language.ts'
import {
	type Auth,
	finishLogin,
	hasRole,
	logoutNotice,
	RENEW_AFTER_S,
	renew,
	SignInFailed,
	startLogin,
	verifyAccessToken,
} from './oidc.ts'
import {
	hashToken,
	newToken,
	type Session,
	sessionFor,
	type SessionStore,
	SESSION_TTL_S,
} from './sessions.ts'

export type Site = {
	name: string
	about: string
	repository: string
	version: string
}

/** What the handlers need: settings, the store, and the sign-in (null while it is closed). */
export interface Network {
	config: NetworkConfig | null
	site: Site
	store(): SessionStore
	auth(): Promise<Auth | null>
	/** While sign-in is closed: where this address stands at Charon, if it said. */
	status?(): Status | null
	now(): number
}

const LOGIN = 'montymi_login'
const SESSION = 'montymi_session'
const NO_STORE = { 'Cache-Control': 'no-store' }

const json = (
	body: unknown,
	status = 200,
	headers: Record<string, string> = {},
) => Response.json(body, { status, headers: { ...NO_STORE, ...headers } })
const notFound = () => json({ error: 'not found' }, 404)

function cookie(
	n: Network,
	name: string,
	value: string,
	maxAge: number,
): string {
	const secure = n.config?.publicUrl.startsWith('https://') ? '; Secure' : ''
	return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
}

function readCookie(req: Request, name: string): string | null {
	for (const part of (req.headers.get('cookie') ?? '').split(';')) {
		const [k, ...v] = part.trim().split('=')
		if (k === name) return v.join('=')
	}
	return null
}

function redirect(location: string, cookies: string[] = []): Response {
	const headers = new Headers({ Location: location, ...NO_STORE })
	for (const c of cookies) headers.append('Set-Cookie', c)
	return new Response(null, { status: 303, headers })
}

/**
 * Same-origin form posts only (a sign-out from another site is refused). Browsers send `Origin`
 * on every form post; without it, only `Sec-Fetch-Site: same-origin` vouches for the request.
 */
function sameOrigin(n: Network, req: Request): boolean {
	const origin = req.headers.get('origin')
	if (origin) return origin === new URL(n.config!.publicUrl).origin
	return req.headers.get('sec-fetch-site') === 'same-origin'
}

export async function start(n: Network, req: Request): Promise<Response> {
	if (!n.config) return notFound()
	const auth = await n.auth()
	if (!auth)
		return json(
			{ error: { message: 'Sign-in opens once this app joins the network.' } },
			503,
		)
	const { url, cookie: login } = startLogin(
		auth,
		new URL(req.url).searchParams.get('return_to'),
	)
	return redirect(url, [cookie(n, LOGIN, login, 600)])
}

export async function callback(n: Network, req: Request): Promise<Response> {
	if (!n.config) return notFound()
	const auth = await n.auth()
	if (!auth) return redirect('/?signin=closed')
	const q = new URL(req.url).searchParams
	const clearLogin = cookie(n, LOGIN, '', 0)
	try {
		const { identity, returnTo } = await finishLogin(auth, {
			cookie: readCookie(req, LOGIN),
			code: q.get('code'),
			state: q.get('state'),
			error: q.get('error'),
		})
		const { token, hash } = newToken()
		await n.store().create(hash, sessionFor(identity, n.now()))
		return redirect(returnTo, [
			clearLogin,
			cookie(n, SESSION, token, SESSION_TTL_S),
		])
	} catch (e) {
		const kind = e instanceof SignInFailed ? e.kind : 'failed'
		return redirect(`/?signin=${kind}`, [clearLogin])
	}
}

/** This browser's session, renewed (roles re-read) when it is due; null if none or ended. */
export async function current(
	n: Network,
	req: Request,
): Promise<{ hash: string; session: Session } | null> {
	const token = readCookie(req, SESSION)
	if (!n.config || !token) return null
	const hash = hashToken(token)
	const store = n.store()
	let session = await store.find(hash)
	const now = n.now()
	if (!session) return null
	if (session.expiresAt <= now) {
		await store.end(hash)
		return null
	}
	if (now - session.checkedAt >= RENEW_AFTER_S) {
		const auth = await n.auth()
		if (!auth || !session.refreshToken) {
			await store.end(hash)
			return null
		}
		try {
			const identity = await renew(auth, session.subject, session.refreshToken)
			if (!(await store.renewed(hash, session.refreshToken, identity, now)))
				return null
			session = {
				...session,
				roles: identity.roles,
				refreshToken: identity.refreshToken,
				checkedAt: now,
			}
		} catch {
			await store.end(hash) // a removed role, or a refused renewal: signed out
			return null
		}
	}
	return { hash, session }
}

export async function logout(n: Network, req: Request): Promise<Response> {
	if (!n.config) return notFound()
	if (!sameOrigin(n, req)) return json({ error: 'cross-site' }, 403)
	const token = readCookie(req, SESSION)
	if (token) await n.store().end(hashToken(token))
	return redirect('/', [cookie(n, SESSION, '', 0)])
}

export async function backchannel(n: Network, req: Request): Promise<Response> {
	if (!n.config) return notFound()
	if (
		!(req.headers.get('content-type') ?? '').startsWith(
			'application/x-www-form-urlencoded',
		)
	) {
		return json({ error: 'a logout token is a form post' }, 415)
	}
	const auth = await n.auth()
	if (!auth) return json({ error: 'not configured yet' }, 503)
	const logoutToken = new URLSearchParams(await req.text()).get('logout_token')
	if (!logoutToken) return json({ error: 'no logout_token' }, 400)
	try {
		const notice = await logoutNotice(auth, logoutToken, n.now())
		const store = n.store()
		if (!(await store.firstSighting(notice.tokenId, n.now())))
			return json({ ok: true })
		if (notice.sessionId) await store.endSession(notice.sessionId)
		else if (notice.subject) await store.endSubject(notice.subject)
		return json({ ok: true })
	} catch {
		return json({ error: 'not a logout token for this app' }, 400)
	}
}

/** An app id from the site's name, for the publish form to start from (the member can change it). */
export function suggestId(name: string): string {
	const id = name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^[^a-z]+/, '')
		.slice(0, 31)
		.replace(/-+$/, '')
	return /^[a-z][a-z0-9-]{1,30}$/.test(id) ? id : ''
}

/**
 * Charon's publish form, filled in with this app's address, name and about: a link only. The
 * member signs in there, checks every field and asks; nothing here acts on Charon.
 */
export function publishLink(n: Network): string {
	const c = n.config!
	const q = new URLSearchParams()
	const id = c.appId ?? suggestId(n.site.name)
	if (id) q.set('app_id', id)
	q.set('name', n.site.name.slice(0, 80))
	if (n.site.about) q.set('about', n.site.about.slice(0, 280))
	q.set('url', c.publicUrl)
	const base = c.charonUrl.replace(/\/+$/, '') || CHARON_URL
	return `${base}/publish?${q}`
}

export async function me(n: Network, req: Request): Promise<Response> {
	if (!n.config) return json({ network: 'off' })
	const open = (await n.auth()) !== null
	const found = open ? await current(n, req) : null
	// A member's app that isn't open yet: where it stands, and the way to ask (or ask again).
	const status =
		!open && n.config.track === 'member' ? (n.status?.() ?? null) : null
	const ask =
		status === 'none' || status === 'expired' || status === 'not_approved'
	return json({
		network: open ? 'open' : 'closed',
		track: n.config.track,
		signedIn: !!found,
		roles: found?.session.roles ?? [],
		...(status ? { status } : {}),
		...(ask ? { publish: publishLink(n) } : {}),
	})
}

// ---------- owner apps: the card and the language ----------

function owner(n: Network): NetworkConfig | null {
	return n.config?.track === 'owner' ? n.config : null
}

export function card(n: Network): Response {
	const c = owner(n)
	if (!c) return notFound()
	const url = c.publicUrl
	return json(
		{
			montymi: 2,
			id: c.appId!, // an owner app's id is required (config.ts)
			project: c.appId!,
			name: n.site.name,
			about: n.site.about,
			url,
			health: `${url}/`,
			repo: n.site.repository.replace(/^https:\/\/github\.com\//, ''),
			visibility: 'public',
			language: {
				name: `the ${n.site.name} language`,
				check: `${url}/api/check?q={query}`,
				grammar: `${url}/api/grammar`,
				run: `${url}/api/run`,
			},
			assistant: { mcp: 'https://connect.montymi.com/mcp' },
		},
		200,
		{ 'Cache-Control': 'public, max-age=60' },
	)
}

export function grammarRoute(n: Network): Response {
	if (!owner(n)) return notFound()
	return json(grammar(`the ${n.site.name} language`))
}

export function checkRoute(n: Network, req: Request): Response {
	if (!owner(n)) return notFound()
	return json(check(new URL(req.url).searchParams.get('q') ?? ''))
}

/** Who is running this: the gateway's token (owner apps), else this browser's session. */
async function runner(
	n: Network,
	req: Request,
): Promise<{ subject: string; roles: string[] } | Response> {
	const bearer = req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
	if (bearer) {
		const auth = await n.auth()
		if (!auth)
			return json({ error: { message: 'Not signed in.' } }, 401, {
				'WWW-Authenticate': 'Bearer',
			})
		try {
			const who = await verifyAccessToken(
				auth,
				bearer,
				n.config!.gatewayClients,
			)
			if (!hasRole(who.roles, 'player'))
				return json({ error: { message: 'Not allowed.' } }, 403)
			return who
		} catch {
			return json({ error: { message: 'Not signed in.' } }, 401, {
				'WWW-Authenticate': 'Bearer',
			})
		}
	}
	const found = await current(n, req)
	if (!found) return json({ error: { message: 'Not signed in.' } }, 401)
	if (!hasRole(found.session.roles, 'player'))
		return json({ error: { message: 'Not allowed.' } }, 403)
	return found.session
}

export async function run(n: Network, req: Request): Promise<Response> {
	const c = owner(n)
	if (!c) return notFound()
	let body: {
		q?: unknown
		expect?: unknown
		canonical?: unknown
		dry?: unknown
	}
	try {
		body = await req.json()
	} catch {
		return json(
			{
				error: {
					message: 'A run is a JSON object: {"q": …, "expect": "read"}.',
				},
			},
			400,
		)
	}
	const who = await runner(n, req)
	if (who instanceof Response) return who
	if (
		typeof body.q !== 'string' ||
		(body.expect !== 'read' && body.expect !== 'write')
	) {
		return json(
			{ error: { message: 'q is the sentence; expect is read or write.' } },
			400,
		)
	}
	const checked = check(body.q)
	if (!checked.ok) return json(checked)
	if (checked.effect !== body.expect)
		return json(
			{ error: { message: `This sentence ${checked.effect}s.` } },
			409,
		)
	if (
		typeof body.canonical === 'string' &&
		body.canonical !== checked.canonical
	) {
		return json(
			{ error: { message: 'Not the sentence that was checked.' } },
			409,
		)
	}
	const done = {
		ok: true,
		language: 1,
		capability: `${c.appId!}.${checked.verb}`,
		canonical: checked.canonical,
		effect: checked.effect,
	}
	if (body.dry === true) return json({ ...done, dry: true })
	return json({ ...done, result: answer(checked, who, n.site.version) })
}
