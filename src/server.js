/**
 * @fileoverview Ponto de entrada principal (Servidor HTTP Express) do AuraStudio Pro.
 * Configura middlewares de segurança, arquivos estáticos, APIs públicas e administrativas,
 * geração dinâmica de SEO (`sitemap.xml`, `robots.txt`, JSON-LD e Meta Tags SSR) e PWA manifest.
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { getSegmentConfig } from './config/segments.js';
import { getDb } from './db/database.js';
import { applySecurityHeaders } from './middleware/security.js';
import { createAdminRoutes } from './routes/adminRoutes.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { loadSettingsMap } from './services/whatsappAgent.js';

/**
 * Escapa caracteres especiais HTML para evitar XSS ao injetar metadados SEO no HTML.
 * @param {string} str - Texto bruto vindo das configurações.
 * @returns {string} Texto seguro para atributos e tags HTML.
 */
function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Cria e configura a instância completa da aplicação Express.
 * Exportada separadamente para permitir testes automatizados sem abrir porta TCP.
 * @param {string} [customDbPath] - Caminho opcional de banco de dados para testes isolados.
 * @returns {{ app: import('express').Express, db: import('node:sqlite').DatabaseSync }}
 */
export function createApp(customDbPath) {
  const db = getDb(customDbPath);
  const app = express();

  app.disable('x-powered-by');
  app.use(applySecurityHeaders);
  app.use(express.json({ limit: '4mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Rotas de API
  app.use('/api/public', createPublicRoutes(db));
  app.use('/api', createAdminRoutes(db));

  // Healthcheck para monitoramento DevOps / Docker / PM2
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'aurastudio-pro', timestamp: new Date().toISOString() });
  });

  // SEO: robots.txt dinâmico
  app.get('/robots.txt', (req, res) => {
    const baseUrl = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/admin\n\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
  });

  // SEO: sitemap.xml dinâmico
  app.get('/sitemap.xml', (req, res) => {
    const baseUrl = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;
    const today = new Date().toISOString().slice(0, 10);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>`;
    res.type('application/xml').send(xml);
  });

  // PWA: manifest.webmanifest dinâmico para instalação em dispositivos móveis
  app.get('/manifest.webmanifest', (_req, res) => {
    const settings = loadSettingsMap(db);
    res.type('application/manifest+json').json({
      name: settings.brand?.name || 'AuraStudio Pro',
      short_name: (settings.brand?.name || 'AuraStudio').slice(0, 15),
      description: settings.brand?.slogan || 'Agendamento e Reservas Online',
      start_url: '/',
      display: 'standalone',
      background_color: settings.theme?.background || '#0F0F12',
      theme_color: settings.theme?.primary || '#C89B3C'
    });
  });

  // Rota principal com injeção Server-Side de SEO (Meta Tags + OpenGraph + Schema.org JSON-LD)
  app.get('/', (req, res) => {
    const indexPath = path.resolve('public/index.html');
    if (!fs.existsSync(indexPath)) {
      return res.status(404).send('Frontend público ainda não encontrado.');
    }

    const settings = loadSettingsMap(db);
    const segmentConfig = getSegmentConfig(settings.brand?.segment);
    const baseUrl = process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`;

    const seoTitle = escapeHtml(settings.seo?.metaTitle || settings.brand?.name || 'AuraStudio Pro');
    const seoDesc = escapeHtml(settings.seo?.metaDescription || settings.brand?.slogan || '');
    const seoKeywords = escapeHtml(settings.seo?.keywords || '');
    const ogImage = escapeHtml(settings.seo?.ogImage || settings.hero?.backgroundImage || '');

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': segmentConfig.schemaType,
      name: settings.brand?.name || 'AuraStudio Pro',
      description: settings.seo?.metaDescription || settings.brand?.slogan || '',
      url: baseUrl,
      telephone: settings.contact?.phone || '',
      email: settings.contact?.email || '',
      address: {
        '@type': 'PostalAddress',
        streetAddress: settings.contact?.address || '',
        addressCountry: 'BR'
      },
      image: settings.seo?.ogImage || settings.hero?.backgroundImage || ''
    };

    let html = fs.readFileSync(indexPath, 'utf8');
    html = html
      .replace('{{SEO_TITLE}}', seoTitle)
      .replace('{{SEO_DESCRIPTION}}', seoDesc)
      .replace('{{SEO_KEYWORDS}}', seoKeywords)
      .replace('{{OG_TITLE}}', seoTitle)
      .replace('{{OG_DESCRIPTION}}', seoDesc)
      .replace('{{OG_IMAGE}}', ogImage)
      .replace('{{CANONICAL_URL}}', escapeHtml(baseUrl))
      .replace('{{JSON_LD}}', JSON.stringify(jsonLd));

    return res.type('html').send(html);
  });

  // Página Link na Bio (/bio) estilo Linktree dinâmica
  app.get('/bio', (_req, res) => {
    const bioPath = path.resolve('public/bio.html');
    if (!fs.existsSync(bioPath)) {
      return res.status(404).send('Página Bio não encontrada.');
    }
    return res.sendFile(bioPath);
  });

  // Rota do Dashboard Administrativo
  app.get(['/admin', '/admin/*'], (_req, res) => {
    const adminPath = path.resolve('public/admin.html');
    if (!fs.existsSync(adminPath)) {
      return res.status(404).send('Dashboard administrativo não encontrado.');
    }
    return res.sendFile(adminPath);
  });

  // Arquivos estáticos (CSS, JS, uploads)
  app.use(express.static(path.resolve('public'), { index: false }));

  // Tratamento global de erros (evita vazamento de stacktrace em produção)
  app.use((err, _req, res, _next) => {
    console.error('[Erro Servidor]:', err.message);
    res.status(400).json({ error: err.message || 'Erro interno no servidor.' });
  });

  return { app, db };
}

// Inicializa o servidor apenas quando executado diretamente
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isDirectRun) {
  const PORT = Number(process.env.PORT || 3000);
  const { app } = createApp();
  app.listen(PORT, () => {
    console.log(`🚀 AuraStudio Pro rodando em http://localhost:${PORT}`);
    console.log(`📊 Dashboard CMS: http://localhost:${PORT}/admin`);
  });
}
