/**
 * The montymi network, if this deployment joins it. Off unless `MONTYMI_TRACK` is set, so a fork
 * that is only a website stays one. `npm run network` writes these for you.
 *
 *   MONTYMI_TRACK      owner: the network owner's app, admitted to Styx (the gateway reaches it
 *                        through its language, at /.well-known/montymi.json);
 *                      member: a member's own app, published to Lethe (no language).
 *                      A fork can commit `{"track": "member"}` in src/config/network.json instead.
 *   MONTYMI_APP_ID     Owner: its card's id. Member: optional, since Charon gives the id out when
 *                        it publishes the app and the app reads it back by its own address.
 *   PUBLIC_URL         Its address, https://… (the sign-in callback is PUBLIC_URL/api/auth/callback).
 *                        On Vercel it defaults to the project's production address.
 *   AUTH_STATE_SECRET  64 hex characters (32 random bytes): signs the sign-in cookie. Optional:
 *                        without it one is made once and kept in the database.
 *   DATABASE_URL       Postgres: sessions are kept there, so a sign-out at Styx or Lethe ends them.
 *   GATEWAY_CLIENTS    Owner only: the gateway's client id(s) whose tokens `run` accepts
 *                      (required per environment, never inherited).
 *   AUTH_NETWORK_KEY, AUTH_CHARON_URL, AUTH_ISSUER
 *                      Pinned to montymi's network key, Charon and the track's issuer (Styx or
 *                      Lethe); change them only for another network.
 */
import { APP_ID } from '@montymi/authkit/id'
import {
	CHARON_URL,
	LETHE_ISSUER,
	NETWORK_KEY,
	STYX_ISSUER,
} from '@montymi/authkit/signin'

export type Track = 'owner' | 'member'

export type NetworkConfig = {
	track: Track
	/** Null for a member's app that reads its id from Charon by its address. */
	appId: string | null
	publicUrl: string
	/** Null: made once and kept in the database (sessions.ts). */
	stateSecret: Buffer | null
	databaseUrl: string
	networkKey: string
	charonUrl: string
	issuer: string
	gatewayClients: string[]
}

export class SettingsError extends Error {}

/** Keep callback and trust roots independent of request headers and deployment aliases. */
function origin(name: string, raw: string, development: boolean): string {
	const value = raw.replace(/\/$/, '')
	let url: URL
	try {
		url = new URL(value)
	} catch {
		throw new SettingsError(name + ' must be an HTTPS origin')
	}
	const local =
		['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
		url.hostname.endsWith('.localhost')
	if (
		url.origin !== value ||
		(local && !development) ||
		(url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
	)
		throw new SettingsError(
			name + ' must be an HTTPS origin (localhost only in development)',
		)
	return value
}

/** The settings, `null` when the network is off; throws `SettingsError` when they are wrong. */
export function networkConfig(
	env: Record<string, string | undefined> = process.env,
	committed: { track?: unknown } = {},
): NetworkConfig | null {
	const get = (k: string) => (env[k] ?? '').trim()
	const track =
		get('MONTYMI_TRACK') ||
		(typeof committed.track === 'string' ? committed.track.trim() : '')
	if (!track) return null
	if (track !== 'owner' && track !== 'member')
		throw new SettingsError('MONTYMI_TRACK is owner or member')
	const appId = get('MONTYMI_APP_ID')
	if (appId ? !APP_ID.test(appId) : track === 'owner')
		throw new SettingsError(
			'MONTYMI_APP_ID: 2 to 31 lowercase letters, digits or -',
		)
	// Vercel names the production host (no scheme); a preview's own address is never used, so
	// sign-in works only at the address that was published.
	const vercel = get('VERCEL_PROJECT_PRODUCTION_URL')
	const development =
		get('NODE_ENV') === 'development' &&
		!get('VERCEL') &&
		!get('RAILWAY_ENVIRONMENT')
	const publicUrl = origin(
		'PUBLIC_URL',
		get('PUBLIC_URL') || (vercel ? `https://${vercel}` : ''),
		development,
	)
	const issuer = origin(
		'AUTH_ISSUER',
		get('AUTH_ISSUER') || (track === 'owner' ? STYX_ISSUER : LETHE_ISSUER),
		development,
	)
	const charonUrl = origin(
		'AUTH_CHARON_URL',
		get('AUTH_CHARON_URL') || CHARON_URL,
		development,
	)
	const secret = get('AUTH_STATE_SECRET')
	if (secret && !/^(?:[0-9a-f]{2}){32,}$/i.test(secret))
		throw new SettingsError('AUTH_STATE_SECRET: 64 or more hex characters')
	const databaseUrl = get('DATABASE_URL')
	if (!databaseUrl)
		throw new SettingsError('DATABASE_URL: sessions are kept in Postgres')
	const clients =
		track === 'owner'
			? get('GATEWAY_CLIENTS')
					.split(',')
					.map((client) => client.trim())
			: []
	if (clients.some((client) => !client || /[\s*]/.test(client)))
		throw new SettingsError(
			'GATEWAY_CLIENTS must name the gateway clients for this environment',
		)
	return {
		track,
		appId: appId || null,
		publicUrl,
		stateSecret: secret ? Buffer.from(secret, 'hex') : null,
		databaseUrl,
		networkKey: get('AUTH_NETWORK_KEY') || NETWORK_KEY,
		charonUrl,
		issuer,
		gatewayClients: clients,
	}
}
