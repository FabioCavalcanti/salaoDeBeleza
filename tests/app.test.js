/**
 * @fileoverview Suíte de Testes Automatizados (API, Segurança, Multi-Segmento, Agente WhatsApp e Relatórios).
 * Utiliza o runner nativo `node:test` e servidor HTTP temporário com banco SQLite isolado.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

const tmpDbPath = path.join(os.tmpdir(), `aurastudio-test-${Date.now()}.sqlite`);
let server;
let baseUrl;
let authCookie = '';

test.before(async () => {
  const { app } = createApp(tmpDbPath);
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${tmpDbPath}${suffix}`;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch {
        // Ignora bloqueio residual de arquivo no Windows
      }
    }
  }
});

test('GET /health e endpoints de SEO (/robots.txt, /sitemap.xml, /manifest.webmanifest) respondem corretamente', async () => {
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  const healthJson = await health.json();
  assert.equal(healthJson.status, 'ok');

  const robots = await fetch(`${baseUrl}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.match(await robots.text(), /Sitemap:/);

  const sitemap = await fetch(`${baseUrl}/sitemap.xml`);
  assert.equal(sitemap.status, 200);
  assert.match(await sitemap.text(), /<urlset/);

  const manifest = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert.equal(manifest.status, 200);
  const manifestJson = await manifest.json();
  assert.ok(manifestJson.name);
});

test('GET / injeta SEO e Schema.org JSON-LD dinamicamente no HTML', async () => {
  const resp = await fetch(`${baseUrl}/`);
  assert.equal(resp.status, 200);
  const html = await resp.text();
  assert.match(html, /application\/ld\+json/);
  assert.ok(!html.includes('{{SEO_TITLE}}'));
});

test('POST /api/public/appointments registra agendamento, cria cliente no CRM e gera link WhatsApp', async () => {
  const siteResp = await fetch(`${baseUrl}/api/public/site`);
  const siteData = await siteResp.json();
  assert.ok(siteData.services.length > 0);

  const firstService = siteData.services[0];
  const createResp = await fetch(`${baseUrl}/api/public/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Carlos Teste',
      client_phone: '11987654321',
      service_id: firstService.id,
      appointment_date: '2026-12-10',
      appointment_time: '15:30',
      notes: 'Teste automatizado'
    })
  });

  assert.equal(createResp.status, 201);
  const created = await createResp.json();
  assert.equal(created.appointment.client_name, 'Carlos Teste');
  assert.ok(created.automation.waMeLink.startsWith('https://wa.me/5511987654321'));
});

test('Agendamento multi-procedimentos soma valores/duração e bloqueia conflito de horário', async () => {
  const siteResp = await fetch(`${baseUrl}/api/public/site`);
  const siteData = await siteResp.json();
  const s1 = siteData.services[0];
  const s2 = siteData.services[1];
  const staff1 = siteData.staff[0];

  const multiResp = await fetch(`${baseUrl}/api/public/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Lucas Multi',
      client_phone: '11977776666',
      service_ids: [s1.id, s2.id],
      staff_id: staff1.id,
      appointment_date: '2026-12-15',
      appointment_time: '10:00'
    })
  });
  assert.equal(multiResp.status, 201);
  const multiJson = await multiResp.json();
  assert.equal(multiJson.appointment.price, Number((s1.price + s2.price).toFixed(2)));
  assert.equal(multiJson.appointment.duration_minutes, s1.duration_minutes + s2.duration_minutes);

  // Tentar agendar no mesmo horário e profissional deve retornar 409 (conflito)
  const conflictResp = await fetch(`${baseUrl}/api/public/appointments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Outro Cliente',
      client_phone: '11966665555',
      service_ids: [s1.id],
      staff_id: staff1.id,
      appointment_date: '2026-12-15',
      appointment_time: '10:30'
    })
  });
  assert.equal(conflictResp.status, 409);

  // Consultar disponibilidade real deve marcar 10:00 como indisponível
  const availResp = await fetch(`${baseUrl}/api/public/availability?date=2026-12-15&staff_id=${staff1.id}&duration=45`);
  assert.equal(availResp.status, 200);
  const availJson = await availResp.json();
  const slot10 = availJson.slots.find((s) => s.time === '10:00');
  assert.equal(slot10.available, false);
});

test('Rotas /api/admin exigem autenticação e login retorna cookie JWT válido', async () => {
  const unauth = await fetch(`${baseUrl}/api/admin/overview`);
  assert.equal(unauth.status, 401);

  const loginResp = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: process.env.ADMIN_DEFAULT_EMAIL || 'admin@aurastudio.com.br',
      password: process.env.ADMIN_DEFAULT_PASS || 'Admin@2026'
    })
  });
  assert.equal(loginResp.status, 200);
  const setCookie = loginResp.headers.get('set-cookie');
  assert.ok(setCookie && setCookie.includes('aura_token='));
  authCookie = setCookie.split(';')[0];
});

test('CMS aplica segmento Clínica de Estética, Agente WhatsApp simula triagem e Relatório consolida dados', async () => {
  const segResp = await fetch(`${baseUrl}/api/admin/settings/apply-segment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ segment: 'estetica' })
  });
  assert.equal(segResp.status, 200);
  const segJson = await segResp.json();
  assert.equal(segJson.preset.schemaType, 'HealthAndBeautyBusiness');

  const botResp = await fetch(`${baseUrl}/api/admin/automations/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ message: 'Quero falar com um atendente sobre reembolso' })
  });
  assert.equal(botResp.status, 200);
  const botJson = await botResp.json();
  assert.equal(botJson.escalate, true);

  const repResp = await fetch(`${baseUrl}/api/admin/reports?start=2026-01-01&end=2026-12-31`, {
    headers: { Cookie: authCookie }
  });
  assert.equal(repResp.status, 200);
  const repJson = await repResp.json();
  assert.ok(repJson.summary.totalAppointments >= 1);
  assert.ok(Array.isArray(repJson.topServices));
});

test('Fidelidade pública, Cupom promocional e Fechamento de Comanda com baixa de estoque funcionam', async () => {
  const cpnResp = await fetch(`${baseUrl}/api/public/coupons/validate?code=BEMVINDO10`);
  assert.equal(cpnResp.status, 200);
  const cpnJson = await cpnResp.json();
  assert.equal(cpnJson.valid, true);
  assert.equal(cpnJson.discount_percent, 10);

  const loyResp = await fetch(`${baseUrl}/api/public/loyalty?phone=11988881111`);
  assert.equal(loyResp.status, 200);
  const loyJson = await loyResp.json();
  assert.equal(loyJson.found, true);
  assert.ok(loyJson.points >= 100);

  const prodResp = await fetch(`${baseUrl}/api/admin/products`, {
    headers: { Cookie: authCookie }
  });
  const products = await prodResp.json();
  const firstProd = products[0];
  const initialStock = firstProd.stock_qty;

  const apptsResp = await fetch(`${baseUrl}/api/admin/appointments`, {
    headers: { Cookie: authCookie }
  });
  const appts = await apptsResp.json();
  const pending = appts.find((a) => a.status !== 'concluido');

  const chkResp = await fetch(`${baseUrl}/api/admin/appointments/${pending.id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({
      status: 'concluido',
      payment_method: 'PIX',
      product_id: firstProd.id,
      discount: 5
    })
  });
  assert.equal(chkResp.status, 200);
  const chkJson = await chkResp.json();
  assert.ok(chkJson.receipt);
  assert.equal(chkJson.receipt.productAmount, firstProd.price);

  const prodAfter = await (await fetch(`${baseUrl}/api/admin/products`, { headers: { Cookie: authCookie } })).json();
  const updatedProd = prodAfter.find((p) => p.id === firstProd.id);
  assert.equal(updatedProd.stock_qty, initialStock - 1);
});

test('Controle de Caixa Diário (abrir, suprimento, fechar) e Repasse de Comissões funcionam', async () => {
  const openResp = await fetch(`${baseUrl}/api/admin/cash-register/open`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ opening_balance: 150 })
  });
  assert.equal(openResp.status, 201);

  const movResp = await fetch(`${baseUrl}/api/admin/cash-register/movement`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ kind: 'suprimento', amount: 50, description: 'Troco adicional' })
  });
  assert.equal(movResp.status, 201);

  const cashResp = await fetch(`${baseUrl}/api/admin/cash-register`, { headers: { Cookie: authCookie } });
  const cashJson = await cashResp.json();
  assert.ok(cashJson.activeRegister);
  assert.ok(cashJson.todayBreakdown.expectedCash >= 200);

  const payoutsResp = await fetch(`${baseUrl}/api/admin/payouts`, { headers: { Cookie: authCookie } });
  const payouts = await payoutsResp.json();
  const withPending = payouts.find((p) => p.pending_total > 0);
  assert.ok(withPending);

  const payResp = await fetch(`${baseUrl}/api/admin/payouts/pay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ staff_id: withPending.staff_id, payment_method: 'PIX' })
  });
  assert.equal(payResp.status, 200);
  const payJson = await payResp.json();
  assert.equal(payJson.receipt.totalPaid, withPending.pending_total);

  const closeResp = await fetch(`${baseUrl}/api/admin/cash-register/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ closing_balance: cashJson.todayBreakdown.expectedCash, expected_cash: cashJson.todayBreakdown.expectedCash })
  });
  assert.equal(closeResp.status, 200);
});

test('Fornecedores, Entrada de Estoque e Pedido de Reposição (WhatsApp + E-mail) funcionam', async () => {
  const supResp = await fetch(`${baseUrl}/api/admin/suppliers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({
      name: 'Fornecedor Beauty Teste',
      contact_name: 'Ana',
      phone: '11955554444',
      email: 'pedidos@beautyteste.com.br'
    })
  });
  assert.equal(supResp.status, 201);
  const sup = await supResp.json();

  const prodResp = await fetch(`${baseUrl}/api/admin/products`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({
      name: 'Shampoo Profissional 1L',
      price: 120,
      cost_price: 50,
      stock_qty: 1,
      min_stock: 4,
      supplier_id: sup.id
    })
  });
  assert.equal(prodResp.status, 201);
  const prod = await prodResp.json();

  // Gerar pedido ao fornecedor para estoque baixo
  const poResp = await fetch(`${baseUrl}/api/admin/purchase-orders/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ supplier_id: sup.id })
  });
  assert.equal(poResp.status, 201);
  const poJson = await poResp.json();
  assert.ok(poJson.waMeLink.startsWith('https://wa.me/5511955554444'));
  assert.ok(poJson.mailtoLink.startsWith('mailto:pedidos@beautyteste.com.br'));

  // Dar entrada de 10 unidades no estoque
  const entryResp = await fetch(`${baseUrl}/api/admin/products/${prod.id}/stock-entry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ qty_added: 10, unit_cost: 50, invoice_note: 'NF-1020' })
  });
  assert.equal(entryResp.status, 201);
  const entryJson = await entryResp.json();
  assert.equal(entryJson.product.stock_qty, 11);

  // Venda direta ao cliente (baixa 2 unidades -> 9 restantes)
  const sellResp = await fetch(`${baseUrl}/api/admin/products/${prod.id}/sell`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ qty: 2, payment_method: 'PIX', client_name: 'Cliente Balcão' })
  });
  assert.equal(sellResp.status, 201);
  const sellJson = await sellResp.json();
  assert.equal(sellJson.product.stock_qty, 9);
  assert.equal(sellJson.sale.total, 240);

  // Reajuste individual (1 a 1)
  const onePriceResp = await fetch(`${baseUrl}/api/admin/products/${prod.id}/price`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ price: 150 })
  });
  assert.equal(onePriceResp.status, 200);
  const onePriceJson = await onePriceResp.json();
  assert.equal(onePriceJson.product.price, 150);

  // Reajuste em lote por categoria (+10% em Home Care -> 150 para 165)
  const bulkResp = await fetch(`${baseUrl}/api/admin/products/bulk-price`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ category: 'Home Care', mode: 'percent', amount: 10 })
  });
  assert.equal(bulkResp.status, 200);
  const bulkJson = await bulkResp.json();
  assert.ok(bulkJson.updatedCount >= 1);

  const afterBulkList = await (await fetch(`${baseUrl}/api/admin/products`, { headers: { Cookie: authCookie } })).json();
  const updatedProd = afterBulkList.find((p) => p.id === prod.id);
  assert.equal(updatedProd.price, 165);
});

test('Vitrine pública de produtos, Bloqueio de Agenda, Permissões de Usuários e Backup SQLite funcionam', async () => {
  const siteJson = await (await fetch(`${baseUrl}/api/public/site`)).json();
  assert.ok(Array.isArray(siteJson.products) && siteJson.products.length > 0);

  // Bloqueia todo o salão no dia 2026-12-25 (Natal)
  const blkResp = await fetch(`${baseUrl}/api/admin/schedule-blocks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ block_date: '2026-12-25', start_time: '09:00', end_time: '21:00', reason: 'Natal' })
  });
  assert.equal(blkResp.status, 201);

  const availNatal = await (await fetch(`${baseUrl}/api/public/availability?date=2026-12-25&duration=45`)).json();
  assert.equal(availNatal.slots.every((s) => !s.available), true);

  // Cria usuário perfil recepcao e valida restrição 403 em /api/admin/users
  const usrResp = await fetch(`${baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({ name: 'Recepcao Teste', email: 'recepcao@aurastudio.com.br', password: 'Recepcao@2026', role: 'recepcao' })
  });
  assert.equal(usrResp.status, 201);

  const recLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'recepcao@aurastudio.com.br', password: 'Recepcao@2026' })
  });
  const recCookie = recLogin.headers.get('set-cookie').split(';')[0];

  const recAppts = await fetch(`${baseUrl}/api/admin/appointments`, { headers: { Cookie: recCookie } });
  assert.equal(recAppts.status, 200);

  const recUsersForbidden = await fetch(`${baseUrl}/api/admin/users`, { headers: { Cookie: recCookie } });
  assert.equal(recUsersForbidden.status, 403);

  // Backup 1-clique com admin
  const backupResp = await fetch(`${baseUrl}/api/admin/backup`, { headers: { Cookie: authCookie } });
  assert.equal(backupResp.status, 200);
  const buf = await backupResp.arrayBuffer();
  assert.ok(buf.byteLength > 4096);
});

test('Portal do Cliente (consulta e cancelamento) e Portal do Profissional (agenda exclusiva) funcionam', async () => {
  // Portal do Cliente para telefone que já agendou no teste anterior (11987654321)
  const portalResp = await fetch(`${baseUrl}/api/public/client-portal?phone=11987654321`);
  assert.equal(portalResp.status, 200);
  const portalJson = await portalResp.json();
  assert.equal(portalJson.found, true);
  assert.ok(portalJson.appointments.length >= 1);

  const apptToCancel = portalJson.appointments.find((a) => a.status === 'pendente');
  const cancelResp = await fetch(`${baseUrl}/api/public/client-portal/appointments/${apptToCancel.id}/cancel`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '11987654321' })
  });
  assert.equal(cancelResp.status, 200);
  assert.equal((await cancelResp.json()).status, 'cancelado');

  // Portal do Profissional vinculado a um colaborador
  const staffList = await (await fetch(`${baseUrl}/api/admin/staff`, { headers: { Cookie: authCookie } })).json();
  const profUserResp = await fetch(`${baseUrl}/api/admin/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({
      name: 'Rafael Portal',
      email: 'rafael.prof@aurastudio.com.br',
      password: 'Prof@2026',
      role: 'profissional',
      staff_id: staffList[0].id
    })
  });
  assert.equal(profUserResp.status, 201);

  const profLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'rafael.prof@aurastudio.com.br', password: 'Prof@2026' })
  });
  const profCookie = profLogin.headers.get('set-cookie').split(';')[0];

  const profPortalResp = await fetch(`${baseUrl}/api/admin/staff-portal`, { headers: { Cookie: profCookie } });
  assert.equal(profPortalResp.status, 200);
  const profPortalJson = await profPortalResp.json();
  assert.equal(profPortalJson.staff.id, staffList[0].id);
  assert.equal(profPortalJson.staffList.length, 1);
});

test('Clubes VIP, Vale-Presente Digital, Banner Promocional e Anamnese Técnica funcionam', async () => {
  const siteJson = await (await fetch(`${baseUrl}/api/public/site`)).json();
  assert.ok(Array.isArray(siteJson.plans) && siteJson.plans.length >= 2);
  assert.equal(siteJson.settings.promoBanner.enabled, true);

  // Gerar Vale-Presente Digital
  const gcResp = await fetch(`${baseUrl}/api/public/gift-cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient_name: 'Julia', sender_name: 'Marcos', amount: 200 })
  });
  assert.equal(gcResp.status, 201);
  const gcJson = await gcResp.json();
  assert.ok(gcJson.giftCard.code.startsWith('GIFT-'));

  const valGc = await (await fetch(`${baseUrl}/api/public/gift-cards/validate?code=${gcJson.giftCard.code}`)).json();
  assert.equal(valGc.valid, true);

  // Baixar Gift Card no Dashboard
  const redeemResp = await fetch(`${baseUrl}/api/admin/gift-cards/${gcJson.giftCard.id}/redeem`, {
    method: 'PATCH',
    headers: { Cookie: authCookie }
  });
  assert.equal((await redeemResp.json()).status, 'utilizado');

  // Criar ficha de Anamnese Técnica para um cliente
  const clients = await (await fetch(`${baseUrl}/api/admin/clients`, { headers: { Cookie: authCookie } })).json();
  const anaResp = await fetch(`${baseUrl}/api/admin/anamnesis`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: authCookie },
    body: JSON.stringify({
      client_id: clients[0].id,
      staff_name: 'Camila Duarte',
      skin_hair_type: 'Pele mista',
      allergies: 'Nenhuma',
      technical_formula: 'Peeling enzimático + LED Azul 15min'
    })
  });
  assert.equal(anaResp.status, 201);
});

test('Loja Online (Carrinho), Baixa de Estoque, Frete e Fases de Entrega até a Casa do Cliente funcionam', async () => {
  const siteJson = await (await fetch(`${baseUrl}/api/public/site`)).json();
  const prod = siteJson.products.find((p) => p.stock_qty >= 2);
  assert.ok(prod);

  const orderResp = await fetch(`${baseUrl}/api/public/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Fernanda Delivery',
      client_phone: '11933332222',
      delivery_type: 'entrega',
      delivery_address: 'Rua Augusta, 500 - SP',
      payment_method: 'PIX',
      items: [{ product_id: prod.id, qty: 2 }]
    })
  });
  assert.equal(orderResp.status, 201);
  const orderJson = await orderResp.json();
  assert.ok(orderJson.order.order_code.startsWith('PED-'));
  assert.equal(orderJson.order.status, 'recebido');

  // Avançar fases no Dashboard: separando -> saiu_entrega -> entregue
  for (const phase of ['separando', 'saiu_entrega', 'entregue']) {
    const updResp = await fetch(`${baseUrl}/api/admin/orders/${orderJson.order.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: authCookie },
      body: JSON.stringify({ status: phase })
    });
    assert.equal(updResp.status, 200);
    assert.equal((await updResp.json()).order.status, phase);
  }

  // Rastrear pelo código público deve retornar status entregue
  const trackResp = await fetch(`${baseUrl}/api/public/orders/track?code=${orderJson.order.order_code}`);
  assert.equal(trackResp.status, 200);
  const trackJson = await trackResp.json();
  assert.equal(trackJson.order.status, 'entregue');
});

test('Página /bio, Lista de Espera e Avaliação Pública pelo Cliente funcionam', async () => {
  const bioResp = await fetch(`${baseUrl}/bio`);
  assert.equal(bioResp.status, 200);
  assert.match(await bioResp.text(), /Link na Bio|Agendar/);

  const waitResp = await fetch(`${baseUrl}/api/public/waitlist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Paula Espera',
      client_phone: '11922221111',
      desired_date: '2026-12-25',
      service_name: 'Corte & Escova'
    })
  });
  assert.equal(waitResp.status, 201);
  const waitItem = await waitResp.json();

  const notifyResp = await fetch(`${baseUrl}/api/admin/waitlist/${waitItem.id}/notify`, {
    method: 'PATCH',
    headers: { Cookie: authCookie }
  });
  assert.equal(notifyResp.status, 200);
  assert.ok((await notifyResp.json()).waMeLink.startsWith('https://wa.me/5511922221111'));

  const revResp = await fetch(`${baseUrl}/api/public/testimonials`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ author_name: 'Cliente Feliz', rating: 5, content: 'Excelente atendimento!' })
  });
  assert.equal(revResp.status, 201);
});
