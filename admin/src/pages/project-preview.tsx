import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ArrowLeft } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { VisibilityBadge } from '@/components/publication-controls'
import { AssetPreview } from '@/media/asset-preview'
import { readProjectMedia } from '@/media/project-media-query'
import type { Tables } from '@/lib/database.types'
import type { AdminClient } from '@/lib/supabase'

async function loadPreview(client: AdminClient, id: string, signal: AbortSignal) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
  const { data, error } = await client.from('projects').select('*,event_series(status)').eq('id', id).abortSignal(signal).maybeSingle()
  if (error) throw error
  if (!data) return null
  return { project: data, media: await readProjectMedia(client, id, signal) }
}

function PreviewAsset({ client, asset, language, lazy = false }: {
  client: AdminClient; asset: Tables<'media_assets'>; language: 'en' | 'fr'; lazy?: boolean
}) {
  return <figure className="preview-asset">
    {asset.media_type === 'external_video' && asset.provider === 'youtube' && asset.external_id
      ? <a className="text-link" href={`https://www.youtube.com/watch?v=${encodeURIComponent(asset.external_id)}`} target="_blank" rel="noreferrer">
        {language === 'fr' ? 'Vidéo sur YouTube' : 'Watch on YouTube'}</a>
      : <AssetPreview client={client} asset={asset} detail lazyDetail={lazy} language={language} />}
    {asset.credits && <figcaption className="muted">{asset.credits}</figcaption>}
  </figure>
}

export default function ProjectPreview({ client }: { client: AdminClient }) {
  const { id } = useParams()
  const [language, setLanguage] = useState<'en' | 'fr'>('en')
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<{ id: string; attempt: number; value: Awaited<ReturnType<typeof loadPreview>> | 'error' }>()
  const result = loaded && loaded.id === id && loaded.attempt === attempt ? loaded : undefined
  useEffect(() => {
    if (!id) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    void loadPreview(client, id, signal).then(value => {
      if (!controller.signal.aborted) setLoaded({ id, attempt, value })
    }, () => {
      if (!controller.signal.aborted) setLoaded({ id, attempt, value: 'error' })
    })
    return () => controller.abort()
  }, [client, id, attempt])

  const data = result && result.value !== 'error' ? result.value : null
  const french = language === 'fr'
  const locale = french ? 'fr-CA' : 'en-CA'
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const project = data?.project
  const start = project?.event_date && new Date(project.event_date)
  const end = project?.end_date && new Date(project.end_date)
  const date = start && (end && end > start ? fmt.formatRange(start, end) : fmt.format(start))
  return <section className="project-results">
    <Link className="editor-back project-title-link" to={'/projects/' + id}><ArrowLeft size={16} /> Back to project editor</Link>
    <div className="page-intro project-editor-heading"><div><h1>Administration preview</h1>
      <p className="muted">Review the last saved project and its media.</p></div>
      <div className="project-view-controls" role="group" aria-label="Preview language">
        <Button variant={french ? 'ghost' : 'secondary'} aria-pressed={!french} onClick={() => setLanguage('en')}>English</Button>
        <Button variant={french ? 'secondary' : 'ghost'} aria-pressed={french} onClick={() => setLanguage('fr')}>French</Button>
      </div>
    </div>
    {!result && <p role="status">Loading preview…</p>}
    {result?.value === 'error' && <div role="alert"><p>Could not load the project preview.</p>
      <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Try again</Button></div>}
    {result?.value === null && <p role="alert">Project not found.</p>}
    {project && data && <Card className="project-preview"><CardContent lang={language}>
      <div className="project-badges">
        <Badge variant="outline" className="project-status">{project.status}</Badge>
        <VisibilityBadge status={project.status} seriesId={project.event_series_id} seriesStatus={project.event_series?.status} />
      </div>
      <h2>{project[`title_${language}`] || (french ? 'Projet sans titre' : 'Untitled project')}</h2>
      {(date || project.venue || project.location) && <p className="muted">{[date, project.venue, project.location].filter(Boolean).join(' · ')}</p>}
      {data.media.cover && <PreviewAsset client={client} asset={data.media.cover} language={language} />}
      {project[`description_${language}`] && <p className="preview-copy">{project[`description_${language}`]}</p>}
      {project[`involvement_${language}`] && <section><h3>{french ? 'Participation de BOUPROD' : 'BOUPROD involvement'}</h3>
        <p className="preview-copy">{project[`involvement_${language}`]}</p></section>}
      {project.attendance !== null && <p><strong>{french ? 'Participation' : 'Attendance'}</strong> · {new Intl.NumberFormat(locale).format(project.attendance)}</p>}
      {data.media.gallery.length > 0 && <section><h3>{french ? 'Galerie' : 'Gallery'}</h3>
        <ol className="project-grid taxonomy-grid preview-gallery" aria-label={french ? 'Galerie' : 'Gallery'}>{data.media.gallery.map(asset =>
          <li key={asset.id}><PreviewAsset client={client} asset={asset} language={language} lazy /></li>)}</ol>
      </section>}
    </CardContent></Card>}
  </section>
}
