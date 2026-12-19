import type { Auth } from '@montymi/authkit/oidc'

const CHECK_S = 60

/** Cache a verified registration until its signed expiry or the next retirement check.
 * A failed or slow lookup never extends the previous registration. */
export function registration(build: () => Promise<Auth>, now: () => number) {
	let current: Auth | null = null
	let nextCheck = -Infinity
	let pending: Promise<void> | null = null

	async function refresh(start: number) {
		current = null
		nextCheck = start + CHECK_S
		try {
			const candidate = await build()
			const deadline = Math.min(nextCheck, candidate.signin.expiresAt)
			if (now() < deadline) {
				current = candidate
				nextCheck = deadline
			}
		} catch {
			console.warn('montymi: sign-in registration unavailable')
		}
	}

	return async (): Promise<Auth | null> => {
		const at = now()
		if (!pending && at >= nextCheck) {
			pending = refresh(at).finally(() => {
				pending = null
			})
		}
		if (pending) await pending
		return now() < nextCheck ? current : null
	}
}
