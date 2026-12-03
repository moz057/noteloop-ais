import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { json, quizRequest, statusRequest } from './lib/quiz-api.mjs';

const port = Number(process.env.PORT || 3000);
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/sample.js', ['sample.js', 'text/javascript']],
]);

createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    const path = request.url.split('?')[0];
    if (path === '/api/quiz') return await quizRequest(request, response);
    if (path === '/api/status') return statusRequest(request, response);
    const asset = request.method === 'GET' && assets.get(path);
    if (!asset) return json(response, 404, { message: 'Page not found.' });
    const [file, mime] = asset;
    const body = await readFile(new URL('./public/' + file, import.meta.url));
    response.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    response.end(body);
  } catch {
    if (!response.headersSent) json(response, 500, { message: 'Something went wrong. Try again.' });
    else response.end();
  }
}).listen(port, '127.0.0.1', () => console.log('Noteloop is running at http://127.0.0.1:' + port));
