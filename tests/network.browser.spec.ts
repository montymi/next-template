// What a visitor sees of the montymi network in the header: off (a plain website), closed (one
// plain sentence, whatever stage the app is at), open, signed in, and turned away.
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

// Whatever stage the app is at with Charon, visitors see one plain sentence and nothing to
// press: where it stands is its owner's business (the fork's hand-off and Charon's Your apps).
for (const extra of [
	{},
	{ status: 'none', publish: publishLink },
	{ status: 'waiting' },
	{ status: 'expired', publish: publishLink },
	{
		status: '<img src=x onerror=alert(1)>',
		publish: 'https://evil.example/publish',
	},
])
	test(`closed, visitors see only that sign-in is coming (${JSON.stringify(extra).slice(0, 40)})`, async ({
		page,
	}) => {
		await answerMe(page, {
			network: 'closed',
			track: 'member',
			signedIn: false,
			roles: [],
			...extra,
		})
		await page.goto('/')
		await expect(header(page).getByText('Sign-in opens soon')).toBeVisible()
		await expect(header(page).getByRole('link')).toHaveCount(0)
		await expect(
			header(page).getByText(/montymi|approval|publish/i),
		).toHaveCount(0)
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

test('closed, the sentence reads in the visitor’s language and fits the header', async ({
	page,
}) => {
	await answerMe(page, {
		network: 'closed',
		track: 'member',
		signedIn: false,
		roles: [],
	})
	await page.goto('/es')
	await expect(header(page).locator('.network-closed')).not.toHaveText(
		'Sign-in opens soon',
	)
	await expect(header(page).locator('.network-closed')).toBeVisible()
	// No sideways scrolling on a phone.
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth,
	)
	expect(overflow).toBeLessThanOrEqual(0)
})
