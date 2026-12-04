import { createServer } from 'node:http'
import { createHmac, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'

const port = Number(process.env.PORT || 3000)
const apiUrl = new URL(process.env.AI_FRAMEWORK_URL || 'https://api.zibb.com.br')
const credential = name => process.env[`${name}_FILE`]
  ? readFileSync(process.env[`${name}_FILE`], 'utf8').trim()
  : process.env[name] || ''
const username = process.env.CHATWEB_USERNAME || ''
const passwordHash = credential('CHATWEB_PASSWORD_HASH')
const sessionSecret = credential('CHATWEB_SESSION_SECRET')
const testToken = credential('CHATWEB_TEST_TOKEN')
const testCompany = process.env.CHATWEB_TEST_COMPANY_ID || ''
const dist = resolve('dist')
const cookieName = 'chatweb_session'
const sessionLifetime = 8 * 60 * 60

if (apiUrl.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(apiUrl.hostname)) {
  throw new Error('AI_FRAMEWORK_URL deve usar HTTPS')
}
if (!username || !/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(passwordHash) || sessionSecret.length < 32) {
  throw new Error('Configure CHATWEB_USERNAME, CHATWEB_PASSWORD_HASH e CHATWEB_SESSION_SECRET')
}
if (!testToken || !/^[0-9a-f-]{36}$/i.test(testCompany)) throw new Error('Configure CHATWEB_TEST_TOKEN e CHATWEB_TEST_COMPANY_ID')
if (!existsSync(dist)) throw new Error('Execute npm run build antes de iniciar o servidor')

function safeEqual(a, b) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

function sign(value) {
  return createHmac('sha256', sessionSecret).update(value).digest('hex')
}

function loggedIn(req) {
  const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${cookieName}=`))
  if (!cookie) return false
  const [timestamp, signature] = cookie.slice(cookieName.length + 1).split('.')
  const issued = Number(timestamp)
  const now = Math.floor(Date.now() / 1000)
  return Number.isSafeInteger(issued) && issued <= now && now - issued < sessionLifetime &&
    typeof signature === 'string' && safeEqual(signature, sign(timestamp))
}

function send(res, status, body, type = 'text/plain; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", ...headers })
  res.end(body)
}

const loginCsp = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
function loginPage(error = '') {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Entrar · ChatWeb</title><style>
:root{color-scheme:light;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,'Apple Color Emoji','Segoe UI Emoji';--bg:#0b1220;--panel:rgba(255,255,255,.06);--text:rgba(255,255,255,.92);--muted:rgba(255,255,255,.7);--border:rgba(255,255,255,.14);--shadow:rgba(0,0,0,.35);--accent:#4f8cff;--danger:#ff4f6d}
*{box-sizing:border-box}body{min-height:100vh;margin:0;background:radial-gradient(1200px 600px at 20% 0%,rgba(79,140,255,.22),transparent 60%),radial-gradient(900px 500px at 90% 30%,rgba(110,231,183,.14),transparent 60%),var(--bg);color:var(--text)}
main{min-height:100vh;padding:24px;display:grid;place-items:center}.login-card{width:min(420px,100%);padding:28px;background:linear-gradient(180deg,var(--panel),rgba(255,255,255,.025));border:1px solid var(--border);border-radius:16px;box-shadow:0 24px 60px var(--shadow)}
h1{font-size:20px;font-weight:700;margin:0 0 24px;letter-spacing:.2px}.field{display:grid;gap:6px;margin-bottom:16px}.field label{font-size:12px;color:var(--muted)}.field input{width:100%;padding:12px;border-radius:12px;border:1px solid var(--border);background:rgba(10,18,32,.55);color:var(--text);font:inherit;outline:none}.field input:focus{border-color:rgba(79,140,255,.75);box-shadow:0 0 0 3px rgba(79,140,255,.15)}
button{width:100%;margin-top:8px;appearance:none;border:1px solid rgba(79,140,255,.45);background:rgba(79,140,255,.18);color:var(--text);padding:12px;border-radius:10px;font:inherit;font-weight:600;cursor:pointer}button:hover{background:rgba(79,140,255,.28)}button:active{transform:translateY(1px)}.error{margin:0 0 12px;color:var(--danger);font-size:13px}
</style></head><body><main><form class="login-card" method="post" action="/login"><h1>ChatWeb (teste do ai-framework)</h1>
${error ? `<p class="error" role="alert">${error}</p>` : ''}
<div class="field"><label for="username">Usuário</label><input id="username" name="username" autocomplete="username" required autofocus></div>
<div class="field"><label for="password">Senha</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>
<button type="submit">Entrar</button></form></main></body></html>`
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }

function validOrigin(req) {
  const origin = req.headers.origin
  if (!origin) return false
  const host = req.headers.host
  return origin === `https://${host}` || origin === `http://${host}`
}

function apiPath(path, method) {
  if (method === 'POST') return /^\/v1\/messages\/(simple|zibb-teste)\/[0-9a-f-]{36}$/i.test(path)
  if (method !== 'GET') return false
  return path === '/v1/companies' ||
    /^\/v1\/(companies|customers|assistants|threads)\/[0-9a-f-]{36}(\/messages)?$/i.test(path) ||
    path === '/v1/threads/open' || path === '/v1/threads/by_customer' || path === '/v1/stream'
}

async function proxy(req, res, url) {
  const started = Date.now()
  const requestId = randomUUID()
  const route = url.pathname.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
  let upstreamStatus = null
  let upstreamHeaderMs = null
  let responseBody = null
  let diagnosticSize = 0
  let diagnosticTruncated = false
  let proxyError = null
  let logged = false
  res.setHeader('X-ChatWeb-Request-ID', requestId)
  const logRequest = () => {
    if (logged) return
    logged = true
    let outcome = {}
    if (responseBody && !diagnosticTruncated) {
      try {
        const data = JSON.parse(Buffer.concat(responseBody).toString('utf8'))
        const steps = Array.isArray(data.steps) ? data.steps : []
        outcome = {
          backend_success: data.success !== false,
          backend_error: Boolean(data.error),
          tools: steps.filter(step => typeof step?.name === 'string' && step.name.startsWith('tool.'))
            .map(step => ({ name: step.name.slice(5), duration_ms: step.duration_ms ?? null,
              failed: Boolean(step.error || step.response?.success === false || step.response?.status === 'error') })),
          slow_steps: steps.filter(step => typeof step?.name === 'string' && Number.isFinite(step.duration_ms))
            .sort((a, b) => b.duration_ms - a.duration_ms).slice(0, 8)
            .map(step => ({ name: step.name, duration_ms: step.duration_ms })),
          model_ms: steps.filter(step => step?.name === 'openai_responses.send_message')
            .map(step => step.duration_ms ?? null),
        }
      } catch { outcome = { response_json_invalid: true } }
    }
    console.log(JSON.stringify({ event: 'chatweb_api', at: new Date(started).toISOString(), request_id: requestId,
      method: req.method, route, status: res.statusCode, upstream_status: upstreamStatus,
      duration_ms: Date.now() - started, upstream_header_ms: upstreamHeaderMs,
      diagnostic_truncated: diagnosticTruncated,
      ...(proxyError ? { proxy_error: proxyError } : {}), ...outcome }))
  }
  res.once('finish', logRequest)
  res.once('close', () => {
    if (!res.writableFinished) {
      proxyError ||= 'ClientDisconnected'
      logRequest()
    }
  })
  if (!apiPath(url.pathname, req.method)) return send(res, 404, 'Rota não disponível')
  const zibbTest = url.pathname.match(/^\/v1\/messages\/zibb-teste\/([0-9a-f-]{36})$/i)
  if (zibbTest && zibbTest[1].toLowerCase() !== testCompany.toLowerCase()) return send(res, 403, 'Empresa não habilitada')
  let body
  if (req.method === 'POST') {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > 64 * 1024) return send(res, 413, 'Requisição muito grande')
      chunks.push(chunk)
    }
    body = Buffer.concat(chunks)
  }
  const target = new URL(url.pathname + url.search, apiUrl)
  try {
    const upstream = await fetch(target, { method: req.method, body, redirect: 'manual',
      headers: { 'Content-Type': req.method === 'POST' ? 'application/json' : 'text/plain',
        ...(req.method === 'POST' ? { Authorization: `Bearer ${testToken}` } : {}),
        'X-ChatWeb-Request-ID': requestId,
        Accept: url.pathname === '/v1/stream' ? 'text/event-stream' : 'application/json' },
      signal: AbortSignal.timeout(url.pathname === '/v1/stream' ? 300000 : 90000) })
    upstreamStatus = upstream.status
    upstreamHeaderMs = Date.now() - started
    res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    if (upstream.body) {
      const stream = Readable.fromWeb(upstream.body)
      if (url.pathname !== '/v1/stream') {
        responseBody = []
        stream.on('data', chunk => {
          diagnosticSize += chunk.length
          if (diagnosticSize <= 2 * 1024 * 1024) responseBody.push(chunk)
          else { diagnosticTruncated = true; responseBody = null }
        })
      }
      stream.on('error', error => { proxyError = error?.name || 'StreamError'; res.end() })
      stream.pipe(res)
    }
    else res.end()
  } catch (error) {
    proxyError = error?.name || 'Error'
    if (!res.headersSent) send(res, 502, 'Falha na comunicação com a API')
    else res.end()
  }
}

const attempts = new Map()
createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  if (url.pathname === '/healthz') return send(res, 200, 'ok')
  if (url.pathname === '/login' && req.method === 'GET') return send(res, 200, loginPage(), 'text/html; charset=utf-8', { 'Content-Security-Policy': loginCsp })
  if (url.pathname === '/login' && req.method === 'POST') {
    if (!validOrigin(req)) return send(res, 403, 'Origem inválida')
    const ip = req.socket.remoteAddress || 'unknown'
    const entry = attempts.get(ip) || { count: 0, until: 0 }
    if (Date.now() < entry.until) return send(res, 429, loginPage('Aguarde antes de tentar novamente.'), 'text/html; charset=utf-8', { 'Content-Security-Policy': loginCsp })
    let form = ''
    for await (const chunk of req) {
      form += chunk.toString()
      if (form.length > 4096) return send(res, 413, 'Requisição muito grande')
    }
    const fields = new URLSearchParams(form)
    const [salt, hash] = passwordHash.split(':')
    const supplied = scryptSync(fields.get('password') || '', Buffer.from(salt, 'hex'), 64)
    if (safeEqual(fields.get('username') || '', username) && safeEqual(supplied, Buffer.from(hash, 'hex'))) {
      attempts.delete(ip)
      const timestamp = String(Math.floor(Date.now() / 1000))
      return send(res, 303, '', 'text/plain', { Location: '/', 'Set-Cookie': `${cookieName}=${timestamp}.${sign(timestamp)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${sessionLifetime}` })
    }
    entry.count += 1
    entry.until = Date.now() + Math.min(60000, 1000 * 2 ** Math.min(entry.count, 6))
    attempts.set(ip, entry)
    return send(res, 401, loginPage('Usuário ou senha inválidos.'), 'text/html; charset=utf-8', { 'Content-Security-Policy': loginCsp })
  }
  if (!loggedIn(req)) {
    if (url.pathname.startsWith('/v1/')) return send(res, 401, 'Não autorizado')
    return send(res, 303, '', 'text/plain', { Location: '/login' })
  }
  if (url.pathname === '/logout' && req.method === 'POST') {
    if (!validOrigin(req)) return send(res, 403, 'Origem inválida')
    return send(res, 303, '', 'text/plain', { Location: '/login', 'Set-Cookie': `${cookieName}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0` })
  }
  if (url.pathname.startsWith('/v1/')) {
    if (req.method === 'POST' && !validOrigin(req)) return send(res, 403, 'Origem inválida')
    return proxy(req, res, url)
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método inválido')
  const path = resolve(dist, `.${url.pathname}`)
  if (path !== dist && !path.startsWith(dist + sep)) return send(res, 404, 'Não encontrado')
  const file = existsSync(path) && statSync(path).isFile() ? path : resolve(dist, 'index.html')
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; connect-src 'self' http://127.0.0.1:5173; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
}).listen(port, '0.0.0.0', () => console.log(`ChatWeb listening on ${port}`))
