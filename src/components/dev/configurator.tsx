'use client'
import { GitHubHandoff } from './github-handoff'
import { ArtworkInput } from './artwork-input'
import {
	DesignConfigurator,
	ConfiguratorTrigger,
} from '@montymi/designkit/configurator'
import '@montymi/designkit/configurator/styles.css'
import { validateSnapshot, type Snapshot } from '@/lib/github/snapshot'
import { readSaved, writeSaved } from '@/lib/github/saved'
import { useEffect, useState } from 'react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import { starterKit, downloadBytes } from '@/lib/starter-kit'
import site from '@/config/site.json'
import brandSource from '@/config/brand.json'
import { publishBrand } from '@/components/site/brand-preview'
import source from '@/design-system/tokens.json'
import { validateTokens } from '@/design-system/format.mjs'
import { publishPreview } from '@/design-system/preview'
import type { DesignTokens, ColorMode } from '@/design-system/types'

const storageKey = 'coast.dev.ui-draft'
function initialTokens(): DesignTokens {
	try {
		const saved = localStorage.getItem(storageKey)
		if (saved) return validateTokens(JSON.parse(saved))
	} catch {}
	return structuredClone(source)
}

function Editor({ initialSaved }: { initialSaved: Snapshot | null }) {
	const [tokens, setTokens] = useState<DesignTokens>(() => {
		try {
			const draft = localStorage.getItem(storageKey)
			if (draft) return validateTokens(JSON.parse(draft))
		} catch {}
		return initialSaved?.tokens ?? initialTokens()
	})
	const { resolvedTheme, setTheme } = useTheme()
	const [mode, setMode] = useState<ColorMode>(
		resolvedTheme === 'dark' ? 'dark' : 'light',
	)
	const [status, setStatus] = useState('')
	const [saving, setSaving] = useState(false)
	const [flowBusy, setFlowBusy] = useState(false)
	const [uploading, setUploading] = useState({ logo: false, avatar: false })
	const [artworkReset, setArtworkReset] = useState(0)
	const preparing = uploading.logo || uploading.avatar
	const [brand, setBrand] = useState(
		initialSaved?.brand ?? { ...brandSource, name: site.name },
	)
	const [resume, setResume] = useState('')
	const [repo, setRepo] = useState('')
	const snapshot: Snapshot = { version: 1, tokens, brand }
	async function saveConfiguration(): Promise<Snapshot> {
		setSaving(true)
		try {
			const saved = validateSnapshot(snapshot)
			await writeSaved(saved)
			setBrand(saved.brand)
			setTokens(saved.tokens)
			setStatus('Configuration saved in this browser.')
			return saved
		} catch {
			setStatus(
				'Could not save in this browser. Check storage permissions or use Download starter kit.',
			)
			throw Error(
				'Could not save in this browser. Check storage permissions or use Download starter kit.',
			)
		} finally {
			setSaving(false)
		}
	}
	const isDev = process.env.NODE_ENV === 'development'
	useEffect(() => publishBrand(brand), [brand])
	async function exportKit() {
		setSaving(true)
		try {
			downloadBytes(
				await starterKit(tokens, brand, resume),
				'coast-starter.zip',
				'application/zip',
			)
			setStatus('Kit downloaded. Apply it to your fork before deploying.')
		} catch {
			setStatus('Could not export. Try a smaller image.')
		} finally {
			setSaving(false)
		}
	}
	const repoMatch = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/?$/.exec(repo)
	const repoUrl = repoMatch
		? `https://github.com/${repoMatch[1]}/${repoMatch[2]}`
		: ''
	const [open, setOpen] = useState(false)
	useEffect(() => {
		const asked = window as { coastCustomize?: boolean }
		const open = () => {
			asked.coastCustomize = false
			setOpen(true)
		}
		window.addEventListener('coast:customize', open)
		// A click made before this loaded (it loads lazily) still opens it.
		if (
			asked.coastCustomize ||
			new URLSearchParams(location.search).has('github')
		)
			open()
		return () => window.removeEventListener('coast:customize', open)
	}, [])
	useEffect(() => {
		publishPreview(tokens)
		try {
			localStorage.setItem(storageKey, JSON.stringify(tokens))
		} catch {}
	}, [tokens])
	function reset() {
		setTokens(structuredClone(source))
		setBrand({ ...brandSource, name: site.name })
		setArtworkReset((current) => current + 1)
		setResume('')
		try {
			localStorage.removeItem(storageKey)
		} catch {}
		setStatus('Preview reset to the project settings.')
	}
	async function save() {
		setSaving(true)
		setStatus('Saving…')
		try {
			const response = await fetch('/api/dev/tokens', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(tokens),
			})
			const result = await response.json()
			if (!response.ok) throw new Error(result.error || 'Save failed.')
			try {
				localStorage.removeItem(storageKey)
			} catch {}
			setStatus('Saved to src/design-system/tokens.json. CSS regenerated.')
		} catch (error) {
			setStatus(
				error instanceof Error
					? error.message
					: 'Could not save. Download the JSON instead.',
			)
		} finally {
			setSaving(false)
		}
	}
	return (
		<>
			<ConfiguratorTrigger
				onClick={() => setOpen(true)}
				badge={isDev ? 'DEV' : 'MAKE YOURS'}
			/>
			<DesignConfigurator
				tokens={tokens}
				onChange={setTokens}
				baseline={source}
				mode={mode}
				onModeChange={(next) => {
					setMode(next)
					setTheme(next)
				}}
				open={open}
				onOpenChange={setOpen}
				eyebrow={isDev ? 'LOCAL EDITOR' : 'YOUR SITE STARTS HERE'}
				description='Customize your site, then continue with GitHub. We save your latest design before sign-in and apply it to your new repository. Your resume is excluded.'
				disabled={flowBusy}
				status={status}
				onStatus={setStatus}
				onReset={reset}
				beforeFields={
					<>
						<fieldset>
							<legend>Identity & artwork</legend>
							<label className='config-label'>
								Site name
								<input
									className='input'
									maxLength={80}
									value={brand.name}
									onChange={(e) =>
										setBrand((current) => ({
											...current,
											name: e.target.value,
										}))
									}
								/>
							</label>
							{(['logo', 'avatar'] as const).map((kind) => (
								<ArtworkInput
									key={`${kind}-${artworkReset}`}
									kind={kind}
									value={brand[kind]}
									onChange={(value) =>
										setBrand((current) => ({ ...current, [kind]: value }))
									}
									onStatus={setStatus}
									onPendingChange={(pending) =>
										setUploading((current) =>
											current[kind] === pending
												? current
												: { ...current, [kind]: pending },
										)
									}
								/>
							))}
							<p className='form-hint'>
								PNG, JPEG, WebP · up to 2 MB. Logo generates the favicon, Apple
								icon, PWA icons, and share image when you apply your kit.
							</p>
						</fieldset>
						<fieldset>
							<legend>Resume → agent brief</legend>
							<label className='config-label'>
								Resume text
								<textarea
									className='input'
									rows={4}
									maxLength={30000}
									value={resume}
									onChange={(e) => setResume(e.target.value)}
								/>
							</label>
							<label className='config-label'>
								Import resume (.txt or .md)
								<input
									type='file'
									accept='.txt,.md,text/plain,text/markdown'
									onChange={async (e) => {
										const file = e.target.files?.[0]
										if (!file) return
										if (file.size > 60000) {
											setStatus('Use a text resume under 60 KB.')
											return
										}
										setResume((await file.text()).slice(0, 30000))
										setStatus('Resume imported locally.')
									}}
								/>
							</label>
							<p className='form-hint'>
								Optional. Your kit includes PERSONALIZE.md for Codex or another
								coding agent. No resume is uploaded or sent to an AI service.
							</p>
						</fieldset>
					</>
				}
				afterFields={
					<details className='export-options'>
						<summary>Downloads & deployment tools</summary>{' '}
						<fieldset>
							<legend>Fork → personalize → deploy</legend>
							<ol className='config-steps'>
								<li>Save your kit and fork on GitHub.</li>
								<li>
									In your fork: npm ci, then npm run customize --
									/path/to/coast-starter.zip.
								</li>
								<li>Review, commit, and push. Import your fork into Vercel.</li>
							</ol>
							<label className='config-label'>
								Your fork URL
								<input
									className='input'
									type='url'
									placeholder='https://github.com/you/your-site'
									value={repo}
									onChange={(e) => setRepo(e.target.value)}
								/>
							</label>
							{repoUrl && (
								<div className='config-links'>
									<p className='form-hint'>
										In Vercel, choose Import Git Repository and select{' '}
										{repoUrl.replace('https://github.com/', '')}.
									</p>
									<a
										href={`https://codespaces.new/${repoMatch![1]}/${repoMatch![2]}`}
										target='_blank'
										rel='noopener noreferrer'
									>
										Open fork in Codespaces ↗
									</a>
									<a
										href='https://vercel.com/new'
										target='_blank'
										rel='noopener noreferrer'
									>
										Deploy your fork on Vercel ↗
									</a>
								</div>
							)}
						</fieldset>
					</details>
				}
				exportActions={
					<>
						{isDev && (
							<Button
								disabled={saving || preparing}
								onClick={() => void save()}
							>
								Save tokens locally
							</Button>
						)}
						<Button
							disabled={saving || preparing}
							variant='secondary'
							onClick={() => void exportKit()}
						>
							Download starter kit
						</Button>
					</>
				}
				footer={
					<GitHubHandoff
						snapshot={snapshot}
						preparing={preparing}
						onSave={saveConfiguration}
						onBusyChange={setFlowBusy}
					/>
				}
			/>
		</>
	)
}

export default function Configurator() {
	const [loaded, setLoaded] = useState<{ snapshot: Snapshot | null } | null>(
		null,
	)
	useEffect(() => {
		let active = true
		readSaved()
			.then((snapshot) => {
				if (active) setLoaded({ snapshot })
			})
			.catch(() => {
				if (active) setLoaded({ snapshot: null })
			})
		return () => {
			active = false
		}
	}, [])
	return loaded ? <Editor initialSaved={loaded.snapshot} /> : null
}
