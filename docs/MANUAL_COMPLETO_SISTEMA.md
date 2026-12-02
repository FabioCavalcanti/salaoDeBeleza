# Manual Completo de Uso do Sistema — AuraStudio Pro

**Versão:** 1.0.0  
**Público-alvo:** Gestores, Recepcionistas, Barbeiros, Cabeleireiros, Esteticistas e Terapeutas de Beleza & Spa.

---

## 1. Visão Geral da Plataforma

O **AuraStudio Pro** é uma plataforma web e mobile (PWA-ready) **100% dinâmica e multi-segmento** para o mercado de beleza e bem-estar. Tudo o que o cliente final visualiza no site público (`/`) é controlado em tempo real pelo **Dashboard Administrativo (`/admin`)** com sincronização instantânea via SSE.

### Segmentos Suportados Nativamente
1. **Barbearia & Grooming** (`HairSalon` no SEO)
2. **Salão de Beleza & Estética** (`BeautySalon` no SEO)
3. **Spa & Bem-Estar** (`DaySpa` no SEO)
4. **Clínica de Estética Avançada** (`HealthAndBeautyBusiness` no SEO)

---

## 2. Guia do Site Público (`/`)

O site público é responsivo (desktop, tablet e celular) e possui:
- **Cabeçalho Inteligente:** Logo, nome da marca, segmento ativo, navegação suave e botão principal de **Agendamento / Reserva**.
- **Hero Dinâmico:** Imagem de fundo, selo, título, subtítulo e botões de ação configuráveis no Dashboard.
- **Catálogo com Filtros:** Exibe serviços e procedimentos filtráveis por categoria. Ao clicar em **Agendar**, o modal já abre com o serviço selecionado.
- **Modal de Agendamento Online:**
  1. Escolha do serviço/procedimento e profissional (ou "Qualquer profissional disponível").
  2. Seleção de data, horário em pílulas visuais (Manhã, Tarde, Noite) e quantidade de pessoas.
  3. Preenchimento de nome, WhatsApp e observações (ex: preferências de corte, alergias).
  4. Ao confirmar, o sistema registra o cliente no CRM, cria o agendamento e gera um botão direto **"Enviar Confirmação no WhatsApp"**.
- **Botão Flutuante WhatsApp:** Inicia conversa direta com saudação personalizada.

---

## 3. Guia Completo dos Módulos do Dashboard (`/admin`)

### 3.1. Acesso e Segurança
- Acesse `http://SEU_DOMINIO/admin`.
- Credenciais padrão iniciais (altere em produção no arquivo `.env`):
  - **E-mail:** `admin@aurastudio.com.br`
  - **Senha:** `Admin@2026`
- A sessão utiliza token JWT assinado em cookie `HttpOnly` com validade de 12 horas.

### 3.2. Visão Geral (`📊 Visão Geral`)
- **KPIs em Tempo Real:** Receita do Mês, Lucro Líquido, Agendamentos Hoje, Ticket Médio, Base de Clientes e Total de Automações WhatsApp.
- **Próximos Agendamentos:** Lista rápida dos últimos registros com status colorido.
- **Radar de Clientes Inativos (+30 dias):** Lista clientes que não retornam há mais de 30 dias com o botão **💬 Reativar**, que dispara a mensagem de resgate personalizada.

### 3.3. Agenda & Reservas (`📅 Agenda & Reservas`)
- **Novo Agendamento Manual:** Crie atendimentos recebidos por telefone ou balcão.
- **Gestão de Status (Automação Integrada):**
  - `Pendente` → `Confirmado` → `Concluído` ou `Cancelado`.
  - **Importante:** Ao alterar um agendamento para **`Concluído`**, o sistema executa automaticamente 3 ações:
    1. Lança a **Receita** no módulo Financeiro.
    2. Calcula e lança a **Comissão** do profissional vinculado.
    3. Credita **+20 pontos de fidelidade** ao cliente e dispara o fluxo de **Pós-Atendimento (NPS)**.
- **Botão 💬 Lembrete:** Envia manualmente o lembrete de 24h via WhatsApp.

### 3.4. Editor do Site — CMS (`🎨 Editor do Site`)
- **Troca Rápida de Segmento:** Clique em *Barbearia*, *Beleza & Salão*, *Clínica de Estética* ou *Spa & Bem-Estar* para adaptar instantaneamente cores, textos e terminologia do site.
- **Identidade & Cores:** Altere nome, slogan, faça upload da logo e ajuste as cores primária, fundo, cards e texto.
- **Hero & Sobre:** Edite títulos, descrições e faça upload de novas imagens diretamente do computador/celular.
- **Contato & SEO:** Configure telefone, WhatsApp (somente dígitos com DDI `55`), endereço, horários e meta tags de SEO (`Title`, `Description`, `Keywords`).
- Clique em **💾 Salvar Alterações e Publicar no Site** para refletir imediatamente no site público.

### 3.5. Serviços & Procedimentos (`✨ Serviços & Procedimentos`)
- Cadastre nome, categoria, preço, duração em minutos, percentual de comissão, foto e descrição.

### 3.6. Equipe (`👥 Equipe`)
- Cadastre barbeiros, cabeleireiros, esteticistas e terapeutas com foto, especialidade, WhatsApp e percentual de comissão padrão.

### 3.7. Galeria, Depoimentos & FAQ (`🖼️ Galeria, Depoimentos & FAQ`)
- Faça upload de fotos do espaço e trabalhos realizados.
- Cadastre depoimentos de clientes e perguntas frequentes (FAQ) que aparecem automaticamente no site.

### 3.8. Clientes — CRM (`💎 Clientes`)
- Todo cliente que agenda pelo site é salvo automaticamente aqui.
- Registre preferências individuais (ex: *tipo de corte, alergia a algum produto, preferência de quarto*), data de nascimento e acompanhe pontos de fidelidade.

### 3.9. Financeiro (`💰 Financeiro`)
- Controle entradas (**Receita**), saídas (**Despesa**) e **Comissões** por método de pagamento (PIX, Cartão, Dinheiro, Transferência).

### 3.10. Agente WhatsApp & Automações (`🤖 Agente WhatsApp`)
- **Modos de Integração:**
  - `Link Direto Inteligente (wa.me)`: Funciona imediatamente sem API paga.
  - `Evolution API`: Envio automático em segundo plano via instância WhatsApp.
  - `WhatsApp Cloud API (Meta)`: Integração oficial corporativa.
  - `Webhook Externo`: Integração com **n8n**, **Make** ou **Zapier**.
- **Fluxos Editáveis:** Personalize mensagens usando as variáveis `{{nome}}`, `{{servico}}`, `{{profissional}}`, `{{data}}`, `{{hora}}`, `{{valor}}`, `{{marca}}`.
- **Simulador de Triagem 24/7:** Teste no painel como o bot responde a dúvidas sobre preços, agendamentos, endereço e escalonamento automático para atendente humano (quando detecta palavras como *reclamação*, *alergia*, *reembolso* ou *atendente*).

### 3.11. Relatórios Profissionais (`🖨️ Relatórios Profissionais`)
- Selecione o período (Data Inicial e Final) e escolha entre os **5 Relatórios**:
  1. **Relatório Gerencial Executivo:** KPIs consolidados, ranking de serviços com barras proporcionais e faturamento/comissão por profissional.
  2. **Relatório Financeiro & Comissões:** Totais de entradas, despesas, comissões, saldo líquido e extrato completo.
  3. **Relatório de Agendamentos & Reservas:** Lista detalhada com status e valores.
  4. **Relatório de Clientes & Retenção (CRM):** Pontuação de fidelidade e preferências.
  5. **Relatório de Automações WhatsApp:** Auditoria completa dos disparos realizados.
- **Imprimir / PDF (`🖨️ Imprimir / PDF`):** Formatação editorial A4 limpa (oculta menus laterais, exibe cabeçalho institucional, tabelas sem quebra de linha e rodapé).
- **Exportar CSV (`📥 Exportar CSV`):** Baixa os dados financeiros compatíveis com Excel.

---

## 4. SEO Completo Integrado

O sistema gera automaticamente:
- Meta tags `<title>`, `<meta name="description">`, `<meta name="keywords">` e `OpenGraph` injetadas no servidor.
- Dados estruturados **Schema.org JSON-LD** (`HairSalon`, `BeautySalon`, `DaySpa` ou `HealthAndBeautyBusiness`) conforme o segmento ativo.
- `/robots.txt` e `/sitemap.xml` dinâmicos.
- `/manifest.webmanifest` para instalação como aplicativo no celular.
