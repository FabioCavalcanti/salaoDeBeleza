/**
 * @fileoverview Rotas Públicas da API do AuraStudio Pro.
 * Fornece os dados dinâmicos para renderização do site público,
 * recebe novos agendamentos/reservas e processa webhooks de entrada do WhatsApp.
 */

import { Router } from 'express';
import { getSegmentConfig } from '../config/segments.js';
import { createRateLimiter } from '../middleware/security.js';
import { broadcastSiteUpdate, subscribeSiteEvents } from '../services/liveSync.js';
import {
  getAvailableSlots,
  hasScheduleConflict,
  minutesToTime,
  resolveSelectedServices,
  timeToMinutes
} from '../services/scheduler.js';
import { loadSettingsMap, normalizePhone, simulateBotReply, triggerAutomationFlow, buildWaMeLink } from '../services/whatsappAgent.js';

/**
 * Cria e configura o roteador de endpoints públicos.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco de dados SQLite.
 * @returns {import('express').Router} Roteador Express configurado.
 */
export function createPublicRoutes(db) {
  const router = Router();
  const bookingLimiter = createRateLimiter(20, 60000);

  /**
   * Stream SSE para sincronização instantânea do site público quando o CMS é atualizado.
   */
  router.get('/events', (req, res) => {
    subscribeSiteEvents(req, res);
  });

  /**
   * Retorna o pacote completo e dinâmico do site (marca, tema, hero, sobre,
   * contato, SEO, terminologia do segmento, serviços, equipe, galeria, depoimentos e FAQs).
   */
  router.get('/site', (req, res) => {
    const settings = loadSettingsMap(db);
    const segmentKey = settings.brand?.segment || 'barbearia';
    const segmentConfig = getSegmentConfig(segmentKey);

    const services = db
      .prepare('SELECT * FROM services WHERE active = 1 ORDER BY featured DESC, id ASC')
      .all();

    const products = db
      .prepare('SELECT id, name, category, price, stock_qty, image_url FROM products WHERE active = 1 AND stock_qty > 0 ORDER BY id DESC')
      .all();

    const staff = db
      .prepare('SELECT id, name, role, bio, photo_url FROM staff WHERE active = 1 ORDER BY id ASC')
      .all();

    const gallery = db
      .prepare('SELECT * FROM gallery ORDER BY sort_order ASC, id DESC')
      .all();

    const testimonials = db
      .prepare('SELECT * FROM testimonials WHERE active = 1 ORDER BY id DESC')
      .all();

    const faqs = db
      .prepare('SELECT * FROM faqs WHERE active = 1 ORDER BY sort_order ASC, id ASC')
      .all();

    const plans = db
      .prepare('SELECT * FROM membership_plans WHERE active = 1 ORDER BY id ASC')
      .all();

    res.json({
      settings,
      segmentConfig,
      services,
      products,
      plans,
      staff,
      gallery,
      testimonials,
      faqs
    });
  });

  /**
   * Consulta a pontuação de fidelidade do cliente pelo número de WhatsApp.
   */
  router.get('/loyalty', (req, res) => {
    const cleanPhone = normalizePhone(req.query.phone || '');
    if (!cleanPhone) {
      return res.status(400).json({ error: 'Informe um número de WhatsApp válido.' });
    }
    const client = db.prepare('SELECT name, loyalty_points, last_visit FROM clients WHERE phone = ?').get(cleanPhone);
    if (!client) {
      return res.json({ found: false, points: 0, tier: 'Novo Cliente', nextRewardAt: 100 });
    }
    const pts = Number(client.loyalty_points || 0);
    const tier = pts >= 300 ? 'Diamante VIP' : pts >= 150 ? 'Ouro' : pts >= 60 ? 'Prata' : 'Bronze';
    const nextRewardAt = Math.ceil((pts + 1) / 100) * 100;
    return res.json({
      found: true,
      firstName: client.name.split(' ')[0],
      points: pts,
      tier,
      nextRewardAt,
      remainingToReward: Math.max(0, nextRewardAt - pts)
    });
  });

  /**
   * Portal do Cliente: consulta agendamentos (futuros e histórico) e pontos de fidelidade pelo WhatsApp.
   */
  router.get('/client-portal', (req, res) => {
    const cleanPhone = normalizePhone(req.query.phone || '');
    if (!cleanPhone) {
      return res.status(400).json({ error: 'Informe seu WhatsApp com DDD.' });
    }
    const client = db.prepare('SELECT id, name, phone, loyalty_points, last_visit FROM clients WHERE phone = ?').get(cleanPhone);
    const appointments = db
      .prepare('SELECT id, service_name, staff_name, appointment_date, appointment_time, end_time, price, status FROM appointments WHERE client_phone = ? ORDER BY appointment_date DESC, appointment_time DESC LIMIT 20')
      .all(cleanPhone);
    const orders = db
      .prepare('SELECT id, order_code, delivery_type, total, status, created_at FROM store_orders WHERE client_phone = ? ORDER BY id DESC LIMIT 15')
      .all(cleanPhone);

    if (!client && appointments.length === 0 && orders.length === 0) {
      return res.json({ found: false, client: null, appointments: [], orders: [] });
    }

    const pts = Number(client?.loyalty_points || 0);
    const tier = pts >= 300 ? 'Diamante VIP' : pts >= 150 ? 'Ouro' : pts >= 60 ? 'Prata' : 'Bronze';
    return res.json({
      found: true,
      client: {
        firstName: (client?.name || 'Cliente').split(' ')[0],
        points: pts,
        tier
      },
      appointments,
      orders
    });
  });

  /**
   * Permite que o cliente cancele um agendamento próprio diretamente no Portal do Cliente,
   * validando a titularidade pelo número de WhatsApp.
   */
  router.patch('/client-portal/appointments/:id/cancel', (req, res) => {
    const cleanPhone = normalizePhone(req.body?.phone || '');
    const apptId = Number(req.params.id);
    const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(apptId);
    if (!appt || appt.client_phone !== cleanPhone) {
      return res.status(404).json({ error: 'Agendamento não encontrado para este telefone.' });
    }
    if (appt.status === 'concluido') {
      return res.status(400).json({ error: 'Atendimentos já concluídos não podem ser cancelados.' });
    }
    db.prepare("UPDATE appointments SET status = 'cancelado' WHERE id = ?").run(apptId);
    return res.json({ ok: true, id: apptId, status: 'cancelado' });
  });

  /**
   * Gera um Vale-Presente Digital (Gift Card) com código único para o presenteado.
   */
  router.post('/gift-cards', bookingLimiter, (req, res) => {
    const { recipient_name, sender_name, amount = 100, message = '' } = req.body || {};
    if (!recipient_name || !sender_name || Number(amount) < 20) {
      return res.status(400).json({ error: 'Informe nome do presenteado, seu nome e valor mínimo de R$ 20,00.' });
    }
    const code = `GIFT-${Math.random().toString(36).slice(2, 6).toUpperCase()}${Date.now().toString().slice(-3)}`;
    const info = db
      .prepare('INSERT INTO gift_cards (code, recipient_name, sender_name, amount, message) VALUES (?, ?, ?, ?, ?)')
      .run(code, String(recipient_name).trim(), String(sender_name).trim(), Number(amount), String(message).trim());

    const created = db.prepare('SELECT * FROM gift_cards WHERE id = ?').get(Number(info.lastInsertRowid));
    const settings = loadSettingsMap(db);
    const waText = `🎁 Olá! Acabei de gerar um *Vale-Presente Digital* na *${settings.brand?.name || 'AuraStudio'}*!\n\n👤 *Para:* ${created.recipient_name}\n💝 *De:* ${created.sender_name}\n💰 *Valor:* R$ ${Number(created.amount).toFixed(2).replace('.', ',')}\n🎟️ *Código:* ${created.code}`;
    return res.status(201).json({
      giftCard: created,
      waMeLink: buildWaMeLink(settings.contact?.whatsapp, waText)
    });
  });

  /**
   * Valida se um código de Vale-Presente está ativo para uso no caixa.
   */
  router.get('/gift-cards/validate', (req, res) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    const card = db.prepare('SELECT * FROM gift_cards WHERE code = ?').get(code);
    if (!card) return res.status(404).json({ valid: false, error: 'Vale-Presente não encontrado.' });
    return res.json({ valid: card.status === 'ativo', giftCard: card });
  });

  /**
   * Finaliza um pedido da Loja Online (Carrinho de Compras), valida e abate estoque,
   * calcula frete (grátis acima de R$ 200 ou na retirada), registra receita no financeiro
   * e retorna o código de rastreamento + link WhatsApp.
   */
  router.post('/orders', bookingLimiter, (req, res) => {
    const {
      client_name,
      client_phone,
      delivery_type = 'entrega',
      delivery_address = '',
      payment_method = 'PIX',
      items = []
    } = req.body || {};

    if (!client_name || !client_phone || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Informe nome, WhatsApp e ao menos 1 produto no carrinho.' });
    }
    if (delivery_type === 'entrega' && !String(delivery_address).trim()) {
      return res.status(400).json({ error: 'Informe o endereço completo para entrega em casa.' });
    }

    const resolvedItems = [];
    let subtotal = 0;

    for (const item of items) {
      const qty = Math.max(1, Number(item.qty) || 1);
      const prod = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(Number(item.product_id));
      if (!prod) return res.status(404).json({ error: 'Produto não encontrado na loja.' });
      if (prod.stock_qty < qty) {
        return res.status(400).json({ error: `Estoque insuficiente para ${prod.name} (disponível: ${prod.stock_qty}).` });
      }
      const lineTotal = Number((prod.price * qty).toFixed(2));
      subtotal = Number((subtotal + lineTotal).toFixed(2));
      resolvedItems.push({ product_id: prod.id, name: prod.name, price: prod.price, qty, lineTotal });
    }

    const deliveryFee = delivery_type === 'retirada' || subtotal >= 200 ? 0 : 15;
    const total = Number((subtotal + deliveryFee).toFixed(2));
    const orderCode = `PED-${Date.now().toString().slice(-5)}${Math.random().toString(36).slice(2, 4).toUpperCase()}`;
    const cleanPhone = normalizePhone(client_phone);

    // Abate estoque e lança receita no financeiro
    for (const it of resolvedItems) {
      db.prepare('UPDATE products SET stock_qty = stock_qty - ? WHERE id = ?').run(it.qty, it.product_id);
    }

    const today = new Date().toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO transactions (type, category, description, amount, payment_method, reference_date)
      VALUES ('receita', 'Loja Online', ?, ?, ?, ?)
    `).run(`Pedido ${orderCode} - ${client_name}`, total, payment_method, today);

    // Sincroniza cliente no CRM
    const existingClient = db.prepare('SELECT id FROM clients WHERE phone = ?').get(cleanPhone);
    if (!existingClient) {
      db.prepare('INSERT INTO clients (name, phone, last_visit) VALUES (?, ?, ?)').run(String(client_name).trim(), cleanPhone, today);
    }

    const info = db.prepare(`
      INSERT INTO store_orders (order_code, client_name, client_phone, delivery_type, delivery_address, payment_method, items_json, subtotal, delivery_fee, total, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recebido')
    `).run(orderCode, String(client_name).trim(), cleanPhone, delivery_type, String(delivery_address).trim(), payment_method, JSON.stringify(resolvedItems), subtotal, deliveryFee, total);

    const created = db.prepare('SELECT * FROM store_orders WHERE id = ?').get(Number(info.lastInsertRowid));
    const settings = loadSettingsMap(db);
    const itemsText = resolvedItems.map((i) => `• ${i.qty}x ${i.name}`).join('\n');
    const waText = `🛍️ Olá *${settings.brand?.name || 'AuraStudio'}*! Acabei de fazer o pedido *${orderCode}* na Loja Online:\n\n${itemsText}\n\n📦 *Modalidade:* ${delivery_type === 'entrega' ? `Entrega (${delivery_address})` : 'Retirada no Salão'}\n💳 *Pagamento:* ${payment_method}\n💰 *Total:* R$ ${total.toFixed(2).replace('.', ',')}`;

    return res.status(201).json({
      order: created,
      waMeLink: buildWaMeLink(settings.contact?.whatsapp, waText)
    });
  });

  /**
   * Consulta o andamento de um pedido da Loja Online pelo código (`PED-...`) para exibir as 4 fases de entrega.
   */
  router.get('/orders/track', (req, res) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'Informe o código do pedido.' });
    const order = db.prepare('SELECT * FROM store_orders WHERE order_code = ?').get(code);
    if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' });
    return res.json({ order, items: JSON.parse(order.items_json || '[]') });
  });

  /**
   * Registra um cliente na Lista de Espera quando não há horários vagos na data desejada.
   */
  router.post('/waitlist', bookingLimiter, (req, res) => {
    const { client_name, client_phone, desired_date, service_name = 'Atendimento', staff_name = 'Qualquer disponível' } = req.body || {};
    if (!client_name || !client_phone || !desired_date) {
      return res.status(400).json({ error: 'Informe nome, WhatsApp e data desejada.' });
    }
    const info = db
      .prepare('INSERT INTO waitlist (client_name, client_phone, desired_date, service_name, staff_name) VALUES (?, ?, ?, ?, ?)')
      .run(String(client_name).trim(), normalizePhone(client_phone), desired_date, service_name, staff_name);
    return res.status(201).json(db.prepare('SELECT * FROM waitlist WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  /**
   * Permite que o cliente envie uma avaliação com estrelas diretamente pelo site público.
   */
  router.post('/testimonials', bookingLimiter, (req, res) => {
    const { author_name, service_label = 'Cliente', rating = 5, content } = req.body || {};
    if (!author_name || !content) {
      return res.status(400).json({ error: 'Informe seu nome e comentário.' });
    }
    const safeRating = Math.min(5, Math.max(1, Number(rating) || 5));
    const info = db
      .prepare('INSERT INTO testimonials (author_name, service_label, rating, content, active) VALUES (?, ?, ?, ?, 1)')
      .run(String(author_name).trim(), String(service_label).trim(), safeRating, String(content).trim());
    broadcastSiteUpdate('testimonials');
    return res.status(201).json(db.prepare('SELECT * FROM testimonials WHERE id = ?').get(Number(info.lastInsertRowid)));
  });

  /**
   * Valida um cupom promocional informado pelo cliente no agendamento.
   */
  router.get('/coupons/validate', (req, res) => {
    const code = String(req.query.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ valid: false, error: 'Informe o código do cupom.' });
    const coupon = db.prepare('SELECT code, discount_percent, description FROM coupons WHERE code = ? AND active = 1').get(code);
    if (!coupon) return res.status(404).json({ valid: false, error: 'Cupom inválido ou expirado.' });
    return res.json({ valid: true, ...coupon });
  });

  /**
   * Consulta a grade de horários disponíveis em tempo real considerando data,
   * duração combinada dos procedimentos selecionados e profissional escolhido.
   */
  router.get('/availability', (req, res) => {
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    const duration = Math.max(15, Number(req.query.duration) || 45);
    const staffId = req.query.staff_id ? Number(req.query.staff_id) : null;
    const slots = getAvailableSlots(db, date, duration, staffId);
    res.json({ date, duration, staff_id: staffId, slots });
  });

  /**
   * Registra um novo agendamento com um ou múltiplos procedimentos pelo site público,
   * valida conflitos de horário, sincroniza o cliente no CRM e dispara confirmação no WhatsApp.
   */
  router.post('/appointments', bookingLimiter, async (req, res) => {
    const {
      client_name,
      client_phone,
      client_email = '',
      service_id,
      service_ids = [],
      staff_id = null,
      appointment_date,
      appointment_time,
      guests = 1,
      coupon_code = '',
      notes = ''
    } = req.body || {};

    const resolved = resolveSelectedServices(db, service_ids, service_id);

    if (!client_name || !client_phone || resolved.items.length === 0 || !appointment_date || !appointment_time) {
      return res.status(400).json({
        error: 'Preencha nome, WhatsApp, ao menos um procedimento, data e horário.'
      });
    }

    let staffName = 'Qualquer disponível';
    let validStaffId = null;
    if (staff_id) {
      const staffMember = db.prepare('SELECT id, name FROM staff WHERE id = ? AND active = 1').get(Number(staff_id));
      if (staffMember) {
        validStaffId = staffMember.id;
        staffName = staffMember.name;
      }
    }

    if (hasScheduleConflict(db, appointment_date, appointment_time, resolved.totalDuration, validStaffId)) {
      return res.status(409).json({
        error: 'Este horário já foi preenchido para o profissional ou duração escolhida. Selecione outro horário disponível.'
      });
    }

    const endTime = minutesToTime(timeToMinutes(appointment_time) + resolved.totalDuration);
    const cleanPhone = normalizePhone(client_phone);

    let finalPrice = resolved.totalPrice;
    let appliedNote = String(notes).trim();
    if (coupon_code) {
      const coupon = db.prepare('SELECT * FROM coupons WHERE code = ? AND active = 1').get(String(coupon_code).trim().toUpperCase());
      if (coupon) {
        finalPrice = Number((finalPrice * (1 - Number(coupon.discount_percent) / 100)).toFixed(2));
        appliedNote = `[Cupom ${coupon.code}: -${coupon.discount_percent}%] ${appliedNote}`.trim();
      }
    }

    // Sincroniza ou cria o cliente automaticamente no CRM
    const existingClient = db.prepare('SELECT id FROM clients WHERE phone = ?').get(cleanPhone);
    let clientId;
    if (existingClient) {
      clientId = existingClient.id;
      db.prepare('UPDATE clients SET name = ?, last_visit = ? WHERE id = ?').run(
        String(client_name).trim(),
        appointment_date,
        clientId
      );
    } else {
      const insertedClient = db
        .prepare('INSERT INTO clients (name, phone, email, last_visit) VALUES (?, ?, ?, ?)')
        .run(String(client_name).trim(), cleanPhone, String(client_email).trim(), appointment_date);
      clientId = Number(insertedClient.lastInsertRowid);
    }

    const result = db.prepare(`
      INSERT INTO appointments (
        client_id, client_name, client_phone, service_id, service_name,
        staff_id, staff_name, appointment_date, appointment_time, end_time,
        duration_minutes, services_json, guests, price, status, notes, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendente', ?, 'site')
    `).run(
      clientId,
      String(client_name).trim(),
      cleanPhone,
      resolved.primaryId,
      resolved.combinedName,
      validStaffId,
      staffName,
      appointment_date,
      appointment_time,
      endTime,
      resolved.totalDuration,
      JSON.stringify(resolved.items.map((i) => ({ id: i.id, name: i.name, price: i.price, duration: i.duration_minutes }))),
      Math.max(1, Number(guests) || 1),
      finalPrice,
      appliedNote
    );

    const createdAppointment = db
      .prepare('SELECT * FROM appointments WHERE id = ?')
      .get(Number(result.lastInsertRowid));

    const automation = await triggerAutomationFlow(db, 'confirmacao_imediata', createdAppointment);

    return res.status(201).json({
      appointment: createdAppointment,
      automation
    });
  });

  /**
   * Webhook receptor para mensagens de entrada de provedores externos de WhatsApp
   * (Evolution API, Cloud API, n8n), retornando a resposta inteligente do agente.
   */
  router.post('/whatsapp-webhook', (req, res) => {
    const { message, text, senderName = 'Cliente', phone = '' } = req.body || {};
    const incoming = message || text || '';
    const botResult = simulateBotReply(db, incoming, senderName);

    if (phone) {
      db.prepare(`
        INSERT INTO automation_logs (flow_key, recipient_name, recipient_phone, message_sent, provider, status)
        VALUES (?, ?, ?, ?, 'webhook_entrada', ?)
      `).run(botResult.intent, senderName, normalizePhone(phone), botResult.reply, botResult.escalate ? 'escalado_humano' : 'respondido_bot');
    }

    res.json(botResult);
  });

  return router;
}
