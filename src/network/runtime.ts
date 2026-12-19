/**
 * The network as this server runs it: settings from the environment, sessions in Postgres, and
 * the sign-in read from Charon. Sign-in is tried at most once a minute until Charon serves this
 * app's ids (before admission or publication), then opens by itself, with no redeploy. A verified
 * document is held for at most one minute and never beyond its signed expiry. If Charon is
 * unavailable when a check is due, sign-in and access wait for a fresh registration.
 */
import { Pool } from 'pg'
import messages from '../../messages/en.json'
import pkg from '../../package.json'
import committed from '../config/network.json'
import site from '../config/site.json'
import { networkConfig } from './config.ts'
import { registration } from './registration.ts'
import type { Network } from './handlers.ts'
import { type Auth, discover, remoteKeys } from '@montymi/authkit/oidc'
import { PostgresSessions, type SessionStore } from '@montymi/authkit/sessions'
import { ConfigError, readSignin } from '@montymi/authkit/signin'

const now = () => Date.now() / 1000

type State = {
	auth: Network['auth']
	store: SessionStore | null
}
const g = globalThis as typeof globalThis & { __montymi?: State }
const state: State = (g.__montymi ??= {
	auth: registration(build, now),
	store: null,
})

async function build(): Promise<Auth> {
	const c = networkConfig(process.env, committed)!
	const signin = await readSignin({
		app: c.appId,
		url: c.publicUrl,
		networkKey: c.networkKey,
		issuer: c.issuer,
		charonUrl: c.charonUrl,
	})
	// Found by address: the first id it opened with is the only one it takes (sessions.ts).
	if (c.appId === null) {
		const pinned = await network.store().pinApp(signin.app)
		if (pinned !== signin.app)
			throw new ConfigError(
				`Charon names ${signin.app} for this address, but this app opened as ${pinned}; set MONTYMI_APP_ID to change it`,
			)
	}
	const provider = await discover(signin.issuer)
	return {
		app: signin.app,
		signin,
		provider,
		redirectUri: `${c.publicUrl}/api/auth/callback`,
		stateSecret: c.stateSecret ?? (await network.store().stateSecret()),
		keys: remoteKeys(provider.jwks_uri),
		fetch,
	}
}

export const network: Network = {
	get config() {
		return networkConfig(process.env, committed)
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
			new Pool({
				connectionString: networkConfig(process.env, committed)!.databaseUrl,
				max: 3,
			}),
		)
		return state.store
	},
	auth: state.auth,
	now,
}
