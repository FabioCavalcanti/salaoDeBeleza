/**
 * @fileoverview Motor de Agendamento Inteligente e Detecção de Conflitos (AuraStudio Pro).
 * Responsável por calcular duração e valor total de múltiplos procedimentos combinados,
 * converter horários e verificar disponibilidade em tempo real por profissional.
 */

/**
 * Converte uma string de horário (`HH:MM`) para minutos totais desde 00:00.
 * @param {string} hhmm - Horário no formato `HH:MM`.
 * @returns {number} Minutos equivalentes.
 */
export function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm || '09:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Converte minutos totais desde 00:00 para string formatada `HH:MM`.
 * @param {number} totalMinutes - Quantidade de minutos.
 * @returns {string} Horário formatado (`HH:MM`).
 */
export function minutesToTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Resolve uma lista de IDs de procedimentos (ou um único ID), somando preço, duração
 * e gerando o título combinado para agendamentos com múltiplos serviços.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @param {Array<number|string>} [serviceIds] - Lista de IDs selecionados.
 * @param {number|string} [singleServiceId] - ID único (retrocompatibilidade).
 * @returns {{ items: Array<object>, combinedName: string, totalPrice: number, totalDuration: number, primaryId: number|null }}
 */
export function resolveSelectedServices(db, serviceIds, singleServiceId) {
  const rawIds = Array.isArray(serviceIds) && serviceIds.length > 0
    ? serviceIds
    : singleServiceId
      ? [singleServiceId]
      : [];

  const uniqueIds = [...new Set(rawIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
  if (uniqueIds.length === 0) {
    return { items: [], combinedName: '', totalPrice: 0, totalDuration: 0, primaryId: null };
  }

  const placeholders = uniqueIds.map(() => '?').join(',');
  const items = db
    .prepare(`SELECT * FROM services WHERE id IN (${placeholders}) AND active = 1`)
    .all(...uniqueIds);

  const totalPrice = Number(items.reduce((acc, s) => acc + Number(s.price || 0), 0).toFixed(2));
  const totalDuration = items.reduce((acc, s) => acc + Number(s.duration_minutes || 45), 0);
  const combinedName = items.map((s) => s.name).join(' + ');

  return {
    items,
    combinedName,
    totalPrice,
    totalDuration: totalDuration || 45,
    primaryId: items[0]?.id || null
  };
}

/**
 * Verifica se há conflito de horário para um profissional (ou para toda a equipe)
 * em uma determinada data, horário inicial e duração.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @param {string} date - Data no formato `YYYY-MM-DD`.
 * @param {string} startTime - Horário inicial (`HH:MM`).
 * @param {number} durationMinutes - Duração total do atendimento em minutos.
 * @param {number|null} staffId - ID do profissional ou `null` para qualquer disponível.
 * @returns {boolean} `true` se houver conflito impedindo o agendamento.
 */
export function hasScheduleConflict(db, date, startTime, durationMinutes, staffId) {
  const slotStart = timeToMinutes(startTime);
  const slotEnd = slotStart + Math.max(15, Number(durationMinutes) || 45);

  const dayAppts = db
    .prepare("SELECT staff_id, appointment_time, duration_minutes FROM appointments WHERE appointment_date = ? AND status != 'cancelado'")
    .all(date);

  const dayBlocks = db
    .prepare('SELECT staff_id, start_time, end_time FROM schedule_blocks WHERE block_date = ?')
    .all(date);

  const overlapsAppt = (appt) => {
    const aStart = timeToMinutes(appt.appointment_time);
    const aEnd = aStart + (Number(appt.duration_minutes) || 45);
    return slotStart < aEnd && slotEnd > aStart;
  };

  const overlapsBlock = (blk) => {
    const bStart = timeToMinutes(blk.start_time);
    const bEnd = timeToMinutes(blk.end_time);
    return slotStart < bEnd && slotEnd > bStart;
  };

  // Bloqueio geral (feriado / salão fechado, staff_id = null)
  if (dayBlocks.some((b) => !b.staff_id && overlapsBlock(b))) {
    return true;
  }

  if (staffId) {
    const hasAppt = dayAppts.some((a) => Number(a.staff_id) === Number(staffId) && overlapsAppt(a));
    const hasBlk = dayBlocks.some((b) => Number(b.staff_id) === Number(staffId) && overlapsBlock(b));
    return hasAppt || hasBlk;
  }

  // Se "Qualquer profissional", só há conflito se todos os profissionais ativos estiverem ocupados/bloqueados
  const activeStaff = db.prepare('SELECT id FROM staff WHERE active = 1').all();
  if (activeStaff.length === 0) return false;

  const busyCount = activeStaff.filter((s) =>
    dayAppts.some((a) => Number(a.staff_id) === Number(s.id) && overlapsAppt(a)) ||
    dayBlocks.some((b) => Number(b.staff_id) === Number(s.id) && overlapsBlock(b))
  ).length;

  return busyCount >= activeStaff.length;
}

/**
 * Gera a grade de horários de atendimento (09:00 às 20:00) indicando quais janelas
 * estão disponíveis ou ocupadas para a duração combinada dos procedimentos.
 * @param {import('node:sqlite').DatabaseSync} db - Instância do banco SQLite.
 * @param {string} date - Data consultada (`YYYY-MM-DD`).
 * @param {number} [durationMinutes=45] - Duração total dos procedimentos.
 * @param {number|null} [staffId=null] - Profissional selecionado.
 * @returns {Array<{ time: string, available: boolean, period: string }>} Grade de horários.
 */
export function getAvailableSlots(db, date, durationMinutes = 45, staffId = null) {
  const slots = [];
  const startMin = 9 * 60;  // 09:00
  const endMin = 20 * 60;   // 20:00

  for (let m = startMin; m <= endMin; m += 30) {
    const time = minutesToTime(m);
    const period = m < 12 * 60 ? 'Manhã' : m < 18 * 60 ? 'Tarde' : 'Noite';
    const conflict = hasScheduleConflict(db, date, time, durationMinutes, staffId);
    slots.push({ time, available: !conflict, period });
  }
  return slots;
}
