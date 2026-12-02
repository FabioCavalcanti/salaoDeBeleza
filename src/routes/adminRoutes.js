/**
 * @fileoverview Rotas Administrativas (Dashboard CMS, Agenda, CRM, Financeiro,
 * Agente WhatsApp, Upload de Imagens e Relatórios Gerenciais) do AuraStudio Pro.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { Router } from 'express';
import { getSegmentConfig } from '../config/segments.js';
import { hashPassword, verifyPassword } from '../db/database.js';
import { createRateLimiter, requireAdminRole, requireAuth, signToken } from '../middleware/security.js';
import { broadcastSiteUpdate } from '../services/liveSync.js';
import { minutesToTime, resolveSelectedServices, timeToMinutes } from '../services/scheduler.js';
import {
  buildWaMeLink,
  loadSettingsMap,
  normalizePhone,
  simulateBotReply,
  triggerAutomationFlow
} from '../services/whatsappAgent.js';

/**
 * Configura o armazenamento seguro de imagens enviadas pelo Dashboard em `public/uploads/`.
 */
const uploadDir = path.resolve('public/uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const safeName = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    cb(null, safeName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Formato de imagem inválido. Utilize JPG, PNG, WEBP, GIF ou SVG.'));
    }
  }
});

/**
 * Cria e registra todas as rotas de autenticação e administração da plataforma.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @returns {import('express').Router} Roteador Express configurado.
 */
export function createAdminRoutes(db) {
  const router = Router();
  const loginLimiter = createRateLimiter(15, 60000);

  // =========================================================================
  // 1. AUTENTICAÇÃO
  // =========================================================================

  /**
   * Autentica o administrador/gestor e define o cookie HttpOnly com token JWT.
   */
  router.post('/auth/login', loginLimiter, (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Informe e-mail e senha.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(String(email).trim());
    if (!user || !verifyPassword(String(password), user.password_hash)) {
      return res.status(401).json({ error: 'Credenciais inválidas.' });
    }

    const token = signToken({ id: user.id, name: user.name, email: user.email, role: user.role, staff_id: user.staff_id || null });
    res.setHeader(
      'Set-Cookie',
      `aura_token=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=43200`
    );

    return res.json({
      user: { id: user.id, name: user.name, email: user.email, role: user.role, staff_id: user.staff_id || null },
      token
    });
  });

  /**
   * Encerra a sessão removendo o cookie de autenticação.
   */
  router.post('/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', 'aura_token=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  /**
   * Retorna os dados do usuário autenticado na sessão atual.
   */
  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Protege todas as rotas `/admin/*` a partir deste ponto
  router.use('/admin', requireAuth);

  // =========================================================================
  // 2. UPLOAD DE IMAGENS
  // =========================================================================

  /**
   * Recebe upload de imagem do Dashboard e devolve a URL pública para uso imediato no CMS.
   */
  router.post('/admin/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Nenhum arquivo de imagem enviado.' });
    }
    return res.status(201).json({
      url: `/uploads/${req.file.filename}`,
      filename: req.file.filename
    });
  });

  // =========================================================================
  // 3. CONFIGURAÇÕES DINÂMICAS DO SITE (CMS) & SEGMENTO
  // =========================================================================

  /**
   * Obtém todas as configurações do site para edição no Dashboard.
   */
  router.get('/admin/settings', (_req, res) => {
    res.json(loadSettingsMap(db));
  });

  /**
   * Atualiza uma ou mais seções de configuração do site (marca, tema, hero, sobre, contato, seo, whatsapp).
   */
  router.put('/admin/settings', (req, res) => {
    const payload = req.body || {};
    const upsert = db.prepare(`
      INSERT INTO site_settings (key, value, updated_at)
      VALUES (?, ?, datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);

    for (const [key, val] of Object.entries(payload)) {
      upsert.run(key, JSON.stringify(val));
    }
    broadcastSiteUpdate('settings');
    res.json({ ok: true, settings: loadSettingsMap(db) });
  });

  /**
   * Aplica rapidamente um preset completo de segmento (barbearia, beleza, spa, estetica),
   * atualizando marca, paleta de cores e textos iniciais do Hero.
   */
  router.post('/admin/settings/apply-segment', (req, res) => {
    const { segment } = req.body || {};
    const preset = getSegmentConfig(segment);
    const current = loadSettingsMap(db);

    const updatedBrand = { ...(current.brand || {}), segment: preset.id };
    const updatedTheme = { ...(current.theme || {}), ...preset.defaultColors };
    const updatedHero = { ...(current.hero || {}), ...preset.defaultHero };

    const upsert = db.prepare(`
      INSERT INTO site_settings (key, value, updated_at)
      VALUES (?, ?, datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `);

    upsert.run('brand', JSON.stringify(updatedBrand));
    upsert.run('theme', JSON.stringify(updatedTheme));
    upsert.run('hero', JSON.stringify(updatedHero));

    broadcastSiteUpdate('segment');
    res.json({ ok: true, preset, settings: loadSettingsMap(db) });
  });

  // =========================================================================
  // 4. VISÃO GERAL / KPIs DO DASHBOARD
  // =========================================================================

  /**
   * Calcula os principais indicadores gerenciais (faturamento, agendamentos, ticket médio,
   * clientes inativos e taxa de automação) para o painel principal.
   */
  router.get('/admin/overview', (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const monthPrefix = today.slice(0, 7);

    const revenueMonth = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type = 'receita' AND reference_date LIKE ?")
      .get(`${monthPrefix}%`).total;

    const expensesMonth = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type IN ('despesa', 'comissao') AND reference_date LIKE ?")
      .get(`${monthPrefix}%`).total;

    const appointmentsToday = db
      .prepare('SELECT COUNT(*) AS total FROM appointments WHERE appointment_date = ?')
      .get(today).total;

    const pendingAppointments = db
      .prepare("SELECT COUNT(*) AS total FROM appointments WHERE status = 'pendente'")
      .get().total;

    const totalClients = db.prepare('SELECT COUNT(*) AS total FROM clients').get().total;

    const completedStats = db
      .prepare("SELECT COUNT(*) AS qty, COALESCE(AVG(price), 0) AS avg_ticket FROM appointments WHERE status = 'concluido'")
      .get();

    const automationsSent = db.prepare('SELECT COUNT(*) AS total FROM automation_logs').get().total;

    const lapsedClients = db
      .prepare("SELECT * FROM clients WHERE last_visit != '' AND date(last_visit) <= date('now', '-30 days') ORDER BY last_visit ASC LIMIT 10")
      .all();

    const recentAppointments = db
      .prepare('SELECT * FROM appointments ORDER BY appointment_date DESC, appointment_time DESC, id DESC LIMIT 8')
      .all();

    const currentMonth = today.slice(5, 7);
    const birthdaysMonth = db
      .prepare("SELECT * FROM clients WHERE birth_date != '' AND substr(birth_date, 6, 2) = ? ORDER BY substr(birth_date, 9, 2) ASC")
      .all(currentMonth);

    const lowStockProducts = db
      .prepare(`
        SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone, s.email AS supplier_email
        FROM products p
        LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.active = 1 AND p.stock_qty <= p.min_stock
      `)
      .all();

    const activeCash = db.prepare("SELECT id, opening_balance FROM cash_registers WHERE status = 'aberto' ORDER BY id DESC LIMIT 1").get();
    const todayRevenue = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type = 'receita' AND reference_date = ?")
      .get(today).total;
    const pendingOrders = db
      .prepare("SELECT id, order_code, client_name, total, status, delivery_type FROM store_orders WHERE status IN ('recebido', 'separando', 'saiu_entrega') ORDER BY id DESC LIMIT 8")
      .all();
    const pendingCommissionsTotal = db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type = 'comissao' AND payout_status = 'pendente'")
      .get().total;
    const pendingApptsList = db
      .prepare("SELECT id, client_name, service_name, appointment_date, appointment_time, price FROM appointments WHERE status = 'pendente' ORDER BY appointment_date ASC, appointment_time ASC LIMIT 6")
      .all();
    const waitlistActive = db
      .prepare("SELECT * FROM waitlist WHERE status = 'aguardando' ORDER BY desired_date ASC, id DESC LIMIT 10")
      .all();

    res.json({
      kpis: {
        revenueMonth,
        expensesMonth,
        netProfitMonth: revenueMonth - expensesMonth,
        todayRevenue,
        cashOpen: Boolean(activeCash),
        appointmentsToday,
        pendingAppointments,
        totalClients,
        completedCount: completedStats.qty,
        averageTicket: completedStats.avg_ticket,
        automationsSent,
        pendingOrdersCount: pendingOrders.length,
        pendingCommissionsTotal
      },
      lapsedClients,
      birthdaysMonth,
      lowStockProducts,
      pendingOrders,
      pendingApptsList,
      waitlistActive,
      recentAppointments
    });
  });

  // =========================================================================
  // 5. SERVIÇOS & PROCEDIMENTOS
  // =========================================================================

  router.get('/admin/services', (_req, res) => {
    res.json(db.prepare('SELECT * FROM services ORDER BY featured DESC, id DESC').all());
  });

  router.post('/admin/services', (req, res) => {
    const { name, category, description = '', price = 0, duration_minutes = 45, commission_rate = 40, image_url = '', segment = 'barbearia', featured = 0, active = 1 } = req.body || {};
    if (!name || !category) return res.status(400).json({ error: 'Nome e categoria são obrigatórios.' });

    const info = db.prepare(`
      INSERT INTO services (name, category, description, price, duration_minutes, commission_rate, image_url, segment, featured, active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, category, description, Number(price), Number(duration_minutes), Number(commission_rate), image_url, segment, featured ? 1 : 0, active ? 1 : 0);

    broadcastSiteUpdate('services');
    res.status(201).json(db.prepare('SELECT * FROM services WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.put('/admin/services/:id', (req, res) => {
    const { name, category, description = '', price = 0, duration_minutes = 45, commission_rate = 40, image_url = '', segment = 'barbearia', featured = 0, active = 1 } = req.body || {};
    db.prepare(`
      UPDATE services SET name = ?, category = ?, description = ?, price = ?, duration_minutes = ?,
      commission_rate = ?, image_url = ?, segment = ?, featured = ?, active = ? WHERE id = ?
    `).run(name, category, description, Number(price), Number(duration_minutes), Number(commission_rate), image_url, segment, featured ? 1 : 0, active ? 1 : 0, Number(req.params.id));
    broadcastSiteUpdate('services');
    res.json(db.prepare('SELECT * FROM services WHERE id = ?').get(Number(req.params.id)));
  });

  router.delete('/admin/services/:id', (req, res) => {
    db.prepare('DELETE FROM services WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('services');
    res.json({ ok: true });
  });

  // =========================================================================
  // 6. EQUIPE / PROFISSIONAIS
  // =========================================================================

  router.get('/admin/staff', (_req, res) => {
    res.json(db.prepare('SELECT * FROM staff ORDER BY id DESC').all());
  });

  router.post('/admin/staff', (req, res) => {
    const { name, role, bio = '', phone = '', photo_url = '', commission_rate = 45, active = 1 } = req.body || {};
    if (!name || !role) return res.status(400).json({ error: 'Nome e cargo são obrigatórios.' });
    const info = db.prepare(`
      INSERT INTO staff (name, role, bio, phone, photo_url, commission_rate, active)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, role, bio, normalizePhone(phone), photo_url, Number(commission_rate), active ? 1 : 0);
    broadcastSiteUpdate('staff');
    res.status(201).json(db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.put('/admin/staff/:id', (req, res) => {
    const { name, role, bio = '', phone = '', photo_url = '', commission_rate = 45, active = 1 } = req.body || {};
    db.prepare(`
      UPDATE staff SET name = ?, role = ?, bio = ?, phone = ?, photo_url = ?, commission_rate = ?, active = ? WHERE id = ?
    `).run(name, role, bio, normalizePhone(phone), photo_url, Number(commission_rate), active ? 1 : 0, Number(req.params.id));
    broadcastSiteUpdate('staff');
    res.json(db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(req.params.id)));
  });

  router.delete('/admin/staff/:id', (req, res) => {
    db.prepare('DELETE FROM staff WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('staff');
    res.json({ ok: true });
  });

  // =========================================================================
  // 7. AGENDAMENTOS & RESERVAS
  // =========================================================================

  router.get('/admin/appointments', (req, res) => {
    const { status, date } = req.query;
    let query = 'SELECT * FROM appointments WHERE 1=1';
    const params = [];
    if (status) {
      query += ' AND status = ?';
      params.push(status);
    }
    if (date) {
      query += ' AND appointment_date = ?';
      params.push(date);
    }
    query += ' ORDER BY appointment_date DESC, appointment_time DESC, id DESC';
    res.json(db.prepare(query).all(...params));
  });

  router.post('/admin/appointments', async (req, res) => {
    const { client_name, client_phone, service_id, service_ids = [], staff_id = null, appointment_date, appointment_time, guests = 1, notes = '', status = 'confirmado' } = req.body || {};
    const resolved = resolveSelectedServices(db, service_ids, service_id);
    if (!client_name || !client_phone || resolved.items.length === 0 || !appointment_date || !appointment_time) {
      return res.status(400).json({ error: 'Dados obrigatórios do agendamento ausentes.' });
    }

    const staffMember = staff_id ? db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(staff_id)) : null;
    const cleanPhone = normalizePhone(client_phone);
    const endTime = minutesToTime(timeToMinutes(appointment_time) + resolved.totalDuration);

    const info = db.prepare(`
      INSERT INTO appointments (client_name, client_phone, service_id, service_name, staff_id, staff_name, appointment_date, appointment_time, end_time, duration_minutes, services_json, guests, price, status, notes, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'dashboard')
    `).run(
      client_name,
      cleanPhone,
      resolved.primaryId,
      resolved.combinedName,
      staffMember?.id || null,
      staffMember?.name || 'Qualquer disponível',
      appointment_date,
      appointment_time,
      endTime,
      resolved.totalDuration,
      JSON.stringify(resolved.items.map((i) => ({ id: i.id, name: i.name, price: i.price, duration: i.duration_minutes }))),
      Number(guests) || 1,
      resolved.totalPrice,
      status,
      notes
    );

    const created = db.prepare('SELECT * FROM appointments WHERE id = ?').get(Number(info.lastInsertRowid));
    const automation = await triggerAutomationFlow(db, 'confirmacao_imediata', created);
    res.status(201).json({ appointment: created, automation });
  });

  /**
   * Atualiza o status de um agendamento. Quando marcado como `concluido`,
   * aceita fechamento de comanda (forma de pagamento, desconto e produto Home Care),
   * lança receita e comissão no financeiro, abate estoque e credita pontos de fidelidade.
   */
  router.patch('/admin/appointments/:id/status', async (req, res) => {
    const { status, payment_method = 'PIX', discount = 0, product_id = null, product_qty = 1 } = req.body || {};
    const apptId = Number(req.params.id);
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    if (!appt) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, apptId);

    let receipt = null;
    if (status === 'concluido' && appt.status !== 'concluido') {
      const existingTx = db.prepare("SELECT id FROM transactions WHERE appointment_id = ? AND type = 'receita'").get(apptId);
      const serviceFinal = Math.max(0, Number(appt.price) - Number(discount || 0));
      let productTotal = 0;
      let productName = '';

      if (product_id) {
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(product_id));
        const qty = Math.max(1, Number(product_qty) || 1);
        if (prod) {
          productTotal = Number((prod.price * qty).toFixed(2));
          productName = `${qty}x ${prod.name}`;
          db.prepare('UPDATE products SET stock_qty = MAX(0, stock_qty - ?) WHERE id = ?').run(qty, prod.id);
        }
      }

      if (!existingTx) {
        db.prepare(`
          INSERT INTO transactions (type, category, description, amount, payment_method, reference_date, appointment_id, staff_id)
          VALUES ('receita', 'Atendimentos', ?, ?, ?, ?, ?, ?)
        `).run(`${appt.service_name} - ${appt.client_name}`, serviceFinal, payment_method, appt.appointment_date, apptId, appt.staff_id);

        if (productTotal > 0) {
          db.prepare(`
            INSERT INTO transactions (type, category, description, amount, payment_method, reference_date, appointment_id, staff_id)
            VALUES ('receita', 'Produtos Home Care', ?, ?, ?, ?, ?, ?)
          `).run(`${productName} - ${appt.client_name}`, productTotal, payment_method, appt.appointment_date, apptId, appt.staff_id);
        }

        if (appt.staff_id) {
          const staffMember = db.prepare('SELECT commission_rate, name FROM staff WHERE id = ?').get(appt.staff_id);
          if (staffMember && staffMember.commission_rate > 0) {
            const commissionVal = Number(((serviceFinal * staffMember.commission_rate) / 100).toFixed(2));
            db.prepare(`
              INSERT INTO transactions (type, category, description, amount, payment_method, reference_date, appointment_id, staff_id)
              VALUES ('comissao', 'Comissões', ?, ?, 'Transferência', ?, ?, ?)
            `).run(`Comissão ${staffMember.name} (${staffMember.commission_rate}%) - #${apptId}`, commissionVal, appt.appointment_date, apptId, appt.staff_id);
          }
        }
      }

      if (appt.client_id) {
        db.prepare('UPDATE clients SET loyalty_points = loyalty_points + 20, last_visit = ? WHERE id = ?')
          .run(appt.appointment_date, appt.client_id);
      }

      await triggerAutomationFlow(db, 'pos_atendimento_nps', appt);
      receipt = {
        appointmentId: apptId,
        clientName: appt.client_name,
        services: appt.service_name,
        serviceAmount: serviceFinal,
        productName,
        productAmount: productTotal,
        discount: Number(discount || 0),
        paymentMethod: payment_method,
        totalPaid: Number((serviceFinal + productTotal).toFixed(2)),
        date: appt.appointment_date
      };
    }

    const updated = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    res.json({ ...updated, receipt });
  });

  router.delete('/admin/appointments/:id', (req, res) => {
    db.prepare('DELETE FROM appointments WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // 7B. BLOQUEIOS DE HORÁRIOS, FOLGAS & FERIADOS
  // =========================================================================

  router.get('/admin/schedule-blocks', (_req, res) => {
    const rows = db.prepare(`
      SELECT b.*, COALESCE(s.name, 'Todo o Salão (Feriado/Fechado)') AS staff_name
      FROM schedule_blocks b
      LEFT JOIN staff s ON s.id = b.staff_id
      ORDER BY b.block_date DESC, b.start_time ASC
    `).all();
    res.json(rows);
  });

  router.post('/admin/schedule-blocks', (req, res) => {
    const { staff_id = null, block_date, start_time = '09:00', end_time = '21:00', reason = 'Folga / Bloqueio' } = req.body || {};
    if (!block_date) return res.status(400).json({ error: 'Informe a data do bloqueio.' });
    const info = db
      .prepare('INSERT INTO schedule_blocks (staff_id, block_date, start_time, end_time, reason) VALUES (?, ?, ?, ?, ?)')
      .run(staff_id ? Number(staff_id) : null, block_date, start_time, end_time, reason);
    res.status(201).json(db.prepare('SELECT * FROM schedule_blocks WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/schedule-blocks/:id', (req, res) => {
    db.prepare('DELETE FROM schedule_blocks WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // 8. CLIENTES (CRM)
  // =========================================================================

  router.get('/admin/clients', (_req, res) => {
    res.json(db.prepare('SELECT * FROM clients ORDER BY id DESC').all());
  });

  router.post('/admin/clients', (req, res) => {
    const { name, phone, email = '', birth_date = '', preferences = '', loyalty_points = 0 } = req.body || {};
    if (!name || !phone) return res.status(400).json({ error: 'Nome e telefone são obrigatórios.' });
    const info = db.prepare(`
      INSERT INTO clients (name, phone, email, birth_date, preferences, loyalty_points)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(name, normalizePhone(phone), email, birth_date, preferences, Number(loyalty_points) || 0);
    res.status(201).json(db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/clients/:id', (req, res) => {
    db.prepare('DELETE FROM clients WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // 9. FINANCEIRO
  // =========================================================================

  router.get('/admin/transactions', (_req, res) => {
    res.json(db.prepare('SELECT * FROM transactions ORDER BY reference_date DESC, id DESC').all());
  });

  router.post('/admin/transactions', (req, res) => {
    const { type, category, description, amount, payment_method = 'PIX', reference_date } = req.body || {};
    if (!type || !category || !description || !amount || !reference_date) {
      return res.status(400).json({ error: 'Todos os campos financeiros são obrigatórios.' });
    }
    const info = db.prepare(`
      INSERT INTO transactions (type, category, description, amount, payment_method, reference_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(type, category, description, Number(amount), payment_method, reference_date);
    res.status(201).json(db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/transactions/:id', (req, res) => {
    db.prepare('DELETE FROM transactions WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // 9B. CONTROLE DE CAIXA DIÁRIO & PAGAMENTOS AOS PROFISSIONAIS (REPASSES)
  // =========================================================================

  /**
   * Retorna o estado atual do Caixa Diário (aberto ou último fechado), totais de hoje
   * separados por forma de pagamento (Dinheiro, PIX, Cartões), sangrias/suprimentos
   * e o saldo esperado em dinheiro na gaveta.
   */
  router.get('/admin/cash-register', (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const activeRegister = db.prepare("SELECT * FROM cash_registers WHERE status = 'aberto' ORDER BY id DESC LIMIT 1").get();
    const lastClosed = db.prepare("SELECT * FROM cash_registers WHERE status = 'fechado' ORDER BY id DESC LIMIT 1").get();

    const todayTx = db.prepare('SELECT * FROM transactions WHERE reference_date = ?').all(today);
    const sumBy = (fn) => todayTx.filter(fn).reduce((acc, t) => acc + Number(t.amount || 0), 0);

    const pixTotal = sumBy((t) => t.type === 'receita' && t.payment_method === 'PIX');
    const cardTotal = sumBy((t) => t.type === 'receita' && t.payment_method.includes('Cartão'));
    const cashIn = sumBy((t) => t.type === 'receita' && t.payment_method === 'Dinheiro');
    const suprimentos = sumBy((t) => t.type === 'receita' && t.category === 'Suprimento');
    const sangrias = sumBy((t) => t.type === 'despesa' && t.category === 'Sangria');
    const cashOut = sumBy((t) => t.type === 'despesa' && t.payment_method === 'Dinheiro');

    const opening = activeRegister ? Number(activeRegister.opening_balance) : 0;
    const expectedCash = Number((opening + cashIn - cashOut).toFixed(2));

    res.json({
      activeRegister: activeRegister || null,
      lastClosed: lastClosed || null,
      todayBreakdown: {
        pixTotal,
        cardTotal,
        cashIn,
        suprimentos,
        sangrias,
        expectedCash
      }
    });
  });

  /**
   * Abre um novo Caixa Diário registrando o fundo de troco inicial e o responsável.
   */
  router.post('/admin/cash-register/open', (req, res) => {
    const existing = db.prepare("SELECT id FROM cash_registers WHERE status = 'aberto'").get();
    if (existing) {
      return res.status(400).json({ error: 'Já existe um caixa aberto. Feche o atual antes de abrir outro.' });
    }
    const { opening_balance = 0, notes = '' } = req.body || {};
    const info = db
      .prepare('INSERT INTO cash_registers (opened_by, opening_balance, notes) VALUES (?, ?, ?)')
      .run(req.user?.name || 'Gestor', Number(opening_balance) || 0, String(notes).trim());
    res.status(201).json(db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  /**
   * Registra uma Sangria (retirada) ou Suprimento (reforço de troco) no caixa do dia.
   */
  router.post('/admin/cash-register/movement', (req, res) => {
    const { kind, amount, description = '' } = req.body || {};
    if (!['sangria', 'suprimento'].includes(kind) || !amount || Number(amount) <= 0) {
      return res.status(400).json({ error: 'Informe tipo (sangria/suprimento) e valor positivo.' });
    }
    const today = new Date().toISOString().slice(0, 10);
    const type = kind === 'sangria' ? 'despesa' : 'receita';
    const category = kind === 'sangria' ? 'Sangria' : 'Suprimento';
    const desc = description || (kind === 'sangria' ? 'Retirada / Sangria de Caixa' : 'Reforço / Suprimento de Troco');

    const info = db
      .prepare("INSERT INTO transactions (type, category, description, amount, payment_method, reference_date) VALUES (?, ?, ?, ?, 'Dinheiro', ?)")
      .run(type, category, desc, Number(amount), today);

    res.status(201).json(db.prepare('SELECT * FROM transactions WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  /**
   * Fecha o Caixa Diário ativo gravando o valor conferido na gaveta e a data/hora de encerramento.
   */
  router.post('/admin/cash-register/close', (req, res) => {
    const active = db.prepare("SELECT * FROM cash_registers WHERE status = 'aberto' ORDER BY id DESC LIMIT 1").get();
    if (!active) return res.status(404).json({ error: 'Nenhum caixa aberto no momento.' });

    const { closing_balance = 0, expected_cash = 0, notes = '' } = req.body || {};
    db.prepare(`
      UPDATE cash_registers
      SET closing_balance = ?, expected_cash = ?, status = 'fechado', notes = ?, closed_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(Number(closing_balance), Number(expected_cash), String(notes).trim(), active.id);

    res.json(db.prepare('SELECT * FROM cash_registers WHERE id = ?').get(active.id));
  });

  /**
   * Lista o saldo de comissões a pagar (em aberto) e já pagas de cada profissional.
   */
  router.get('/admin/payouts', (_req, res) => {
    const rows = db.prepare(`
      SELECT
        s.id AS staff_id,
        s.name AS staff_name,
        s.role AS staff_role,
        s.phone AS staff_phone,
        COALESCE(SUM(CASE WHEN t.type = 'comissao' AND t.payout_status = 'pendente' THEN t.amount ELSE 0 END), 0) AS pending_total,
        COALESCE(SUM(CASE WHEN t.type = 'comissao' AND t.payout_status = 'pago' THEN t.amount ELSE 0 END), 0) AS paid_total,
        COUNT(CASE WHEN t.type = 'comissao' AND t.payout_status = 'pendente' THEN 1 END) AS pending_count
      FROM staff s
      LEFT JOIN transactions t ON t.staff_id = s.id AND t.type = 'comissao'
      GROUP BY s.id
      ORDER BY pending_total DESC, s.name ASC
    `).all();
    res.json(rows);
  });

  /**
   * Realiza a quitação/repasse de todas as comissões em aberto de um profissional,
   * marcando-as como pagas e gerando o comprovante de pagamento ao colaborador.
   */
  router.post('/admin/payouts/pay', (req, res) => {
    const { staff_id, payment_method = 'PIX' } = req.body || {};
    const staffMember = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(staff_id));
    if (!staffMember) return res.status(404).json({ error: 'Profissional não encontrado.' });

    const pending = db
      .prepare("SELECT * FROM transactions WHERE staff_id = ? AND type = 'comissao' AND payout_status = 'pendente'")
      .all(staffMember.id);

    if (pending.length === 0) {
      return res.status(400).json({ error: 'Este profissional não possui comissões em aberto para receber.' });
    }

    const totalPaid = Number(pending.reduce((acc, t) => acc + Number(t.amount || 0), 0).toFixed(2));
    const paidAt = new Date().toISOString();

    db.prepare(`
      UPDATE transactions
      SET payout_status = 'pago', paid_at = ?, payment_method = ?
      WHERE staff_id = ? AND type = 'comissao' AND payout_status = 'pendente'
    `).run(paidAt, payment_method, staffMember.id);

    res.json({
      ok: true,
      receipt: {
        staffName: staffMember.name,
        staffRole: staffMember.role,
        itemsCount: pending.length,
        totalPaid,
        paymentMethod: payment_method,
        paidAt
      }
    });
  });

  // =========================================================================
  // 10. GALERIA, DEPOIMENTOS E FAQS (CMS)
  // =========================================================================

  router.get('/admin/gallery', (_req, res) => {
    res.json(db.prepare('SELECT * FROM gallery ORDER BY sort_order ASC, id DESC').all());
  });

  router.post('/admin/gallery', (req, res) => {
    const { title, category = 'Geral', image_url, before_url = '', sort_order = 0 } = req.body || {};
    if (!title || !image_url) return res.status(400).json({ error: 'Título e imagem são obrigatórios.' });
    const info = db.prepare('INSERT INTO gallery (title, category, image_url, before_url, sort_order) VALUES (?, ?, ?, ?, ?)')
      .run(title, category, image_url, before_url, Number(sort_order));
    broadcastSiteUpdate('gallery');
    res.status(201).json(db.prepare('SELECT * FROM gallery WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/gallery/:id', (req, res) => {
    db.prepare('DELETE FROM gallery WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('gallery');
    res.json({ ok: true });
  });

  router.get('/admin/testimonials', (_req, res) => {
    res.json(db.prepare('SELECT * FROM testimonials ORDER BY id DESC').all());
  });

  router.post('/admin/testimonials', (req, res) => {
    const { author_name, service_label = '', rating = 5, content } = req.body || {};
    if (!author_name || !content) return res.status(400).json({ error: 'Autor e texto são obrigatórios.' });
    const info = db.prepare('INSERT INTO testimonials (author_name, service_label, rating, content) VALUES (?, ?, ?, ?)')
      .run(author_name, service_label, Number(rating), content);
    broadcastSiteUpdate('testimonials');
    res.status(201).json(db.prepare('SELECT * FROM testimonials WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/testimonials/:id', (req, res) => {
    db.prepare('DELETE FROM testimonials WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('testimonials');
    res.json({ ok: true });
  });

  router.get('/admin/faqs', (_req, res) => {
    res.json(db.prepare('SELECT * FROM faqs ORDER BY sort_order ASC, id ASC').all());
  });

  router.post('/admin/faqs', (req, res) => {
    const { question, answer, sort_order = 0 } = req.body || {};
    if (!question || !answer) return res.status(400).json({ error: 'Pergunta e resposta são obrigatórias.' });
    const info = db.prepare('INSERT INTO faqs (question, answer, sort_order) VALUES (?, ?, ?)')
      .run(question, answer, Number(sort_order));
    broadcastSiteUpdate('faqs');
    res.status(201).json(db.prepare('SELECT * FROM faqs WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/faqs/:id', (req, res) => {
    db.prepare('DELETE FROM faqs WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('faqs');
    res.json({ ok: true });
  });

  // =========================================================================
  // 11. AGENTE DE AUTOMAÇÕES WHATSAPP
  // =========================================================================

  router.get('/admin/automations', (_req, res) => {
    const flows = db.prepare('SELECT * FROM automation_flows ORDER BY id ASC').all();
    const logs = db.prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 50').all();
    res.json({ flows, logs });
  });

  router.put('/admin/automations/:id', (req, res) => {
    const { template_message, delay_minutes = 0, active = 1 } = req.body || {};
    db.prepare(`
      UPDATE automation_flows SET template_message = ?, delay_minutes = ?, active = ?, updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(template_message, Number(delay_minutes), active ? 1 : 0, Number(req.params.id));
    res.json(db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(Number(req.params.id)));
  });

  /**
   * Dispara manualmente um fluxo de automação para um agendamento específico (ex: Lembrete 24h ou Pré-Atendimento).
   */
  router.post('/admin/automations/trigger', async (req, res) => {
    const { flow_key, appointment_id } = req.body || {};
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(Number(appointment_id));
    if (!appt) return res.status(404).json({ error: 'Agendamento não encontrado.' });

    const result = await triggerAutomationFlow(db, flow_key, appt);
    if (!result.skipped && flow_key === 'lembrete_24h') {
      db.prepare('UPDATE appointments SET reminder_sent = 1 WHERE id = ?').run(appt.id);
    }
    res.json(result);
  });

  /**
   * Dispara uma mensagem de reativação para um cliente do CRM.
   */
  router.post('/admin/automations/reactivate', async (req, res) => {
    const { client_id } = req.body || {};
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(client_id));
    if (!client) return res.status(404).json({ error: 'Cliente não encontrado.' });

    const result = await triggerAutomationFlow(db, 'reativacao_inativos', {
      client_name: client.name,
      client_phone: client.phone
    });
    res.json(result);
  });

  /**
   * Dispara felicitações e cupom de aniversário para um aniversariante do mês.
   */
  router.post('/admin/automations/birthday', async (req, res) => {
    const { client_id } = req.body || {};
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(client_id));
    if (!client) return res.status(404).json({ error: 'Cliente não encontrado.' });

    const result = await triggerAutomationFlow(db, 'aniversario_parabens', {
      client_name: client.name,
      client_phone: client.phone
    });
    res.json(result);
  });

  // =========================================================================
  // 11B. FORNECEDORES, PRODUTOS, ENTRADA DE ESTOQUE & PEDIDOS DE COMPRA
  // =========================================================================

  router.get('/admin/suppliers', (_req, res) => {
    res.json(db.prepare('SELECT * FROM suppliers ORDER BY id DESC').all());
  });

  router.post('/admin/suppliers', (req, res) => {
    const { name, contact_name = '', phone = '', email = '', category = 'Cosméticos & Barbearia', notes = '' } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Nome do fornecedor é obrigatório.' });
    const info = db
      .prepare('INSERT INTO suppliers (name, contact_name, phone, email, category, notes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(name, contact_name, normalizePhone(phone), email, category, notes);
    res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/suppliers/:id', (req, res) => {
    db.prepare('DELETE FROM suppliers WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  router.get('/admin/products', (_req, res) => {
    const rows = db.prepare(`
      SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone, s.email AS supplier_email
      FROM products p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      ORDER BY p.id DESC
    `).all();
    res.json(rows);
  });

  router.post('/admin/products', (req, res) => {
    const { name, category = 'Home Care', price = 0, cost_price = 0, stock_qty = 0, min_stock = 3, supplier_id = null, image_url = '' } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Nome do produto é obrigatório.' });
    const info = db.prepare('INSERT INTO products (name, category, price, cost_price, stock_qty, min_stock, supplier_id, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(name, category, Number(price), Number(cost_price), Number(stock_qty), Number(min_stock), supplier_id ? Number(supplier_id) : null, image_url);
    res.status(201).json(db.prepare('SELECT * FROM products WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/products/:id', (req, res) => {
    db.prepare('DELETE FROM products WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  /**
   * Atualiza o preço de venda de um único produto (edição 1 a 1),
   * validando valor positivo e informando se ficou abaixo do custo.
   */
  router.patch('/admin/products/:id/price', (req, res) => {
    const prodId = Number(req.params.id);
    const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
    if (!prod) return res.status(404).json({ error: 'Produto não encontrado.' });

    const { price } = req.body || {};
    const newPrice = Number(Number(price).toFixed(2));
    if (!Number.isFinite(newPrice) || newPrice <= 0) {
      return res.status(400).json({ error: 'Informe um preço de venda válido maior que zero.' });
    }

    db.prepare('UPDATE products SET price = ? WHERE id = ?').run(newPrice, prodId);
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
    res.json({
      product: updated,
      belowCostWarning: updated.cost_price > 0 && newPrice < updated.cost_price
    });
  });

  /**
   * Reajusta em lote o preço de venda de um grupo/categoria de produtos (ou de todos)
   * por percentual (%) ou por valor fixo (R$).
   */
  router.post('/admin/products/bulk-price', (req, res) => {
    const { category = 'ALL', mode = 'percent', amount = 0 } = req.body || {};
    const delta = Number(amount);
    if (!Number.isFinite(delta) || delta === 0) {
      return res.status(400).json({ error: 'Informe um valor de reajuste diferente de zero.' });
    }

    const targets = category === 'ALL'
      ? db.prepare('SELECT * FROM products WHERE active = 1').all()
      : db.prepare('SELECT * FROM products WHERE active = 1 AND category = ?').all(category);

    if (targets.length === 0) {
      return res.status(404).json({ error: 'Nenhum produto encontrado nessa categoria.' });
    }

    const updateStmt = db.prepare('UPDATE products SET price = ? WHERE id = ?');
    let updatedCount = 0;

    for (const p of targets) {
      const current = Number(p.price || 0);
      const next = mode === 'percent'
        ? current * (1 + delta / 100)
        : current + delta;
      const safePrice = Math.max(0.5, Number(next.toFixed(2)));
      updateStmt.run(safePrice, p.id);
      updatedCount += 1;
    }

    res.json({ ok: true, updatedCount, category, mode, amount: delta });
  });

  /**
   * Registra a venda direta de um produto no balcão (saída de estoque para cliente),
   * abate o estoque e lança automaticamente a receita no Caixa/Financeiro.
   */
  router.post('/admin/products/:id/sell', (req, res) => {
    const prodId = Number(req.params.id);
    const prod = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(prodId);
    if (!prod) return res.status(404).json({ error: 'Produto não encontrado.' });

    const { qty = 1, payment_method = 'PIX', client_name = 'Cliente Balcão' } = req.body || {};
    const quantity = Math.max(1, Number(qty) || 1);
    if (prod.stock_qty < quantity) {
      return res.status(400).json({ error: `Estoque insuficiente. Disponível: ${prod.stock_qty} un.` });
    }

    const total = Number((prod.price * quantity).toFixed(2));
    const today = new Date().toISOString().slice(0, 10);

    db.prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ?').run(quantity, prodId);
    db.prepare(`
      INSERT INTO transactions (type, category, description, amount, payment_method, reference_date)
      VALUES ('receita', 'Produtos Home Care', ?, ?, ?, ?)
    `).run(`Venda Balcão: ${quantity}x ${prod.name} - ${client_name}`, total, payment_method, today);

    res.status(201).json({
      ok: true,
      sale: { productName: prod.name, quantity, total, paymentMethod: payment_method, clientName: client_name },
      product: db.prepare('SELECT * FROM products WHERE id = ?').get(prodId)
    });
  });

  /**
   * Registra entrada de mercadoria no estoque, atualiza a quantidade disponível
   * e lança opcionalmente a despesa de compra no financeiro.
   */
  router.post('/admin/products/:id/stock-entry', (req, res) => {
    const prodId = Number(req.params.id);
    const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
    if (!prod) return res.status(404).json({ error: 'Produto não encontrado.' });

    const { qty_added, unit_cost = prod.cost_price || 0, invoice_note = '', register_expense = true } = req.body || {};
    const qty = Number(qty_added);
    if (!qty || qty <= 0) return res.status(400).json({ error: 'Informe uma quantidade de entrada válida.' });

    const unitCost = Number(unit_cost) || 0;
    const totalCost = Number((qty * unitCost).toFixed(2));

    db.prepare('UPDATE products SET stock_qty = stock_qty + ?, cost_price = ? WHERE id = ?').run(qty, unitCost, prodId);
    const info = db.prepare(`
      INSERT INTO stock_entries (product_id, supplier_id, qty_added, unit_cost, total_cost, invoice_note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(prodId, prod.supplier_id || null, qty, unitCost, totalCost, invoice_note);

    if (register_expense && totalCost > 0) {
      const today = new Date().toISOString().slice(0, 10);
      db.prepare(`
        INSERT INTO transactions (type, category, description, amount, payment_method, reference_date)
        VALUES ('despesa', 'Compra de Estoque', ?, ?, 'PIX', ?)
      `).run(`Entrada ${qty}x ${prod.name}${invoice_note ? ` (${invoice_note})` : ''}`, totalCost, today);
    }

    res.status(201).json({
      entry: db.prepare('SELECT * FROM stock_entries WHERE id = ?').get(Number(info.lastInsertRowid)),
      product: db.prepare('SELECT * FROM products WHERE id = ?').get(prodId)
    });
  });

  router.get('/admin/stock-entries', (_req, res) => {
    const rows = db.prepare(`
      SELECT e.*, p.name AS product_name, s.name AS supplier_name
      FROM stock_entries e
      JOIN products p ON p.id = e.product_id
      LEFT JOIN suppliers s ON s.id = e.supplier_id
      ORDER BY e.id DESC LIMIT 40
    `).all();
    res.json(rows);
  });

  /**
   * Gera um Pedido de Compra (PO) para um fornecedor com os itens de estoque baixo
   * (ou produto específico), registra o pedido e devolve links prontos para WhatsApp e E-mail.
   */
  router.post('/admin/purchase-orders/send', (req, res) => {
    const { supplier_id, product_id = null, qty_to_order = 10 } = req.body || {};
    const supplier = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(supplier_id));
    if (!supplier) return res.status(404).json({ error: 'Fornecedor não encontrado.' });

    let items = [];
    if (product_id) {
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(product_id));
      if (prod) items.push({ ...prod, orderQty: Math.max(1, Number(qty_to_order) || 10) });
    } else {
      const low = db.prepare('SELECT * FROM products WHERE supplier_id = ? AND active = 1 AND stock_qty <= min_stock').all(supplier.id);
      items = low.map((p) => ({ ...p, orderQty: Math.max(5, (p.min_stock * 3) - p.stock_qty) }));
    }

    if (items.length === 0) {
      return res.status(400).json({ error: 'Nenhum produto encontrado para gerar pedido ao fornecedor.' });
    }

    const settings = loadSettingsMap(db);
    const brandName = settings.brand?.name || 'AuraStudio Pro';
    const totalEstimated = Number(items.reduce((acc, i) => acc + (Number(i.cost_price || 0) * i.orderQty), 0).toFixed(2));

    const info = db.prepare(`
      INSERT INTO purchase_orders (supplier_id, items_json, total_estimated)
      VALUES (?, ?, ?)
    `).run(supplier.id, JSON.stringify(items.map((i) => ({ id: i.id, name: i.name, qty: i.orderQty, cost: i.cost_price }))), totalEstimated);

    const poId = Number(info.lastInsertRowid);
    const lines = items.map((i) => `• ${i.orderQty}x ${i.name} (Estoque atual: ${i.stock_qty} un.)`).join('\n');
    const messageText = `Olá ${supplier.contact_name || supplier.name}! Aqui é da equipe *${brandName}*.\n\nGostaria de solicitar o *Pedido de Reposição #${poId}*:\n${lines}\n\nPor favor, confirme disponibilidade e previsão de entrega. Obrigado!`;

    const waMeLink = supplier.phone ? buildWaMeLink(supplier.phone, messageText) : '';
    const emailSubject = encodeURIComponent(`Pedido de Reposição #${poId} - ${brandName}`);
    const emailBody = encodeURIComponent(messageText.replace(/\*/g, ''));
    const mailtoLink = supplier.email ? `mailto:${supplier.email}?subject=${emailSubject}&body=${emailBody}` : '';

    res.status(201).json({
      purchaseOrderId: poId,
      supplier,
      totalEstimated,
      messageText,
      waMeLink,
      mailtoLink
    });
  });

  router.get('/admin/coupons', (_req, res) => {
    res.json(db.prepare('SELECT * FROM coupons ORDER BY id DESC').all());
  });

  router.post('/admin/coupons', (req, res) => {
    const { code, discount_percent = 10, description = '' } = req.body || {};
    if (!code) return res.status(400).json({ error: 'Código do cupom é obrigatório.' });
    const info = db.prepare('INSERT INTO coupons (code, discount_percent, description) VALUES (?, ?, ?)')
      .run(String(code).trim().toUpperCase(), Number(discount_percent), description);
    res.status(201).json(db.prepare('SELECT * FROM coupons WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/coupons/:id', (req, res) => {
    db.prepare('DELETE FROM coupons WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  /**
   * Simulador interativo do Bot de WhatsApp para testes em tempo real dentro do Dashboard.
   */
  router.post('/admin/automations/simulate', (req, res) => {
    const { message, senderName = 'Cliente Teste' } = req.body || {};
    const reply = simulateBotReply(db, message, senderName);
    res.json({
      ...reply,
      waMePreview: buildWaMeLink(loadSettingsMap(db).contact?.whatsapp, reply.reply)
    });
  });

  // =========================================================================
  // 12. RELATÓRIOS GERENCIAIS & ADMINISTRATIVOS (DADOS CONSOLIDADOS)
  // =========================================================================

  /**
   * Gera todos os dados analíticos e detalhados para visualização e impressão
   * dos 5 relatórios profissionais do sistema, filtrados por período (`start` e `end`).
   */
  router.get('/admin/reports', (req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    const start = req.query.start || `${today.slice(0, 7)}-01`;
    const end = req.query.end || today;
    const settings = loadSettingsMap(db);

    const appointments = db
      .prepare('SELECT * FROM appointments WHERE appointment_date BETWEEN ? AND ? ORDER BY appointment_date DESC, appointment_time DESC')
      .all(start, end);

    const transactions = db
      .prepare('SELECT * FROM transactions WHERE reference_date BETWEEN ? AND ? ORDER BY reference_date DESC, id DESC')
      .all(start, end);

    const staffCommissions = db.prepare(`
      SELECT
        COALESCE(s.name, 'Sem profissional') AS staff_name,
        COALESCE(s.role, '-') AS staff_role,
        COUNT(a.id) AS total_appointments,
        COALESCE(SUM(a.price), 0) AS gross_revenue,
        COALESCE(SUM(t.amount), 0) AS commission_total
      FROM staff s
      LEFT JOIN appointments a ON a.staff_id = s.id AND a.appointment_date BETWEEN ? AND ? AND a.status = 'concluido'
      LEFT JOIN transactions t ON t.staff_id = s.id AND t.type = 'comissao' AND t.reference_date BETWEEN ? AND ?
      GROUP BY s.id
      ORDER BY gross_revenue DESC
    `).all(start, end, start, end);

    const topServices = db.prepare(`
      SELECT service_name, COUNT(*) AS qty, COALESCE(SUM(price), 0) AS total_value
      FROM appointments
      WHERE appointment_date BETWEEN ? AND ?
      GROUP BY service_name
      ORDER BY qty DESC, total_value DESC
    `).all(start, end);

    const clients = db.prepare('SELECT * FROM clients ORDER BY loyalty_points DESC, id DESC').all();
    const automationLogs = db.prepare('SELECT * FROM automation_logs ORDER BY id DESC LIMIT 100').all();

    const totalRevenue = transactions.filter((t) => t.type === 'receita').reduce((acc, t) => acc + t.amount, 0);
    const totalExpenses = transactions.filter((t) => t.type === 'despesa').reduce((acc, t) => acc + t.amount, 0);
    const totalCommissions = transactions.filter((t) => t.type === 'comissao').reduce((acc, t) => acc + t.amount, 0);

    res.json({
      period: { start, end },
      generatedAt: new Date().toISOString(),
      brand: settings.brand,
      contact: settings.contact,
      summary: {
        totalRevenue,
        totalExpenses,
        totalCommissions,
        netBalance: totalRevenue - totalExpenses - totalCommissions,
        totalAppointments: appointments.length,
        completedAppointments: appointments.filter((a) => a.status === 'concluido').length,
        cancelledAppointments: appointments.filter((a) => a.status === 'cancelado').length,
        totalClients: clients.length,
        totalAutomations: automationLogs.length
      },
      appointments,
      transactions,
      staffCommissions,
      topServices,
      clients,
      automationLogs
    });
  });

  // =========================================================================
  // 13. GESTÃO DE USUÁRIOS, PERMISSÕES & BACKUP DO BANCO DE DADOS
  // =========================================================================

  /**
   * Lista os usuários cadastrados no painel (restrito ao perfil `admin`).
   */
  router.get('/admin/users', requireAdminRole, (_req, res) => {
    res.json(db.prepare(`
      SELECT u.id, u.name, u.email, u.role, u.staff_id, u.active, u.created_at, s.name AS staff_name
      FROM users u
      LEFT JOIN staff s ON s.id = u.staff_id
      ORDER BY u.id ASC
    `).all());
  });

  /**
   * Cadastra um novo usuário no Dashboard com perfil (`admin`, `recepcao` ou `profissional`).
   */
  router.post('/admin/users', requireAdminRole, (req, res) => {
    const { name, email, password, role = 'recepcao', staff_id = null } = req.body || {};
    if (!name || !email || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Informe nome, e-mail e senha com no mínimo 6 caracteres.' });
    }
    const validRole = ['admin', 'recepcao', 'profissional'].includes(role) ? role : 'recepcao';
    try {
      const info = db
        .prepare('INSERT INTO users (name, email, password_hash, role, staff_id) VALUES (?, ?, ?, ?, ?)')
        .run(String(name).trim(), String(email).trim().toLowerCase(), hashPassword(String(password)), validRole, staff_id ? Number(staff_id) : null);
      return res.status(201).json(
        db.prepare('SELECT id, name, email, role, staff_id, active, created_at FROM users WHERE id = ?').get(Number(info.lastInsertRowid))
      );
    } catch {
      return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
    }
  });

  /**
   * Portal do Profissional: retorna a agenda exclusiva do colaborador,
   * suas comissões pendentes/pagas e seus bloqueios de horário.
   */
  router.get('/admin/staff-portal', (req, res) => {
    const requestedStaffId = req.user.role === 'profissional' && req.user.staff_id
      ? Number(req.user.staff_id)
      : req.query.staff_id
        ? Number(req.query.staff_id)
        : null;

    const staffList = db.prepare('SELECT id, name, role, photo_url, commission_rate FROM staff WHERE active = 1 ORDER BY id ASC').all();
    const selectedStaff = requestedStaffId
      ? staffList.find((s) => s.id === requestedStaffId) || staffList[0]
      : staffList[0];

    if (!selectedStaff) {
      return res.json({ staff: null, staffList: [], appointments: [], commissions: { pendingTotal: 0, paidTotal: 0 }, blocks: [] });
    }

    const appointments = db
      .prepare('SELECT * FROM appointments WHERE staff_id = ? ORDER BY appointment_date DESC, appointment_time ASC LIMIT 50')
      .all(selectedStaff.id);

    const commRow = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN payout_status = 'pendente' THEN amount ELSE 0 END), 0) AS pendingTotal,
        COALESCE(SUM(CASE WHEN payout_status = 'pago' THEN amount ELSE 0 END), 0) AS paidTotal
      FROM transactions
      WHERE staff_id = ? AND type = 'comissao'
    `).get(selectedStaff.id);

    const blocks = db
      .prepare('SELECT * FROM schedule_blocks WHERE staff_id = ? ORDER BY block_date DESC, start_time ASC LIMIT 20')
      .all(selectedStaff.id);

    return res.json({
      staff: selectedStaff,
      staffList: req.user.role === 'profissional' && req.user.staff_id ? [selectedStaff] : staffList,
      appointments,
      commissions: commRow,
      blocks
    });
  });

  /**
   * Remove um usuário do painel, impedindo a exclusão do próprio usuário logado.
   */
  router.delete('/admin/users/:id', requireAdminRole, (req, res) => {
    const targetId = Number(req.params.id);
    if (targetId === Number(req.user.id)) {
      return res.status(400).json({ error: 'Você não pode excluir o seu próprio usuário.' });
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    return res.json({ ok: true });
  });

  /**
   * Permite que o usuário autenticado altere sua própria senha com segurança.
   */
  router.post('/admin/users/change-password', (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Informe a senha atual e uma nova senha com no mínimo 6 caracteres.' });
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.user.id));
    if (!user || !verifyPassword(String(currentPassword), user.password_hash)) {
      return res.status(401).json({ error: 'Senha atual incorreta.' });
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(newPassword)), user.id);
    return res.json({ ok: true });
  });

  /**
   * Gera um snapshot consistente do banco SQLite via `VACUUM INTO` e envia para download.
   */
  router.get('/admin/backup', requireAdminRole, (_req, res) => {
    const tmpFile = path.join(os.tmpdir(), `aurastudio-backup-${Date.now()}.sqlite`);
    try {
      const escaped = tmpFile.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
      const fileName = `aurastudio-backup-${new Date().toISOString().slice(0, 10)}.sqlite`;
      return res.download(tmpFile, fileName, () => {
        if (fs.existsSync(tmpFile)) {
          try { fs.unlinkSync(tmpFile); } catch { /* ignora */ }
        }
      });
    } catch (err) {
      return res.status(500).json({ error: `Falha ao gerar backup: ${err.message}` });
    }
  });

  // =========================================================================
  // 14. PLANOS VIP, GIFT CARDS & FICHA DE ANAMNESE TÉCNICA
  // =========================================================================

  router.get('/admin/plans', (_req, res) => {
    res.json(db.prepare('SELECT * FROM membership_plans ORDER BY id DESC').all());
  });

  router.post('/admin/plans', (req, res) => {
    const { name, price = 0, billing_cycle = 'Mensal', benefits = '' } = req.body || {};
    if (!name) return res.status(400).json({ error: 'Nome do plano é obrigatório.' });
    const info = db
      .prepare('INSERT INTO membership_plans (name, price, billing_cycle, benefits) VALUES (?, ?, ?, ?)')
      .run(name, Number(price), billing_cycle, benefits);
    broadcastSiteUpdate('plans');
    res.status(201).json(db.prepare('SELECT * FROM membership_plans WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  router.delete('/admin/plans/:id', (req, res) => {
    db.prepare('DELETE FROM membership_plans WHERE id = ?').run(Number(req.params.id));
    broadcastSiteUpdate('plans');
    res.json({ ok: true });
  });

  router.get('/admin/gift-cards', (_req, res) => {
    res.json(db.prepare('SELECT * FROM gift_cards ORDER BY id DESC').all());
  });

  router.patch('/admin/gift-cards/:id/redeem', (req, res) => {
    db.prepare("UPDATE gift_cards SET status = 'utilizado' WHERE id = ?").run(Number(req.params.id));
    res.json(db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(Number(req.params.id)));
  });

  router.get('/admin/anamnesis', (req, res) => {
    const clientId = req.query.client_id ? Number(req.query.client_id) : null;
    const rows = clientId
      ? db.prepare('SELECT a.*, c.name AS client_name FROM anamnesis_records a JOIN clients c ON c.id = a.client_id WHERE a.client_id = ? ORDER BY a.id DESC').all(clientId)
      : db.prepare('SELECT a.*, c.name AS client_name FROM anamnesis_records a JOIN clients c ON c.id = a.client_id ORDER BY a.id DESC LIMIT 40').all();
    res.json(rows);
  });

  router.post('/admin/anamnesis', (req, res) => {
    const { client_id, staff_name = '', skin_hair_type = '', allergies = '', technical_formula = '', notes = '' } = req.body || {};
    if (!client_id) return res.status(400).json({ error: 'Selecione o cliente.' });
    const info = db
      .prepare('INSERT INTO anamnesis_records (client_id, staff_name, skin_hair_type, allergies, technical_formula, notes) VALUES (?, ?, ?, ?, ?, ?)')
      .run(Number(client_id), staff_name, skin_hair_type, allergies, technical_formula, notes);
    res.status(201).json(db.prepare('SELECT * FROM anamnesis_records WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  // =========================================================================
  // 15. PEDIDOS DA LOJA ONLINE & FASES DE ENTREGA
  // =========================================================================

  router.get('/admin/orders', (_req, res) => {
    res.json(db.prepare('SELECT * FROM store_orders ORDER BY id DESC LIMIT 60').all());
  });

  /**
   * Atualiza a fase de entrega de um pedido da Loja Online e gera mensagem pronta de aviso ao cliente.
   */
  router.patch('/admin/orders/:id/status', (req, res) => {
    const orderId = Number(req.params.id);
    const { status } = req.body || {};
    const valid = ['recebido', 'separando', 'saiu_entrega', 'entregue', 'cancelado'];
    if (!valid.includes(status)) {
      return res.status(400).json({ error: 'Status de pedido inválido.' });
    }
    const order = db.prepare('SELECT * FROM store_orders WHERE id = ?').get(orderId);
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });

    db.prepare("UPDATE store_orders SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(status, orderId);
    const updated = db.prepare('SELECT * FROM store_orders WHERE id = ?').get(orderId);

    const statusLabels = {
      recebido: 'Recebido e Confirmado',
      separando: 'Em Separação e Embalagem',
      saiu_entrega: 'Saiu para Entrega!',
      entregue: 'Entregue com Sucesso!',
      cancelado: 'Cancelado'
    };
    const settings = loadSettingsMap(db);
    const msg = `Olá *${updated.client_name}*! 📦 Atualização do seu pedido *${updated.order_code}* na *${settings.brand?.name || 'AuraStudio'}*:\n\nStatus atual: *${statusLabels[status]}*`;

    res.json({
      order: updated,
      waMeLink: buildWaMeLink(updated.client_phone, msg)
    });
  });

  // =========================================================================
  // 16. LISTA DE ESPERA INTELIGENTE
  // =========================================================================

  router.get('/admin/waitlist', (_req, res) => {
    res.json(db.prepare('SELECT * FROM waitlist ORDER BY desired_date ASC, id DESC').all());
  });

  router.patch('/admin/waitlist/:id/notify', (req, res) => {
    const id = Number(req.params.id);
    const item = db.prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    if (!item) return res.status(404).json({ error: 'Registro não encontrado.' });
    db.prepare("UPDATE waitlist SET status = 'chamado' WHERE id = ?").run(id);

    const settings = loadSettingsMap(db);
    const formattedDate = item.desired_date.split('-').reverse().join('/');
    const msg = `Olá *${item.client_name}*! 🔔 Surgiu uma vaga na *${settings.brand?.name || 'AuraStudio'}* para o dia *${formattedDate}* (${item.service_name})! Gostaria de confirmar seu horário?`;
    res.json({ ok: true, waMeLink: buildWaMeLink(item.client_phone, msg) });
  });

  return router;
}
