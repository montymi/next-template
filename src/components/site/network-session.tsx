'use client'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

type Me = { network: 'off' } | { network: 'open' | 'closed'; signedIn: boolean }

/**
 * Sign-in through the montymi network (src/network), when this deployment joins it: nothing
 * while the network is off, a plain sentence while sign-in is not open yet, else sign in or out.
 * A refused sign-in comes back as ?signin=<why>, said here in words.
 */
export function NetworkSession() {
	const t = useTranslations('Network')
	const [me, setMe] = useState<Me | null>(null)
	// Read once in the browser; nothing renders before /api/auth/me answers, so the server's
	// first render (no window) and the browser's match.
	const [why] = useState<string | null>(() => {
		if (typeof window === 'undefined') return null
		const reason = new URLSearchParams(window.location.search).get('signin')
		return reason && ['no_role', 'failed', 'expired', 'closed'].includes(reason)
			? reason
			: null
	})
	useEffect(() => {
		fetch('/api/auth/me', { cache: 'no-store' })
			.then((r) => (r.ok ? r.json() : { network: 'off' }))
			.then(setMe)
			.catch(() => setMe({ network: 'off' }))
	}, [])
	if (!me || me.network === 'off') return null
	const notice = why ? (
		<p className='network-notice' role='status'>
			{t(why)}
		</p>
	) : null
	if (me.network === 'closed') {
		// Visitors see only that sign-in is coming; the app's owner follows its progress on
		// montymi (Your apps), never here.
		return (
			<>
				<span className='network-closed'>{t('opensSoon')}</span>
				{notice}
			</>
		)
	}
	if (me.signedIn) {
		return (
			<form method='post' action='/api/auth/logout'>
				<button type='submit' className='button button--quiet'>
					{t('signOut')}
				</button>
			</form>
		)
	}
	const back = typeof window === 'undefined' ? '/' : window.location.pathname
	return (
		<>
			<a
				className='button button--secondary'
				href={`/api/auth/start?return_to=${encodeURIComponent(back)}`}
			>
				{t('signIn')}
			</a>
			{notice}
		</>
	)
}
