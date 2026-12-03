import type { AiFrameworkResponse, ChatSettings, DisparoAnswerItem } from '../types'

export const PROD_PROXY_BASE = '/prod-api'
export const HOSTED_DEV_BASE = 'http://127.0.0.1:5173/chatweb-dev'

export function getApiBaseUrl(baseUrl?: string): string {
  const normalized = (baseUrl || '').trim().replace(/\/+$/, '')
  if (import.meta.env.VITE_HOSTED === 'true') return normalized === HOSTED_DEV_BASE ? HOSTED_DEV_BASE : ''
  return normalized === 'https://api.zibb.com.br' ? PROD_PROXY_BASE : normalized
}

export function buildMessagesUrl(settings: ChatSettings): string {
  const base = getApiBaseUrl(settings.apiBaseUrl)
  return `${base}/v1/messages/${settings.provider || 'simple'}/${encodeURIComponent(settings.companyId)}`
}

export async function sendMessage(
  settings: ChatSettings,
  message: string,
): Promise<{
  answerText: string
  answerItems: DisparoAnswerItem[]
  raw: AiFrameworkResponse
  status: number
  ok: boolean
  request: { url: string; payload: Record<string, unknown> }
  rawText: string | null
  timingMs: number
  requestId: string | null
}> {
  const url = buildMessagesUrl(settings)
  const payload: Record<string, unknown> = {
    message,
    customer_phone: settings.customerPhone,
  }
  if (settings.customerName?.trim()) payload.customer_name = settings.customerName.trim()

  const t0 = performance.now()
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const t1 = performance.now()
  const requestId = resp.headers.get('x-chatweb-request-id')

  let data: AiFrameworkResponse
  let rawText: string | null = null
  try {
    rawText = await resp.text()
    data = JSON.parse(rawText) as AiFrameworkResponse
  } catch {
    data = { success: false, provider: settings.provider || 'simple', error: `Resposta inválida (${resp.status})` }
  }

  if (!resp.ok || data.success === false) {
    const detail = (data as AiFrameworkResponse & { detail?: unknown }).detail
    const msg = data.error || (typeof detail === 'string' ? detail : '') || `Erro HTTP ${resp.status}`
    const err = new Error(msg)
    ;(err as any).response = data
    ;(err as any).status = resp.status
    ;(err as any).rawText = rawText
    ;(err as any).request = { url, payload }
    ;(err as any).timingMs = Math.max(0, t1 - t0)
    ;(err as any).requestId = requestId
    throw err
  }

  const answerItems = extractDisparoItems(data)
  const answerText = itemsToText(answerItems) || extractAssistantAnswerText(data) || ''

  return {
    answerText,
    answerItems,
    raw: data,
    status: resp.status,
    ok: resp.ok,
    request: { url, payload },
    rawText,
    timingMs: Math.max(0, t1 - t0),
    requestId,
  }
}

function toAnswerItems(raw: unknown): DisparoAnswerItem[] {
  if (Array.isArray(raw)) {
    return raw
      .map((x): DisparoAnswerItem | null => {
        if (typeof x === 'string') return { type: 'text', message: x }
        if (x && typeof x === 'object') return x as DisparoAnswerItem
        return null
      })
      .filter((x): x is DisparoAnswerItem => Boolean(x))
  }
  if (typeof raw === 'string' && raw.trim()) return [{ type: 'text', message: raw }]
  if (raw && typeof raw === 'object') return [raw as DisparoAnswerItem]
  return []
}

function extractDisparoItems(data: AiFrameworkResponse): DisparoAnswerItem[] {
  const d = data.data
  let items = toAnswerItems(d?.disparo?.answer)
  if (items.length) return items
  items = toAnswerItems(d?.assistant_response?.answer)
  return items
}

function itemsToText(items: DisparoAnswerItem[]): string {
  const texts = items
    .map((it) => {
      if (it && typeof it === 'object' && 'type' in it && (it as any).type === 'text') {
        const m = (it as any).message
        return typeof m === 'string' ? m : ''
      }
      return ''
    })
    .filter(Boolean)
  return texts.join('\n\n').trim()
}

function extractAssistantAnswerText(data: AiFrameworkResponse): string | null {
  const raw = data.data?.assistant_response?.answer
  if (typeof raw === 'string') return raw
  if (raw == null) return null
  try {
    return JSON.stringify(raw)
  } catch {
    return String(raw)
  }
}

