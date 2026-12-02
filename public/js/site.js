/**
 * @fileoverview Script do Site Público Dinâmico (AuraStudio Pro).
 * Carrega todas as configurações, tema, terminologia do segmento, catálogo,
 * equipe, galeria e FAQs da API `/api/public/site` e gerencia o modal de agendamento.
 */

let siteData = null;
let selectedCategory = 'Todos';
let appliedCoupon = null;
let cart = [];

/**
 * Formata um valor numérico para moeda brasileira (BRL).
 * @param {number} value - Valor monetário.
 * @returns {string} Texto formatado como `R$ 0,00`.
 */
function formatBRL(value) {
  return Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Aplica dinamicamente as variáveis de tema (cores) definidas no Dashboard ao documento HTML.
 * @param {object} theme - Objeto de cores vindo de `settings.theme`.
 */
function applyDynamicTheme(theme = {}) {
  const root = document.documentElement;
  if (theme.primary) root.style.setProperty('--primary', theme.primary);
  if (theme.secondary) root.style.setProperty('--secondary', theme.secondary);
  if (theme.accent) root.style.setProperty('--accent', theme.accent);
  if (theme.background) root.style.setProperty('--bg', theme.background);
  if (theme.surface) root.style.setProperty('--surface', theme.surface);
  if (theme.text) root.style.setProperty('--text', theme.text);

  const isLightBg = theme.background && (theme.background.toLowerCase().startsWith('#f') || theme.background.toLowerCase().startsWith('#e'));
  root.style.setProperty('--border', isLightBg ? 'rgba(0, 0, 0, 0.1)' : 'rgba(255, 255, 255, 0.1)');
}

/**
 * Busca os dados completos do site na API e inicializa todos os blocos visuais.
 */
async function loadSite() {
  const resp = await fetch('/api/public/site');
  siteData = await resp.json();

  const { settings, segmentConfig, services, products = [], plans = [], staff, gallery, testimonials, faqs } = siteData;
  applyDynamicTheme(settings.theme);

  // Faixa Promocional Dinâmica
  const promoEl = document.getElementById('promoBannerBar');
  if (settings.promoBanner?.enabled && settings.promoBanner?.text) {
    promoEl.textContent = settings.promoBanner.text;
    promoEl.classList.remove('hidden');
    document.body.classList.add('has-promo');
  } else {
    promoEl.classList.add('hidden');
    document.body.classList.remove('has-promo');
  }

  // Marca & Cabeçalho
  document.getElementById('brandName').textContent = settings.brand?.name || 'AuraStudio Pro';
  document.getElementById('brandSegmentTag').textContent = segmentConfig?.label || '';
  if (settings.brand?.logoUrl) {
    document.getElementById('brandLogoWrap').innerHTML = `<img src="${settings.brand.logoUrl}" alt="Logo" />`;
  }

  // Terminologia adaptada ao segmento ativo (Barbearia, Beleza, Spa, Estética)
  const term = segmentConfig?.terminology || {};
  document.getElementById('navServicesLabel').textContent = term.servicePlural || 'Serviços';
  document.getElementById('navStaffLabel').textContent = term.staffPlural || 'Equipe';
  document.getElementById('servicesSectionTitle').textContent = term.servicePlural || 'Nossos Serviços';
  document.getElementById('staffSectionTitle').textContent = term.staffPlural || 'Nossa Equipe';
  document.getElementById('headerCtaBtn').textContent = term.bookingAction || 'Agendar Agora';
  document.getElementById('aboutCtaBtn').textContent = term.bookingAction || 'Agendar Agora';
  document.getElementById('labelService').textContent = term.serviceSingular || 'Serviço';
  document.getElementById('labelStaff').textContent = term.staffSingular || 'Profissional';
  document.getElementById('modalTitle').textContent = term.bookingAction || 'Reserve seu Horário';

  // Hero
  const heroEl = document.getElementById('inicio');
  if (settings.hero?.backgroundImage) {
    heroEl.style.backgroundImage = `url('${settings.hero.backgroundImage}')`;
  }
  document.getElementById('heroBadge').textContent = settings.hero?.badge || '';
  document.getElementById('heroTitle').textContent = settings.hero?.title || '';
  document.getElementById('heroSubtitle').textContent = settings.hero?.subtitle || '';
  document.getElementById('heroPrimaryCta').textContent = settings.hero?.ctaText || term.bookingAction || 'Agendar Agora';
  document.getElementById('heroSecondaryCta').textContent = settings.hero?.secondaryCtaText || 'Conhecer Serviços';

  // Sobre & Estatísticas
  document.getElementById('statYears').textContent = settings.about?.yearsExperience || '12+';
  document.getElementById('statClients').textContent = settings.about?.happyClients || '8.500+';
  document.getElementById('statRating').textContent = settings.about?.ratingScore || '4.9 ★';
  document.getElementById('aboutTitle').textContent = settings.about?.title || '';
  document.getElementById('aboutDescription').textContent = settings.about?.description || '';
  document.getElementById('aboutImage').src = settings.about?.imageUrl || '';

  // Contato, Rodapé e WhatsApp Flutuante
  const contact = settings.contact || {};
  document.getElementById('footerBrandName').textContent = settings.brand?.name || '';
  document.getElementById('footerCopyBrand').textContent = settings.brand?.name || '';
  document.getElementById('footerSlogan').textContent = settings.brand?.slogan || '';
  document.getElementById('footerAddress').textContent = `📍 ${contact.address || ''}`;
  document.getElementById('footerPhone').textContent = `📞 ${contact.phone || ''}`;
  document.getElementById('footerEmail').textContent = `✉️ ${contact.email || ''}`;
  document.getElementById('footerHours').textContent = contact.openingHours || '';
  document.getElementById('currentYear').textContent = String(new Date().getFullYear());

  const socials = [];
  if (contact.instagram) socials.push(`<a href="${contact.instagram}" target="_blank" rel="noopener">Instagram</a>`);
  if (contact.facebook) socials.push(`<a href="${contact.facebook}" target="_blank" rel="noopener">Facebook</a>`);
  document.getElementById('footerSocials').innerHTML = socials.join('');

  const waNum = String(contact.whatsapp || '').replace(/\D/g, '');
  const waMsg = encodeURIComponent(settings.whatsapp?.autoGreeting || 'Olá! Gostaria de mais informações.');
  const waHref = `https://wa.me/${waNum}?text=${waMsg}`;
  document.getElementById('whatsappFloatBtn').href = waHref;
  document.getElementById('mobileStickyWa').href = waHref;
  document.getElementById('mobileStickyBook').textContent = term.bookingAction || 'Garantir Horário';
  document.getElementById('conciergeBrandTitle').textContent = `Concierge • ${settings.brand?.name || 'AuraStudio'}`;

  renderServiceFilters(services);
  renderServices(services);
  renderPublicProducts(products, waNum);
  renderPublicPlans(plans, waNum);
  renderStaff(staff);
  renderGallery(gallery);
  renderTestimonials(testimonials);
  renderFaqs(faqs);
  populateBookingSelects(services, staff);
  initScrollReveal();
}

/**
 * Aplica animação suave de entrada nos cards ao rolar a página.
 */
function initScrollReveal() {
  const targets = document.querySelectorAll('.service-card, .staff-card, .testimonial-card, .gallery-item');
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.1 }
  );
  targets.forEach((el) => {
    el.classList.add('reveal');
    observer.observe(el);
  });
}

/**
 * Renderiza os botões de filtro por categoria do catálogo.
 * @param {Array<object>} services - Lista de serviços e procedimentos ativos.
 */
function renderServiceFilters(services) {
  const categories = ['Todos', ...new Set(services.map((s) => s.category))];
  const wrap = document.getElementById('serviceFilters');
  wrap.innerHTML = categories
    .map((cat) => `<button class="pill-btn ${cat === selectedCategory ? 'active' : ''}" data-cat="${cat}">${cat}</button>`)
    .join('');

  wrap.querySelectorAll('.pill-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedCategory = btn.dataset.cat;
      renderServiceFilters(services);
      renderServices(services);
    });
  });
}

/**
 * Renderiza os cards de serviços e procedimentos conforme a categoria selecionada.
 * @param {Array<object>} services - Lista completa de serviços ativos.
 */
function renderServices(services) {
  const filtered = selectedCategory === 'Todos' ? services : services.filter((s) => s.category === selectedCategory);
  const grid = document.getElementById('servicesGrid');
  const actionLabel = siteData?.segmentConfig?.terminology?.bookingAction || 'Agendar';

  grid.innerHTML = filtered
    .map((s) => {
      const durationLabel = `${s.duration_minutes} min`;

      return `
        <article class="service-card">
          ${s.image_url ? `<img class="service-img" src="${s.image_url}" alt="${s.name}" loading="lazy" />` : ''}
          <div class="service-body">
            <span class="service-cat">${s.category}</span>
            <h3>${s.name}</h3>
            <p class="service-desc">${s.description}</p>
            <div class="service-meta">
              <span class="service-price">${formatBRL(s.price)}</span>
              <span class="service-duration">⏱ ${durationLabel}</span>
            </div>
            <button class="btn-primary btn-block open-booking-service" data-id="${s.id}">${actionLabel}</button>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.open-booking-service').forEach((btn) => {
    btn.addEventListener('click', () => openBookingModal(btn.dataset.id));
  });
}

/**
 * Renderiza a vitrine pública de produtos Home Care disponíveis em estoque
 * com botão de pedido/reserva direto no WhatsApp.
 * @param {Array<object>} products - Lista de produtos ativos com estoque > 0.
 * @param {string} waNum - Telefone WhatsApp da unidade.
 */
function renderPublicProducts(products, waNum) {
  const section = document.getElementById('produtos');
  const grid = document.getElementById('productsPublicGrid');
  if (!products || products.length === 0) {
    section.classList.add('hidden');
    return;
  }
  section.classList.remove('hidden');
  grid.innerHTML = products
    .map((p) => {
      return `
        <article class="service-card">
          ${p.image_url ? `<img class="service-img" src="${p.image_url}" alt="${p.name}" loading="lazy" />` : ''}
          <div class="service-body">
            <span class="service-cat">${p.category}</span>
            <h3>${p.name}</h3>
            <p class="service-desc">Entrega em casa ou retirada gratuita na recepção (${p.stock_qty} un. em estoque).</p>
            <div class="service-meta">
              <span class="service-price">${formatBRL(p.price)}</span>
              <span class="service-duration">✓ Em Estoque</span>
            </div>
            <button type="button" class="btn-primary btn-block add-to-cart-btn" data-id="${p.id}">🛒 Adicionar ao Carrinho</button>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('.add-to-cart-btn').forEach((btn) => {
    btn.addEventListener('click', () => addToCart(Number(btn.dataset.id)));
  });
}

/**
 * Renderiza os Clubes VIP e Planos de Assinatura Recorrente no site público.
 * @param {Array<object>} plans - Planos cadastrados no painel.
 * @param {string} waNum - Telefone WhatsApp da unidade.
 */
function renderPublicPlans(plans, waNum) {
  const grid = document.getElementById('plansPublicGrid');
  if (!plans || plans.length === 0) {
    grid.innerHTML = '<p style="text-align:center;opacity:0.7;">Consulte nossos planos presenciais na recepção.</p>';
    return;
  }
  grid.innerHTML = plans
    .map((pl) => {
      const msg = encodeURIComponent(`Olá! Quero assinar o plano *${pl.name}* (${formatBRL(pl.price)} / ${pl.billing_cycle}).`);
      return `
        <article class="service-card">
          <div class="service-body">
            <span class="service-cat">Clube ${pl.billing_cycle}</span>
            <h3>${pl.name}</h3>
            <p class="service-desc">${pl.benefits}</p>
            <div class="service-meta">
              <span class="service-price">${formatBRL(pl.price)}</span>
              <span class="service-duration">/${pl.billing_cycle}</span>
            </div>
            <a href="https://wa.me/${waNum}?text=${msg}" target="_blank" rel="noopener noreferrer" class="btn-primary btn-block">💎 Assinar via WhatsApp</a>
          </div>
        </article>
      `;
    })
    .join('');
}

/**
 * Renderiza os cards dos profissionais cadastrados.
 * @param {Array<object>} staff - Lista de profissionais ativos.
 */
function renderStaff(staff) {
  document.getElementById('staffGrid').innerHTML = staff
    .map(
      (m) => `
      <article class="staff-card">
        <img src="${m.photo_url || 'https://images.unsplash.com/photo-1534030347209-467a5b0ad3e6?auto=format&fit=crop&w=600&q=80'}" alt="${m.name}" loading="lazy" />
        <h3>${m.name}</h3>
        <span class="staff-role">${m.role}</span>
        <p>${m.bio}</p>
      </article>
    `
    )
    .join('');
}

/**
 * Renderiza a galeria de imagens com suporte a ampliação em Lightbox e comparador Antes × Depois.
 * @param {Array<object>} gallery - Lista de itens da galeria.
 */
function renderGallery(gallery) {
  const grid = document.getElementById('galleryGrid');
  grid.innerHTML = gallery
    .map((g) => {
      if (g.before_url) {
        return `<div class="ba-wrap" title="Arraste para comparar Antes e Depois">
          <img src="${g.image_url}" alt="${g.title} - Depois" loading="lazy" />
          <img src="${g.before_url}" alt="${g.title} - Antes" class="ba-before" loading="lazy" />
          <div class="ba-divider"></div>
          <span class="ba-badge ba-badge-left">ANTES</span>
          <span class="ba-badge ba-badge-right">DEPOIS</span>
          <input type="range" min="0" max="100" value="50" class="ba-slider" aria-label="Comparar Antes e Depois" />
          <div class="gallery-caption">${g.title}</div>
        </div>`;
      }
      return `<div class="gallery-item" data-url="${g.image_url}" data-title="${g.title}">
        <img src="${g.image_url}" alt="${g.title}" loading="lazy" />
        <div class="gallery-caption">${g.title}</div>
      </div>`;
    })
    .join('');

  grid.querySelectorAll('.ba-slider').forEach((slider) => {
    slider.addEventListener('input', () => {
      const wrap = slider.closest('.ba-wrap');
      const val = slider.value;
      wrap.querySelector('.ba-before').style.clipPath = `inset(0 ${100 - val}% 0 0)`;
      wrap.querySelector('.ba-divider').style.left = `${val}%`;
    });
  });

  grid.querySelectorAll('.gallery-item').forEach((el) => {
    el.addEventListener('click', () => {
      document.getElementById('lightboxImg').src = el.dataset.url;
      document.getElementById('lightboxCaption').textContent = el.dataset.title;
      document.getElementById('lightboxModal').classList.add('open');
    });
  });
}

/**
 * Renderiza os depoimentos verificados de clientes.
 * @param {Array<object>} testimonials - Lista de depoimentos.
 */
function renderTestimonials(testimonials) {
  document.getElementById('testimonialsGrid').innerHTML = testimonials
    .map(
      (t) => `
      <article class="testimonial-card">
        <div class="stars">${'★'.repeat(t.rating || 5)}</div>
        <p>"${t.content}"</p>
        <div class="testimonial-author">${t.author_name}</div>
        <div class="testimonial-service">${t.service_label}</div>
      </article>
    `
    )
    .join('');
}

/**
 * Renderiza o acordeão de Perguntas Frequentes (FAQ).
 * @param {Array<object>} faqs - Lista de perguntas e respostas.
 */
function renderFaqs(faqs) {
  document.getElementById('faqList').innerHTML = faqs
    .map(
      (f) => `
      <details class="faq-item">
        <summary>${f.question} <span>+</span></summary>
        <p>${f.answer}</p>
      </details>
    `
    )
    .join('');
}

/**
 * Preenche o checklist multi-procedimentos e o seletor de profissionais no modal.
 * @param {Array<object>} services - Lista de serviços.
 * @param {Array<object>} staff - Lista de profissionais.
 */
function populateBookingSelects(services, staff) {
  document.getElementById('multiServiceList').innerHTML = services
    .map(
      (s) => `<label class="multi-srv-item">
        <div class="multi-srv-left">
          <input type="checkbox" class="srv-check" value="${s.id}" data-price="${s.price}" data-duration="${s.duration_minutes}" />
          <span>${s.name}</span>
        </div>
        <div class="multi-srv-right">
          ${formatBRL(s.price)}
          <small>⏱ ${s.duration_minutes} min</small>
        </div>
      </label>`
    )
    .join('');

  document.querySelectorAll('.srv-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      updateBookingSummary();
      refreshAvailability();
    });
  });

  document.getElementById('bookStaff').innerHTML =
    `<option value="">Qualquer profissional disponível</option>` +
    staff.map((m) => `<option value="${m.id}">${m.name} (${m.role})</option>`).join('');

  document.getElementById('bookDate').value = new Date().toISOString().slice(0, 10);
  updateBookingSummary();
}

/**
 * Calcula e exibe o resumo em tempo real (quantidade, duração total e valor total).
 * @returns {{ ids: Array<number>, totalDuration: number, totalPrice: number }}
 */
function updateBookingSummary() {
  const checked = [...document.querySelectorAll('.srv-check:checked')];
  const ids = checked.map((c) => Number(c.value));
  const rawPrice = checked.reduce((acc, c) => acc + Number(c.dataset.price || 0), 0);
  const totalDuration = checked.reduce((acc, c) => acc + Number(c.dataset.duration || 45), 0);
  const totalPrice = appliedCoupon
    ? Number((rawPrice * (1 - Number(appliedCoupon.discount_percent) / 100)).toFixed(2))
    : rawPrice;

  document.getElementById('summaryCount').textContent =
    `${ids.length} procedimento(s) • ⏱ ${totalDuration || 0} min`;
  document.getElementById('summaryTotal').textContent = appliedCoupon
    ? `Total: ${formatBRL(totalPrice)} (-${appliedCoupon.discount_percent}%)`
    : `Total: ${formatBRL(totalPrice)}`;
  return { ids, totalDuration: totalDuration || 45, totalPrice };
}

/**
 * Consulta a disponibilidade real na API e renderiza as pílulas de horário (Disponível / Ocupado).
 */
async function refreshAvailability() {
  const date = document.getElementById('bookDate').value || new Date().toISOString().slice(0, 10);
  const staffId = document.getElementById('bookStaff').value;
  const { totalDuration } = updateBookingSummary();

  const params = new URLSearchParams({ date, duration: String(totalDuration) });
  if (staffId) params.set('staff_id', staffId);

  const resp = await fetch(`/api/public/availability?${params.toString()}`);
  const data = await resp.json();
  const wrap = document.getElementById('timeSlotPills');
  const currentVal = document.getElementById('bookTime').value;

  wrap.innerHTML = data.slots
    .map((slot) => {
      const icon = slot.period === 'Manhã' ? '☀️' : slot.period === 'Tarde' ? '🌤️' : '🌙';
      const isActive = slot.available && slot.time === currentVal;
      return `<button type="button" class="slot-pill ${isActive ? 'active' : ''}" data-time="${slot.time}" ${slot.available ? '' : 'disabled title="Horário ocupado"'}>${icon} ${slot.time}</button>`;
    })
    .join('');

  const firstFree = data.slots.find((s) => s.available);
  document.getElementById('waitlistBox').classList.toggle('hidden', Boolean(firstFree));
  if (!data.slots.some((s) => s.available && s.time === currentVal)) {
    document.getElementById('bookTime').value = firstFree ? firstFree.time : '';
    if (firstFree) {
      wrap.querySelector(`[data-time="${firstFree.time}"]`)?.classList.add('active');
    }
  }

  wrap.querySelectorAll('.slot-pill:not(:disabled)').forEach((pill) => {
    pill.addEventListener('click', () => {
      wrap.querySelectorAll('.slot-pill').forEach((p) => p.classList.remove('active'));
      pill.classList.add('active');
      document.getElementById('bookTime').value = pill.dataset.time;
    });
  });
}

/**
 * Abre o modal de agendamento, opcionalmente pré-selecionando um procedimento.
 * @param {string|number} [preselectedServiceId] - ID do serviço clicado.
 */
function openBookingModal(preselectedServiceId) {
  document.querySelectorAll('.srv-check').forEach((chk) => {
    chk.checked = preselectedServiceId ? String(chk.value) === String(preselectedServiceId) : false;
  });
  if (!preselectedServiceId) {
    const first = document.querySelector('.srv-check');
    if (first) first.checked = true;
  }
  updateBookingSummary();
  refreshAvailability();
  document.getElementById('bookingForm').classList.remove('hidden');
  document.getElementById('bookingSuccessBox').classList.add('hidden');
  document.getElementById('bookingModal').classList.add('open');
}

// Eventos de Interface
document.getElementById('headerCtaBtn').addEventListener('click', () => openBookingModal());
document.getElementById('heroPrimaryCta').addEventListener('click', () => openBookingModal());
document.getElementById('aboutCtaBtn').addEventListener('click', () => openBookingModal());
document.getElementById('mobileStickyBook').addEventListener('click', () => openBookingModal());

document.getElementById('openLoyaltyBtn').addEventListener('click', () => {
  document.getElementById('loyaltyModal').classList.add('open');
});
document.getElementById('closeLoyaltyModal').addEventListener('click', () => {
  document.getElementById('loyaltyModal').classList.remove('open');
});
async function loadClientPortal(phone) {
  const resp = await fetch(`/api/public/client-portal?phone=${encodeURIComponent(phone)}`);
  const data = await resp.json();
  const box = document.getElementById('loyaltyResult');
  box.classList.remove('hidden');

  if (!data.found) {
    box.innerHTML = `<strong>Nenhum histórico encontrado para este número</strong><p>Faça seu primeiro agendamento online para acompanhar seus horários e acumular pontos!</p>`;
    return;
  }

  const apptsHtml = data.appointments.length === 0
    ? '<p style="margin-top:8px;opacity:0.8;">Você ainda não possui agendamentos.</p>'
    : data.appointments
        .map(
          (a) => `<div style="text-align:left;padding:10px;border:1px solid var(--border);border-radius:10px;margin-top:8px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${a.appointment_date.split('-').reverse().join('/')} às ${a.appointment_time}</strong>
              <span style="font-size:0.75rem;text-transform:uppercase;color:var(--primary);font-weight:700;">${a.status}</span>
            </div>
            <div style="font-size:0.86rem;margin:4px 0;">${a.service_name} • ${a.staff_name}</div>
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong>${formatBRL(a.price)}</strong>
              ${(a.status === 'pendente' || a.status === 'confirmado') ? `<button type="button" class="btn-outline btn-sm cancel-client-appt" data-id="${a.id}" style="padding:4px 10px;font-size:0.75rem;">Cancelar</button>` : ''}
            </div>
          </div>`
        )
        .join('');

  box.innerHTML = `
    <strong>Olá, ${data.client.firstName}! (Nível ${data.client.tier})</strong>
    <span class="loyalty-points-big">⭐ ${data.client.points} pontos</span>
    <div style="margin-top:12px;max-height:240px;overflow-y:auto;">${apptsHtml}</div>
  `;

  box.querySelectorAll('.cancel-client-appt').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await fetch(`/api/public/client-portal/appointments/${btn.dataset.id}/cancel`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone })
      });
      loadClientPortal(phone);
    });
  });
}

document.getElementById('loyaltyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const phone = document.getElementById('loyaltyPhone').value;
  await loadClientPortal(phone);
});

document.getElementById('applyCouponBtn').addEventListener('click', async () => {
  const code = document.getElementById('bookCoupon').value.trim();
  const fb = document.getElementById('couponFeedback');
  if (!code) {
    appliedCoupon = null;
    fb.textContent = '';
    updateBookingSummary();
    return;
  }
  const resp = await fetch(`/api/public/coupons/validate?code=${encodeURIComponent(code)}`);
  const data = await resp.json();
  if (resp.ok && data.valid) {
    appliedCoupon = data;
    fb.textContent = `✓ Cupom ${data.code} aplicado: ${data.discount_percent}% OFF (${data.description})`;
  } else {
    appliedCoupon = null;
    fb.textContent = data.error || 'Cupom inválido.';
  }
  updateBookingSummary();
});

document.getElementById('bookStaff').addEventListener('change', refreshAvailability);
document.getElementById('bookDate').addEventListener('change', refreshAvailability);

// Concierge Digital IA ao Vivo no Site Público
document.getElementById('conciergeToggleBtn').addEventListener('click', () => {
  document.getElementById('conciergeWidget').classList.toggle('hidden');
});
document.getElementById('conciergeCloseBtn').addEventListener('click', () => {
  document.getElementById('conciergeWidget').classList.add('hidden');
});
document.getElementById('conciergeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = document.getElementById('conciergeInput');
  const text = input.value.trim();
  if (!text) return;

  const box = document.getElementById('conciergeMessages');
  box.innerHTML += `<div class="c-msg c-user">${text}</div>`;
  input.value = '';
  box.scrollTop = box.scrollHeight;

  try {
    const resp = await fetch('/api/public/whatsapp-webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text, senderName: 'Visitante do Site' })
    });
    const data = await resp.json();
    box.innerHTML += `<div class="c-msg c-bot">${data.reply}</div>`;
  } catch {
    box.innerHTML += `<div class="c-msg c-bot">Desculpe, no momento você pode nos chamar diretamente no botão WhatsApp abaixo!</div>`;
  }
  box.scrollTop = box.scrollHeight;
});
document.getElementById('closeBookingModal').addEventListener('click', () => {
  document.getElementById('bookingModal').classList.remove('open');
});
document.getElementById('closeLightbox').addEventListener('click', () => {
  document.getElementById('lightboxModal').classList.remove('open');
});
document.getElementById('mobileMenuBtn').addEventListener('click', () => {
  document.getElementById('navLinks').classList.toggle('open');
});
document.getElementById('newBookingResetBtn').addEventListener('click', () => openBookingModal());

// Submissão do Agendamento Online
document.getElementById('bookingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('submitBookingBtn');
  btn.disabled = true;
  btn.textContent = 'Processando...';

  try {
    const { ids } = updateBookingSummary();
    if (ids.length === 0) throw new Error('Selecione ao menos um procedimento.');
    const chosenTime = document.getElementById('bookTime').value;
    if (!chosenTime) throw new Error('Não há horário disponível para esta combinação. Tente outra data.');

    const payload = {
      service_ids: ids,
      staff_id: document.getElementById('bookStaff').value || null,
      appointment_date: document.getElementById('bookDate').value,
      appointment_time: chosenTime,
      client_name: document.getElementById('bookName').value,
      client_phone: document.getElementById('bookPhone').value,
      coupon_code: appliedCoupon?.code || '',
      notes: document.getElementById('bookNotes').value
    };

    const resp = await fetch('/api/public/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Erro ao registrar agendamento.');

    document.getElementById('bookingForm').classList.add('hidden');
    document.getElementById('bookingSuccessBox').classList.remove('hidden');
    document.getElementById('bookingSuccessMsg').textContent =
      `${data.appointment.service_name} reservado para ${data.appointment.appointment_date.split('-').reverse().join('/')} às ${data.appointment.appointment_time}.`;

    const waBtn = document.getElementById('bookingWaConfirmBtn');
    if (data.automation?.waMeLink) {
      waBtn.href = data.automation.waMeLink;
      waBtn.classList.remove('hidden');
    } else {
      waBtn.classList.add('hidden');
    }
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirmar Agendamento';
  }
});

document.getElementById('openGiftCardBtn').addEventListener('click', () => {
  document.getElementById('giftCardForm').classList.remove('hidden');
  document.getElementById('giftCardResult').classList.add('hidden');
  document.getElementById('giftCardModal').classList.add('open');
});
document.getElementById('closeGiftCardModal').addEventListener('click', () => {
  document.getElementById('giftCardModal').classList.remove('open');
});
document.getElementById('giftCardForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const resp = await fetch('/api/public/gift-cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient_name: document.getElementById('gcRecipient').value,
      sender_name: document.getElementById('gcSender').value,
      amount: document.getElementById('gcAmount').value,
      message: document.getElementById('gcMessage').value
    })
  });
  const data = await resp.json();
  if (!resp.ok) return alert(data.error || 'Erro ao gerar vale-presente.');
  document.getElementById('giftCardForm').classList.add('hidden');
  document.getElementById('giftCardResult').classList.remove('hidden');
  document.getElementById('gcResultCode').textContent = `Código: ${data.giftCard.code}`;
  document.getElementById('gcResultMsg').textContent = `Vale-Presente de ${formatBRL(data.giftCard.amount)} para ${data.giftCard.recipient_name}.`;
  document.getElementById('gcWaBtn').href = data.waMeLink;
});

loadSite();

// =========================================================================
// CARRINHO DE COMPRAS (E-COMMERCE) & RASTREAMENTO 4 FASES
// =========================================================================

function addToCart(productId) {
  const prod = (siteData?.products || []).find((p) => p.id === productId);
  if (!prod) return;
  const existing = cart.find((i) => i.product_id === productId);
  if (existing) {
    if (existing.qty < prod.stock_qty) existing.qty += 1;
  } else {
    cart.push({ product_id: prod.id, name: prod.name, price: prod.price, maxStock: prod.stock_qty, qty: 1 });
  }
  renderCart();
  openCartDrawer();
}

function openCartDrawer() {
  document.getElementById('cartCheckoutForm').classList.remove('hidden');
  document.getElementById('cartSuccessBox').classList.add('hidden');
  document.getElementById('cartBackdrop').classList.remove('hidden');
  document.getElementById('cartDrawer').classList.remove('hidden');
}

function closeCartDrawer() {
  document.getElementById('cartBackdrop').classList.add('hidden');
  document.getElementById('cartDrawer').classList.add('hidden');
}

function renderCart() {
  const totalQty = cart.reduce((acc, i) => acc + i.qty, 0);
  document.getElementById('cartBadgeCount').textContent = String(totalQty);

  const subtotal = cart.reduce((acc, i) => acc + i.price * i.qty, 0);
  const deliveryType = document.getElementById('cartDeliveryType').value;
  const freeGoal = 200;
  const missing = Math.max(0, freeGoal - subtotal);
  document.getElementById('freeShipText').textContent = missing === 0
    ? '🎉 Você desbloqueou Frete Grátis para entrega em casa!'
    : `Faltam ${formatBRL(missing)} para ganhar Frete Grátis!`;
  document.getElementById('freeShipFill').style.width = `${Math.min(100, Math.round((subtotal / freeGoal) * 100))}%`;

  const listEl = document.getElementById('cartItemsList');
  if (cart.length === 0) {
    listEl.innerHTML = '<p style="opacity:0.7;font-size:0.86rem;">Seu carrinho está vazio. Adicione produtos da nossa vitrine!</p>';
  } else {
    listEl.innerHTML = cart
      .map(
        (it, idx) => `<div class="cart-item-row">
          <div><strong>${it.name}</strong><br/><small>${formatBRL(it.price)} un.</small></div>
          <div class="cart-qty-ctrl">
            <button type="button" class="c-dec" data-idx="${idx}">-</button>
            <span>${it.qty}</span>
            <button type="button" class="c-inc" data-idx="${idx}">+</button>
          </div>
        </div>`
      )
      .join('');
    listEl.querySelectorAll('.c-dec').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.idx);
        cart[idx].qty -= 1;
        if (cart[idx].qty <= 0) cart.splice(idx, 1);
        renderCart();
      });
    });
    listEl.querySelectorAll('.c-inc').forEach((b) => {
      b.addEventListener('click', () => {
        const idx = Number(b.dataset.idx);
        if (cart[idx].qty < cart[idx].maxStock) cart[idx].qty += 1;
        renderCart();
      });
    });
  }

  const fee = deliveryType === 'retirada' || subtotal >= freeGoal || subtotal === 0 ? 0 : 15;
  document.getElementById('cartTotalsBox').innerHTML = `
    <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${formatBRL(subtotal)}</span></div>
    <div style="display:flex;justify-content:space-between;"><span>Entrega</span><span>${fee === 0 ? 'Grátis' : formatBRL(fee)}</span></div>
    <div style="display:flex;justify-content:space-between;font-weight:700;font-size:1.05rem;margin-top:4px;"><span>Total</span><span>${formatBRL(subtotal + fee)}</span></div>
  `;
}

function renderOrderTimelineHtml(status) {
  const steps = [
    { key: 'recebido', label: '1. Recebido' },
    { key: 'separando', label: '2. Separando' },
    { key: 'saiu_entrega', label: '3. Em Rota' },
    { key: 'entregue', label: '4. Entregue' }
  ];
  const currentIdx = steps.findIndex((s) => s.key === status);
  return `<div class="tracking-timeline">
    ${steps.map((s, idx) => `<div class="track-step ${idx <= currentIdx ? 'done' : ''}">${s.label}</div>`).join('')}
  </div>`;
}

document.getElementById('openCartBtn').addEventListener('click', openCartDrawer);
document.getElementById('closeCartBtn').addEventListener('click', closeCartDrawer);
document.getElementById('cartBackdrop').addEventListener('click', closeCartDrawer);
document.getElementById('cartDeliveryType').addEventListener('change', () => {
  const isDelivery = document.getElementById('cartDeliveryType').value === 'entrega';
  document.getElementById('cartAddressGroup').classList.toggle('hidden', !isDelivery);
  renderCart();
});

document.getElementById('cartCheckoutForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (cart.length === 0) return alert('Adicione pelo menos um produto ao carrinho.');
  const resp = await fetch('/api/public/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: document.getElementById('cartClientName').value,
      client_phone: document.getElementById('cartClientPhone').value,
      delivery_type: document.getElementById('cartDeliveryType').value,
      delivery_address: document.getElementById('cartAddress').value,
      payment_method: document.getElementById('cartPaymentMethod').value,
      items: cart.map((c) => ({ product_id: c.product_id, qty: c.qty }))
    })
  });
  const data = await resp.json();
  if (!resp.ok) return alert(data.error || 'Erro ao finalizar pedido.');

  cart = [];
  renderCart();
  loadSite();
  document.getElementById('cartCheckoutForm').classList.add('hidden');
  document.getElementById('cartSuccessBox').classList.remove('hidden');
  document.getElementById('cartOrderCodeTitle').textContent = `Pedido ${data.order.order_code} Confirmado!`;
  document.getElementById('orderTrackingTimeline').innerHTML = renderOrderTimelineHtml(data.order.status);
  document.getElementById('cartOrderWaBtn').href = data.waMeLink;
});

document.getElementById('trackOrderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = document.getElementById('trackOrderCode').value.trim();
  const resp = await fetch(`/api/public/orders/track?code=${encodeURIComponent(code)}`);
  const data = await resp.json();
  const box = document.getElementById('trackOrderResult');
  box.classList.remove('hidden');
  if (!resp.ok) {
    box.innerHTML = `<p style="color:#ef4444;font-size:0.85rem;">${data.error}</p>`;
    return;
  }
  box.innerHTML = `
    <div style="padding:10px;border:1px solid var(--border);border-radius:10px;background:var(--bg);">
      <strong>Pedido ${data.order.order_code} — ${formatBRL(data.order.total)}</strong>
      ${renderOrderTimelineHtml(data.order.status)}
    </div>
  `;
});

renderCart();

// Sincronização em tempo real (SSE): reflete alterações do Dashboard imediatamente no site aberto
if ('EventSource' in window) {
  const evtSource = new EventSource('/api/public/events');
  evtSource.addEventListener('site-updated', () => {
    loadSite();
  });
}

document.getElementById('openReviewBtn').addEventListener('click', () => {
  document.getElementById('reviewModal').classList.add('open');
});
document.getElementById('closeReviewModal').addEventListener('click', () => {
  document.getElementById('reviewModal').classList.remove('open');
});
document.getElementById('reviewForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const resp = await fetch('/api/public/testimonials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      author_name: document.getElementById('revAuthor').value,
      rating: document.getElementById('revRating').value,
      service_label: document.getElementById('revService').value,
      content: document.getElementById('revContent').value
    })
  });
  if (resp.ok) {
    e.target.reset();
    document.getElementById('reviewModal').classList.remove('open');
    loadSite();
  }
});

document.getElementById('joinWaitlistBtn').addEventListener('click', async () => {
  const client_name = document.getElementById('bookName').value.trim();
  const client_phone = document.getElementById('bookPhone').value.trim();
  if (!client_name || !client_phone) {
    return alert('Preencha seu Nome e WhatsApp antes de entrar na Lista de Espera.');
  }
  const resp = await fetch('/api/public/waitlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name,
      client_phone,
      desired_date: document.getElementById('bookDate').value,
      staff_name: document.getElementById('bookStaff').selectedOptions[0]?.text || 'Qualquer disponível'
    })
  });
  if (resp.ok) {
    alert('Você entrou na Lista de Espera! Avisaremos no seu WhatsApp assim que surgir uma vaga.');
    document.getElementById('bookingModal').classList.remove('open');
  }
});
