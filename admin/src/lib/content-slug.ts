export const slugPattern = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function suggestSlug(title: string) {
  return title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}
