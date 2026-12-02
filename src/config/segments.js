/**
 * @fileoverview Configurações de Segmentos (Multi-Nicho) da Plataforma AuraStudio Pro.
 * Define rótulos dinâmicos, esquemas de Schema.org (SEO), paletas de cores sugeridas
 * e textos padrão para Barbearia, Salão de Beleza, Clínica de Estética e Spa & Bem-Estar.
 */

export const SEGMENT_PRESETS = {
  barbearia: {
    id: 'barbearia',
    label: 'Barbearia & Grooming',
    schemaType: 'HairSalon',
    terminology: {
      serviceSingular: 'Serviço',
      servicePlural: 'Serviços & Rituais',
      staffSingular: 'Barbeiro',
      staffPlural: 'Nossos Barbeiros',
      bookingAction: 'Agendar Horário',
      bookingNoun: 'Agendamento',
      unitLabel: 'Cadeira / Estação'
    },
    defaultColors: {
      primary: '#C89B3C',
      secondary: '#18181B',
      accent: '#E5A93C',
      background: '#0F0F12',
      surface: '#1A1A20',
      text: '#F4F4F5'
    },
    defaultHero: {
      badge: 'Tradição & Estilo Masculino',
      title: 'Corte de Precisão, Barba Terapia e Experiência Premium',
      subtitle: 'Ambiente exclusivo com cerveja artesanal, toalha quente e profissionais especialistas no seu estilo.',
      ctaText: 'Agendar Agora'
    }
  },
  beleza: {
    id: 'beleza',
    label: 'Salão de Beleza & Estética',
    schemaType: 'BeautySalon',
    terminology: {
      serviceSingular: 'Procedimento',
      servicePlural: 'Serviços & Estética',
      staffSingular: 'Especialista',
      staffPlural: 'Nossa Equipe',
      bookingAction: 'Agendar Atendimento',
      bookingNoun: 'Agendamento',
      unitLabel: 'Cabine / Bancada'
    },
    defaultColors: {
      primary: '#B76E79',
      secondary: '#2B2124',
      accent: '#D4A373',
      background: '#FAF6F4',
      surface: '#FFFFFF',
      text: '#2B2124'
    },
    defaultHero: {
      badge: 'Beleza, Estética & Autocuidado',
      title: 'Realce sua Beleza Natural com Técnicas de Alta Performance',
      subtitle: 'Cabelo, estética facial, visagismo e cuidados personalizados em um espaço pensado para o seu bem-estar.',
      ctaText: 'Reservar Horário'
    }
  },
  spa: {
    id: 'spa',
    label: 'Spa & Bem-Estar',
    schemaType: 'DaySpa',
    terminology: {
      serviceSingular: 'Terapia',
      servicePlural: 'Rituais & Terapias',
      staffSingular: 'Terapeuta',
      staffPlural: 'Nossos Terapeutas',
      bookingAction: 'Agendar Experiência',
      bookingNoun: 'Agendamento',
      unitLabel: 'Sala de Terapia'
    },
    defaultColors: {
      primary: '#5C7C66',
      secondary: '#1F2A22',
      accent: '#C9A96E',
      background: '#F4F6F3',
      surface: '#FFFFFF',
      text: '#1F2A22'
    },
    defaultHero: {
      badge: 'Equilíbrio Corpo & Mente',
      title: 'Um Refúgio de Tranquilidade, Massagens e Renovação',
      subtitle: 'Desconecte-se da rotina com terapias holísticas, aromaterapia e banhos relaxantes.',
      ctaText: 'Agendar Ritual'
    }
  },
  estetica: {
    id: 'estetica',
    label: 'Clínica de Estética Avançada',
    schemaType: 'HealthAndBeautyBusiness',
    terminology: {
      serviceSingular: 'Tratamento',
      servicePlural: 'Tratamentos & Protocolos',
      staffSingular: 'Especialista',
      staffPlural: 'Corpo Clínico',
      bookingAction: 'Agendar Avaliação',
      bookingNoun: 'Agendamento',
      unitLabel: 'Sala de Procedimento'
    },
    defaultColors: {
      primary: '#8C6D53',
      secondary: '#241E1A',
      accent: '#C9A882',
      background: '#FAF8F5',
      surface: '#FFFFFF',
      text: '#241E1A'
    },
    defaultHero: {
      badge: 'Estética Facial, Corporal & Tecnologia',
      title: 'Protocolos Personalizados com Segurança e Resultados Reais',
      subtitle: 'Tecnologia de ponta, avaliação individualizada e atendimento acolhedor para realçar sua autoestima.',
      ctaText: 'Agendar Avaliação'
    }
  }
};

/**
 * Obtém a configuração de um segmento específico com fallback seguro para barbearia.
 * @param {string} segmentKey - Identificador do segmento ('barbearia' | 'beleza' | 'spa' | 'estetica').
 * @returns {object} Objeto completo com terminologia, tipo Schema.org e cores padrão.
 */
export function getSegmentConfig(segmentKey) {
  return SEGMENT_PRESETS[segmentKey] || SEGMENT_PRESETS.barbearia;
}
