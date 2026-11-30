/**
 * The montymi network, if this deployment joins it. Off unless `MONTYMI_TRACK` is set, so a fork
 * that is only a website stays one. `npm run network` writes these for you.
 *
 *   MONTYMI_TRACK      owner: the network owner's app, admitted to Styx (the gateway reaches it
 *                        through its language, at /.well-known/montymi.json);
 *                      member: a member's own app, published to Lethe (no language).
 *   MONTYMI_APP_ID     The app's id: its card's id (owner) or the id it was published under.
 *   PUBLIC_URL         Its address, https://… (the sign-in callback is PUBLIC_URL/api/auth/callback).
 *   AUTH_STATE_SECRET  64 hex characters (32 random bytes): signs the sign-in cookie.
 *   DATABASE_URL       Postgres: sessions are kept there, so a sign-out at Styx or Lethe ends them.
 *   GATEWAY_CLIENTS    Owner only: the gateway's client id(s) whose tokens `run` accepts
 *                      (default: montymi's gateway).
 *   AUTH_NETWORK_KEY, AUTH_CHARON_URL, AUTH_ISSUER
 *                      Pinned to montymi's network key, Charon and the track's issuer (Styx or
 *                      Lethe); change them only for another network.
 */
import { CHARON_URL, LETHE_ISSUER, NETWORK_KEY, STYX_ISSUER } from './signin.ts'

export type Track = 'owner' | 'member'

export type NetworkConfig = {
	track: Track
	appId: string
	publicUrl: string
	stateSecret: Buffer
	databaseUrl: string
	networkKey: string
	charonUrl: string
	issuer: string
	gatewayClients: string[]
}

/** montymi's gateway (connect.montymi.com): the client whose tokens an owner app's `run` takes. */
export const GATEWAY_CLIENT = '399603131329077177'

export class SettingsError extends Error {}

const ID = /^[a-z][a-z0-9-]{1,30}$/

/** The settings, `null` when the network is off; throws `SettingsError` when they are wrong. */
export function networkConfig(
	env: Record<string, string | undefined> = process.env,
): NetworkConfig | null {
	const get = (k: string) => (env[k] ?? '').trim()
	const track = get('MONTYMI_TRACK')
	if (!track) return null
	if (track !== 'owner' && track !== 'member')
		throw new SettingsError('MONTYMI_TRACK is owner or member')
	const appId = get('MONTYMI_APP_ID')
	if (!ID.test(appId))
		throw new SettingsError(
			'MONTYMI_APP_ID: 2 to 31 lowercase letters, digits or -',
		)
	const publicUrl = get('PUBLIC_URL').replace(/\/+$/, '')
	let url: URL
	try {
		url = new URL(publicUrl)
	} catch {
		throw new SettingsError('PUBLIC_URL is the app’s https address')
	}
	const local =
		url.hostname === 'localhost' || url.hostname.endsWith('.localhost')
	if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
		throw new SettingsError('PUBLIC_URL must be https (http only on localhost)')
	}
	const secret = get('AUTH_STATE_SECRET')
	if (!/^[0-9a-f]{64,}$/i.test(secret))
		throw new SettingsError('AUTH_STATE_SECRET: 64 or more hex characters')
	const databaseUrl = get('DATABASE_URL')
	if (!databaseUrl)
		throw new SettingsError('DATABASE_URL: sessions are kept in Postgres')
	const clients = (get('GATEWAY_CLIENTS') || GATEWAY_CLIENT)
		.split(',')
		.map((c) => c.trim())
		.filter(Boolean)
	return {
		track,
		appId,
		publicUrl,
		stateSecret: Buffer.from(secret, 'hex'),
		databaseUrl,
		networkKey: get('AUTH_NETWORK_KEY') || NETWORK_KEY,
		charonUrl: get('AUTH_CHARON_URL') || CHARON_URL,
		issuer:
			get('AUTH_ISSUER') || (track === 'owner' ? STYX_ISSUER : LETHE_ISSUER),
		gatewayClients: track === 'owner' ? clients : [],
	}
}
