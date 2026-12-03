import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

const readPath = /^\/v1\/(?:companies(?:\/[0-9a-f-]{36})?|(?:customers|assistants)\/[0-9a-f-]{36}|threads\/(?:open|by_customer|[0-9a-f-]{36}(?:\/messages)?)|stream)$/i
const messagePath = /^\/v1\/messages\/(simple|zibb-teste)\/[0-9a-f-]{36}$/i
const hostedOrigin = 'https://chatweb.zibb.com.br'
const devTarget = 'http://127.0.0.1:8008'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const testToken = env.CHATWEB_TEST_TOKEN?.trim()
  const prodTestToken = env.CHATWEB_PROD_TEST_TOKEN?.trim() || testToken
  const testHeaders: Record<string, string> = testToken ? { Authorization: `Bearer ${testToken}` } : {}
  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
      cors: { origin: [/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/, hostedOrigin] },
      proxy: {
        '/chatweb-dev/v1/': {
          target: devTarget,
          changeOrigin: true,
          rewrite: path => path.slice('/chatweb-dev'.length),
          bypass(req) {
            if (req.headers.origin !== hostedOrigin) return false
            const path = (req.url || '').slice('/chatweb-dev'.length).split('?')[0]
            const message = req.method === 'POST' ? messagePath.exec(path) : null
            if (!message && (req.method !== 'GET' || !readPath.test(path))) return false

            delete req.headers.cookie
            delete req.headers.authorization
            if (message?.[1] === 'zibb-teste' && testToken) req.headers.authorization = `Bearer ${testToken}`
          },
        },
        '/prod-api/v1/': {
          target: 'https://api.zibb.com.br',
          changeOrigin: true,
          rewrite: path => path.slice('/prod-api'.length),
          bypass(req) {
            const path = (req.url || '').slice('/prod-api'.length).split('?')[0]
            const message = req.method === 'POST' ? messagePath.exec(path) : null
            if (!message && (req.method !== 'GET' || !readPath.test(path))) return false
            if (message && req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return false

            delete req.headers.cookie
            delete req.headers.authorization
            if (message?.[1] === 'zibb-teste' && prodTestToken) {
              req.headers.authorization = `Bearer ${prodTestToken}`
            }
          },
        },
        '/v1/messages/zibb-teste/': {
          target: devTarget,
          changeOrigin: true,
          secure: false,
          headers: testHeaders,
        },
        '/v1': {
          target: devTarget,
          changeOrigin: true,
          secure: false,
        },
      },
    },
  }
})

