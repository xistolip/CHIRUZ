import { createServer } from 'node:http'
import { installVersusServer, VERSUS_BUILD } from './versus.mjs'

const port = Number(process.env.PORT || 10000)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')

const httpServer = createServer((request, response) => {
  const url = new URL(request.url || '/', 'http://localhost')
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Type', 'application/json; charset=utf-8')

  if (url.pathname === '/api/health') {
    response.writeHead(200)
    response.end(JSON.stringify({ status: 'ok', service: 'chiruz-versus', build: VERSUS_BUILD }))
    return
  }

  if (url.pathname === '/') {
    response.writeHead(200)
    response.end(JSON.stringify({ service: 'chiruz-versus', websocket: '/ws', build: VERSUS_BUILD }))
    return
  }

  response.writeHead(404)
  response.end(JSON.stringify({ error: 'not_found' }))
})

const versus = installVersusServer(httpServer)

const shutdown = (signal) => {
  console.log('[versus] ' + signal + ': cerrando servidor')
  versus.close()
  httpServer.close(() => process.exit(0))
  setTimeout(() => process.exit(1), 8_000).unref()
}
process.once('SIGTERM', () => shutdown('SIGTERM'))
process.once('SIGINT', () => shutdown('SIGINT'))

httpServer.listen(port, '0.0.0.0', () => {
  console.log('[versus] ' + VERSUS_BUILD + ' escuchando en 0.0.0.0:' + port + '; WebSocket /ws')
})
