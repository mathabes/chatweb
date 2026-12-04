import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { createServer as createViteServer, loadConfigFromFile } from 'vite'

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

test('Zibb teste usa o ambiente selecionado e aplica a credencial só no proxy', async t => {
  const previous = [process.env.CHATWEB_TEST_TOKEN, process.env.CHATWEB_PROD_TEST_TOKEN]
  process.env.CHATWEB_TEST_TOKEN = 'dev-test-token'
  process.env.CHATWEB_PROD_TEST_TOKEN = 'prod-test-token'
  const previousHosted = process.env.VITE_HOSTED
  delete process.env.VITE_HOSTED
  t.after(() => {
    if (previousHosted !== undefined) process.env.VITE_HOSTED = previousHosted
    for (const [index, name] of ['CHATWEB_TEST_TOKEN', 'CHATWEB_PROD_TEST_TOKEN'].entries()) {
      if (previous[index] === undefined) delete process.env[name]
      else process.env[name] = previous[index]
    }
  })

  const upstream = environment => createServer((req, res) => {
    const expected = req.method === 'POST' ? `Bearer ${environment}-test-token` : undefined
    res.end(JSON.stringify({ environment, path: req.url, authorized: req.headers.authorization === expected }))
  })
  const dev = upstream('dev')
  const prod = upstream('prod')
  t.after(() => { dev.close(); prod.close() })
  const [devTarget, prodTarget] = await Promise.all([listen(dev), listen(prod)])
  const { config } = await loadConfigFromFile({ command: 'serve', mode: 'development' })
  const proxy = config.server.proxy
  assert.equal(proxy['/prod-api/v1/'].target, 'https://api.zibb.com.br')
  for (const [path, options] of Object.entries(proxy)) {
    options.target = path.startsWith('/prod-api') ? prodTarget : devTarget
  }

  const vite = await createViteServer({ configFile: false, optimizeDeps: { noDiscovery: true },
    server: { proxy, cors: config.server.cors, middlewareMode: true, hmr: false } })
  t.after(() => vite.close())
  const web = createServer(vite.middlewares)
  t.after(() => web.close())
  const origin = await listen(web)
  const { buildMessagesUrl, PROD_PROXY_BASE } = await vite.ssrLoadModule('/src/api/client.ts')
  const settings = { companyId: '00000000-0000-0000-0000-000000000000', provider: 'zibb-teste' }
  const message = buildMessagesUrl(settings)
  for (const [base, environment] of [['', 'dev'], [PROD_PROXY_BASE, 'prod'], ['https://api.zibb.com.br', 'prod']]) {
    const url = buildMessagesUrl({ ...settings, apiBaseUrl: base })
    const response = await fetch(origin + url, { method: 'POST', headers: { Origin: origin } })
    assert.deepEqual(await response.json(), { environment, path: message, authorized: true })
  }
  const simple = buildMessagesUrl({ ...settings, provider: 'simple' })
  for (const [base, environment] of [['', 'dev'], [PROD_PROXY_BASE, 'prod']]) {
    const response = await fetch(origin + base + simple, { method: 'POST', headers: { Origin: origin },
      body: '{"message":"#delete-user"}' })
    assert.deepEqual(await response.json(), { environment, path: simple, authorized: true })
  }

  const stream = '/v1/stream?session_id=teste'
  const response = await fetch(origin + PROD_PROXY_BASE + stream, { headers: { Authorization: 'Bearer navegador' } })
  assert.deepEqual(await response.json(), { environment: 'prod', path: stream, authorized: true })
  const crossOrigin = await fetch(origin + PROD_PROXY_BASE + message, { method: 'POST', headers: { Origin: 'https://example.com' } })
  assert.equal(crossOrigin.status, 404)

  const bridge = origin + '/chatweb-dev'
  const hostedOrigin = 'https://chatweb.zibb.com.br'
  const preflight = await fetch(bridge + message, { method: 'OPTIONS', headers: {
    Origin: hostedOrigin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type',
  } })
  assert.equal(preflight.status, 204)
  assert.equal(preflight.headers.get('access-control-allow-origin'), hostedOrigin)
  const localMessage = await fetch(bridge + message, { method: 'POST', headers: { Origin: hostedOrigin } })
  assert.deepEqual(await localMessage.json(), { environment: 'dev', path: message, authorized: true })
  const localStream = await fetch(bridge + stream, { headers: { Origin: hostedOrigin } })
  assert.deepEqual(await localStream.json(), { environment: 'dev', path: stream, authorized: true })
  const blocked = await fetch(bridge + message, { method: 'POST', headers: { Origin: 'https://example.com' } })
  assert.equal(blocked.status, 404)
  assert.equal(blocked.headers.get('access-control-allow-origin'), null)
})
