import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'
import withSerwistInit from '@serwist/next'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')
const withSerwist = withSerwistInit({
	swSrc: 'src/sw.ts',
	swDest: 'public/sw.js',
	disable: process.env.NODE_ENV !== 'production',
	globPublicPatterns: ['**/*', '!**/*.map'],
})
const nextConfig: NextConfig = {
	reactStrictMode: true,
	transpilePackages: ['@montymi/designkit'],
	// The montymi network's app card (src/network): served by a route, at the address the
	// network reads it from. 404 unless MONTYMI_TRACK=owner.
	async rewrites() {
		return [
			{ source: '/.well-known/montymi.json', destination: '/api/montymi-card' },
		]
	},
}
export default withSerwist(withNextIntl(nextConfig))
