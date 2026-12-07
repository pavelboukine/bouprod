import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Image } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { AssetPreview } from '@/media/asset-preview'
import type { AdminClient } from '@/lib/supabase'
import { organizationPageSize, searchOrganizations } from './queries'
import type { Organization, OrganizationLogo } from './queries'

export function LogoPreview({ client, logo, surface }: { client: AdminClient; logo: OrganizationLogo | null; surface?: 'light' | 'dark' }) {
  return <div className={`organization-logo${surface ? ' organization-logo-' + surface : ''}`}>
    {logo ? <AssetPreview client={client} asset={logo} detail={Boolean(surface)} /> :
      <div className="logo-placeholder"><Image size={22} aria-hidden /></div>}
  </div>
}

export function OrganizationStatus({ status }: { status: string }) {
  return <Badge variant="outline" className="project-status">{status}</Badge>
}

export function OrderButtons({ label, first, last, disabled, move }: {
  label: string; first: boolean; last: boolean; disabled: boolean; move: (direction: number) => void
}) {
  return <>
    <Button variant="outline" size="icon" disabled={disabled || first} aria-label={`Move ${label} earlier`} onClick={() => move(-1)}><ArrowUp /></Button>
    <Button variant="outline" size="icon" disabled={disabled || last} aria-label={`Move ${label} later`} onClick={() => move(1)}><ArrowDown /></Button>
  </>
}

export function OrganizationPages({ page, count, onChange }: { page: number; count: number; onChange: (value: number) => void }) {
  if (count <= organizationPageSize) return null
  return <nav className="project-pagination" aria-label="Organization pages">
    <Button variant="outline" disabled={!page} onClick={() => onChange(page - 1)}>Previous</Button>
    <span>Page {page + 1} of {Math.ceil(count / organizationPageSize)}</span>
    <Button variant="outline" disabled={(page + 1) * organizationPageSize >= count} onClick={() => onChange(page + 1)}>Next</Button>
  </nav>
}

export function OrganizationPicker({ client, featured = false, associated, onClose, onSelect }: {
  client: AdminClient; featured?: boolean; associated?: Set<string>
  onClose: () => void; onSelect: (organization: Organization) => Promise<void>
}) {
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({ search: '', page: 0, attempt: 0 })
  const [loaded, setLoaded] = useState<{ query: typeof query; result: Awaited<ReturnType<typeof searchOrganizations>> } | 'error' | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const result = loaded && loaded !== 'error' && loaded.query === query && search.trim() === query.search ? loaded.result : null

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const value = search.trim()
      setQuery(current => value === current.search ? current : { ...current, search: value, page: 0 })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    void searchOrganizations(client, { ...query, unfeatured: featured }, AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(
      result => {
        if (controller.signal.aborted) return
        if (query.page && !result.rows.length) setQuery(current => ({ ...current, page: 0 }))
        else setLoaded({ query, result })
      },
      () => { if (!controller.signal.aborted) setLoaded('error') },
    )
    return () => controller.abort()
  }, [client, query, featured])

  async function select(organization: Organization) {
    if (pending || associated?.has(organization.id)) return
    setPending(true)
    setError('')
    try {
      await onSelect(organization)
      onClose()
    } catch (cause) {
      setLoaded(null)
      setQuery(current => ({ ...current, attempt: current.attempt + 1 }))
      setError(cause instanceof Error ? cause.message : 'Could not add this organization. Try again.')
    } finally {
      setPending(false)
    }
  }

  return <Sheet open onOpenChange={value => { if (!value && !pending) onClose() }}>
    <SheetContent side="right" className="media-details">
      <header><SheetTitle>Select organization</SheetTitle>
        <SheetDescription>{featured ? 'Add an organization to the homepage selection.' : 'Choose an organization to associate with this project.'}</SheetDescription></header>
      <label className="field">Search organizations<Input type="search" value={search} maxLength={120} disabled={pending} onChange={event => setSearch(event.target.value)} /></label>
      {error && <p role="alert" className="form-error">{error}</p>}
      {loaded === 'error' ? <div role="alert"><p>Could not load organizations.</p>
        <Button variant="outline" onClick={() => { setLoaded(null); setQuery(current => ({ ...current, attempt: current.attempt + 1 })) }}>Try again</Button></div> :
        !result ? <p role="status">Loading organizations…</p> : !result.rows.length ? <p className="muted">No matching organizations.</p> :
        <ul className="featured-picker" aria-label="Available organizations">{result.rows.map(organization => <li key={organization.id}>
          <div><strong>{organization.name}</strong><div><OrganizationStatus status={organization.status} /></div></div>
          <Button variant="outline" disabled={pending || associated?.has(organization.id)} aria-label={`Add ${organization.name}`}
            onClick={() => void select(organization)}>{associated?.has(organization.id) ? 'Associated' : 'Add'}</Button>
        </li>)}</ul>}
      {result && <OrganizationPages page={query.page} count={result.count} onChange={page => {
        if (!pending) setQuery(current => ({ ...current, page }))
      }} />}
    </SheetContent>
  </Sheet>
}
