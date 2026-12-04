import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes, scryptSync } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

test('login protege arquivos e API; proxy permite somente rotas de teste', async () => {
  const api = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ path: req.url, method: req.method, authorized: req.headers.authorization === 'Bearer local-test-token',
      success: true, steps: [{ name: 'tool.get_reminders', duration_ms: 12, response: { status: 'error', message: 'private result' } }] }))
  })
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  const apiPort = api.address().port
  const salt = randomBytes(16)
  const password = 'local-test-password'
  const hash = `${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
  const port = 40000 + Math.floor(Math.random() * 10000)
  const child = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), AI_FRAMEWORK_URL: `http://127.0.0.1:${apiPort}`,
      CHATWEB_USERNAME: 'tester', CHATWEB_PASSWORD_HASH: hash, CHATWEB_SESSION_SECRET: randomBytes(32).toString('hex'),
      CHATWEB_TEST_TOKEN: 'local-test-token', CHATWEB_TEST_COMPANY_ID: '00000000-0000-0000-0000-000000000000' },
    stdio: ['ignore', 'pipe', 'ignore'] })
  let logs = ''
  child.stdout.on('data', chunk => { logs += chunk.toString() })
  const base = `http://127.0.0.1:${port}`
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${base}/healthz`)).ok) break } catch {}
      await new Promise(r => setTimeout(r, 50))
    }
    const before = await fetch(base, { redirect: 'manual' })
    assert.equal(before.status, 303)
    assert.equal(before.headers.get('location'), '/login')
    assert.equal((await fetch(`${base}/v1/companies`)).status, 401)
    assert.equal((await fetch(`${base}/assets/index.js`, { redirect: 'manual' })).status, 303)
    const login = await fetch(`${base}/login`, { method: 'POST', redirect: 'manual',
      headers: { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'tester', password }) })
    assert.equal(login.status, 303)
    const cookie = login.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie)
    assert.match(login.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/)
    const auth = { Cookie: cookie }
    const page = await fetch(base, { headers: auth })
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self' http:\/\/127\.0\.0\.1:5173/)
    assert.equal((await fetch(`${base}/v1/companies`, { headers: auth })).status, 200)
    const zibb = await fetch(`${base}/v1/messages/zibb-teste/00000000-0000-0000-0000-000000000000`,
      { method: 'POST', headers: { ...auth, Origin: base, Authorization: 'Bearer forged' }, body: '{"message":"private prompt"}' })
    assert.equal(zibb.status, 200)
    assert.match(zibb.headers.get('x-chatweb-request-id'), /^[0-9a-f-]{36}$/)
    assert.equal((await zibb.json()).authorized, true)
    const reset = await fetch(`${base}/v1/messages/simple/00000000-0000-0000-0000-000000000000`,
      { method: 'POST', headers: { ...auth, Origin: base }, body: '{"message":"#delete-user"}' })
    assert.equal(reset.status, 200)
    assert.equal((await reset.json()).authorized, true)
    await new Promise(r => setTimeout(r, 30))
    assert.match(logs, /"name":"get_reminders","duration_ms":12,"failed":true/)
    assert.doesNotMatch(logs, /private prompt|private result|local-test-token|Bearer forged/)
    assert.equal((await fetch(`${base}/v1/messages/zibb-teste/11111111-1111-1111-1111-111111111111`,
      { method: 'POST', headers: { ...auth, Origin: base }, body: '{}' })).status, 403)
    assert.equal((await fetch(`${base}/v1/messages/simple/00000000-0000-0000-0000-000000000000`,
      { method: 'POST', headers: auth })).status, 403)
    assert.equal((await fetch(`${base}/v1/cron/close-inactive-threads`, { headers: auth })).status, 404)
  } finally {
    child.kill()
    api.close()
  }
})
