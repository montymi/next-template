/**
 * The app's own language (charon docs/contracts/language.md): one sentence reads or changes one
 * thing. This is a starter that keeps the contract, so the app can be admitted on day one; replace
 * its verbs with your app's. Every verb here only reads. A verb that can change anything is a
 * `write`, and its sentences must say `effect: 'write'`: that is the line approvals are drawn on.
 */

export const LANGUAGE = 1
export const MAX_SENTENCE = 500

type Verb = {
	word: string
	kind: 'question' | 'command'
	effect: 'read' | 'write'
	about: string
	takes: 'nothing' | 'words'
}

export const VERBS: Verb[] = [
	{
		word: 'whoami',
		kind: 'question',
		effect: 'read',
		about: 'Who you are signed in as here.',
		takes: 'nothing',
	},
	{
		word: 'status',
		kind: 'question',
		effect: 'read',
		about: 'Whether the app is up, and its version.',
		takes: 'nothing',
	},
	{
		word: 'echo',
		kind: 'question',
		effect: 'read',
		about: 'Say your words back (a sentence with words after its verb).',
		takes: 'words',
	},
]

export type Token = {
	text: string
	at: number
	role: 'verb' | 'keyword' | 'field' | 'operator' | 'value' | 'number' | 'name'
}

export type Checked =
	| {
			ok: true
			language: 1
			verb: string
			kind: string
			effect: string
			canonical: string
			tokens: Token[]
			read_as: string[]
	  }
	| {
			ok: false
			language: 1
			tokens: Token[]
			error: { at: number; message: string; suggest: string[] }
	  }

export function grammar(name: string) {
	return {
		language: LANGUAGE,
		name,
		describe:
			'A sentence starts with a verb: whoami or status ask about you and the app, and echo says your words back. Nothing here changes anything.',
		verbs: VERBS.map(({ word, kind, effect, about }) => ({
			word,
			kind,
			effect,
			about,
		})),
		examples: ['whoami', 'status', 'echo hello world'],
		runs: { version: false, idempotency: false },
	}
}

/** Words with their positions, counted in Unicode code points as the contract says. */
function words(q: string): Token[] {
	const out: Token[] = []
	const chars = Array.from(q)
	let i = 0
	while (i < chars.length) {
		if (/\s/u.test(chars[i])) {
			i++
			continue
		}
		const start = i
		while (i < chars.length && !/\s/u.test(chars[i])) i++
		out.push({ text: chars.slice(start, i).join(''), at: start, role: 'value' })
	}
	return out
}

const refuse = (
	tokens: Token[],
	at: number,
	message: string,
	suggest: string[] = [],
): Checked => ({
	ok: false,
	language: LANGUAGE,
	tokens,
	error: { at, message, suggest },
})

/** What a sentence would do, run nothing (`check`), or why it isn't one. */
export function check(q: string): Checked {
	const length = Array.from(q).length
	if (length > MAX_SENTENCE)
		return refuse(
			[],
			MAX_SENTENCE,
			`A sentence is at most ${MAX_SENTENCE} characters.`,
		)
	const tokens = words(q)
	if (tokens.length === 0)
		return refuse(
			[],
			0,
			'Say something: start with whoami, status or echo.',
			VERBS.map((v) => v.word),
		)
	const first = tokens[0]
	const verb = VERBS.find((v) => v.word === first.text.toLowerCase())
	if (!verb) {
		const close = VERBS.filter((v) =>
			v.word.startsWith(first.text.toLowerCase().slice(0, 2)),
		).map((v) => v.word)
		return refuse(
			tokens,
			first.at,
			`"${first.text}" isn't a verb here. Start with whoami, status or echo.`,
			close,
		)
	}
	tokens[0] = { ...first, role: 'verb' }
	const rest = tokens.slice(1)
	if (verb.takes === 'nothing' && rest.length > 0) {
		return refuse(
			tokens,
			rest[0].at,
			`${verb.word} takes nothing after it. Type just "${verb.word}".`,
		)
	}
	if (verb.takes === 'words' && rest.length === 0) {
		return refuse(tokens, length, `Say the words to echo after "${verb.word}".`)
	}
	return {
		ok: true,
		language: LANGUAGE,
		verb: verb.word,
		kind: verb.kind,
		effect: verb.effect,
		canonical: [verb.word, ...rest.map((t) => t.text)].join(' '),
		tokens,
		read_as:
			first.text !== verb.word ? [`Read "${first.text}" as ${verb.word}`] : [],
	}
}

/** Run a checked sentence for the signed-in person: the app's own answer. */
export function answer(
	c: Extract<Checked, { ok: true }>,
	who: { subject: string; roles: string[] },
	version: string,
) {
	if (c.verb === 'whoami') return { subject: who.subject, roles: who.roles }
	if (c.verb === 'status') return { up: true, version }
	return { words: c.canonical.slice('echo '.length) }
}
