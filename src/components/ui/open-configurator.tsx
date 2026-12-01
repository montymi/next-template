'use client'
export function OpenConfigurator({ children }: { children: React.ReactNode }) {
	return (
		<button
			className='button button--primary'
			type='button'
			onClick={() => {
				// Remembered for the configurator, which loads lazily and may not listen yet.
				;(window as { coastCustomize?: boolean }).coastCustomize = true
				window.dispatchEvent(new Event('coast:customize'))
			}}
		>
			{children}
		</button>
	)
}
