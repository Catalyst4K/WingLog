import { render, screen } from '@testing-library/react'
import { Suspense, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { lazyView } from './lazy-view'

const Hello = ({ name }: { name: string }): React.JSX.Element => <p>hello {name}</p>

describe('lazyView', () => {
  it('renders at once, without the fallback, once preloaded', async () => {
    const { View, preload } = lazyView(() => Promise.resolve({ default: Hello }))
    await preload()
    render(
      <Suspense fallback={<p>loading</p>}>
        <View name="pilot" />
      </Suspense>
    )
    expect(screen.getByText('hello pilot')).toBeInTheDocument()
    expect(screen.queryByText('loading')).not.toBeInTheDocument()
  })

  it('shows the fallback, then the view, when it renders before the preload', async () => {
    const { View } = lazyView(() => Promise.resolve({ default: Hello }))
    render(
      <Suspense fallback={<p>loading</p>}>
        <View name="pilot" />
      </Suspense>
    )
    expect(screen.getByText('loading')).toBeInTheDocument()
    expect(await screen.findByText('hello pilot')).toBeInTheDocument()
  })

  it('keeps the view it first showed, so what that view holds survives the next redraw', async () => {
    // Real fault: a page opened before the preload was built again on its parent's next redraw, which lost the route Home had handed
    // to Dispatch (the parent forgets it once taken).
    function Keeps({ handed }: { handed: string }): React.JSX.Element {
      const [kept] = useState(handed)
      return <p>kept {kept}</p>
    }
    // The code arrives before React has started the page over, so the view it commits is still the one that waited. A thenable that
    // answers at once stands in for that: on a slow machine a real load can land in the middle of the render.
    const arrived = <T,>(value: T): Promise<T> =>
      ({ then: (done: (value: T) => unknown) => arrived(done(value)) }) as unknown as Promise<T>
    const { View } = lazyView(() => arrived({ default: Keeps }))
    const page = (handed: string): React.JSX.Element => (
      <Suspense fallback={<p>loading</p>}>
        <View handed={handed} />
      </Suspense>
    )
    const { rerender } = render(page('EGCC'))
    expect(await screen.findByText('kept EGCC')).toBeInTheDocument()
    rerender(page(''))
    expect(screen.getByText('kept EGCC')).toBeInTheDocument()
  })
})
