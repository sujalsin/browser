// The test site: static pages, plus one address that fails the first time it is asked for.
const http = require('http'), fs = require('fs'), path = require('path')
const dir = path.join(__dirname, 'site')
let flaky = 0
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  if (url.pathname === '/flaky') {
    // First ask: the connection is cut without an answer, as when a network changes underneath.
    if (flaky++ % 2 === 0) return req.socket.destroy()
    res.setHeader('Content-Type', 'text/html'); return res.end('<title>Flaky page</title>loaded')
  }
  const file = path.join(dir, path.basename(url.pathname))
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found') }
  res.setHeader('Content-Type', file.endsWith('.html') ? 'text/html' : 'application/octet-stream')
  res.setHeader('Cache-Control', 'no-store')
  fs.createReadStream(file).pipe(res)
}).listen(8765, '127.0.0.1')
