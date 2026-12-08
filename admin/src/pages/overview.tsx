import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Archive, CheckCircle2, FolderOpen, Images } from 'lucide-react'
import { VisibilityBadge } from '@/components/publication-controls'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AssetPreview } from '@/media/asset-preview'
import type { AdminClient } from '@/lib/supabase'
import { projectCover } from './project-queries'

const metrics = [
  { label: 'Public projects', field: 'public_projects', icon: CheckCircle2 },
  { label: 'Project drafts', field: 'project_drafts', icon: FolderOpen },
  { label: 'Media Library assets', field: 'media_assets', icon: Images },
  { label: 'New inquiries', field: 'new_inquiries', icon: Archive },
] as const
const actions = [
  { label: 'Create project', route: '/projects/new' },
  { label: 'Upload media', route: '/media' },
  { label: 'Review inquiries', route: '/inquiries' },
  { label: 'Manage featured work', route: '/projects/featured' },
]
const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' })

async function readOverview(client: AdminClient, signal: AbortSignal) {
  const [counts, projects] = await Promise.all([
    client.rpc('admin_overview_counts').abortSignal(signal).single(),
    client.from('projects').select(`id,title_en,title_fr,status,updated_at,event_series_id,event_series(status),${projectCover}`)
      .eq('cover.placement', 'cover').order('updated_at', { ascending: false }).order('id').limit(5).abortSignal(signal),
  ])
  if (counts.error || projects.error) throw new Error('Overview unavailable')
  return { counts: counts.data, projects: projects.data }
}

export default function Overview({ client }: { client: AdminClient }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof readOverview>> | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])
    void readOverview(client, signal).then(
      data => { if (!controller.signal.aborted) setResult(data) },
      () => { if (!controller.signal.aborted) setResult('error') },
    )
    return () => controller.abort()
  }, [client, attempt])

  const data = result && result !== 'error' ? result : null

  return <>
    <div className="page-intro"><h1>Overview</h1></div>
    <section className="editor-actions overview-actions" aria-label="Quick actions">
      {actions.map(({ label, route }, index) => <Button asChild key={route} variant={index === 0 ? 'default' : 'outline'}>
        <Link to={route}>{label}</Link>
      </Button>)}
    </section>
    {result === 'error' && <div className="overview-error" role="alert">
      <p>Dashboard data could not be loaded.</p>
      <Button variant="outline" onClick={() => { setResult(null); setAttempt(value => value + 1) }}>Try again</Button>
    </div>}
    {result === null && <p className="sr-only" role="status">Loading dashboard data…</p>}
    <section className="metric-grid" aria-label="Content totals" aria-busy={result === null}>
      {metrics.map(({ label, field, icon: Icon }) => <Card key={field} className="metric-card"><CardContent>
        <div className="metric-label"><span>{label}</span><Icon aria-hidden="true" /></div>
        <p className="metric-value" aria-label={data ? undefined : 'Count unavailable'}>{data?.counts[field] ?? '—'}</p>
      </CardContent></Card>)}
    </section>
    {data && <Card className="recent-card overview-attention">
      <CardHeader><CardTitle><h2>Needs attention</h2></CardTitle></CardHeader>
      <CardContent>
        {data.counts.new_inquiries || data.counts.failed_notifications || data.counts.pending_notifications ?
          <ul>
            {data.counts.new_inquiries > 0 && <li>{data.counts.new_inquiries} new {data.counts.new_inquiries === 1 ? 'inquiry' : 'inquiries'} awaiting follow-up</li>}
            {data.counts.failed_notifications > 0 && <li>{data.counts.failed_notifications} failed {data.counts.failed_notifications === 1 ? 'email notification' : 'email notifications'}</li>}
            {data.counts.pending_notifications > 0 && <li>{data.counts.pending_notifications} pending {data.counts.pending_notifications === 1 ? 'email notification' : 'email notifications'}</li>}
          </ul> : <p className="muted">No inquiries or email notifications need attention.</p>}
      </CardContent>
    </Card>}
    <Card className="recent-card">
      <CardHeader className="overview-project-header">
        <CardTitle><h2>Recent projects</h2></CardTitle>
        <Link to="/projects" className="text-link">View projects</Link>
      </CardHeader>
      <CardContent>
        {result === null && <p className="muted">Loading projects…</p>}
        {result === 'error' && <p className="muted">Recent projects are unavailable.</p>}
        {data?.projects.length === 0 && <div className="empty-message">
          <FolderOpen aria-hidden="true" /><h3>No projects yet</h3>
          <p className="muted">Projects will appear here after they’re added.</p>
        </div>}
        {!!data?.projects.length && <ul className="recent-list">
          {data.projects.map(project => {
            const asset = project.cover[0]?.media_assets
            return <li key={project.id}>
              <div className="recent-project-name">
                {asset && <div className="recent-cover"><AssetPreview key={asset.id} client={client} asset={asset} thumbnailOnly /></div>}
                <Link className="project-title project-title-link" to={`/projects/${project.id}`}>{project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'}</Link>
              </div>
              <VisibilityBadge status={project.status} seriesId={project.event_series_id} seriesStatus={project.event_series?.status} />
              <time className="muted" dateTime={project.updated_at}>{dateFormat.format(new Date(project.updated_at))}</time>
            </li>
          })}
        </ul>}
      </CardContent>
    </Card>
  </>
}
