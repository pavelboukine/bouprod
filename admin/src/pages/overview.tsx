import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { CalendarRange, CheckCircle2, FolderOpen, Images } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { AdminClient } from '@/lib/supabase'
import type { Tables } from '@/lib/database.types'

type RecentProject = Pick<Tables<'projects'>, 'id' | 'title_en' | 'title_fr' | 'status' | 'updated_at'>
type OverviewData = { counts: number[]; projects: RecentProject[] }

const metrics = [
  { label: 'Total projects', icon: FolderOpen },
  { label: 'Projects marked published', icon: CheckCircle2 },
  { label: 'Event series', icon: CalendarRange },
  { label: 'Media assets', icon: Images },
]
const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium' })

export default function Overview({ client }: { client: AdminClient }) {
  const [result, setResult] = useState<OverviewData | 'error' | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])

    async function load() {
      try {
        const [projects, published, series, assets, recent] = await Promise.all([
          client.from('projects').select('id', { head: true, count: 'exact' }).abortSignal(signal),
          client.from('projects').select('id', { head: true, count: 'exact' }).eq('status', 'published').abortSignal(signal),
          client.from('event_series').select('id', { head: true, count: 'exact' }).abortSignal(signal),
          client.from('media_assets').select('id', { head: true, count: 'exact' }).abortSignal(signal),
          client.from('projects').select('id,title_en,title_fr,status,updated_at').order('updated_at', { ascending: false })
            .order('id').limit(5).abortSignal(signal),
        ])
        const counts = [projects, published, series, assets].map(response => response.error ? null : response.count)
        if (recent.error || !counts.every(count => count !== null)) throw new Error('Overview query failed')
        if (!controller.signal.aborted) setResult({ counts, projects: recent.data })
      } catch {
        if (!controller.signal.aborted) setResult('error')
      }
    }

    void load()
    return () => controller.abort()
  }, [client, attempt])

  const data = result && result !== 'error' ? result : null

  return (
    <>
      <div className="page-intro">
        <h1>Overview</h1>
        <p className="muted">Projects, event series, and media in the BOUPROD workspace.</p>
      </div>
      {result === 'error' && (
        <div className="overview-error" role="alert">
          <p>Dashboard data could not be loaded.</p>
          <Button variant="outline" onClick={() => { setResult(null); setAttempt(value => value + 1) }}>Try again</Button>
        </div>
      )}
      {result === null && <p className="sr-only" role="status">Loading dashboard data…</p>}
      <section className="metric-grid" aria-label="Content totals" aria-busy={result === null}>
        {metrics.map(({ label, icon: Icon }, index) => (
          <Card key={label} className="metric-card">
            <CardContent>
              <div className="metric-label"><span>{label}</span><Icon aria-hidden="true" /></div>
              <p className="metric-value" aria-label={data ? undefined : 'Count unavailable'}>{data?.counts[index] ?? '—'}</p>
            </CardContent>
          </Card>
        ))}
      </section>
      <Card className="recent-card">
        <CardHeader className="overview-project-header">
          <CardTitle><h2>Recent projects</h2></CardTitle>
          <Link to="/projects" className="text-link">View projects</Link>
        </CardHeader>
        <CardContent>
          {result === null && <p className="muted">Loading projects…</p>}
          {result === 'error' && <p className="muted">Recent projects are unavailable.</p>}
          {data?.projects.length === 0 && (
            <div className="empty-message">
              <FolderOpen aria-hidden="true" />
              <h3>No projects yet</h3>
              <p className="muted">Projects will appear here after they’re added.</p>
            </div>
          )}
          {!!data?.projects.length && (
            <ul className="recent-list">
              {data.projects.map(project => (
                <li key={project.id}>
                  <Link className="project-title project-title-link" to={`/projects/${project.id}`}>{project.title_en?.trim() || project.title_fr?.trim() || 'Untitled project'}</Link>
                  <Badge variant="outline" className="project-status">{project.status}</Badge>
                  <time className="muted" dateTime={project.updated_at}>{dateFormat.format(new Date(project.updated_at))}</time>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  )
}
