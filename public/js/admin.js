/**
 * @fileoverview Controlador Principal do Dashboard Administrativo & CMS (AuraStudio Pro).
 * Gerencia autenticação, upload de imagens, edição dinâmica do site, agenda, CRM,
 * financeiro, agente de automações WhatsApp e geração de relatórios impressos/CSV.
 */

let currentSettings = {};
let lastReportData = null;

/**
 * Executa requisições autenticadas à API tratando erros e expiração de sessão (401).
 * @param {string} url - Caminho do endpoint.
 * @param {RequestInit} [options] - Opções do fetch.
 * @returns {Promise<any>} Corpo JSON retornado pela API.
 */
async function api(url, options = {}) {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(options.headers || {})
    },
    ...options
  });
  if (resp.status === 401) {
    showLogin();
    throw new Error('Sessão expirada. Faça login novamente.');
  }
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || 'Erro na operação.');
  return data;
}

/**
 * Exibe uma notificação flutuante moderna (Toast) no canto inferior direito sem bloquear a tela.
 * @param {string} message - Mensagem a exibir.
 * @param {'success'|'error'|'info'} [type='success'] - Tipo visual da notificação.
 */
function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

/**
 * Formata valores monetários no padrão brasileiro (R$).
 * @param {number} v - Valor numérico.
 * @returns {string} Texto formatado.
 */
function brl(v) {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function showLogin() {
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('adminApp').classList.add('hidden');
}

function showApp(user) {
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');
  document.getElementById('userBadge').textContent = `👤 ${user.name} (${user.role})`;

  const isProf = user.role === 'profissional';
  const profAllowed = new Set(['staff-portal', 'appointments']);
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('hidden', isProf && !profAllowed.has(btn.dataset.tab));
  });
  if (isProf) {
    document.querySelector('.nav-item[data-tab="staff-portal"]')?.click();
  }

  initDashboardData();
}

/**
 * Verifica se o usuário já possui sessão ativa ao abrir `/admin`.
 */
async function checkSession() {
  try {
    const { user } = await api('/api/auth/me');
    showApp(user);
  } catch {
    showLogin();
  }
}

// Login & Logout
document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { user } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: document.getElementById('loginEmail').value,
        password: document.getElementById('loginPassword').value
      })
    });
    showApp(user);
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' });
  showLogin();
});

// Navegação entre abas
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    document.getElementById('pageTitle').textContent = btn.textContent.trim();
    document.getElementById('sidebar').classList.remove('open');
  });
});

document.getElementById('toggleSidebarBtn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.toggle('open');
});

// Upload automático de imagens para qualquer campo com classe `.img-uploader`
document.querySelectorAll('.img-uploader').forEach((input) => {
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('image', file);
    try {
      const { url } = await api('/api/admin/upload', { method: 'POST', body: formData });
      document.getElementById(input.dataset.target).value = url;
      showToast('Imagem enviada com sucesso!');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
});

/**
 * Carrega todos os módulos iniciais do Dashboard após o login.
 */
async function initDashboardData() {
  const today = new Date().toISOString().slice(0, 10);
  document.getElementById('apptDate').value = today;
  document.getElementById('blkDate').value = today;
  document.getElementById('agendaBoardDate').value = today;
  document.getElementById('txDate').value = today;
  document.getElementById('repStart').value = `${today.slice(0, 7)}-01`;
  document.getElementById('repEnd').value = today;

  await Promise.all([
    loadOverview(),
    loadCmsSettings(),
    loadServices(),
    loadProductsAndCoupons(),
    loadStaff(),
    loadAppointments(),
    loadStaffPortal(),
    loadScheduleBlocks(),
    loadMediaAndFaq(),
    loadClients(),
    loadFinance(),
    loadAutomations(),
    loadUsers(),
    loadPlansAndGifts(),
    loadAnamnesis(),
    loadStoreOrders()
  ]);
  await generateReport();
}

document.querySelectorAll('.jump-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelector(`.nav-item[data-tab="${btn.dataset.tab}"]`)?.click();
  });
});

// =========================================================================
// 1. VISÃO GERAL (CENTRAL DE COMANDO DO DONO)
// =========================================================================
async function loadOverview() {
  const data = await api('/api/admin/overview');
  const k = data.kpis;
  document.getElementById('overviewKpis').innerHTML = `
    <div class="kpi-card">
      <span>💰 Caixa & Receita Hoje</span>
      <strong>${brl(k.todayRevenue)}</strong>
      <small class="muted">${k.cashOpen ? '🟢 Caixa Aberto' : '🔴 Caixa Fechado'}</small>
    </div>
    <div class="kpi-card">
      <span>📅 Agendamentos Hoje</span>
      <strong>${k.appointmentsToday}</strong>
      <small class="muted">${k.pendingAppointments} pendente(s) de confirmação</small>
    </div>
    <div class="kpi-card">
      <span>📈 Lucro Líquido (Mês)</span>
      <strong>${brl(k.netProfitMonth)}</strong>
      <small class="muted">Receita: ${brl(k.revenueMonth)}</small>
    </div>
    <div class="kpi-card">
      <span>🛍️ Pedidos Online Ativos</span>
      <strong>${k.pendingOrdersCount}</strong>
      <small class="muted">Comissões em aberto: ${brl(k.pendingCommissionsTotal)}</small>
    </div>
  `;

  document.getElementById('overviewRecentAppts').innerHTML = `
    <table>
      <thead><tr><th>Cliente</th><th>Procedimento</th><th>Data/Hora</th><th>Status</th></tr></thead>
      <tbody>
        ${data.recentAppointments
          .map(
            (a) => `<tr>
              <td><strong>${a.client_name}</strong></td>
              <td>${a.service_name}</td>
              <td>${a.appointment_date.split('-').reverse().join('/')} ${a.appointment_time}</td>
              <td><span class="badge badge-${a.status}">${a.status}</span></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;

  // Monta lista unificada e limpa de Ações Prioritárias para o Dono agir em 1 clique
  const actions = [];

  if (!k.cashOpen) {
    actions.push({
      tag: 'Caixa Diário',
      title: 'O caixa de hoje ainda está fechado',
      sub: 'Abra o caixa informando o fundo de troco inicial.',
      btnHtml: `<button class="btn btn-primary btn-sm jump-from-action" data-tab="finance">🔓 Abrir Caixa</button>`
    });
  }

  for (const ap of data.pendingApptsList || []) {
    actions.push({
      tag: 'Agendamento Pendente',
      title: `${ap.client_name} — ${ap.service_name}`,
      sub: `${ap.appointment_date.split('-').reverse().join('/')} às ${ap.appointment_time} (${brl(ap.price)})`,
      btnHtml: `<button class="btn btn-primary btn-sm quick-confirm-appt" data-id="${ap.id}">✓ Confirmar</button>`
    });
  }

  for (const ord of data.pendingOrders || []) {
    actions.push({
      tag: 'Entrega Loja Online',
      title: `Pedido ${ord.order_code} — ${ord.client_name}`,
      sub: `Status: ${ord.status.toUpperCase()} • Total: ${brl(ord.total)}`,
      btnHtml: `<button class="btn btn-outline btn-sm jump-from-action" data-tab="products">📦 Gerenciar</button>`
    });
  }

  for (const p of data.lowStockProducts || []) {
    actions.push({
      tag: 'Estoque Baixo',
      title: `${p.name} (${p.stock_qty} un. restantes)`,
      sub: `Fornecedor: ${p.supplier_name || 'Não vinculado'}`,
      btnHtml: p.supplier_id
        ? `<button class="btn btn-primary btn-sm quick-po-btn" data-sup="${p.supplier_id}" data-prod="${p.id}">📩 Pedir</button>`
        : `<button class="btn btn-outline btn-sm jump-from-action" data-tab="products">Ver Estoque</button>`
    });
  }

  if (k.pendingCommissionsTotal > 0) {
    actions.push({
      tag: 'Repasse Equipe',
      title: `${brl(k.pendingCommissionsTotal)} em comissões a pagar`,
      sub: 'Valores acumulados de atendimentos concluídos.',
      btnHtml: `<button class="btn btn-outline btn-sm jump-from-action" data-tab="finance">💸 Pagar Equipe</button>`
    });
  }

  for (const c of (data.birthdaysMonth || []).slice(0, 3)) {
    actions.push({
      tag: 'Aniversariante',
      title: `${c.name} faz aniversário este mês!`,
      sub: `Dia ${c.birth_date.slice(8, 10)}/${c.birth_date.slice(5, 7)}`,
      btnHtml: `<button class="btn btn-outline btn-sm send-bday-btn" data-id="${c.id}">🎂 Enviar Cupom</button>`
    });
  }

  for (const c of (data.lapsedClients || []).slice(0, 3)) {
    actions.push({
      tag: 'Cliente Sumido (+30d)',
      title: c.name,
      sub: `Última visita: ${c.last_visit}`,
      btnHtml: `<button class="btn btn-outline btn-sm reactivate-btn" data-id="${c.id}">💬 Reativar</button>`
    });
  }

  for (const w of data.waitlistActive || []) {
    actions.push({
      tag: 'Lista de Espera',
      title: `${w.client_name} aguarda vaga`,
      sub: `Data desejada: ${w.desired_date.split('-').reverse().join('/')} (${w.staff_name})`,
      btnHtml: `<button class="btn btn-primary btn-sm notify-wait-btn" data-id="${w.id}">🔔 Chamar Vaga</button>`
    });
  }

  document.getElementById('actionCountBadge').textContent = String(actions.length);
  const center = document.getElementById('ownerActionCenter');
  if (actions.length === 0) {
    center.innerHTML = '<div class="action-item"><div><strong>✅ Tudo em dia!</strong><small>Nenhuma pendência urgente no salão neste momento.</small></div></div>';
  } else {
    center.innerHTML = actions
      .map(
        (act) => `<div class="action-item">
          <div class="action-item-left">
            <span class="action-tag">${act.tag}</span>
            <strong>${act.title}</strong>
            <small>${act.sub}</small>
          </div>
          <div>${act.btnHtml}</div>
        </div>`
      )
      .join('');
  }

  center.querySelectorAll('.jump-from-action').forEach((b) => {
    b.addEventListener('click', () => document.querySelector(`.nav-item[data-tab="${b.dataset.tab}"]`)?.click());
  });
  center.querySelectorAll('.quick-confirm-appt').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/appointments/${b.dataset.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'confirmado' })
      });
      showToast('Agendamento confirmado!');
      loadOverview();
      loadAppointments();
    });
  });
  center.querySelectorAll('.quick-po-btn').forEach((b) => {
    b.addEventListener('click', () => openPurchaseOrder(b.dataset.sup, b.dataset.prod));
  });
  center.querySelectorAll('.send-bday-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await api('/api/admin/automations/birthday', { method: 'POST', body: JSON.stringify({ client_id: b.dataset.id }) });
      if (res.waMeLink) window.open(res.waMeLink, '_blank');
    });
  });
  center.querySelectorAll('.reactivate-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await api('/api/admin/automations/reactivate', { method: 'POST', body: JSON.stringify({ client_id: b.dataset.id }) });
      if (res.waMeLink) window.open(res.waMeLink, '_blank');
    });
  });
  center.querySelectorAll('.notify-wait-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const res = await api(`/api/admin/waitlist/${b.dataset.id}/notify`, { method: 'PATCH' });
      if (res.waMeLink) window.open(res.waMeLink, '_blank');
      showToast('Cliente da lista de espera chamado!');
      loadOverview();
    });
  });
}

// =========================================================================
// 2. CMS & SEGMENTOS
// =========================================================================
async function loadCmsSettings() {
  currentSettings = await api('/api/admin/settings');
  const s = currentSettings;
  document.getElementById('sidebarBrand').textContent = s.brand?.name || 'AuraStudio Pro';

  document.getElementById('cmsBrandName').value = s.brand?.name || '';
  document.getElementById('cmsBrandSlogan').value = s.brand?.slogan || '';
  document.getElementById('cmsLogoUrl').value = s.brand?.logoUrl || '';
  document.getElementById('cmsColorPrimary').value = s.theme?.primary || '#C89B3C';
  document.getElementById('cmsColorBg').value = s.theme?.background || '#0F0F12';
  document.getElementById('cmsColorSurface').value = s.theme?.surface || '#1A1A20';
  document.getElementById('cmsColorText').value = s.theme?.text || '#F4F4F5';

  document.getElementById('cmsHeroBadge').value = s.hero?.badge || '';
  document.getElementById('cmsHeroTitle').value = s.hero?.title || '';
  document.getElementById('cmsHeroSubtitle').value = s.hero?.subtitle || '';
  document.getElementById('cmsHeroBg').value = s.hero?.backgroundImage || '';
  document.getElementById('cmsHeroCta').value = s.hero?.ctaText || '';
  document.getElementById('cmsAboutTitle').value = s.about?.title || '';
  document.getElementById('cmsAboutImg').value = s.about?.imageUrl || '';
  document.getElementById('cmsAboutDesc').value = s.about?.description || '';

  document.getElementById('cmsPhone').value = s.contact?.phone || '';
  document.getElementById('cmsWhatsapp').value = s.contact?.whatsapp || '';
  document.getElementById('cmsEmail').value = s.contact?.email || '';
  document.getElementById('cmsAddress').value = s.contact?.address || '';
  document.getElementById('cmsHours').value = s.contact?.openingHours || '';
  document.getElementById('cmsInstagram').value = s.contact?.instagram || '';
  document.getElementById('cmsSeoTitle').value = s.seo?.metaTitle || '';
  document.getElementById('cmsSeoKeywords').value = s.seo?.keywords || '';
  document.getElementById('cmsSeoDesc').value = s.seo?.metaDescription || '';
  document.getElementById('cmsPromoEnabled').checked = Boolean(s.promoBanner?.enabled);
  document.getElementById('cmsPromoText').value = s.promoBanner?.text || '';

  // WhatsApp config
  document.getElementById('waProvider').value = s.whatsapp?.provider || 'wa_me';
  document.getElementById('waApiUrl').value = s.whatsapp?.apiUrl || '';
  document.getElementById('waApiToken').value = s.whatsapp?.apiToken || '';
  document.getElementById('waInstance').value = s.whatsapp?.instanceName || '';
  document.getElementById('waGreeting').value = s.whatsapp?.autoGreeting || '';
}

document.querySelectorAll('.apply-segment').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await api('/api/admin/settings/apply-segment', {
      method: 'POST',
      body: JSON.stringify({ segment: btn.dataset.seg })
    });
    await loadCmsSettings();
    showToast(`Segmento "${btn.textContent.trim()}" aplicado em tempo real no site!`);
  });
});

document.getElementById('cmsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    brand: {
      ...(currentSettings.brand || {}),
      name: document.getElementById('cmsBrandName').value,
      slogan: document.getElementById('cmsBrandSlogan').value,
      logoUrl: document.getElementById('cmsLogoUrl').value
    },
    theme: {
      ...(currentSettings.theme || {}),
      primary: document.getElementById('cmsColorPrimary').value,
      background: document.getElementById('cmsColorBg').value,
      surface: document.getElementById('cmsColorSurface').value,
      text: document.getElementById('cmsColorText').value
    },
    hero: {
      ...(currentSettings.hero || {}),
      badge: document.getElementById('cmsHeroBadge').value,
      title: document.getElementById('cmsHeroTitle').value,
      subtitle: document.getElementById('cmsHeroSubtitle').value,
      backgroundImage: document.getElementById('cmsHeroBg').value,
      ctaText: document.getElementById('cmsHeroCta').value
    },
    about: {
      ...(currentSettings.about || {}),
      title: document.getElementById('cmsAboutTitle').value,
      imageUrl: document.getElementById('cmsAboutImg').value,
      description: document.getElementById('cmsAboutDesc').value
    },
    contact: {
      ...(currentSettings.contact || {}),
      phone: document.getElementById('cmsPhone').value,
      whatsapp: document.getElementById('cmsWhatsapp').value,
      email: document.getElementById('cmsEmail').value,
      address: document.getElementById('cmsAddress').value,
      openingHours: document.getElementById('cmsHours').value,
      instagram: document.getElementById('cmsInstagram').value
    },
    seo: {
      ...(currentSettings.seo || {}),
      metaTitle: document.getElementById('cmsSeoTitle').value,
      keywords: document.getElementById('cmsSeoKeywords').value,
      metaDescription: document.getElementById('cmsSeoDesc').value
    },
    promoBanner: {
      enabled: document.getElementById('cmsPromoEnabled').checked,
      text: document.getElementById('cmsPromoText').value
    }
  };
  await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
  await loadCmsSettings();
  showToast('Alterações publicadas ao vivo no site!');
});

// =========================================================================
// 3. SERVIÇOS & EQUIPE
// =========================================================================
async function loadServices() {
  const list = await api('/api/admin/services');
  document.getElementById('apptServiceId').innerHTML = list
    .map((s) => `<option value="${s.id}" data-price="${s.price}" data-duration="${s.duration_minutes}">${s.name} — ${brl(s.price)} (${s.duration_minutes} min)</option>`)
    .join('');

  const updateAdminTotal = () => {
    const selected = [...document.getElementById('apptServiceId').selectedOptions];
    const total = selected.reduce((acc, o) => acc + Number(o.dataset.price || 0), 0);
    const dur = selected.reduce((acc, o) => acc + Number(o.dataset.duration || 45), 0);
    document.getElementById('adminApptTotalBadge').textContent = `Total: ${brl(total)} • ${dur} min`;
  };
  document.getElementById('apptServiceId').onchange = updateAdminTotal;

  document.getElementById('servicesTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Nome</th><th>Categoria</th><th>Preço</th><th>Duração</th><th>Comissão</th><th>Ação</th></tr></thead>
      <tbody>
        ${list
          .map(
            (s) => `<tr>
              <td><strong>${s.name}</strong></td>
              <td>${s.category}</td>
              <td>${brl(s.price)}</td>
              <td>${s.duration_minutes} min</td>
              <td>${s.commission_rate}%</td>
              <td><button class="btn btn-outline btn-sm del-srv" data-id="${s.id}">Excluir</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-srv').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/services/${b.dataset.id}`, { method: 'DELETE' });
      loadServices();
    });
  });
}

document.getElementById('serviceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/services', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('srvName').value,
      category: document.getElementById('srvCategory').value,
      price: document.getElementById('srvPrice').value,
      duration_minutes: document.getElementById('srvDuration').value,
      commission_rate: document.getElementById('srvCommission').value,
      image_url: document.getElementById('srvImage').value,
      description: document.getElementById('srvDesc').value
    })
  });
  e.target.reset();
  loadServices();
});

async function loadStaff() {
  const list = await api('/api/admin/staff');
  document.getElementById('apptStaffId').innerHTML =
    '<option value="">Qualquer profissional</option>' +
    list.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');

  document.getElementById('blkStaffId').innerHTML =
    '<option value="">Todo o Salão (Feriado/Fechado)</option>' +
    list.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');

  document.getElementById('usrStaffId').innerHTML =
    '<option value="">Vincular ao Profissional (se perfil Profissional)...</option>' +
    list.map((m) => `<option value="${m.id}">${m.name} (${m.role})</option>`).join('');

  document.getElementById('staffTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Profissional</th><th>Cargo / Especialidade</th><th>WhatsApp</th><th>Comissão</th><th>Ação</th></tr></thead>
      <tbody>
        ${list
          .map(
            (m) => `<tr>
              <td><strong>${m.name}</strong></td>
              <td>${m.role}</td>
              <td>${m.phone}</td>
              <td>${m.commission_rate}%</td>
              <td><button class="btn btn-outline btn-sm del-stf" data-id="${m.id}">Excluir</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-stf').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/staff/${b.dataset.id}`, { method: 'DELETE' });
      loadStaff();
    });
  });
}

document.getElementById('staffForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/staff', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('stfName').value,
      role: document.getElementById('stfRole').value,
      phone: document.getElementById('stfPhone').value,
      commission_rate: document.getElementById('stfCommission').value,
      photo_url: document.getElementById('stfPhoto').value,
      bio: document.getElementById('stfBio').value
    })
  });
  e.target.reset();
  loadStaff();
});

// =========================================================================
// 4. AGENDAMENTOS
// =========================================================================
async function loadAppointments() {
  const status = document.getElementById('filterApptStatus').value;
  const [list, staffList] = await Promise.all([
    api(`/api/admin/appointments${status ? `?status=${status}` : ''}`),
    api('/api/admin/staff')
  ]);

  renderAgendaVisualBoard(list, staffList);

  document.getElementById('appointmentsTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Cliente</th><th>Procedimentos</th><th>Profissional</th><th>Data/Horário</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead>
      <tbody>
        ${list
          .map(
            (a) => `<tr>
              <td><strong>${a.client_name}</strong><br/><small>${a.client_phone}</small></td>
              <td>${a.service_name}<br/><small class="muted">⏱ ${a.duration_minutes || 45} min</small></td>
              <td>${a.staff_name}</td>
              <td>${a.appointment_date.split('-').reverse().join('/')} ${a.appointment_time}${a.end_time ? ` - ${a.end_time}` : ''}</td>
              <td><strong>${brl(a.price)}</strong></td>
              <td>
                <select class="appt-status-sel" data-id="${a.id}">
                  <option value="pendente" ${a.status === 'pendente' ? 'selected' : ''}>Pendente</option>
                  <option value="confirmado" ${a.status === 'confirmado' ? 'selected' : ''}>Confirmado</option>
                  <option value="concluido" ${a.status === 'concluido' ? 'selected' : ''}>Concluído</option>
                  <option value="cancelado" ${a.status === 'cancelado' ? 'selected' : ''}>Cancelado</option>
                </select>
              </td>
              <td>
                ${a.status !== 'concluido' ? `<button class="btn btn-primary btn-sm open-checkout-btn" data-id="${a.id}" data-name="${a.client_name}" data-price="${a.price}" data-srv="${a.service_name}">💳 Comanda</button>` : ''}
                <button class="btn btn-outline btn-sm send-rem-btn" data-id="${a.id}" title="Enviar Lembrete WhatsApp">💬 Lembrete</button>
                <button class="btn btn-outline btn-sm del-appt-btn" data-id="${a.id}">✕</button>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;

  document.querySelectorAll('.appt-status-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await api(`/api/admin/appointments/${sel.dataset.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: sel.value })
      });
      loadOverview();
      loadFinance();
      loadAutomations();
    });
  });

  document.querySelectorAll('.send-rem-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/admin/automations/trigger', {
        method: 'POST',
        body: JSON.stringify({ flow_key: 'lembrete_24h', appointment_id: btn.dataset.id })
      });
      if (res.waMeLink) window.open(res.waMeLink, '_blank');
      loadAutomations();
    });
  });

  document.querySelectorAll('.open-checkout-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('chkApptId').value = btn.dataset.id;
      document.getElementById('checkoutApptSummary').textContent = `${btn.dataset.name} — ${btn.dataset.srv} (${brl(btn.dataset.price)})`;
      document.getElementById('chkDiscount').value = '0';
      document.getElementById('receiptBox').classList.add('hidden');
      document.getElementById('checkoutForm').classList.remove('hidden');
      document.getElementById('checkoutModal').classList.remove('hidden');
    });
  });

  document.querySelectorAll('.del-appt-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/appointments/${btn.dataset.id}`, { method: 'DELETE' });
      loadAppointments();
      loadOverview();
    });
  });
}

/**
 * Renderiza a Grade Visual Diária da Agenda dividida por profissional,
 * exibindo horários ocupados com valores e permitindo clicar em horários livres para agendar.
 * @param {Array<object>} allAppointments - Todos os agendamentos carregados.
 * @param {Array<object>} staffList - Lista de profissionais ativos.
 */
function renderAgendaVisualBoard(allAppointments, staffList) {
  const boardDate = document.getElementById('agendaBoardDate').value || new Date().toISOString().slice(0, 10);
  const dayAppts = allAppointments.filter((a) => a.appointment_date === boardDate && a.status !== 'cancelado');
  const times = ['09:00', '10:00', '11:00', '13:30', '14:30', '15:30', '16:30', '18:00', '19:30'];

  document.getElementById('agendaVisualBoard').innerHTML = staffList
    .map((st) => {
      const stAppts = dayAppts.filter((a) => Number(a.staff_id) === Number(st.id));
      const slotsHtml = times
        .map((t) => {
          const booked = stAppts.find((a) => a.appointment_time === t);
          if (booked) {
            return `<div class="agenda-slot-booked">
              <strong>${booked.appointment_time}${booked.end_time ? `–${booked.end_time}` : ''} • ${booked.client_name}</strong>
              <span>${booked.service_name}</span>
              <div class="slot-meta"><span>${brl(booked.price)}</span><span class="badge badge-${booked.status}">${booked.status}</span></div>
            </div>`;
          }
          return `<button type="button" class="agenda-slot-empty quick-slot-btn" data-staff="${st.id}" data-time="${t}">
            <span>${t} — Livre</span><span>+ Agendar</span>
          </button>`;
        })
        .join('');

      return `<div class="agenda-col">
        <div class="agenda-col-header"><strong>${st.name}</strong><small>${st.role}</small></div>
        <div class="agenda-slots">${slotsHtml}</div>
      </div>`;
    })
    .join('');

  document.querySelectorAll('.quick-slot-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('apptStaffId').value = btn.dataset.staff;
      document.getElementById('apptDate').value = boardDate;
      document.getElementById('apptTime').value = btn.dataset.time;
      document.getElementById('apptClientName').focus();
      showToast(`Horário ${btn.dataset.time} selecionado! Preencha o cliente e os procedimentos.`);
    });
  });
}

document.getElementById('agendaBoardDate').addEventListener('change', loadAppointments);
document.getElementById('filterApptStatus').addEventListener('change', loadAppointments);
document.getElementById('adminApptForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const service_ids = [...document.getElementById('apptServiceId').selectedOptions].map((o) => Number(o.value));
  const res = await api('/api/admin/appointments', {
    method: 'POST',
    body: JSON.stringify({
      client_name: document.getElementById('apptClientName').value,
      client_phone: document.getElementById('apptClientPhone').value,
      service_ids,
      staff_id: document.getElementById('apptStaffId').value || null,
      appointment_date: document.getElementById('apptDate').value,
      appointment_time: document.getElementById('apptTime').value
    })
  });
  e.target.reset();
  loadAppointments();
  loadOverview();
  if (res.automation?.waMeLink) window.open(res.automation.waMeLink, '_blank');
});

// =========================================================================
// 5. GALERIA, DEPOIMENTOS, FAQ, CLIENTES & FINANCEIRO
// =========================================================================
async function loadMediaAndFaq() {
  const gallery = await api('/api/admin/gallery');
  document.getElementById('galleryListWrap').innerHTML = gallery
    .map(
      (g) => `<div class="mini-item">
        <span>${g.title} (${g.category})</span>
        <button class="btn btn-outline btn-sm del-gal" data-id="${g.id}">Excluir</button>
      </div>`
    )
    .join('');
  document.querySelectorAll('.del-gal').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/gallery/${b.dataset.id}`, { method: 'DELETE' });
      loadMediaAndFaq();
    });
  });
}

document.getElementById('galleryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/gallery', {
    method: 'POST',
    body: JSON.stringify({
      title: document.getElementById('galTitle').value,
      category: document.getElementById('galCategory').value,
      image_url: document.getElementById('galUrl').value,
      before_url: document.getElementById('galBeforeUrl').value
    })
  });
  e.target.reset();
  loadMediaAndFaq();
});

document.getElementById('testimonialForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/testimonials', {
    method: 'POST',
    body: JSON.stringify({
      author_name: document.getElementById('tstAuthor').value,
      service_label: document.getElementById('tstService').value,
      content: document.getElementById('tstContent').value
    })
  });
  e.target.reset();
  showToast('Depoimento publicado ao vivo no site!');
});

document.getElementById('faqForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/faqs', {
    method: 'POST',
    body: JSON.stringify({
      question: document.getElementById('faqQuestion').value,
      answer: document.getElementById('faqAnswer').value
    })
  });
  e.target.reset();
  showToast('Pergunta adicionada ao FAQ do site!');
});

async function loadClients() {
  const list = await api('/api/admin/clients');
  document.getElementById('anaClientId').innerHTML = list
    .map((c) => `<option value="${c.id}">${c.name} (${c.phone})</option>`)
    .join('');
  document.getElementById('clientsTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Cliente</th><th>WhatsApp</th><th>Pontos</th><th>Preferências</th><th>Ação</th></tr></thead>
      <tbody>
        ${list
          .map(
            (c) => `<tr>
              <td><strong>${c.name}</strong><br/><small>${c.email || ''}</small></td>
              <td>${c.phone}</td>
              <td>⭐ ${c.loyalty_points}</td>
              <td>${c.preferences || '-'}</td>
              <td><button class="btn btn-outline btn-sm del-cli" data-id="${c.id}">Excluir</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-cli').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/clients/${b.dataset.id}`, { method: 'DELETE' });
      loadClients();
    });
  });
}

document.getElementById('clientForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/clients', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('cliName').value,
      phone: document.getElementById('cliPhone').value,
      email: document.getElementById('cliEmail').value,
      birth_date: document.getElementById('cliBirth').value,
      preferences: document.getElementById('cliPrefs').value
    })
  });
  e.target.reset();
  loadClients();
});

async function loadFinance() {
  const [list, cashData, payouts] = await Promise.all([
    api('/api/admin/transactions'),
    api('/api/admin/cash-register'),
    api('/api/admin/payouts')
  ]);

  // 1. Renderiza Caixa Diário
  const b = cashData.todayBreakdown;
  const reg = cashData.activeRegister;
  const badge = document.getElementById('cashStatusBadge');
  badge.className = `badge ${reg ? 'badge-concluido' : 'badge-cancelado'}`;
  badge.textContent = reg ? 'Caixa Aberto' : 'Caixa Fechado';

  document.getElementById('cashBreakdownBox').innerHTML = `
    <div class="kpi-card"><span>Dinheiro Esperado</span><strong>${brl(b.expectedCash)}</strong></div>
    <div class="kpi-card"><span>PIX (Hoje)</span><strong>${brl(b.pixTotal)}</strong></div>
    <div class="kpi-card"><span>Cartões (Hoje)</span><strong>${brl(b.cardTotal)}</strong></div>
  `;

  const actionsArea = document.getElementById('cashActionsArea');
  if (!reg) {
    actionsArea.innerHTML = `
      <form id="openCashForm" class="upload-row">
        <input type="number" step="0.01" id="openCashBalance" placeholder="Fundo de Troco Inicial (R$)" value="100" required />
        <button type="submit" class="btn btn-primary">🔓 Abrir Caixa</button>
      </form>
    `;
    document.getElementById('openCashForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/cash-register/open', {
        method: 'POST',
        body: JSON.stringify({ opening_balance: document.getElementById('openCashBalance').value })
      });
      showToast('Caixa aberto com sucesso!');
      loadFinance();
    });
  } else {
    actionsArea.innerHTML = `
      <p class="muted" style="margin-bottom:8px;">Aberto por <strong>${reg.opened_by}</strong> com troco inicial de <strong>${brl(reg.opening_balance)}</strong>.</p>
      <div class="upload-row" style="margin-bottom:10px;">
        <input type="number" step="0.01" id="movAmount" placeholder="Valor (R$)" />
        <button type="button" class="btn btn-outline btn-sm" id="btnSuprimento">+ Suprimento</button>
        <button type="button" class="btn btn-outline btn-sm" id="btnSangria">- Sangria</button>
      </div>
      <form id="closeCashForm" class="upload-row">
        <input type="number" step="0.01" id="closeCashBalance" placeholder="Valor Conferido na Gaveta (R$)" value="${b.expectedCash}" required />
        <button type="submit" class="btn btn-primary">🔒 Fechar Caixa</button>
      </form>
    `;
    const sendMov = async (kind) => {
      const amount = document.getElementById('movAmount').value;
      if (!amount || Number(amount) <= 0) return showToast('Informe um valor válido.', 'error');
      await api('/api/admin/cash-register/movement', { method: 'POST', body: JSON.stringify({ kind, amount }) });
      showToast(`${kind === 'sangria' ? 'Sangria' : 'Suprimento'} registrado!`);
      loadFinance();
    };
    document.getElementById('btnSuprimento').addEventListener('click', () => sendMov('suprimento'));
    document.getElementById('btnSangria').addEventListener('click', () => sendMov('sangria'));
    document.getElementById('closeCashForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      await api('/api/admin/cash-register/close', {
        method: 'POST',
        body: JSON.stringify({
          closing_balance: document.getElementById('closeCashBalance').value,
          expected_cash: b.expectedCash
        })
      });
      showToast('Caixa fechado e conferido!');
      loadFinance();
    });
  }

  // 2. Renderiza Pagamentos aos Profissionais (Repasses)
  document.getElementById('payoutsTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Profissional</th><th>A Pagar</th><th>Já Pago</th><th>Ação</th></tr></thead>
      <tbody>
        ${payouts
          .map(
            (p) => `<tr>
              <td><strong>${p.staff_name}</strong><br/><small>${p.staff_role}</small></td>
              <td><strong style="color:${p.pending_total > 0 ? '#dc2626' : '#16a34a'}">${brl(p.pending_total)}</strong> <small>(${p.pending_count})</small></td>
              <td>${brl(p.paid_total)}</td>
              <td>
                ${p.pending_total > 0 ? `<button class="btn btn-primary btn-sm pay-staff-btn" data-id="${p.staff_id}">💸 Pagar</button>` : '<span class="badge badge-concluido">Quitado</span>'}
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;

  document.querySelectorAll('.pay-staff-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const res = await api('/api/admin/payouts/pay', {
        method: 'POST',
        body: JSON.stringify({ staff_id: btn.dataset.id, payment_method: 'PIX' })
      });
      if (res.receipt) {
        const r = res.receipt;
        const box = document.getElementById('payoutReceiptBox');
        box.classList.remove('hidden');
        box.innerHTML = `
          <strong>🧾 Comprovante de Repasse — ${r.staffName}</strong>
          <p>${r.itemsCount} comissão(ões) quitada(s) via ${r.paymentMethod} • Total: <strong>${brl(r.totalPaid)}</strong></p>
          <button type="button" class="btn btn-outline btn-sm" onclick="window.print()">🖨️ Imprimir Comprovante</button>
        `;
      }
      showToast('Pagamento ao profissional registrado!');
      loadFinance();
    });
  });

  // 3. Tabela Geral de Movimentações
  document.getElementById('financeTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descrição</th><th>Pagamento</th><th>Valor</th><th>Ação</th></tr></thead>
      <tbody>
        ${list
          .map(
            (t) => `<tr>
              <td>${t.reference_date.split('-').reverse().join('/')}</td>
              <td><strong>${t.type.toUpperCase()}</strong>${t.type === 'comissao' ? ` <span class="badge badge-${t.payout_status === 'pago' ? 'concluido' : 'pendente'}">${t.payout_status}</span>` : ''}</td>
              <td>${t.category}</td>
              <td>${t.description}</td>
              <td>${t.payment_method}</td>
              <td>${brl(t.amount)}</td>
              <td><button class="btn btn-outline btn-sm del-tx" data-id="${t.id}">✕</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-tx').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/transactions/${b.dataset.id}`, { method: 'DELETE' });
      loadFinance();
      loadOverview();
    });
  });
}

document.getElementById('txForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/transactions', {
    method: 'POST',
    body: JSON.stringify({
      type: document.getElementById('txType').value,
      category: document.getElementById('txCategory').value,
      description: document.getElementById('txDesc').value,
      amount: document.getElementById('txAmount').value,
      payment_method: document.getElementById('txMethod').value,
      reference_date: document.getElementById('txDate').value
    })
  });
  e.target.reset();
  loadFinance();
  loadOverview();
});

// =========================================================================
// 5B. FORNECEDORES, PRODUTOS, ENTRADA DE ESTOQUE, PEDIDOS & CUPONS
// =========================================================================

/**
 * Gera um Pedido de Compra no servidor e abre o modal com opções prontas de envio via WhatsApp ou E-mail.
 * @param {string|number} supplierId - ID do fornecedor.
 * @param {string|number|null} [productId=null] - ID do produto específico (ou todos em baixa se nulo).
 */
async function openPurchaseOrder(supplierId, productId = null) {
  try {
    const res = await api('/api/admin/purchase-orders/send', {
      method: 'POST',
      body: JSON.stringify({ supplier_id: Number(supplierId), product_id: productId ? Number(productId) : null })
    });
    document.getElementById('poSupplierInfo').textContent =
      `Pedido #${res.purchaseOrderId} • ${res.supplier.name} (${res.supplier.email || 'Sem e-mail'} | ${res.supplier.phone || 'Sem WhatsApp'})`;
    document.getElementById('poMessagePreview').textContent = res.messageText;

    const waBtn = document.getElementById('poWaBtn');
    waBtn.href = res.waMeLink || '#';
    waBtn.classList.toggle('hidden', !res.waMeLink);

    const mailBtn = document.getElementById('poMailBtn');
    mailBtn.href = res.mailtoLink || '#';
    mailBtn.classList.toggle('hidden', !res.mailtoLink);

    document.getElementById('poModal').classList.remove('hidden');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

document.getElementById('closePoModal').addEventListener('click', () => {
  document.getElementById('poModal').classList.add('hidden');
});

async function loadProductsAndCoupons() {
  const [products, coupons, suppliers, entries] = await Promise.all([
    api('/api/admin/products'),
    api('/api/admin/coupons'),
    api('/api/admin/suppliers'),
    api('/api/admin/stock-entries')
  ]);

  document.getElementById('prdSupplierId').innerHTML =
    '<option value="">Selecione o Fornecedor (opcional)...</option>' +
    suppliers.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');

  document.getElementById('entryProductId').innerHTML = products
    .map((p) => `<option value="${p.id}">${p.name} (Atual: ${p.stock_qty} un.)</option>`)
    .join('');

  document.getElementById('sellProductId').innerHTML = products
    .map((p) => `<option value="${p.id}">${p.name} — ${brl(p.price)} (${p.stock_qty} un. disp.)</option>`)
    .join('');

  const categories = [...new Set(products.map((p) => p.category))];
  document.getElementById('bulkCategory').innerHTML =
    `<option value="ALL">Todos os Produtos (${products.length})</option>` +
    categories.map((cat) => `<option value="${cat}">${cat} (${products.filter((p) => p.category === cat).length})</option>`).join('');

  document.getElementById('suppliersTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Fornecedor</th><th>Contato</th><th>Ação</th></tr></thead>
      <tbody>
        ${suppliers
          .map(
            (s) => `<tr>
              <td><strong>${s.name}</strong><br/><small>${s.category}</small></td>
              <td><small>${s.contact_name || ''}<br/>${s.phone || ''} • ${s.email || ''}</small></td>
              <td>
                <button class="btn btn-outline btn-sm sup-po-btn" data-id="${s.id}" title="Pedir todos os itens com estoque baixo deste fornecedor">📩 Pedir Baixos</button>
                <button class="btn btn-outline btn-sm del-sup" data-id="${s.id}">✕</button>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.sup-po-btn').forEach((b) => {
    b.addEventListener('click', () => openPurchaseOrder(b.dataset.id));
  });
  document.querySelectorAll('.del-sup').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/suppliers/${b.dataset.id}`, { method: 'DELETE' });
      loadProductsAndCoupons();
    });
  });

  document.getElementById('chkProductId').innerHTML =
    '<option value="">Nenhum produto adicional</option>' +
    products.map((p) => `<option value="${p.id}">${p.name} — ${brl(p.price)} (${p.stock_qty} un.)</option>`).join('');

  document.getElementById('productsTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Produto</th><th>Fornecedor</th><th>Preço Venda (Editar 1 a 1)</th><th>Custo / Margem</th><th>Estoque</th><th>Ações</th></tr></thead>
      <tbody>
        ${products
          .map((p) => {
            const margin = p.cost_price > 0 ? Math.round(((p.price - p.cost_price) / p.cost_price) * 100) : 0;
            return `<tr>
              <td><strong>${p.name}</strong><br/><small>${p.category}</small></td>
              <td>${p.supplier_name || '-'}</td>
              <td>
                <div class="upload-row">
                  <input type="number" step="0.01" class="inline-price-inp" data-id="${p.id}" value="${Number(p.price).toFixed(2)}" style="max-width:95px;padding:5px 8px;" />
                  <button type="button" class="btn btn-outline btn-sm save-price-btn" data-id="${p.id}" title="Salvar novo preço">💾</button>
                </div>
              </td>
              <td>${brl(p.cost_price)}<br/><small class="muted">Margem: ${margin}%</small></td>
              <td><span class="badge ${p.stock_qty <= p.min_stock ? 'badge-cancelado' : 'badge-concluido'}">${p.stock_qty} un. (mín. ${p.min_stock})</span></td>
              <td>
                ${p.supplier_id ? `<button class="btn btn-primary btn-sm prod-po-btn" data-sup="${p.supplier_id}" data-prod="${p.id}">📩 Pedir</button>` : ''}
                <button class="btn btn-outline btn-sm del-prd" data-id="${p.id}">✕</button>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.save-price-btn').forEach((b) => {
    b.addEventListener('click', async () => {
      const inp = document.querySelector(`.inline-price-inp[data-id="${b.dataset.id}"]`);
      const res = await api(`/api/admin/products/${b.dataset.id}/price`, {
        method: 'PATCH',
        body: JSON.stringify({ price: inp.value })
      });
      if (res.belowCostWarning) {
        showToast('Atenção: preço salvo está abaixo do preço de custo!', 'error');
      } else {
        showToast('Preço de venda atualizado!');
      }
      loadProductsAndCoupons();
    });
  });
  document.querySelectorAll('.prod-po-btn').forEach((b) => {
    b.addEventListener('click', () => openPurchaseOrder(b.dataset.sup, b.dataset.prod));
  });
  document.querySelectorAll('.del-prd').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/products/${b.dataset.id}`, { method: 'DELETE' });
      loadProductsAndCoupons();
      loadOverview();
    });
  });

  document.getElementById('stockEntriesWrap').innerHTML = `
    <table>
      <thead><tr><th>Data</th><th>Produto</th><th>Qtd.</th><th>Custo Total</th></tr></thead>
      <tbody>
        ${entries
          .slice(0, 8)
          .map(
            (e) => `<tr>
              <td><small>${e.created_at}</small></td>
              <td>${e.product_name}</td>
              <td>+${e.qty_added}</td>
              <td>${brl(e.total_cost)}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;

  document.getElementById('couponsTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Código</th><th>Desconto</th><th>Descrição</th><th>Ação</th></tr></thead>
      <tbody>
        ${coupons
          .map(
            (c) => `<tr>
              <td><strong>${c.code}</strong></td>
              <td>${c.discount_percent}%</td>
              <td>${c.description}</td>
              <td><button class="btn btn-outline btn-sm del-cpn" data-id="${c.id}">✕</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-cpn').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/coupons/${b.dataset.id}`, { method: 'DELETE' });
      loadProductsAndCoupons();
    });
  });
}

document.getElementById('supplierForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/suppliers', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('supName').value,
      contact_name: document.getElementById('supContact').value,
      phone: document.getElementById('supPhone').value,
      email: document.getElementById('supEmail').value,
      category: document.getElementById('supCategory').value
    })
  });
  e.target.reset();
  showToast('Fornecedor cadastrado!');
  loadProductsAndCoupons();
});

document.getElementById('productForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/products', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('prdName').value,
      category: document.getElementById('prdCategory').value,
      price: document.getElementById('prdPrice').value,
      cost_price: document.getElementById('prdCost').value,
      stock_qty: document.getElementById('prdStock').value,
      min_stock: document.getElementById('prdMinStock').value,
      supplier_id: document.getElementById('prdSupplierId').value || null,
      image_url: document.getElementById('prdImageUrl').value
    })
  });
  e.target.reset();
  showToast('Produto cadastrado!');
  loadProductsAndCoupons();
  loadOverview();
});

document.getElementById('stockEntryForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const prodId = document.getElementById('entryProductId').value;
  await api(`/api/admin/products/${prodId}/stock-entry`, {
    method: 'POST',
    body: JSON.stringify({
      qty_added: document.getElementById('entryQty').value,
      unit_cost: document.getElementById('entryCost').value || 0,
      invoice_note: document.getElementById('entryNote').value
    })
  });
  e.target.reset();
  showToast('Entrada de estoque registrada e despesa lançada!');
  loadProductsAndCoupons();
  loadFinance();
  loadOverview();
});

document.getElementById('sellProductForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const prodId = document.getElementById('sellProductId').value;
  try {
    const res = await api(`/api/admin/products/${prodId}/sell`, {
      method: 'POST',
      body: JSON.stringify({
        qty: document.getElementById('sellQty').value,
        payment_method: document.getElementById('sellPaymentMethod').value,
        client_name: document.getElementById('sellClientName').value
      })
    });
    showToast(`Venda registrada: ${res.sale.quantity}x ${res.sale.productName} (${brl(res.sale.total)})`);
    loadProductsAndCoupons();
    loadFinance();
    loadOverview();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('bulkPriceForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await api('/api/admin/products/bulk-price', {
    method: 'POST',
    body: JSON.stringify({
      category: document.getElementById('bulkCategory').value,
      mode: document.getElementById('bulkMode').value,
      amount: document.getElementById('bulkAmount').value
    })
  });
  showToast(`Reajuste aplicado em ${res.updatedCount} produto(s)!`);
  document.getElementById('bulkAmount').value = '';
  loadProductsAndCoupons();
});

document.getElementById('couponForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/coupons', {
    method: 'POST',
    body: JSON.stringify({
      code: document.getElementById('cpnCode').value,
      discount_percent: document.getElementById('cpnDiscount').value,
      description: document.getElementById('cpnDesc').value
    })
  });
  e.target.reset();
  showToast('Cupom promocional criado!');
  loadProductsAndCoupons();
});

document.getElementById('closeCheckoutModal').addEventListener('click', () => {
  document.getElementById('checkoutModal').classList.add('hidden');
});

document.getElementById('checkoutForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('chkApptId').value;
  const res = await api(`/api/admin/appointments/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'concluido',
      payment_method: document.getElementById('chkPaymentMethod').value,
      product_id: document.getElementById('chkProductId').value || null,
      discount: document.getElementById('chkDiscount').value || 0
    })
  });

  if (res.receipt) {
    const r = res.receipt;
    document.getElementById('checkoutForm').classList.add('hidden');
    const box = document.getElementById('receiptBox');
    box.classList.remove('hidden');
    box.innerHTML = `
      <h4>🧾 Recibo Digital #${r.appointmentId}</h4>
      <p><strong>Cliente:</strong> ${r.clientName}</p>
      <p><strong>Procedimentos:</strong> ${r.services} (${brl(r.serviceAmount)})</p>
      ${r.productName ? `<p><strong>Produto:</strong> ${r.productName} (${brl(r.productAmount)})</p>` : ''}
      ${r.discount > 0 ? `<p><strong>Desconto:</strong> -${brl(r.discount)}</p>` : ''}
      <p><strong>Pagamento:</strong> ${r.paymentMethod}</p>
      <hr class="sep" />
      <p style="font-size:1.1rem;"><strong>Total Pago: ${brl(r.totalPaid)}</strong></p>
      <button type="button" class="btn btn-outline btn-sm btn-block" onclick="window.print()" style="margin-top:10px;">🖨️ Imprimir Recibo</button>
    `;
  }
  showToast('Comanda fechada e lançada no financeiro!');
  loadAppointments();
  loadProductsAndCoupons();
  loadFinance();
  loadOverview();
});

// =========================================================================
// 6. AGENTE WHATSAPP & AUTOMAÇÕES
// =========================================================================
document.getElementById('waConfigForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/settings', {
    method: 'PUT',
    body: JSON.stringify({
      whatsapp: {
        ...(currentSettings.whatsapp || {}),
        provider: document.getElementById('waProvider').value,
        apiUrl: document.getElementById('waApiUrl').value,
        apiToken: document.getElementById('waApiToken').value,
        instanceName: document.getElementById('waInstance').value,
        autoGreeting: document.getElementById('waGreeting').value
      }
    })
  });
  showToast('Configuração do Agente WhatsApp salva!');
});

async function loadAutomations() {
  const { flows, logs } = await api('/api/admin/automations');
  document.getElementById('automationFlowsWrap').innerHTML = flows
    .map(
      (f) => `<div class="flow-card">
        <div class="card-header">
          <div><strong>${f.name}</strong><br/><small class="muted">${f.description}</small></div>
          <label><input type="checkbox" class="flow-active" data-id="${f.id}" ${f.active ? 'checked' : ''} /> Ativo</label>
        </div>
        <textarea class="flow-tpl" data-id="${f.id}" rows="3">${f.template_message}</textarea>
        <div style="margin-top:8px; text-align:right;">
          <button class="btn btn-outline btn-sm save-flow-btn" data-id="${f.id}">Salvar Template</button>
        </div>
      </div>`
    )
    .join('');

  document.querySelectorAll('.save-flow-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const active = document.querySelector(`.flow-active[data-id="${id}"]`).checked;
      const template_message = document.querySelector(`.flow-tpl[data-id="${id}"]`).value;
      await api(`/api/admin/automations/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ active, template_message })
      });
      showToast('Fluxo de automação atualizado!');
    });
  });

  document.getElementById('automationLogsWrap').innerHTML = `
    <table>
      <thead><tr><th>Data/Hora</th><th>Fluxo</th><th>Destinatário</th><th>Telefone</th><th>Status</th></tr></thead>
      <tbody>
        ${logs
          .map(
            (l) => `<tr>
              <td>${l.created_at}</td>
              <td>${l.flow_key}</td>
              <td>${l.recipient_name}</td>
              <td>${l.recipient_phone}</td>
              <td><span class="badge badge-confirmado">${l.status}</span></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
}

document.getElementById('botSimForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('botInputMsg');
  const msg = input.value.trim();
  if (!msg) return;
  const chatBox = document.getElementById('botChatBox');
  chatBox.innerHTML += `<div class="chat-msg chat-user">${msg}</div>`;
  input.value = '';

  const res = await api('/api/admin/automations/simulate', {
    method: 'POST',
    body: JSON.stringify({ message: msg, senderName: 'Cliente Simulado' })
  });
  chatBox.innerHTML += `<div class="chat-msg chat-bot">${res.reply}${res.escalate ? '\n\n⚠️ [Alerta: Conversa encaminhada para atendente humano]' : ''}</div>`;
  chatBox.scrollTop = chatBox.scrollHeight;
});

// =========================================================================
// 7. RELATÓRIOS PROFISSIONAIS (VISUALIZAÇÃO + IMPRESSÃO A4 + CSV)
// =========================================================================
async function generateReport() {
  const start = document.getElementById('repStart').value;
  const end = document.getElementById('repEnd').value;
  const type = document.getElementById('repType').value;

  const data = await api(`/api/admin/reports?start=${start}&end=${end}`);
  lastReportData = data;

  document.getElementById('repBrandTitle').textContent = data.brand?.name || 'AuraStudio Pro';
  document.getElementById('repBrandContact').textContent = `${data.contact?.address || ''} • ${data.contact?.phone || ''}`;
  document.getElementById('repPeriodLabel').textContent = `Período: ${start.split('-').reverse().join('/')} a ${end.split('-').reverse().join('/')}`;
  document.getElementById('repGeneratedAt').textContent = `Emissão: ${new Date().toLocaleString('pt-BR')}`;

  const titles = {
    executivo: 'RELATÓRIO GERENCIAL EXECUTIVO',
    financeiro: 'RELATÓRIO FINANCEIRO & COMISSÕES',
    agendamentos: 'RELATÓRIO DE AGENDAMENTOS',
    clientes: 'RELATÓRIO DE CLIENTES & RETENÇÃO (CRM)',
    automacoes: 'RELATÓRIO DE AUTOMAÇÕES WHATSAPP'
  };
  document.getElementById('repDocTitle').textContent = titles[type];

  const s = data.summary;
  const body = document.getElementById('reportBody');

  if (type === 'executivo') {
    const maxQty = Math.max(1, ...data.topServices.map((x) => x.qty));
    body.innerHTML = `
      <div class="report-kpi-row">
        <div class="report-kpi-box"><span>Receita Bruta</span><strong>${brl(s.totalRevenue)}</strong></div>
        <div class="report-kpi-box"><span>Despesas + Comissões</span><strong>${brl(s.totalExpenses + s.totalCommissions)}</strong></div>
        <div class="report-kpi-box"><span>Saldo Líquido</span><strong>${brl(s.netBalance)}</strong></div>
        <div class="report-kpi-box"><span>Agendamentos (${s.completedAppointments} concl.)</span><strong>${s.totalAppointments}</strong></div>
      </div>
      <h4 class="report-section-title">Ranking de Serviços & Procedimentos Mais Procurados</h4>
      <table>
        <thead><tr><th>Serviço / Procedimento</th><th>Qtd.</th><th>Receita Estimada</th><th>Participação</th></tr></thead>
        <tbody>
          ${data.topServices
            .map(
              (sv) => `<tr>
                <td><strong>${sv.service_name}</strong></td>
                <td>${sv.qty}</td>
                <td>${brl(sv.total_value)}</td>
                <td style="width:180px;"><div class="bar-track"><div class="bar-fill" style="width:${Math.round((sv.qty / maxQty) * 100)}%"></div></div></td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
      <h4 class="report-section-title">Desempenho & Comissões por Profissional</h4>
      <table>
        <thead><tr><th>Profissional</th><th>Cargo</th><th>Atendimentos Concl.</th><th>Faturamento</th><th>Comissão Gerada</th></tr></thead>
        <tbody>
          ${data.staffCommissions
            .map(
              (st) => `<tr>
                <td><strong>${st.staff_name}</strong></td>
                <td>${st.staff_role}</td>
                <td>${st.total_appointments}</td>
                <td>${brl(st.gross_revenue)}</td>
                <td>${brl(st.commission_total)}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  } else if (type === 'financeiro') {
    body.innerHTML = `
      <div class="report-kpi-row">
        <div class="report-kpi-box"><span>Total Entradas</span><strong>${brl(s.totalRevenue)}</strong></div>
        <div class="report-kpi-box"><span>Despesas Operacionais</span><strong>${brl(s.totalExpenses)}</strong></div>
        <div class="report-kpi-box"><span>Comissões Equipe</span><strong>${brl(s.totalCommissions)}</strong></div>
        <div class="report-kpi-box"><span>Resultado Líquido</span><strong>${brl(s.netBalance)}</strong></div>
      </div>
      <h4 class="report-section-title">Extrato Detalhado de Movimentações</h4>
      <table>
        <thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descrição</th><th>Pagamento</th><th>Valor</th></tr></thead>
        <tbody>
          ${data.transactions
            .map(
              (t) => `<tr>
                <td>${t.reference_date.split('-').reverse().join('/')}</td>
                <td>${t.type.toUpperCase()}</td>
                <td>${t.category}</td>
                <td>${t.description}</td>
                <td>${t.payment_method}</td>
                <td><strong>${brl(t.amount)}</strong></td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  } else if (type === 'agendamentos') {
    body.innerHTML = `
      <h4 class="report-section-title">Listagem Completa de Agendamentos</h4>
      <table>
        <thead><tr><th>Data/Hora</th><th>Cliente</th><th>Telefone</th><th>Serviço</th><th>Profissional</th><th>Valor</th><th>Status</th></tr></thead>
        <tbody>
          ${data.appointments
            .map(
              (a) => `<tr>
                <td>${a.appointment_date.split('-').reverse().join('/')} ${a.appointment_time}</td>
                <td>${a.client_name}</td>
                <td>${a.client_phone}</td>
                <td>${a.service_name}</td>
                <td>${a.staff_name}</td>
                <td>${brl(a.price)}</td>
                <td>${a.status.toUpperCase()}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  } else if (type === 'clientes') {
    body.innerHTML = `
      <h4 class="report-section-title">Base de Clientes, Fidelidade & Preferências</h4>
      <table>
        <thead><tr><th>Nome</th><th>WhatsApp</th><th>Última Visita</th><th>Pontos Fidelidade</th><th>Observações / Preferências</th></tr></thead>
        <tbody>
          ${data.clients
            .map(
              (c) => `<tr>
                <td><strong>${c.name}</strong></td>
                <td>${c.phone}</td>
                <td>${c.last_visit || '-'}</td>
                <td>${c.loyalty_points} pts</td>
                <td>${c.preferences || '-'}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  } else {
    body.innerHTML = `
      <h4 class="report-section-title">Auditoria de Disparos do Agente WhatsApp</h4>
      <table>
        <thead><tr><th>Data/Hora</th><th>Fluxo</th><th>Cliente</th><th>Telefone</th><th>Provedor</th><th>Status</th></tr></thead>
        <tbody>
          ${data.automationLogs
            .map(
              (l) => `<tr>
                <td>${l.created_at}</td>
                <td>${l.flow_key}</td>
                <td>${l.recipient_name}</td>
                <td>${l.recipient_phone}</td>
                <td>${l.provider}</td>
                <td>${l.status}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
  }
}

document.getElementById('generateReportBtn').addEventListener('click', generateReport);
document.getElementById('repType').addEventListener('change', generateReport);
document.getElementById('printReportBtn').addEventListener('click', () => window.print());
document.getElementById('exportCsvBtn').addEventListener('click', () => {
  if (!lastReportData) return;
  const rows = [['Data', 'Tipo', 'Categoria', 'Descricao', 'Pagamento', 'Valor']];
  for (const t of lastReportData.transactions) {
    rows.push([t.reference_date, t.type, t.category, `"${t.description}"`, t.payment_method, t.amount]);
  }
  const csv = rows.map((r) => r.join(';')).join('\n');
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `relatorio-aurastudio-${lastReportData.period.start}.csv`;
  a.click();
});

// =========================================================================
// 7B. BLOQUEIOS DE HORÁRIOS, USUÁRIOS & PERMISSÕES
// =========================================================================
async function loadScheduleBlocks() {
  const blocks = await api('/api/admin/schedule-blocks');
  document.getElementById('scheduleBlocksWrap').innerHTML = blocks.length === 0
    ? '<p class="muted">Nenhum bloqueio ou folga cadastrado.</p>'
    : `<table>
        <thead><tr><th>Data</th><th>Janela</th><th>Profissional</th><th>Motivo</th><th>Ação</th></tr></thead>
        <tbody>
          ${blocks
            .map(
              (b) => `<tr>
                <td>${b.block_date.split('-').reverse().join('/')}</td>
                <td>${b.start_time} – ${b.end_time}</td>
                <td>${b.staff_name}</td>
                <td>${b.reason}</td>
                <td><button class="btn btn-outline btn-sm del-blk" data-id="${b.id}">✕</button></td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  document.querySelectorAll('.del-blk').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/schedule-blocks/${b.dataset.id}`, { method: 'DELETE' });
      loadScheduleBlocks();
    });
  });
}

document.getElementById('scheduleBlockForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/schedule-blocks', {
    method: 'POST',
    body: JSON.stringify({
      staff_id: document.getElementById('blkStaffId').value || null,
      block_date: document.getElementById('blkDate').value,
      start_time: document.getElementById('blkStart').value,
      end_time: document.getElementById('blkEnd').value,
      reason: document.getElementById('blkReason').value
    })
  });
  e.target.reset();
  showToast('Horário/folga bloqueado na agenda!');
  loadScheduleBlocks();
});

async function loadUsers() {
  try {
    const users = await api('/api/admin/users');
    document.getElementById('usersTableWrap').innerHTML = `
      <table>
        <thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Ação</th></tr></thead>
        <tbody>
          ${users
            .map(
              (u) => `<tr>
                <td><strong>${u.name}</strong></td>
                <td>${u.email}</td>
                <td><span class="badge badge-confirmado">${u.role}</span></td>
                <td><button class="btn btn-outline btn-sm del-usr" data-id="${u.id}">✕</button></td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;
    document.querySelectorAll('.del-usr').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          await api(`/api/admin/users/${b.dataset.id}`, { method: 'DELETE' });
          showToast('Usuário removido!');
          loadUsers();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  } catch {
    document.getElementById('usersTableWrap').innerHTML = '<p class="muted">Gerenciamento de usuários restrito ao perfil Administrador.</p>';
  }
}

document.getElementById('userForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('usrName').value,
        email: document.getElementById('usrEmail').value,
        password: document.getElementById('usrPass').value,
        role: document.getElementById('usrRole').value,
        staff_id: document.getElementById('usrStaffId').value || null
      })
    });
    e.target.reset();
    showToast('Usuário criado com sucesso!');
    loadUsers();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('changePassForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/users/change-password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: document.getElementById('curPass').value,
        newPassword: document.getElementById('newPass').value
      })
    });
    e.target.reset();
    showToast('Sua senha foi atualizada com segurança!');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

/**
 * Carrega o Portal do Profissional com sua agenda exclusiva e resumo de comissões.
 * @param {string|number} [staffId] - ID do profissional selecionado.
 */
async function loadStaffPortal(staffId = '') {
  const data = await api(`/api/admin/staff-portal${staffId ? `?staff_id=${staffId}` : ''}`);
  const sel = document.getElementById('portalStaffSelect');
  sel.innerHTML = data.staffList.map((s) => `<option value="${s.id}" ${data.staff?.id === s.id ? 'selected' : ''}>${s.name} (${s.role})</option>`).join('');

  document.getElementById('portalKpis').innerHTML = `
    <div class="kpi-card"><span>Comissões a Receber</span><strong style="color:#c89b3c;">${brl(data.commissions.pendingTotal)}</strong></div>
    <div class="kpi-card"><span>Comissões Já Recebidas</span><strong style="color:#16a34a;">${brl(data.commissions.paidTotal)}</strong></div>
    <div class="kpi-card"><span>Atendimentos na Agenda</span><strong>${data.appointments.length}</strong></div>
  `;

  document.getElementById('portalApptsWrap').innerHTML = data.appointments.length === 0
    ? '<p class="muted">Nenhum atendimento agendado para este profissional.</p>'
    : `<table>
        <thead><tr><th>Data/Hora</th><th>Cliente</th><th>Procedimentos</th><th>Valor</th><th>Status</th><th>Ação</th></tr></thead>
        <tbody>
          ${data.appointments
            .map(
              (a) => `<tr>
                <td>${a.appointment_date.split('-').reverse().join('/')} ${a.appointment_time}</td>
                <td><strong>${a.client_name}</strong><br/><small>${a.client_phone}</small></td>
                <td>${a.service_name}</td>
                <td>${brl(a.price)}</td>
                <td><span class="badge badge-${a.status}">${a.status}</span></td>
                <td>
                  ${a.status === 'pendente' ? `<button class="btn btn-outline btn-sm portal-st-btn" data-id="${a.id}" data-st="confirmado">✓ Confirmar</button>` : ''}
                  ${a.status !== 'concluido' && a.status !== 'cancelado' ? `<button class="btn btn-primary btn-sm portal-st-btn" data-id="${a.id}" data-st="concluido">✓ Concluir</button>` : ''}
                </td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;

  document.querySelectorAll('.portal-st-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/admin/appointments/${btn.dataset.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: btn.dataset.st })
      });
      showToast(`Atendimento marcado como ${btn.dataset.st}!`);
      loadStaffPortal(sel.value);
      loadAppointments();
      loadFinance();
      loadOverview();
    });
  });
}

document.getElementById('portalStaffSelect').addEventListener('change', (e) => {
  loadStaffPortal(e.target.value);
});

// =========================================================================
// 8. PLANOS VIP, GIFT CARDS & ANAMNESE TÉCNICA
// =========================================================================
async function loadPlansAndGifts() {
  const [plans, gifts] = await Promise.all([api('/api/admin/plans'), api('/api/admin/gift-cards')]);
  document.getElementById('plansTableWrap').innerHTML = `
    <table>
      <thead><tr><th>Plano</th><th>Valor</th><th>Ciclo</th><th>Ação</th></tr></thead>
      <tbody>
        ${plans
          .map(
            (p) => `<tr>
              <td><strong>${p.name}</strong><br/><small>${p.benefits}</small></td>
              <td>${brl(p.price)}</td>
              <td>${p.billing_cycle}</td>
              <td><button class="btn btn-outline btn-sm del-pln" data-id="${p.id}">✕</button></td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  document.querySelectorAll('.del-pln').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/plans/${b.dataset.id}`, { method: 'DELETE' });
      loadPlansAndGifts();
    });
  });

  document.getElementById('giftCardsTableWrap').innerHTML = gifts.length === 0
    ? '<p class="muted">Nenhum vale-presente emitido ainda.</p>'
    : `<table>
        <thead><tr><th>Código</th><th>Para / De</th><th>Valor</th><th>Status</th><th>Ação</th></tr></thead>
        <tbody>
          ${gifts
            .map(
              (g) => `<tr>
                <td><strong>${g.code}</strong></td>
                <td>${g.recipient_name}<br/><small>De: ${g.sender_name}</small></td>
                <td>${brl(g.amount)}</td>
                <td><span class="badge ${g.status === 'ativo' ? 'badge-concluido' : 'badge-pendente'}">${g.status}</span></td>
                <td>${g.status === 'ativo' ? `<button class="btn btn-outline btn-sm redeem-gc" data-id="${g.id}">✓ Baixar</button>` : '-'}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  document.querySelectorAll('.redeem-gc').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/admin/gift-cards/${b.dataset.id}/redeem`, { method: 'PATCH' });
      showToast('Vale-Presente marcado como utilizado!');
      loadPlansAndGifts();
    });
  });
}

document.getElementById('planForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/plans', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('plnName').value,
      price: document.getElementById('plnPrice').value,
      billing_cycle: document.getElementById('plnCycle').value,
      benefits: document.getElementById('plnBenefits').value
    })
  });
  e.target.reset();
  showToast('Plano VIP publicado no site!');
  loadPlansAndGifts();
});

async function loadAnamnesis() {
  const rows = await api('/api/admin/anamnesis');
  document.getElementById('anamnesisTableWrap').innerHTML = rows.length === 0
    ? '<p class="muted">Nenhuma ficha técnica registrada ainda.</p>'
    : `<table>
        <thead><tr><th>Data</th><th>Cliente</th><th>Tipo Pele/Cabelo</th><th>Alergias</th><th>Fórmula / Protocolo</th></tr></thead>
        <tbody>
          ${rows
            .map(
              (r) => `<tr>
                <td><small>${r.created_at}</small></td>
                <td><strong>${r.client_name}</strong></td>
                <td>${r.skin_hair_type || '-'}</td>
                <td>${r.allergies || 'Nenhuma'}</td>
                <td>${r.technical_formula || '-'}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
}

document.getElementById('anamnesisForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/admin/anamnesis', {
    method: 'POST',
    body: JSON.stringify({
      client_id: document.getElementById('anaClientId').value,
      staff_name: document.getElementById('anaStaff').value,
      skin_hair_type: document.getElementById('anaType').value,
      allergies: document.getElementById('anaAllergies').value,
      technical_formula: document.getElementById('anaFormula').value,
      notes: document.getElementById('anaNotes').value
    })
  });
  e.target.reset();
  showToast('Ficha técnica salva no histórico do cliente!');
  loadAnamnesis();
});

async function loadStoreOrders() {
  const orders = await api('/api/admin/orders');
  const wrap = document.getElementById('storeOrdersTableWrap');
  if (!orders || orders.length === 0) {
    wrap.innerHTML = '<p class="muted">Nenhum pedido online recebido ainda.</p>';
    return;
  }
  wrap.innerHTML = `
    <table>
      <thead><tr><th>Código</th><th>Cliente</th><th>Entrega / Endereço</th><th>Total</th><th>Fase da Entrega</th></tr></thead>
      <tbody>
        ${orders
          .map(
            (o) => `<tr>
              <td><strong>${o.order_code}</strong><br/><small>${o.created_at}</small></td>
              <td>${o.client_name}<br/><small>${o.client_phone}</small></td>
              <td>${o.delivery_type === 'entrega' ? `🚚 ${o.delivery_address}` : '🏪 Retirada no Salão'}</td>
              <td><strong>${brl(o.total)}</strong></td>
              <td>
                <select class="order-phase-sel" data-id="${o.id}">
                  <option value="recebido" ${o.status === 'recebido' ? 'selected' : ''}>1. Recebido</option>
                  <option value="separando" ${o.status === 'separando' ? 'selected' : ''}>2. Em Separação</option>
                  <option value="saiu_entrega" ${o.status === 'saiu_entrega' ? 'selected' : ''}>3. Saiu para Entrega</option>
                  <option value="entregue" ${o.status === 'entregue' ? 'selected' : ''}>4. Entregue</option>
                  <option value="cancelado" ${o.status === 'cancelado' ? 'selected' : ''}>Cancelado</option>
                </select>
              </td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>
  `;
  wrap.querySelectorAll('.order-phase-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const res = await api(`/api/admin/orders/${sel.dataset.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: sel.value })
      });
      showToast(`Pedido atualizado para: ${sel.value}!`);
      if (res.waMeLink) window.open(res.waMeLink, '_blank');
    });
  });
}

// Modo Escuro (Dark Mode) & QR Code Link na Bio
if (localStorage.getItem('aura_admin_theme') === 'dark') {
  document.body.classList.add('dark-mode');
}
document.getElementById('toggleDarkModeBtn').addEventListener('click', () => {
  const isDark = document.body.classList.toggle('dark-mode');
  localStorage.setItem('aura_admin_theme', isDark ? 'dark' : 'light');
});

const bioFullUrl = `${window.location.origin}/bio`;
document.getElementById('bioUrlText').textContent = bioFullUrl;
document.getElementById('bioQrImg').src = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(bioFullUrl)}`;

checkSession();
