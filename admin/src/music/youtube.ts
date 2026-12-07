const videoIdPattern = /^[A-Za-z0-9_-]{11}$/
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com'])

export function isYouTubeId(value: string): boolean {
  return value.length === 11 && videoIdPattern.test(value)
}

export function parseYouTubeUrl(input: string): string | null {
  const value = input.trim()
  const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1]
  if (!authority || authority.includes('@') || /[\s\\\p{Cc}]/u.test(value)) return null

  let url: URL
  try { url = new URL(value) } catch { return null }
  if (url.port || url.username || url.password) return null

  let id = ''
  if (url.hostname === 'youtu.be') id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? ''
  else if (youtubeHosts.has(url.hostname) && (url.pathname === '/watch' || url.pathname === '/watch/')) {
    const videoIds = url.searchParams.getAll('v')
    if (videoIds.length === 1) id = videoIds[0]
  } else if (youtubeHosts.has(url.hostname) || embedHosts.has(url.hostname)) {
    id = /^\/embed\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? ''
  }
  return isYouTubeId(id) ? id : null
}

export function youtubeUrls(id: string) {
  if (!isYouTubeId(id)) return null
  return {
    watch: `https://www.youtube.com/watch?v=${id}`,
    embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=0`,
    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
  }
}

export function descriptionForLanguage(descriptions: {
  description_en: string | null; description_fr: string | null
}, language: 'en' | 'fr') {
  const other = language === 'en' ? 'fr' : 'en'
  const selected = descriptions[`description_${language}`]?.trim()
  return selected ? { text: selected, language } : { text: descriptions[`description_${other}`]?.trim() || '', language: other }
}
