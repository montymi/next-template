'use client'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { CHARON_URL } from '@/network/constants'

type Me =
	| { network: 'off' }
	| {
			network: 'open' | 'closed'
			signedIn: boolean
			/** A member's app while closed: where it stands at Charon. */
			status?: string
			/** Charon's publish form, filled in (only when asking is the next step). */
			publish?: string
	  }

const STATUS = [
	'none',
	'waiting',
	'setting_up',
	'expired',
	'not_approved',
	'unpublished',
] as const
type Status = (typeof STATUS)[number]
const isStatus = (s: unknown): s is Status => STATUS.includes(s as Status)

/** Only a link to Charon's own publish page is followed (never another address). */
const charonLink = (href: unknown) => {
	try {
		const u = new URL(String(href))
		return u.origin === new URL(CHARON_URL).origin && u.pathname === '/publish'
			? u.href
			: null
	} catch {
		return null
	}
}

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
		const status = isStatus(me.status) ? me.status : null
		const publish = charonLink(me.publish)
		return (
			<>
				<span className='network-closed' aria-disabled='true'>
					{status ? t(`status.${status}`) : t('opensSoon')}
				</span>
				{publish ? (
					<a className='button button--secondary' href={publish}>
						{status === 'none' ? t('publish') : t('askAgain')}
					</a>
				) : null}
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
