/**
 * @fileoverview Middlewares de Segurança da Informação e Autenticação JWT.
 * Implementa proteção de cabeçalhos HTTP, Rate Limiting anti-abuso,
 * assinatura/verificação de tokens JWT com HMAC-SHA256 e controle de acesso.
 */

import crypto from 'node:crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'aurastudio-pro-chave-super-secreta-altere-em-producao-2026';

/**
 * Codifica um buffer ou string para o padrão Base64URL exigido pelo JWT.
 * @param {Buffer|string} input - Conteúdo a ser codificado.
 * @returns {string} Texto em Base64URL sem preenchimento (`=`).
 */
function toBase64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

/**
 * Decodifica uma string Base64URL de volta para texto UTF-8.
 * @param {string} str - Conteúdo em Base64URL.
 * @returns {string} Texto original decodificado.
 */
function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

/**
 * Gera um token JWT assinado com HMAC-SHA256 e tempo de expiração configurável.
 * @param {object} payload - Dados do usuário autenticado (ex: id, email, role).
 * @param {number} [expiresInSeconds=43200] - Validade do token em segundos (padrão: 12 horas).
 * @returns {string} Token JWT completo (`header.payload.signature`).
 */
export function signToken(payload, expiresInSeconds = 43200) {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = toBase64Url(JSON.stringify({ ...payload, iat: now, exp: now + expiresInSeconds }));
  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${body}.${signature}`;
}

/**
 * Valida a assinatura e a expiração de um token JWT recebido na requisição.
 * @param {string} token - Token JWT bruto.
 * @returns {object|null} Payload decodificado se válido, ou `null` se inválido/expirado.
 */
export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, signature] = parts;

  const expectedSig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${header}.${body}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(fromBase64Url(body));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

/**
 * Extrai cookies de cabeçalho HTTP sem depender de bibliotecas externas.
 * @param {string} cookieHeader - Valor bruto do header `Cookie`.
 * @returns {Record<string, string>} Mapa chave-valor dos cookies parseados.
 */
function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx > -1) {
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

/**
 * Middleware que aplica cabeçalhos de segurança recomendados pela OWASP em todas as respostas.
 * @param {import('express').Request} req - Requisição HTTP.
 * @param {import('express').Response} res - Resposta HTTP.
 * @param {import('express').NextFunction} next - Próximo middleware.
 */
export function applySecurityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  next();
}

/**
 * Cria um middleware de Rate Limiting em memória para proteger rotas sensíveis contra spam ou força bruta.
 * @param {number} maxRequests - Quantidade máxima de requisições permitidas na janela.
 * @param {number} windowMs - Duração da janela em milissegundos.
 * @returns {import('express').RequestHandler} Middleware Express configurado.
 */
export function createRateLimiter(maxRequests = 30, windowMs = 60000) {
  const hits = new Map();

  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const record = hits.get(ip);

    if (!record || now > record.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (record.count >= maxRequests) {
      return res.status(429).json({
        error: 'Muitas solicitações em sequência. Por favor, aguarde alguns instantes.'
      });
    }

    record.count += 1;
    return next();
  };
}

/**
 * Middleware de proteção de rotas administrativas.
 * Aceita token via Cookie HttpOnly (`aura_token`) ou cabeçalho `Authorization: Bearer <token>`.
 * @param {import('express').Request} req - Requisição HTTP.
 * @param {import('express').Response} res - Resposta HTTP.
 * @param {import('express').NextFunction} next - Próximo middleware.
 */
export function requireAuth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const token = cookies.aura_token || bearerToken;

  const user = verifyToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Sessão expirada ou não autenticada.' });
  }

  req.user = user;
  return next();
}

/**
 * Middleware que restringe o acesso apenas a usuários com perfil `admin` (Gerente/Proprietário).
 * @param {import('express').Request} req - Requisição HTTP.
 * @param {import('express').Response} res - Resposta HTTP.
 * @param {import('express').NextFunction} next - Próximo middleware.
 */
export function requireAdminRole(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Permissão negada. Recurso exclusivo para administradores.' });
  }
  return next();
}
