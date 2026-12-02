/**
 * @fileoverview Serviço de Sincronização em Tempo Real via Server-Sent Events (SSE).
 * Mantém conexões leves com as abas abertas do site público e transmite atualizações
 * instantâneas sempre que o administrador altera conteúdo, tema ou catálogo no Dashboard.
 */

const clients = new Set();

/**
 * Registra uma nova resposta HTTP como ouvinte SSE de atualizações do site.
 * @param {import('express').Request} req - Requisição HTTP.
 * @param {import('express').Response} res - Resposta HTTP mantida aberta em stream.
 */
export function subscribeSiteEvents(req, res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  clients.add(res);

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(res);
  });
}

/**
 * Notifica todas as instâncias abertas do site público para recarregar os dados
 * dinamicamente sem necessidade de atualizar a página manualmente (F5).
 * @param {string} [area='all'] - Área modificada no CMS (ex: `settings`, `services`, `staff`).
 */
export function broadcastSiteUpdate(area = 'all') {
  const payload = JSON.stringify({ area, timestamp: Date.now() });
  for (const client of clients) {
    try {
      client.write(`event: site-updated\ndata: ${payload}\n\n`);
    } catch {
      clients.delete(client);
    }
  }
}
