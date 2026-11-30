// The template's sign-in check agrees with Charon on every signed example: the same file
// Charon's tests write (charon auth-mcp/tests/signin_vectors.rs) and authkit runs
// (charon authkit/tests/test_vectors.py). Copied from charon at e3b9099.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
	catalogKey,
	checkSignin,
	ConfigError,
} from '../../src/network/signin.ts'

const V = JSON.parse(
	readFileSync(new URL('./vectors/signin.json', import.meta.url), 'utf8'),
)

for (const c of V.cases) {
	test(`${c.accept ? 'accepts' : 'refuses'}: ${c.name}`, () => {
		const key = catalogKey(V.delegation, V.network_key, V.did, V.now)
		const check = () =>
			checkSignin(c.doc, key, V.did, V.app, V.url, V.now, V.issuer)
		if (c.accept) assert.equal(check().clientId, c.doc.client_id)
		else assert.throws(check, ConfigError)
	})
}
