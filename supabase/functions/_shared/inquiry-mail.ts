import { mode } from './inquiry-http.ts'
import { emailAddress } from './inquiry-input.ts'
import { rpc } from './inquiry-store.ts'

type Service = { id: string; title_en: string; title_fr: string }
type Inquiry = {
  id: string; inquiry_type: 'production' | 'wedding' | 'general'; first_name: string; last_name: string
  email: string; phone: string | null; organization: string | null; event_date: string | null; venue: string | null
  message: string; language: 'en' | 'fr'; selected_capabilities: Service[]; created_at: string
}
type DeliveryFailure = 'configuration' | 'provider_rejected' | 'provider_unavailable'

function adminLink(target: string) {
  try {
    const url = new URL(Deno.env.get('INQUIRY_ADMIN_URL') ?? '')
    const loopback = ['localhost', '127.0.0.1'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash || (mode === 'local'
      ? !loopback || url.protocol !== 'http:' || url.port !== '5174'
      : url.protocol !== 'https:' || loopback)) return null
    return `${url.href.replace(/\/$/, '')}/inquiries/${target}`
  } catch { return null }
}

async function deliver(inquiry: Inquiry): Promise<DeliveryFailure | null> {
  const from = emailAddress(Deno.env.get('INQUIRY_MAIL_FROM') ?? '')
  const to = emailAddress(Deno.env.get('INQUIRY_MAIL_TO') ?? '')
  const replyTo = emailAddress(inquiry.email)
  const link = adminLink(inquiry.id)
  const providerKey = Deno.env.get('INQUIRY_RESEND_API_KEY')
  if (!from || !to || !replyTo || !link || mode === 'disabled'
      || (mode === 'production' && !providerKey)
      || (mode === 'local' && (!from.endsWith('.test') || !to.endsWith('.test')))) return 'configuration'

  const label = { production: 'Production', wedding: 'Wedding', general: 'General' }[inquiry.inquiry_type]
  const subject = `BOUPROD inquiry · ${label}`
  const services = inquiry.selected_capabilities.map(service => service[`title_${inquiry.language}`]).join(', ')
  const message = [
    `Inquiry type: ${label}`,
    `Client: ${inquiry.first_name} ${inquiry.last_name}`,
    `Email: ${inquiry.email}`,
    inquiry.phone && `Phone: ${inquiry.phone}`,
    inquiry.organization && `Organization: ${inquiry.organization}`,
    inquiry.event_date && `Event date: ${inquiry.event_date}`,
    inquiry.venue && `Location: ${inquiry.venue}`,
    services && `Selected services: ${services}`,
    `Received: ${inquiry.created_at}`,
    '',
    inquiry.message,
    '',
    `Review in BOUPROD: ${link}`,
  ].filter(line => line !== null).join('\n')

  const local = mode === 'local'
  const url = local ? 'http://supabase_inbucket_bouprod:8025/api/v1/send' : 'https://api.resend.com/emails'
  const headers = new Headers({ 'content-type': 'application/json' })
  if (!local) {
    headers.set('Authorization', 'Bearer ' + providerKey)
    headers.set('Idempotency-Key', 'bouprod-inquiry/' + inquiry.id)
  }
  const body = local ? {
    From: { Email: from }, To: [{ Email: to }], ReplyTo: [{ Email: replyTo }], Subject: subject, Text: message,
  } : { from, to: [to], reply_to: replyTo, subject, text: message }
  try {
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000), redirect: 'error' })
    void response.body?.cancel().catch(() => {})
    if (response.ok) return null
    return response.status >= 500 || response.status === 408 || response.status === 429 ? 'provider_unavailable' : 'provider_rejected'
  } catch { return 'provider_unavailable' }
}

export async function attemptDelivery(target: string | null = null, manual = false) {
  const job = await rpc<{ lease_id: string; inquiry: Inquiry } | null>('claim_inquiry_notification', { target, manual })
  if (!job) return 'unavailable'
  const failure = await deliver(job.inquiry)
  const saved = await rpc<boolean>('finish_inquiry_notification', { target: job.inquiry.id, lease: job.lease_id, failure })
  if (!saved) return 'unavailable'
  return failure ? 'failed' : 'sent'
}
