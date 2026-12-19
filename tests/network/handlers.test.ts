// The network routes end to end, with a fake Styx (RS256 tokens signed here) and sessions in
// memory: sign-in with PKCE, who is turned away, a sign-out at Styx ending the session here, a
// removed role ending it at renewal, the starter language, and the gateway's tokens.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { registration } from '../../src/network/registration.ts'
import { networkConfig } from '../../src/network/config.ts'
import * as h from '../../src/network/handlers.ts'
import { LOGOUT_EVENT, rolesClaim, type Auth } from '@montymi/authkit/oidc'
import { MemorySessions } from '@montymi/authkit/sessions'

const ISSUER = 'https://styx.example.com'
const APP = 'https://notes.example.com'
const CLIENT = '401891804661735353'
const PROJECT = '401891800000000001'
const ORG = '399474308096778169'
const GATEWAY = 'gateway-for-this-environment'
const ENV = {
	MONTYMI_TRACK: 'owner',
	MONTYMI_APP_ID: 'notes',
	GATEWAY_CLIENTS: GATEWAY,
	PUBLIC_URL: APP,
	AUTH_STATE_SECRET: 'ab'.repeat(32),
	DATABASE_URL: 'postgres://unused',
}

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }
const other = await generateKeyPair('RS256')

type Claims = Record<string, unknown>
async function sign(claims: Claims, key = privateKey, life = 300) {
	const now = Math.floor(Date.now() / 1000)
	return new SignJWT({ iat: now, exp: now + life, ...claims })
		.setProtectedHeader({ alg: 'RS256', kid: 'k1' })
		.sign(key)
}

const player = { [rolesClaim(PROJECT)]: { player: { [ORG]: 'players' } } }
const person = (extra: Claims = {}) => ({
	iss: ISSUER,
	aud: [CLIENT, PROJECT],
	azp: CLIENT,
	sub: 'u-1',
	sid: 'sid-1',
	'urn:zitadel:iam:user:resourceowner:id': ORG,
	...player,
	...extra,
})

/** A fake Styx token endpoint: checks PKCE, then answers with the next ID token. */
function styx(idClaims: () => Claims) {
	const verifiers = new Map<string, string>()
	const seen = { tokenRequests: 0 }
	return {
		/** Token-endpoint requests so far: a sign-in turned away early makes none. */
		seen,
		expect(challenge: string) {
			verifiers.set('code-1', challenge)
		},
		fetch: (async (_url: string, init: RequestInit) => {
			seen.tokenRequests++
			const form = new URLSearchParams(init.body as string)
			assert.equal(form.get('client_id'), CLIENT)
			if (form.get('grant_type') === 'authorization_code') {
				const challenge = createHash('sha256')
					.update(form.get('code_verifier')!)
					.digest('base64url')
				assert.equal(
					challenge,
					verifiers.get(form.get('code')!),
					'PKCE verifier',
				)
			}
			return Response.json({
				id_token: await sign(idClaims()),
				refresh_token: 'r-1',
			})
		}) as typeof fetch,
	}
}

function harness(
	env: Record<string, string> = ENV,
	open = true,
	idClaims: () => Claims = () => person(),
) {
	let clock = Date.now() / 1000
	const store = new MemorySessions()
	const idp = styx(() => ({ ...idClaims(), nonce: nonce.value }))
	const nonce = { value: '' }
	const config = networkConfig(env)
	const auth: Auth = {
		app: 'notes',
		signin: {
			app: 'notes',
			issuer: ISSUER,
			clientId: CLIENT,
			projectId: PROJECT,
			orgId: ORG,
			expiresAt: clock + 86400,
		},
		provider: {
			issuer: ISSUER,
			authorization_endpoint: `${ISSUER}/oauth/v2/authorize`,
			token_endpoint: `${ISSUER}/oauth/v2/token`,
			jwks_uri: `${ISSUER}/oauth/v2/keys`,
		},
		redirectUri: `${APP}/api/auth/callback`,
		stateSecret: Buffer.from(ENV.AUTH_STATE_SECRET, 'hex'),
		keys: createLocalJWKSet({ keys: [jwk] }),
		fetch: idp.fetch,
	}
	const net: h.Network = {
		config,
		site: {
			name: 'Notes',
			about: 'Short notes.',
			repository: 'https://github.com/montymi/notes',
			version: '1.0.0',
		},
		store: () => store,
		auth: async () => (open ? auth : null),
		now: () => clock,
	}
	return { net, store, idp, nonce, tick: (s: number) => (clock += s) }
}

const get = (
	path: string,
	cookie?: string,
	headers: Record<string, string> = {},
) =>
	new Request(APP + path, {
		headers: { ...(cookie ? { cookie } : {}), ...headers },
	})
const cookieOf = (r: Response, name: string) =>
	r.headers
		.getSetCookie()
		.find((c) => c.startsWith(`${name}=`))
		?.split(';')[0]

async function signIn(t: ReturnType<typeof harness>) {
	const s = await h.start(t.net, get('/api/auth/start?return_to=/notes'))
	assert.equal(s.status, 303)
	const to = new URL(s.headers.get('location')!)
	t.idp.expect(to.searchParams.get('code_challenge')!)
	t.nonce.value = to.searchParams.get('nonce')!
	const back = await h.callback(
		t.net,
		get(
			`/api/auth/callback?code=code-1&state=${to.searchParams.get('state')}`,
			cookieOf(s, 'montymi_login'),
		),
	)
	return { start: s, to, back, session: cookieOf(back, 'montymi_session') }
}

test('off by default: every route is 404 and the page is told so', async () => {
	const t = harness({}, true)
	assert.equal((await h.start(t.net, get('/api/auth/start'))).status, 404)
	assert.equal(h.card(t.net).status, 404)
	assert.deepEqual(await (await h.me(t.net, get('/api/auth/me'))).json(), {
		network: 'off',
	})
})

test('before admission sign-in is closed, and says so', async () => {
	const t = harness(ENV, false)
	assert.equal((await h.start(t.net, get('/api/auth/start'))).status, 503)
	assert.equal(
		(await (await h.me(t.net, get('/api/auth/me'))).json()).network,
		'closed',
	)
})

test('a player signs in with PKCE and lands where they started', async () => {
	const t = harness()
	const { to, back, session } = await signIn(t)
	assert.equal(to.origin + to.pathname, `${ISSUER}/oauth/v2/authorize`)
	assert.equal(to.searchParams.get('client_id'), CLIENT)
	assert.equal(to.searchParams.get('code_challenge_method'), 'S256')
	assert.equal(to.searchParams.get('redirect_uri'), `${APP}/api/auth/callback`)
	assert.match(
		to.searchParams.get('scope')!,
		new RegExp(`urn:zitadel:iam:org:id:${ORG}`),
	)
	assert.equal(back.status, 303)
	assert.equal(back.headers.get('location'), '/notes')
	assert.ok(session)
	assert.doesNotMatch(back.headers.getSetCookie().join('\n'), /;\s*domain=/i)
	assert.match(
		back.headers.getSetCookie().join('\n'),
		/montymi_session=[^;]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/,
	)
	const me = await (await h.me(t.net, get('/api/auth/me', session))).json()
	assert.deepEqual(
		[me.network, me.signedIn, me.roles],
		['open', true, ['player']],
	)
	// The store holds a hash, never the browser's token.
	assert.ok(![...t.store.rows.keys()].includes(session!.split('=')[1]))
})

test('no role, another organization, or a mismatched state: turned away, no session', async () => {
	for (const [claims, kind] of [
		[{ [rolesClaim(PROJECT)]: {} }, 'no_role'],
		[{ 'urn:zitadel:iam:user:resourceowner:id': '1' }, 'no_role'],
	] as const) {
		const t = harness(ENV, true, () => person(claims))
		const { back } = await signIn(t)
		assert.equal(back.headers.get('location'), `/?signin=${kind}`)
		assert.equal(t.store.rows.size, 0)
	}
	// A forged state, with everything else exactly right: the IdP would accept this code and its
	// token carries our nonce. Only the state check can turn it away, before any code is exchanged.
	const t = harness()
	const s = await h.start(t.net, get('/api/auth/start'))
	const to = new URL(s.headers.get('location')!)
	t.idp.expect(to.searchParams.get('code_challenge')!)
	t.nonce.value = to.searchParams.get('nonce')!
	const back = await h.callback(
		t.net,
		get(
			'/api/auth/callback?code=code-1&state=forged',
			cookieOf(s, 'montymi_login'),
		),
	)
	assert.equal(back.headers.get('location'), '/?signin=failed')
	assert.equal(t.store.rows.size, 0)
	assert.equal(t.idp.seen.tokenRequests, 0, 'no code was exchanged')
})

test('a sign-out at Styx ends the session here, once', async () => {
	const t = harness()
	const { session } = await signIn(t)
	const post = (token: string, type = 'application/x-www-form-urlencoded') =>
		h.backchannel(
			t.net,
			new Request(`${APP}/api/auth/backchannel-logout`, {
				method: 'POST',
				headers: { 'content-type': type },
				body: `logout_token=${token}`,
			}),
		)
	const logout = (claims: Claims = {}, key = privateKey) =>
		sign(
			{
				iss: ISSUER,
				aud: CLIENT,
				sid: 'sid-1',
				jti: 'j-1',
				events: { [LOGOUT_EVENT]: {} },
				...claims,
			},
			key,
		)
	assert.equal((await post(await logout(), 'text/plain')).status, 415)
	for (const bad of [
		await logout({}, other.privateKey),
		await logout({ events: {} }),
		await logout({ nonce: 'n' }),
		await logout({ aud: 'someone-else' }),
	]) {
		assert.equal((await post(bad)).status, 400)
	}
	assert.equal(t.store.rows.size, 1, 'nothing ended by a bad token')
	assert.equal((await post(await logout())).status, 200)
	assert.equal(t.store.rows.size, 0)
	assert.equal(
		(await (await h.me(t.net, get('/api/auth/me', session))).json()).signedIn,
		false,
	)
	assert.equal(
		(await post(await logout())).status,
		200,
		'a replay is answered, and ends nothing new',
	)
})

test('a retired registration stops a cached browser session and cookie runs', async () => {
	const t = harness()
	const { session } = await signIn(t)
	assert.ok(session)
	t.net.auth = async () => null
	assert.equal(await h.current(t.net, get('/api/auth/me', session)), null)
	const run = await h.run(
		t.net,
		new Request(APP + '/api/run', {
			method: 'POST',
			headers: { cookie: session, origin: APP },
			body: JSON.stringify({ q: 'whoami', expect: 'read' }),
		}),
	)
	assert.equal(run.status, 401)
	assert.equal(t.idp.seen.tokenRequests, 1)
})

test('a POST renews roles at 60 seconds even with a fresh browser session', async () => {
	let roles: Claims = player
	const t = harness(ENV, true, () => person(roles))
	const { session } = await signIn(t)
	assert.ok(session)
	const req = new Request(APP + '/api/run', {
		method: 'POST',
		headers: { cookie: session, origin: APP },
	})
	roles = { [rolesClaim(PROJECT)]: {} }
	t.tick(59)
	assert.ok(await h.current(t.net, req))
	t.tick(1)
	assert.equal(await h.current(t.net, req), null)
	assert.equal(t.store.rows.size, 0)
})

test('signed expiry, retirement and failed rechecks never serve stale registration', async () => {
	const t = harness()
	const auth = await t.net.auth()
	assert.ok(auth)
	let calls = 0
	let available = true
	const resolve = registration(async () => {
		calls++
		if (!available) throw new Error('retired')
		return auth
	}, t.net.now)
	auth.signin.expiresAt = t.net.now() + 2
	assert.equal(await resolve(), auth)
	t.tick(2)
	available = false
	assert.deepEqual(await Promise.all([resolve(), resolve()]), [null, null])
	assert.equal(calls, 2)
	t.tick(59)
	assert.equal(await resolve(), null)
	assert.equal(calls, 2)
	t.tick(1)
	available = true
	auth.signin.expiresAt = t.net.now() + 3600
	assert.equal(await resolve(), auth)
	t.tick(60)
	available = false
	assert.equal(await resolve(), null)
	assert.equal(calls, 4)
})

test('a registration expiring during discovery is never served', async () => {
	const t = harness()
	const auth = await t.net.auth()
	assert.ok(auth)
	auth.signin.expiresAt = t.net.now() + 1
	const resolve = registration(async () => {
		t.tick(1)
		return auth
	}, t.net.now)
	assert.equal(await resolve(), null)
})

test('a removed role ends the session at its next renewal', async () => {
	let roles: Claims = player
	const t = harness(ENV, true, () => person(roles))
	const { session } = await signIn(t)
	t.tick(10 * 60)
	assert.equal(
		(await (await h.me(t.net, get('/api/auth/me', session))).json()).signedIn,
		true,
	)
	roles = { [rolesClaim(PROJECT)]: {} }
	t.tick(6 * 60)
	assert.equal(
		(await (await h.me(t.net, get('/api/auth/me', session))).json()).signedIn,
		false,
	)
	assert.equal(t.store.rows.size, 0)
})

test("the starter language keeps the contract, and only an owner's app serves it", async () => {
	const t = harness()
	const card = await h.card(t.net).json()
	assert.deepEqual(
		[card.montymi, card.id, card.url, card.repo],
		[2, 'notes', APP, 'montymi/notes'],
	)
	assert.equal(card.language.grammar, `${APP}/api/grammar`)
	const g = await h.grammarRoute(t.net).json()
	assert.ok(g.examples.length >= 3)
	for (const q of g.examples) {
		const c = await h
			.checkRoute(t.net, get(`/api/check?q=${encodeURIComponent(q)}`))
			.json()
		assert.equal(c.ok, true, q)
		const again = await h
			.checkRoute(t.net, get(`/api/check?q=${encodeURIComponent(c.canonical)}`))
			.json()
		assert.equal(again.canonical, c.canonical, 'canonical is stable')
		for (const tok of c.tokens)
			assert.equal(
				Array.from(q)
					.slice(tok.at, tok.at + Array.from(tok.text).length)
					.join(''),
				tok.text,
			)
	}
	for (const q of ['zzqx qqzz', '', 'a'.repeat(5000), 'whoami now']) {
		const r = h.checkRoute(t.net, get(`/api/check?q=${encodeURIComponent(q)}`))
		const c = await r.json()
		assert.equal(r.status, 200)
		assert.equal(c.ok, false)
		assert.ok(c.error.at >= 0 && c.error.at <= Array.from(q).length)
	}
	const member = harness({ ...ENV, MONTYMI_TRACK: 'member' })
	assert.equal(h.card(member.net).status, 404)
	assert.equal(h.grammarRoute(member.net).status, 404)
})

test('run: signed out is refused; signed in it runs; a mismatch never runs', async () => {
	const t = harness()
	const run = (body: unknown, cookie?: string, auth?: string) =>
		h.run(
			t.net,
			new Request(`${APP}/api/run`, {
				method: 'POST',
				headers: {
					...(cookie ? { cookie, origin: APP } : {}),
					...(auth ? { authorization: `Bearer ${auth}` } : {}),
				},
				body: JSON.stringify(body),
			}),
		)
	assert.equal(
		(await run({ q: 'whoami', expect: 'read', dry: true })).status,
		401,
	)
	const { session } = await signIn(t)
	const done = await (
		await run({ q: 'WHOAMI', expect: 'read' }, session)
	).json()
	assert.deepEqual(
		[done.ok, done.capability, done.canonical, done.result.subject],
		[true, 'notes.whoami', 'whoami', 'u-1'],
	)
	assert.equal(
		(await run({ q: 'whoami', expect: 'write' }, session)).status,
		409,
	)
	assert.equal(
		(
			await run(
				{ q: 'echo hi', expect: 'read', canonical: 'echo bye' },
				session,
			)
		).status,
		409,
	)
	assert.equal(
		(
			await (
				await run({ q: 'echo hi', expect: 'read', dry: true }, session)
			).json()
		).dry,
		true,
	)

	// The gateway's token: for this app alone, from its client, short-lived, with a role.
	const access = (claims: Claims = {}, life = 600) =>
		sign(
			{
				iss: ISSUER,
				aud: PROJECT,
				sub: 'u-2',
				client_id: GATEWAY,
				...player,
				...claims,
			},
			privateKey,
			life,
		)
	const delegated = await run(
		{ q: 'whoami', expect: 'read' },
		undefined,
		await access(),
	)
	assert.equal(delegated.status, 200)
	assert.equal((await delegated.json()).result.subject, 'u-2')
	for (const [token, status] of [
		[await access({ client_id: 'someone' }), 401],
		[await access({ aud: [PROJECT, 'other'] }), 401],
		[await access({}, 20 * 60), 401],
		[await access({ [rolesClaim(PROJECT)]: {} }), 403],
	] as const) {
		assert.equal(
			(await run({ q: 'whoami', expect: 'read' }, undefined, token)).status,
			status,
		)
	}
})

// ---------- a member's fork: no id, no address, no secret typed ----------

const MEMBER = {
	MONTYMI_TRACK: 'member',
	PUBLIC_URL: 'https://birds.example.com',
	DATABASE_URL: 'postgres://unused',
}

test('a fork joins with only its track: id from Charon, address from Vercel, secret kept', () => {
	const c = networkConfig(
		{
			DATABASE_URL: 'postgres://unused',
			VERCEL_PROJECT_PRODUCTION_URL: 'birds.vercel.app',
			VERCEL_URL: 'birds-git-x.vercel.app',
		},
		{ track: 'member' },
	)!
	assert.equal(c.track, 'member')
	assert.equal(c.appId, null)
	// The production address, never a preview's: sign-in works only where it was published.
	assert.equal(c.publicUrl, 'https://birds.vercel.app')
	assert.equal(c.stateSecret, null)
	// A setting still wins over the committed file, and nothing committed means off.
	assert.equal(
		networkConfig({ ...ENV, MONTYMI_APP_ID: 'x1' }, { track: 'member' })!.track,
		'owner',
	)
	assert.equal(networkConfig({}, {}), null)
	// An owner's app still names its id, and a bad secret is still refused.
	assert.throws(() => networkConfig({ ...MEMBER, MONTYMI_TRACK: 'owner' }))
	assert.throws(() => networkConfig({ ...MEMBER, AUTH_STATE_SECRET: 'short' }))
})

test('a closed member app tells visitors only that sign-in is coming', async () => {
	// Whatever Charon said about the address, the public answer carries none of it.
	const { net } = harness(MEMBER, false)
	const body = await (await h.me(net, get('/api/auth/me'))).json()
	assert.deepEqual(body, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		roles: [],
	})
})

test('the kept state secret is made once and the same for every reader', async () => {
	const store = new MemorySessions()
	const [a, b] = await Promise.all([store.stateSecret(), store.stateSecret()])
	assert.equal(a.length, 32)
	assert.deepEqual(a, b)
})

test('sign-out is refused from another site, and without Origin unless the browser vouches', async () => {
	const { net } = harness()
	const out = (headers: Record<string, string>) =>
		h.logout(
			net,
			new Request(`${APP}/api/auth/logout`, { method: 'POST', headers }),
		)
	assert.equal((await out({ origin: 'https://evil.example' })).status, 403)
	assert.equal((await out({})).status, 403)
	assert.equal((await out({ 'sec-fetch-site': 'cross-site' })).status, 403)
	assert.equal((await out({ origin: APP })).status, 303)
	assert.equal((await out({ 'sec-fetch-site': 'same-origin' })).status, 303)
})

test('a member app keeps the first id it opened with', async () => {
	const store = new MemorySessions()
	assert.equal(await store.pinApp('birds'), 'birds')
	// A later document naming another app (someone else's, approved for this address) loses.
	assert.equal(await store.pinApp('mallory'), 'birds')
})

test('owner apps require explicit gateway clients and exact origins', () => {
	for (const GATEWAY_CLIENTS of ['', '*', 'one,', 'a b', ' , '])
		assert.throws(() => networkConfig({ ...ENV, GATEWAY_CLIENTS }))
	assert.deepEqual(
		networkConfig({ ...ENV, GATEWAY_CLIENTS: 'test-a, test-b' })
			?.gatewayClients,
		['test-a', 'test-b'],
	)
	assert.deepEqual(networkConfig(MEMBER)?.gatewayClients, [])
	for (const PUBLIC_URL of [
		'http://localhost:8080',
		'https://localhost',
		'https://user@notes.example.com',
		APP + '/other',
		APP + '?query',
		APP + '#a',
	])
		assert.throws(() => networkConfig({ ...ENV, PUBLIC_URL }))
	assert.equal(
		networkConfig({
			...ENV,
			PUBLIC_URL: 'http://localhost:8080',
			NODE_ENV: 'development',
		})?.publicUrl,
		'http://localhost:8080',
	)
	assert.throws(() =>
		networkConfig({ ...ENV, AUTH_ISSUER: 'http://idp.example.com' }),
	)
	assert.throws(() =>
		networkConfig({ ...ENV, AUTH_STATE_SECRET: 'a'.repeat(65) }),
	)
})

test('cookie runs require same-origin evidence, including on a sibling site', async () => {
	const t = harness()
	const { session } = await signIn(t)
	assert.ok(session)
	for (const origin of ['', 'https://elsewhere.example.com', 'null']) {
		const response = await h.run(
			t.net,
			new Request(APP + '/api/run', {
				method: 'POST',
				headers: { cookie: session, ...(origin && { origin }) },
				body: JSON.stringify({ q: 'whoami', expect: 'read' }),
			}),
		)
		assert.equal(response.status, 403)
	}
})
