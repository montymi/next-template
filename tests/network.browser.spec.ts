// What a visitor sees of the montymi network in the header, at each step of an app's life:
// off (a plain website), not on montymi yet, waiting, expired, open, signed in, and turned away.
// /api/auth/me is answered here for each step; the routes behind it are tested in
// tests/network/handlers.test.ts.
import { expect, type Page, test } from '@playwright/test'

const CHARON = 'https://charon.montymi.com'
const ADDRESS = 'https://birds.example.com'
const publishLink = `${CHARON}/publish?${new URLSearchParams({
	app_id: 'coast',
	name: 'Coast',
	about: 'A considered starter.',
	url: ADDRESS,
})}`

async function answerMe(page: Page, me: Record<string, unknown>) {
	await page.route('**/api/auth/me', (route) => route.fulfill({ json: me }))
}

const header = (page: Page) => page.locator('.header-tools')

test.use({ serviceWorkers: 'block' })

test('a plain website shows nothing of the network', async ({ page }) => {
	// The real route: this build has no network settings.
	const me = await page.request.get('/api/auth/me')
	expect(await me.json()).toEqual({ network: 'off' })
	await page.goto('/')
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
	await expect(header(page).getByText(/sign in|montymi/i)).toHaveCount(0)
})

test('a fork not on montymi yet says so and links to the filled-in publish form', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		status: 'none',
		publish: publishLink,
	})
	await page.goto('/')
	await expect(header(page).getByText('Not on montymi yet')).toBeVisible()
	const publish = header(page).getByRole('link', { name: 'Publish to montymi' })
	await expect(publish).toBeVisible()
	const href = new URL((await publish.getAttribute('href'))!)
	expect(href.origin + href.pathname).toBe(`${CHARON}/publish`)
	expect(href.searchParams.get('url')).toBe(ADDRESS)
	expect(href.searchParams.get('app_id')).toBe('coast')
	// Not open yet: no way to sign in here.
	await expect(header(page).getByRole('link', { name: 'Sign in' })).toHaveCount(
		0,
	)
})

test('while the request waits, the header says so and offers nothing to press', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		status: 'waiting',
	})
	await page.goto('/')
	await expect(header(page).getByText('Waiting for approval')).toBeVisible()
	await expect(header(page).getByRole('link')).toHaveCount(0)
})

for (const [status, text] of [
	['expired', 'The request to publish expired'],
	['not_approved', 'Not approved to publish'],
] as const)
	test(`${status}: the header says so and offers to ask again`, async ({
		page,
	}) => {
		await answerMe(page, {
			network: 'closed',
			track: 'member',
			signedIn: false,
			status,
			publish: publishLink,
		})
		await page.goto('/')
		await expect(header(page).getByText(text)).toBeVisible()
		await expect(
			header(page).getByRole('link', { name: 'Ask again' }),
		).toHaveAttribute('href', publishLink)
	})

test('a publish link to anywhere but Charon is never shown', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		status: 'none',
		publish: 'https://evil.example/publish?url=x',
	})
	await page.goto('/')
	await expect(header(page).getByText('Not on montymi yet')).toBeVisible()
	await expect(header(page).getByRole('link')).toHaveCount(0)
})

test('an unknown status falls back to the plain sentence', async ({ page }) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		status: '<img src=x onerror=alert(1)>',
	})
	await page.goto('/')
	await expect(header(page).getByText('Sign-in opens soon')).toBeVisible()
	await expect(header(page).locator('img')).toHaveCount(0)
})

test('once open, signing in starts at the page the visitor is on', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'open',
		track: 'member',
		signedIn: false,
		roles: [],
	})
	await page.goto('/design-system')
	const signIn = header(page).getByRole('link', { name: 'Sign in' })
	await expect(signIn).toBeVisible()
	await expect(signIn).toHaveAttribute(
		'href',
		`/api/auth/start?return_to=${encodeURIComponent('/design-system')}`,
	)
})

test('signed in, the header offers to sign out with a form post', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'open',
		track: 'member',
		signedIn: true,
		roles: ['player'],
	})
	let posted = false
	await page.route('**/api/auth/logout', async (route) => {
		posted = route.request().method() === 'POST'
		await route.fulfill({ status: 303, headers: { location: '/' } })
	})
	await page.goto('/')
	await header(page).getByRole('button', { name: 'Sign out' }).click()
	await expect.poll(() => posted).toBe(true)
})

for (const [why, text] of [
	['no_role', 'This account isn’t let in yet'],
	['expired', 'That sign-in took too long'],
	['failed', 'Sign-in didn’t finish'],
] as const)
	test(`turned away (${why}): the visitor is told why in words`, async ({
		page,
	}) => {
		await answerMe(page, {
			network: 'open',
			track: 'member',
			signedIn: false,
			roles: [],
		})
		await page.goto(`/?signin=${why}`)
		await expect(page.getByRole('status')).toContainText(text)
	})

test('a made-up reason in the address is never shown', async ({ page }) => {
	await answerMe(page, {
		network: 'open',
		track: 'member',
		signedIn: false,
		roles: [],
	})
	await page.goto('/?signin=you_have_been_hacked')
	await expect(
		header(page).getByRole('link', { name: 'Sign in' }),
	).toBeVisible()
	await expect(page.locator('.network-notice')).toHaveCount(0)
})

test('the status reads in the visitor’s language and fits the header', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		status: 'expired',
		publish: publishLink,
	})
	await page.goto('/es')
	await expect(
		header(page).getByText('La solicitud de publicación caducó'),
	).toBeVisible()
	await expect(
		header(page).getByRole('link', { name: 'Pedirlo de nuevo' }),
	).toBeVisible()
	// No sideways scrolling, even on a phone with the longest status.
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	)
	expect(overflow).toBeLessThanOrEqual(0)
})
