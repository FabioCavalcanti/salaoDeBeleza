/**
 * @fileoverview Serviço do Agente de Automações & Atendimento Inteligente via WhatsApp.
 * Gerencia renderização de templates dinâmicos, geração de links `wa.me`,
 * disparos via Evolution API / WhatsApp Cloud API / Webhook e triagem inteligente 24/7.
 */

/**
 * Formata um número de telefone brasileiro para o padrão internacional somente dígitos (`55...`).
 * @param {string} phone - Número de telefone digitado pelo cliente.
 * @returns {string} Telefone normalizado apenas com dígitos.
 */
export function normalizePhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('55') && digits.length >= 12) return digits;
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return digits;
}

/**
 * Substitui marcadores `{{variavel}}` dentro de um template de mensagem pelos dados reais.
 * @param {string} template - Texto base do fluxo de automação.
 * @param {Record<string, string|number>} variables - Dicionário com valores do agendamento e da marca.
 * @returns {string} Mensagem final pronta para envio ao cliente.
 */
export function renderTemplate(template, variables = {}) {
  let result = String(template || '');
  for (const [key, val] of Object.entries(variables)) {
    const pattern = new RegExp(`{{\\s*${key}\\s*}}`, 'gi');
    result = result.replace(pattern, String(val ?? ''));
  }
  return result;
}

/**
 * Constrói uma URL oficial `https://wa.me` com mensagem pré-preenchida e codificada.
 * @param {string} phone - Telefone de destino.
 * @param {string} message - Texto da mensagem.
 * @returns {string} Link pronto para abertura no WhatsApp Web ou App Mobile.
 */
export function buildWaMeLink(phone, message) {
  const cleanPhone = normalizePhone(phone);
  const encodedMsg = encodeURIComponent(message || '');
  return `https://wa.me/${cleanPhone}?text=${encodedMsg}`;
}

/**
 * Lê as configurações atuais do site e do provedor WhatsApp diretamente do banco SQLite.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco de dados.
 * @returns {Record<string, any>} Objeto estruturado com todas as seções de configuração.
 */
export function loadSettingsMap(db) {
  const rows = db.prepare('SELECT key, value FROM site_settings').all();
  const map = {};
  for (const row of rows) {
    try {
      map[row.key] = JSON.parse(row.value);
    } catch {
      map[row.key] = row.value;
    }
  }
  return map;
}

/**
 * Executa um fluxo de automação configurado, enviando a mensagem pelo provedor ativo
 * (Evolution API, Cloud API, Webhook ou modo Simulação/Link Direto) e gravando o log de auditoria.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @param {string} flowKey - Chave identificadora do fluxo (ex: `confirmacao_imediata`).
 * @param {object} context - Dados do destinatário e do agendamento.
 * @returns {Promise<object>} Resultado da execução com status, mensagem gerada e link `wa.me`.
 */
export async function triggerAutomationFlow(db, flowKey, context) {
  const flow = db
    .prepare('SELECT * FROM automation_flows WHERE flow_key = ?')
    .get(flowKey);

  if (!flow || !flow.active) {
    return { skipped: true, reason: 'Fluxo inativo ou inexistente.' };
  }

  const settings = loadSettingsMap(db);
  const brandName = settings.brand?.name || 'AuraStudio Pro';
  const waConfig = settings.whatsapp || {};

  const formattedDate = context.appointment_date
    ? context.appointment_date.split('-').reverse().join('/')
    : '';

  const message = renderTemplate(flow.template_message, {
    nome: context.client_name || 'Cliente',
    servico: context.service_name || 'Atendimento',
    profissional: context.staff_name || 'Nossa Equipe',
    data: formattedDate,
    hora: context.appointment_time || '',
    valor: Number(context.price || 0).toFixed(2).replace('.', ','),
    marca: brandName
  });

  const phone = normalizePhone(context.client_phone);
  const provider = waConfig.provider || 'wa_me';
  let status = 'registrado_link';

  if (provider === 'evolution' && waConfig.apiUrl && waConfig.apiToken && phone) {
    try {
      const endpoint = `${waConfig.apiUrl.replace(/\/$/, '')}/message/sendText/${waConfig.instanceName || 'default'}`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: waConfig.apiToken
        },
        body: JSON.stringify({ number: phone, text: message })
      });
      status = resp.ok ? 'enviado_api' : `erro_api_${resp.status}`;
    } catch {
      status = 'erro_conexao_api';
    }
  } else if (provider === 'webhook' && waConfig.apiUrl && phone) {
    try {
      const resp = await fetch(waConfig.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(waConfig.apiToken ? { Authorization: `Bearer ${waConfig.apiToken}` } : {})
        },
        body: JSON.stringify({
          event: flow.trigger_event,
          flowKey,
          phone,
          clientName: context.client_name,
          message
        })
      });
      status = resp.ok ? 'enviado_webhook' : `erro_webhook_${resp.status}`;
    } catch {
      status = 'erro_conexao_webhook';
    }
  } else if (provider === 'cloud_api' && waConfig.apiUrl && waConfig.apiToken && phone) {
    try {
      const resp = await fetch(waConfig.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${waConfig.apiToken}`
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: message }
        })
      });
      status = resp.ok ? 'enviado_cloud_api' : `erro_cloud_${resp.status}`;
    } catch {
      status = 'erro_conexao_cloud';
    }
  }

  db.prepare(`
    INSERT INTO automation_logs (flow_key, recipient_name, recipient_phone, message_sent, provider, status)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(flowKey, context.client_name || 'Cliente', phone, message, provider, status);

  return {
    skipped: false,
    flowKey,
    provider,
    status,
    message,
    waMeLink: buildWaMeLink(phone || settings.contact?.whatsapp, message)
  };
}

/**
 * Processa uma mensagem recebida pelo Agente Inteligente de WhatsApp (usado no webhook
 * e no Simulador ao Vivo do Dashboard), identificando intenções, preços, horários e
 * escalonamento automático para atendimento humano em casos sensíveis.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @param {string} incomingText - Mensagem enviada pelo cliente.
 * @param {string} [senderName='Visitante'] - Nome do contato.
 * @returns {object} Resposta gerada pelo agente, intenção detectada e flag de escalonamento.
 */
export function simulateBotReply(db, incomingText, senderName = 'Visitante') {
  const text = String(incomingText || '').toLowerCase().trim();
  const settings = loadSettingsMap(db);
  const brandName = settings.brand?.name || 'AuraStudio Pro';
  const contact = settings.contact || {};

  // Escalonamento humano prioritário para reclamações, alergias ou reembolsos
  const escalationKeywords = ['reclama', 'alergia', 'reembolso', 'estorno', 'gerente', 'atendente', 'humano', 'problema'];
  if (escalationKeywords.some((kw) => text.includes(kw))) {
    return {
      intent: 'escalonamento_humano',
      escalate: true,
      reply: `Entendido, *${senderName}*! Já estou transferindo sua conversa com prioridade para nossa equipe de atendimento humano na *${brandName}*. Um especialista responderá em instantes.`
    };
  }

  // Confirmação ou reagendamento rápido
  if (text === '1' || text.includes('confirmar')) {
    return {
      intent: 'confirmacao_presenca',
      escalate: false,
      reply: `Perfeito, *${senderName}*! ✅ Sua presença está confirmada em *${brandName}*. Estamos preparando tudo para receber você!`
    };
  }

  if (text === '2' || text.includes('reagendar') || text.includes('remarcar')) {
    return {
      intent: 'reagendamento',
      escalate: false,
      reply: `Sem problemas, *${senderName}*! 📅 Me informe o novo dia e horário de sua preferência ou acesse nosso calendário online para escolher na hora.`
    };
  }

  // Consulta de serviços, procedimentos ou valores
  if (text.includes('preço') || text.includes('preco') || text.includes('valor') || text.includes('serviço') || text.includes('servico') || text.includes('procedimento') || text.includes('corte') || text.includes('barba')) {
    const activeServices = db
      .prepare('SELECT name, price, duration_minutes FROM services WHERE active = 1 ORDER BY featured DESC, id ASC LIMIT 5')
      .all();

    const listText = activeServices
      .map((s) => `• *${s.name}* — R$ ${Number(s.price).toFixed(2).replace('.', ',')}`)
      .join('\n');

    return {
      intent: 'consulta_catalogo',
      escalate: false,
      reply: `Aqui estão nossos principais destaques em *${brandName}*:\n\n${listText}\n\nDeseja agendar algum deles? Basta me dizer o nome e o melhor horário!`
    };
  }

  // Localização e horário de funcionamento
  if (text.includes('endereço') || text.includes('endereco') || text.includes('onde') || text.includes('horário') || text.includes('horario') || text.includes('aberto')) {
    return {
      intent: 'informacoes_unidade',
      escalate: false,
      reply: `📍 *Endereço:* ${contact.address || 'Consulte nossa unidade'}\n⏰ *Funcionamento:* ${contact.openingHours || 'Seg a Sáb'}\n📞 *Telefone:* ${contact.phone || ''}`
    };
  }

  // Agendamento / Reserva
  if (text.includes('agendar') || text.includes('reservar') || text.includes('marcar') || text.includes('vaga')) {
    return {
      intent: 'intencao_agendamento',
      escalate: false,
      reply: `Que ótimo, *${senderName}*! ✨ Para agilizar seu agendamento na *${brandName}*, me diga:\n1️⃣ Qual serviço ou procedimento deseja\n2️⃣ Qual dia e horário prefere\n\nOu se preferir, finalize direto em nosso site com confirmação imediata!`
    };
  }

  // Saudação padrão / Menu inicial
  return {
    intent: 'menu_boas_vindas',
    escalate: false,
    reply: `Olá *${senderName}*! 👋 Sou o Assistente Virtual da *${brandName}*.\nComo posso ajudar você hoje?\n\n• Digite *Serviços* ou *Valores* para ver nosso catálogo\n• Digite *Agendar* para marcar um horário ou reserva\n• Digite *Endereço* para ver localização e horários\n• Digite *Atendente* para falar com nossa equipe`
  };
}
