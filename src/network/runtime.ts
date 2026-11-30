/**
 * The network as this server runs it: settings from the environment, sessions in Postgres, and
 * the sign-in read from Charon. Sign-in is tried at most once a minute until Charon serves this
 * app's ids (before admission or publication), then opens by itself, with no redeploy. A verified
 * document is kept: when it expires a fresh one is read, and if Charon can't be reached then, the
 * last verified one stays in use (its signature was checked; Charon being down never closes
 * sign-in).
 */
import { Pool } from 'pg'
import messages from '../../messages/en.json'
import pkg from '../../package.json'
import site from '../config/site.json'
import { networkConfig } from './config.ts'
import type { Network } from './handlers.ts'
import { type Auth, discover, remoteKeys } from './oidc.ts'
import { PostgresSessions, type SessionStore } from './sessions.ts'
import { readSignin } from './signin.ts'

const RETRY_S = 60

type State = { auth: Auth | null; triedAt: number; store: SessionStore | null }
const g = globalThis as typeof globalThis & { __montymi?: State }
const state: State = (g.__montymi ??= {
	auth: null,
	triedAt: -Infinity,
	store: null,
})

const now = () => Date.now() / 1000

async function build(): Promise<Auth> {
	const c = networkConfig()!
	const signin = await readSignin({
		app: c.appId,
		url: c.publicUrl,
		networkKey: c.networkKey,
		issuer: c.issuer,
		charonUrl: c.charonUrl,
	})
	const provider = await discover(signin.issuer)
	return {
		app: c.appId,
		signin,
		provider,
		redirectUri: `${c.publicUrl}/api/auth/callback`,
		stateSecret: c.stateSecret,
		keys: remoteKeys(provider.jwks_uri),
		fetch,
	}
}

export const network: Network = {
	get config() {
		return networkConfig()
	},
	site: {
		name: site.name,
		about:
			(process.env.MONTYMI_ABOUT ?? '').trim() || messages.Metadata.description,
		repository: site.repository,
		version: pkg.version,
	},
	store() {
		state.store ??= new PostgresSessions(
			new Pool({ connectionString: networkConfig()!.databaseUrl, max: 3 }),
		)
		return state.store
	},
	async auth() {
		const fresh = state.auth && state.auth.signin.expiresAt > now()
		if (fresh) return state.auth
		if (now() - state.triedAt < RETRY_S) return state.auth
		state.triedAt = now()
		try {
			state.auth = await build()
		} catch (e) {
			console.warn(`montymi: sign-in not available: ${(e as Error).message}`)
		}
		return state.auth
	},
	now,
}
