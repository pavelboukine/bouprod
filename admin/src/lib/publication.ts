export const publicationStatuses = ['published', 'draft', 'archived'] as const
export type PublicationStatus = typeof publicationStatuses[number]

export function projectIsPublic(status: string, seriesId: string | null, seriesStatus?: string) {
  return status === 'published' && (!seriesId || seriesStatus === 'published')
}

export function publicationRequirements(content: {
  title_en?: string | null; title_fr?: string | null; description_en?: string | null; description_fr?: string | null
}) {
  return [
    { label: 'English title and description', met: Boolean(content.title_en?.trim() && content.description_en?.trim()) },
    { label: 'French title and description', met: Boolean(content.title_fr?.trim() && content.description_fr?.trim()) },
  ]
}
