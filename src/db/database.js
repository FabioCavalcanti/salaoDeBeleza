/**
 * @fileoverview Camada de Banco de Dados SQLite utilizando o módulo nativo `node:sqlite`.
 * Responsável por inicializar a conexão, criar o esquema relacional completo,
 * aplicar índices de performance e popular dados iniciais (seed) para uso imediato.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

let dbInstance = null;

/**
 * Gera um hash seguro de senha utilizando PBKDF2/scrypt com salt aleatório.
 * @param {string} password - Senha em texto puro fornecida pelo usuário.
 * @returns {string} Hash formatado como `salt:hashHex` para armazenamento seguro.
 */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

/**
 * Verifica se uma senha em texto puro corresponde ao hash armazenado usando comparação constante.
 * @param {string} password - Senha digitada no login.
 * @param {string} storedHash - Hash salvo no banco no formato `salt:hashHex`.
 * @returns {boolean} Verdadeiro se a senha for válida, falso caso contrário.
 */
export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuffer = Buffer.from(keyHex, 'hex');
  const derivedBuffer = crypto.scryptSync(password, salt, 64);
  if (keyBuffer.length !== derivedBuffer.length) return false;
  return crypto.timingSafeEqual(keyBuffer, derivedBuffer);
}

/**
 * Inicializa e retorna a instância única (Singleton) do banco de dados SQLite.
 * Cria o diretório de dados caso não exista e habilita modo WAL e chaves estrangeiras.
 * @param {string} [customPath] - Caminho opcional para o arquivo SQLite (útil em testes).
 * @returns {DatabaseSync} Instância pronta do banco de dados.
 */
export function getDb(customPath) {
  if (dbInstance && !customPath) return dbInstance;

  const dbPath = customPath || process.env.DB_PATH || './data/database.sqlite';
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  createSchema(db);
  seedInitialData(db);

  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

/**
 * Cria todas as tabelas e índices necessários para o funcionamento da plataforma.
 * @param {DatabaseSync} db - Instância ativa do banco SQLite.
 */
function createSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      staff_id INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS site_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      duration_minutes INTEGER NOT NULL DEFAULT 45,
      commission_rate REAL NOT NULL DEFAULT 40,
      image_url TEXT NOT NULL DEFAULT '',
      segment TEXT NOT NULL DEFAULT 'barbearia',
      featured INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      photo_url TEXT NOT NULL DEFAULT '',
      commission_rate REAL NOT NULL DEFAULT 45,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      birth_date TEXT NOT NULL DEFAULT '',
      preferences TEXT NOT NULL DEFAULT '',
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      last_visit TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER,
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      service_id INTEGER,
      service_name TEXT NOT NULL,
      staff_id INTEGER,
      staff_name TEXT NOT NULL DEFAULT 'Qualquer disponível',
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      end_time TEXT NOT NULL DEFAULT '',
      duration_minutes INTEGER NOT NULL DEFAULT 45,
      services_json TEXT NOT NULL DEFAULT '[]',
      end_date TEXT NOT NULL DEFAULT '',
      guests INTEGER NOT NULL DEFAULT 1,
      price REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pendente',
      notes TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'site',
      reminder_sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
      FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL,
      FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('receita', 'despesa', 'comissao', 'sangria', 'suprimento')),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'PIX',
      reference_date TEXT NOT NULL,
      appointment_id INTEGER,
      staff_id INTEGER,
      payout_status TEXT NOT NULL DEFAULT 'pendente',
      paid_at TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS cash_registers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      opened_by TEXT NOT NULL,
      opening_balance REAL NOT NULL DEFAULT 0,
      closing_balance REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'aberto',
      notes TEXT NOT NULL DEFAULT '',
      opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      closed_at TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS gallery (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Geral',
      image_url TEXT NOT NULL,
      before_url TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      contact_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Cosméticos & Barbearia',
      notes TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Home Care',
      price REAL NOT NULL DEFAULT 0,
      cost_price REAL NOT NULL DEFAULT 0,
      stock_qty INTEGER NOT NULL DEFAULT 0,
      min_stock INTEGER NOT NULL DEFAULT 3,
      supplier_id INTEGER,
      image_url TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS stock_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      supplier_id INTEGER,
      qty_added INTEGER NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      invoice_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      supplier_id INTEGER NOT NULL,
      items_json TEXT NOT NULL,
      total_estimated REAL NOT NULL DEFAULT 0,
      channel TEXT NOT NULL DEFAULT 'whatsapp_email',
      status TEXT NOT NULL DEFAULT 'enviado',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS schedule_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER,
      block_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT 'Folga / Bloqueio',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS membership_plans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      billing_cycle TEXT NOT NULL DEFAULT 'Mensal',
      benefits TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS gift_cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      recipient_name TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'ativo',
      message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS anamnesis_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      staff_name TEXT NOT NULL DEFAULT '',
      skin_hair_type TEXT NOT NULL DEFAULT '',
      allergies TEXT NOT NULL DEFAULT '',
      technical_formula TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS store_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT UNIQUE NOT NULL,
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      delivery_type TEXT NOT NULL DEFAULT 'entrega',
      delivery_address TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'PIX',
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      delivery_fee REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'recebido',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS waitlist (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_name TEXT NOT NULL,
      client_phone TEXT NOT NULL,
      desired_date TEXT NOT NULL,
      service_name TEXT NOT NULL DEFAULT '',
      staff_name TEXT NOT NULL DEFAULT 'Qualquer disponível',
      status TEXT NOT NULL DEFAULT 'aguardando',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      discount_percent REAL NOT NULL DEFAULT 10,
      description TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS testimonials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_name TEXT NOT NULL,
      service_label TEXT NOT NULL DEFAULT '',
      rating INTEGER NOT NULL DEFAULT 5,
      content TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS faqs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS automation_flows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      flow_key TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      trigger_event TEXT NOT NULL,
      description TEXT NOT NULL,
      delay_minutes INTEGER NOT NULL DEFAULT 0,
      template_message TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS automation_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      flow_key TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      recipient_phone TEXT NOT NULL,
      message_sent TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'simulacao',
      status TEXT NOT NULL DEFAULT 'enviado',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(appointment_date);
    CREATE INDEX IF NOT EXISTS idx_appointments_status ON appointments(status);
    CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(reference_date);
    CREATE INDEX IF NOT EXISTS idx_clients_phone ON clients(phone);
  `);

  // Migração segura para bancos já existentes: garante colunas da agenda multi-procedimentos e galeria Antes/Depois
  const cols = db.prepare('PRAGMA table_info(appointments)').all().map((c) => c.name);
  if (!cols.includes('end_time')) db.exec("ALTER TABLE appointments ADD COLUMN end_time TEXT NOT NULL DEFAULT ''");
  if (!cols.includes('duration_minutes')) db.exec('ALTER TABLE appointments ADD COLUMN duration_minutes INTEGER NOT NULL DEFAULT 45');
  if (!cols.includes('services_json')) db.exec("ALTER TABLE appointments ADD COLUMN services_json TEXT NOT NULL DEFAULT '[]'");

  const galCols = db.prepare('PRAGMA table_info(gallery)').all().map((c) => c.name);
  if (!galCols.includes('before_url')) db.exec("ALTER TABLE gallery ADD COLUMN before_url TEXT NOT NULL DEFAULT ''");

  const txCols = db.prepare('PRAGMA table_info(transactions)').all().map((c) => c.name);
  if (!txCols.includes('payout_status')) db.exec("ALTER TABLE transactions ADD COLUMN payout_status TEXT NOT NULL DEFAULT 'pendente'");
  if (!txCols.includes('paid_at')) db.exec("ALTER TABLE transactions ADD COLUMN paid_at TEXT NOT NULL DEFAULT ''");

  const prodCols = db.prepare('PRAGMA table_info(products)').all().map((c) => c.name);
  if (!prodCols.includes('cost_price')) db.exec('ALTER TABLE products ADD COLUMN cost_price REAL NOT NULL DEFAULT 0');
  if (!prodCols.includes('supplier_id')) db.exec('ALTER TABLE products ADD COLUMN supplier_id INTEGER');

  const usrCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!usrCols.includes('staff_id')) db.exec('ALTER TABLE users ADD COLUMN staff_id INTEGER');
}

/**
 * Popula o banco de dados com configurações iniciais, usuário administrador,
 * catálogo multi-segmento, equipe, clientes, agendamentos de exemplo e fluxos do agente WhatsApp.
 * Só executa quando as tabelas principais estão vazias.
 * @param {DatabaseSync} db - Instância ativa do banco SQLite.
 */
function seedInitialData(db) {
  const userCount = db.prepare('SELECT COUNT(*) AS total FROM users').get().total;
  if (userCount === 0) {
    const adminEmail = process.env.ADMIN_DEFAULT_EMAIL || 'admin@aurastudio.com.br';
    const adminPass = process.env.ADMIN_DEFAULT_PASS || 'Admin@2026';
    db.prepare(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
    ).run('Administrador Master', adminEmail, hashPassword(adminPass), 'admin');
  }

  const settingsCount = db.prepare('SELECT COUNT(*) AS total FROM site_settings').get().total;
  if (settingsCount === 0) {
    const defaultSettings = {
      brand: {
        name: 'AuraStudio Club & Estética',
        slogan: 'Excelência em Barbearia, Salão de Beleza, Estética e Spa',
        segment: 'barbearia',
        logoUrl: '',
        faviconUrl: ''
      },
      theme: {
        primary: '#C89B3C',
        secondary: '#18181B',
        accent: '#E5A93C',
        background: '#0F0F12',
        surface: '#1A1A20',
        text: '#F4F4F5',
        fontDisplay: 'Playfair Display',
        fontBody: 'Plus Jakarta Sans'
      },
      hero: {
        badge: 'Tradição, Tecnologia & Alto Padrão',
        title: 'Experiência Exclusiva em Estilo, Beleza e Bem-Estar',
        subtitle: 'Agendamento inteligente em segundos, atendimento VIP e confirmação automática via WhatsApp.',
        ctaText: 'Agendar Agora',
        secondaryCtaText: 'Conhecer Serviços',
        backgroundImage: 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?auto=format&fit=crop&w=1600&q=80'
      },
      about: {
        title: 'Nossa Essência & Padrão de Atendimento',
        description: 'Unimos técnicas clássicas e modernas com um ambiente sofisticado. Seja para um corte de precisão, barba terapia, tratamento estético ou ritual de spa, cada detalhe é pensado para superar expectativas.',
        imageUrl: 'https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=1200&q=80',
        yearsExperience: '12+',
        happyClients: '8.500+',
        ratingScore: '4.9 ★'
      },
      contact: {
        phone: '(11) 99999-8888',
        whatsapp: '5511999998888',
        email: 'contato@aurastudio.com.br',
        address: 'Av. Paulista, 1578 - Bela Vista, São Paulo - SP',
        openingHours: 'Seg a Sáb: 09h às 21h | Dom: 10h às 16h',
        instagram: 'https://instagram.com',
        facebook: 'https://facebook.com',
        mapEmbedUrl: ''
      },
      seo: {
        metaTitle: 'AuraStudio Club | Barbearia, Salão de Beleza, Estética & Spa',
        metaDescription: 'Agende seu horário online com confirmação instantânea no WhatsApp. Cortes, barba terapia, cabelos, estética avançada e spa.',
        keywords: 'barbearia premium, salão de beleza, estética facial, spa, visagismo, agendamento whatsapp',
        ogImage: 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?auto=format&fit=crop&w=1200&q=80',
        googleAnalyticsId: ''
      },
      whatsapp: {
        provider: 'wa_me',
        apiUrl: '',
        apiToken: '',
        instanceName: 'aurastudio-principal',
        webhookSecret: '',
        autoGreeting: 'Olá! Gostaria de agendar um horário ou tirar uma dúvida.',
        botEnabled: true,
        businessHoursOnly: false
      },
      promoBanner: {
        enabled: true,
        text: '✨ Semana VIP: use o cupom BEMVINDO10 e ganhe 10% OFF no seu primeiro agendamento!',
        couponCode: 'BEMVINDO10'
      }
    };

    const insertSetting = db.prepare('INSERT INTO site_settings (key, value) VALUES (?, ?)');
    for (const [key, val] of Object.entries(defaultSettings)) {
      insertSetting.run(key, JSON.stringify(val));
    }
  }

  const servicesCount = db.prepare('SELECT COUNT(*) AS total FROM services').get().total;
  if (servicesCount === 0) {
    const insertService = db.prepare(`
      INSERT INTO services (name, category, description, price, duration_minutes, commission_rate, image_url, segment, featured)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const seedServices = [
      ['Corte Signature & Visagismo', 'Barbearia', 'Análise de perfil facial, corte na tesoura ou máquina, lavagem relaxante e finalização premium.', 85, 45, 50, 'https://images.unsplash.com/photo-1599351431202-1e0f0137899a?auto=format&fit=crop&w=800&q=80', 'barbearia', 1],
      ['Barba Terapia com Toalha Quente', 'Barbearia', 'Modelagem completa com óleos essenciais, vapor de ozônio, toalha quente e pós-barba calmante.', 65, 35, 50, 'https://images.unsplash.com/photo-1621605815971-fbc98d665033?auto=format&fit=crop&w=800&q=80', 'barbearia', 1],
      ['Combo Executivo (Corte + Barba + Sobrancelha)', 'Combos', 'Pacote completo para quem busca praticidade e visual impecável com bebida cortesia.', 135, 75, 45, 'https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=800&q=80', 'barbearia', 1],
      ['Limpeza de Pele Profunda & LED', 'Estética Facial', 'Higienização, extração ultrassônica, máscara revitalizante e fototerapia LED.', 180, 60, 40, 'https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?auto=format&fit=crop&w=800&q=80', 'beleza', 1],
      ['Mechas & Tratamento Reconstrutor', 'Cabelos', 'Colorimetria personalizada com proteção dos fios e escova modelada.', 390, 150, 45, 'https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=800&q=80', 'beleza', 1],
      ['Massagem Relaxante com Pedras Quentes', 'Spa & Terapias', 'Alívio imediato de tensões musculares com aromaterapia e pedras vulcânicas aquecidas.', 220, 60, 45, 'https://images.unsplash.com/photo-1544161515-4ab6ce6db874?auto=format&fit=crop&w=800&q=80', 'spa', 1],
      ['Design de Sobrancelhas & Brow Lamination', 'Sobrancelhas & Cílios', 'Mapeamento facial personalizado, alinhamento dos fios e nutrição intensiva.', 110, 45, 45, 'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?auto=format&fit=crop&w=800&q=80', 'beleza', 1],
      ['Protocolo Facial Rejuvenescedor', 'Estética Avançada', 'Peeling enzimático, radiofrequência e hidratação profunda com ácido hialurônico.', 260, 60, 40, 'https://images.unsplash.com/photo-1512290923902-8a9f81dc236c?auto=format&fit=crop&w=800&q=80', 'estetica', 1]
    ];
    for (const s of seedServices) insertService.run(...s);
  }

  const staffCount = db.prepare('SELECT COUNT(*) AS total FROM staff').get().total;
  if (staffCount === 0) {
    const insertStaff = db.prepare(`
      INSERT INTO staff (name, role, bio, phone, photo_url, commission_rate)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertStaff.run('Rafael Mendes', 'Master Barber & Visagista', 'Especialista em cortes clássicos, degradê navalhado e barba terapia há 10 anos.', '5511999991111', 'https://images.unsplash.com/photo-1534030347209-467a5b0ad3e6?auto=format&fit=crop&w=600&q=80', 50);
    insertStaff.run('Camila Duarte', 'Especialista em Estética & Spa', 'Esteticista graduada com foco em rejuvenescimento facial, drenagem e terapias relaxantes.', '5511999992222', 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=600&q=80', 45);
    insertStaff.run('Lucas Ferreira', 'Hair Stylist & Colorista', 'Especialista em mechas, colorimetria avançada e tratamentos de reconstrução capilar.', '5511999993333', 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=600&q=80', 45);
  }

  const clientsCount = db.prepare('SELECT COUNT(*) AS total FROM clients').get().total;
  if (clientsCount === 0) {
    const insertClient = db.prepare(`
      INSERT INTO clients (name, phone, email, birth_date, preferences, loyalty_points, last_visit)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const today = new Date().toISOString().slice(0, 10);
    insertClient.run('Gabriel Almeida', '5511988881111', 'gabriel@email.com', '1992-05-14', 'Prefere corte fade baixo e café expresso sem açúcar.', 120, today);
    insertClient.run('Mariana Costa', '5511988882222', 'mariana@email.com', '1989-11-22', 'Alergia a lavanda. Gosta de horário pela manhã.', 240, '2026-10-15');
    insertClient.run('Henrique Oliveira', '5511988883333', 'henrique@email.com', '1985-03-08', 'Cliente VIP — prefere toalha quente extra na barba terapia.', 350, today);
  }

  const apptCount = db.prepare('SELECT COUNT(*) AS total FROM appointments').get().total;
  if (apptCount === 0) {
    const today = new Date().toISOString().slice(0, 10);
    const insertAppt = db.prepare(`
      INSERT INTO appointments (client_id, client_name, client_phone, service_id, service_name, staff_id, staff_name, appointment_date, appointment_time, price, status, notes, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertAppt.run(1, 'Gabriel Almeida', '5511988881111', 3, 'Combo Executivo (Corte + Barba + Sobrancelha)', 1, 'Rafael Mendes', today, '10:00', 135, 'concluido', 'Cliente pontual, pagamento no PIX.', 'site');
    insertAppt.run(2, 'Mariana Costa', '5511988882222', 4, 'Limpeza de Pele Profunda & LED', 2, 'Camila Duarte', today, '14:30', 180, 'confirmado', 'Confirmado via WhatsApp.', 'whatsapp');
    insertAppt.run(3, 'Henrique Oliveira', '5511988883333', 1, 'Corte Signature & Visagismo', 1, 'Rafael Mendes', today, '16:30', 85, 'confirmado', 'Atendimento recorrente.', 'site');
  }

  const txCount = db.prepare('SELECT COUNT(*) AS total FROM transactions').get().total;
  if (txCount === 0) {
    const today = new Date().toISOString().slice(0, 10);
    const insertTx = db.prepare(`
      INSERT INTO transactions (type, category, description, amount, payment_method, reference_date, appointment_id, staff_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertTx.run('receita', 'Serviços', 'Combo Executivo - Gabriel Almeida', 135, 'PIX', today, 1, 1);
    insertTx.run('comissao', 'Comissões', 'Comissão Rafael Mendes (45%) - Agendamento #1', 60.75, 'Transferência', today, 1, 1);
    insertTx.run('receita', 'Estética', 'Sinal Limpeza de Pele - Mariana Costa', 90, 'Cartão Crédito', today, 2, 2);
    insertTx.run('despesa', 'Insumos', 'Reposição de óleos essenciais e toalhas', 185, 'Cartão Débito', today, null, null);
  }

  const galleryCount = db.prepare('SELECT COUNT(*) AS total FROM gallery').get().total;
  if (galleryCount === 0) {
    const insertGallery = db.prepare('INSERT INTO gallery (title, category, image_url, before_url, sort_order) VALUES (?, ?, ?, ?, ?)');
    insertGallery.run('Ambiente Barbearia Club', 'Barbearia', 'https://images.unsplash.com/photo-1585747860715-2ba37e788b70?auto=format&fit=crop&w=900&q=80', '', 1);
    insertGallery.run('Transformação Corte & Barba (Antes e Depois)', 'Barbearia', 'https://images.unsplash.com/photo-1622286342621-4bd786c2447c?auto=format&fit=crop&w=900&q=80', 'https://images.unsplash.com/photo-1503951914875-452162b0f3f1?auto=format&fit=crop&w=900&q=80', 2);
    insertGallery.run('Estética Avançada', 'Estética', 'https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?auto=format&fit=crop&w=900&q=80', '', 3);
    insertGallery.run('Salão & Visagismo', 'Beleza', 'https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=900&q=80', '', 4);
  }

  const suppliersCount = db.prepare('SELECT COUNT(*) AS total FROM suppliers').get().total;
  if (suppliersCount === 0) {
    const insertSup = db.prepare('INSERT INTO suppliers (name, contact_name, phone, email, category) VALUES (?, ?, ?, ?, ?)');
    insertSup.run('Distribuidora Barber & Hair Pro', 'Marcos Vinícius', '5511991112233', 'pedidos@barberhairpro.com.br', 'Barbearia & Cabelos');
    insertSup.run('Dermocosméticos Brasil Ltda', 'Patrícia Lima', '5511994445566', 'comercial@dermobrasil.com.br', 'Estética & Spa');
  }

  const productsCount = db.prepare('SELECT COUNT(*) AS total FROM products').get().total;
  if (productsCount === 0) {
    const insertProd = db.prepare('INSERT INTO products (name, category, price, cost_price, stock_qty, min_stock, supplier_id, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insertProd.run('Pomada Matte Efeito Seco 85g', 'Barbearia', 55, 24, 14, 4, 1, '');
    insertProd.run('Óleo Hidratante para Barba 30ml', 'Barbearia', 48, 20, 10, 3, 1, '');
    insertProd.run('Sérum Vitamina C + Ácido Hialurônico', 'Estética Facial', 129, 62, 8, 3, 2, '');
    insertProd.run('Máscara Capilar Reconstrução Profunda', 'Cabelos', 95, 42, 2, 3, 1, '');
  }

  const couponsCount = db.prepare('SELECT COUNT(*) AS total FROM coupons').get().total;
  if (couponsCount === 0) {
    const insertCoupon = db.prepare('INSERT INTO coupons (code, discount_percent, description) VALUES (?, ?, ?)');
    insertCoupon.run('BEMVINDO10', 10, '10% de desconto na primeira visita');
    insertCoupon.run('ANIVER15', 15, '15% de presente para aniversariantes do mês');
  }

  const plansCount = db.prepare('SELECT COUNT(*) AS total FROM membership_plans').get().total;
  if (plansCount === 0) {
    const insertPlan = db.prepare('INSERT INTO membership_plans (name, price, billing_cycle, benefits) VALUES (?, ?, ?, ?)');
    insertPlan.run('Clube Barber VIP (Ilimitado)', 149.90, 'Mensal', 'Cortes ilimitados de seg a qui + 15% OFF em produtos Home Care + café/cerveja cortesia.');
    insertPlan.run('Clube Beleza & Pele Radiante', 249.00, 'Mensal', '1 Limpeza de Pele ou Hidratação por mês + Design de Sobrancelhas + prioridade na agenda.');
  }

  const testCount = db.prepare('SELECT COUNT(*) AS total FROM testimonials').get().total;
  if (testCount === 0) {
    const insertTest = db.prepare('INSERT INTO testimonials (author_name, service_label, rating, content) VALUES (?, ?, ?, ?)');
    insertTest.run('Thiago Vasconcelos', 'Combo Executivo', 5, 'Atendimento impecável! Agendei pelo site em menos de 1 minuto e já recebi a confirmação no WhatsApp. Recomendo muito.');
    insertTest.run('Juliana Martins', 'Spa & Estética', 5, 'Ambiente acolhedor, profissionais super atenciosos e limpeza de pele excelente. Volto todos os meses.');
    insertTest.run('Fernanda Souza', 'Mechas & Reconstrução', 5, 'Resultado incrível no meu cabelo! Pontualidade e cuidado em cada detalhe do início ao fim.');
  }

  const faqCount = db.prepare('SELECT COUNT(*) AS total FROM faqs').get().total;
  if (faqCount === 0) {
    const insertFaq = db.prepare('INSERT INTO faqs (question, answer, sort_order) VALUES (?, ?, ?)');
    insertFaq.run('Como funciona o agendamento online?', 'Basta escolher o serviço ou procedimento desejado, selecionar o profissional (opcional), data e horário. A confirmação é registrada na hora e enviada para o seu WhatsApp.', 1);
    insertFaq.run('Posso reagendar ou cancelar meu horário?', 'Sim! Basta responder à mensagem de confirmação no WhatsApp ou entrar em contato com até 2 horas de antecedência sem nenhum custo.', 2);
    insertFaq.run('Quais formas de pagamento são aceitas?', 'Aceitamos PIX, cartões de crédito e débito, dinheiro e pacotes mensais de cuidados.', 3);
  }

  const flowsCount = db.prepare('SELECT COUNT(*) AS total FROM automation_flows').get().total;
  if (flowsCount === 0) {
    const insertFlow = db.prepare(`
      INSERT INTO automation_flows (flow_key, name, trigger_event, description, delay_minutes, template_message, active)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertFlow.run(
      'confirmacao_imediata',
      'Confirmação Imediata de Agendamento/Reserva',
      'appointment.created',
      'Dispara instantaneamente após o cliente agendar pelo site ou painel.',
      0,
      'Olá *{{nome}}*! ✅ Seu agendamento em *{{marca}}* foi registrado!\n\n📌 *Serviço:* {{servico}}\n👤 *Profissional:* {{profissional}}\n📅 *Data:* {{data}} às *{{hora}}*\n💰 *Valor:* R$ {{valor}}\n\nQualquer alteração, basta responder esta mensagem!',
      1
    );
    insertFlow.run(
      'lembrete_24h',
      'Lembrete Antecipado (24h Antes)',
      'appointment.reminder_24h',
      'Reduz faltas (no-show) lembrando o cliente um dia antes do atendimento ou check-in.',
      -1440,
      'Oi *{{nome}}*, tudo bem? Passando para lembrar do seu horário amanhã em *{{marca}}*!\n\n🗓️ *{{data}} às {{hora}}*\n✨ *{{servico}}*\n\nResponda *1* para CONFIRMAR ou *2* para REAGENDAR.',
      1
    );
    insertFlow.run(
      'pre_atendimento_cuidados',
      'Orientações Pré-Atendimento (Estética & Spa)',
      'appointment.pre_care',
      'Envia orientações importantes antes de procedimentos estéticos, químicos ou terapias de spa.',
      -120,
      'Olá *{{nome}}*! ✨ Seu horário para *{{servico}}* hoje na *{{marca}}* às *{{hora}}* está chegando.\n\nDica: chegue 10 minutinhos antes para aproveitar nosso lounge e nos avise caso tenha alguma sensibilidade ou preferência!',
      1
    );
    insertFlow.run(
      'pos_atendimento_nps',
      'Pós-Atendimento & Avaliação NPS',
      'appointment.completed',
      'Enviado após a conclusão para captar satisfação (4-5 estrelas direciona para avaliação pública).',
      120,
      'Olá *{{nome}}*! Esperamos que tenha adorado seu atendimento de *{{servico}}* hoje na *{{marca}}*! ⭐\n\nDe 1 a 5, qual nota você dá para nossa experiência?',
      1
    );
    insertFlow.run(
      'reativacao_inativos',
      'Radar de Reativação (Clientes Inativos)',
      'client.inactive_30d',
      'Resgata clientes que não retornam há mais de 30 dias com convite personalizado.',
      43200,
      'Olá *{{nome}}*, sentimos sua falta aqui na *{{marca}}*! 😊 Já faz um tempinho desde seu último atendimento. Que tal garantir seu horário essa semana com condições especiais?',
      1
    );
    insertFlow.run(
      'aniversario_parabens',
      'Parabéns & Cupom de Aniversário',
      'client.birthday',
      'Envia felicitações e cupom exclusivo ANIVER15 para aniversariantes do mês.',
      0,
      'Parabéns, *{{nome}}*! 🎉🎂 A equipe da *{{marca}}* deseja um feliz aniversário! Como presente, use o cupom *ANIVER15* para ganhar 15% OFF no seu próximo atendimento este mês!',
      1
    );
  }
}
