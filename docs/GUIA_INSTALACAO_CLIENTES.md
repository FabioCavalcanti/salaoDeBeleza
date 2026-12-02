# Relatório Técnico de Instalação e Implantação por Cliente — AuraStudio Pro

Este documento descreve o procedimento padrão, passo a passo, para subir uma nova instância dedicada do **AuraStudio Pro** para cada cliente (Barbearia, Salão de Beleza, Clínica de Estética ou Spa & Bem-Estar).

---

## Etapa 1: Pré-Requisitos do Ambiente

| Recurso | Requisito Mínimo Recomendado |
| :--- | :--- |
| **Runtime** | Node.js `v22.x` ou `v24.x` (com suporte nativo a `node:sqlite`) |
| **Gerenciador de Pacotes** | `npm` `10.x` ou superior |
| **Sistema Operacional** | Linux (Ubuntu 22.04/24.04 LTS) ou Windows Server |
| **Memória RAM** | 512 MB (mínimo) / 1 GB (recomendado) |
| **Armazenamento** | 2 GB livres (para banco SQLite + uploads de imagens) |
| **Rede / Proxy Reverso** | Nginx ou Caddy com certificado SSL (Let's Encrypt HTTPS) |

---

## Etapa 2: Preparação dos Arquivos e Variáveis de Ambiente

1. Copie o diretório do projeto para a pasta do cliente no servidor (ex: `/var/www/cliente-barbearia`).
2. Acesse a pasta e instale as dependências de produção:
   ```bash
   cd /var/www/cliente-barbearia
   npm install --omit=dev
   ```
3. Crie o arquivo `.env` a partir do modelo `.env.example`:
   ```bash
   cp .env.example .env
   ```
4. Edite o arquivo `.env` com os dados exclusivos do cliente:
   ```env
   PORT=3001
   NODE_ENV=production
   JWT_SECRET=GERE_UMA_CHAVE_ALEATORIA_DE_64_CARACTERES_AQUI
   ADMIN_DEFAULT_EMAIL=gestor@clientedominio.com.br
   ADMIN_DEFAULT_PASS=SenhaForte@2026!
   DB_PATH=./data/database.sqlite
   APP_BASE_URL=https://clientedominio.com.br
   ```

> **Atenção de Segurança:** Nunca reutilize o mesmo `JWT_SECRET` ou senha padrão entre clientes diferentes.

---

## Etapa 3: Inicialização e Gerenciamento de Processo (PM2)

Para garantir que a aplicação reinicie automaticamente em caso de queda ou reboot do servidor, utilize o **PM2**:

```bash
npm install -g pm2
pm2 start src/server.js --name "aurastudio-cliente-x"
pm2 save
pm2 startup
```

Verifique se o servidor subiu corretamente testando o endpoint de saúde:
```bash
curl http://localhost:3001/health
```
Resposta esperada: `{"status":"ok","service":"aurastudio-pro",...}`

---

## Etapa 4: Configuração de Domínio, Proxy Reverso (Nginx) e HTTPS

Crie um bloco de servidor Nginx apontando o domínio do cliente para a porta configurada no `.env`:

```nginx
server {
    listen 80;
    server_name clientedominio.com.br www.clientedominio.com.br;

    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Ative o certificado SSL gratuito com Certbot:
```bash
sudo certbot --nginx -d clientedominio.com.br -d www.clientedominio.com.br
```

---

## Etapa 5: Setup Inicial no Dashboard do Cliente (`/admin`)

Após subir a URL em HTTPS, acesse `https://clientedominio.com.br/admin` e execute o checklist de entrega:

1. **Segmento:** Na aba **Editor do Site (CMS)**, clique no segmento do cliente (*Barbearia*, *Beleza & Salão*, *Clínica de Estética* ou *Spa & Bem-Estar*).
2. **Identidade Visual:** Preencha Nome da Marca, Slogan, faça upload da Logo e defina as cores da marca.
3. **Hero & Sobre:** Suba fotos reais do estabelecimento e ajuste os textos de apresentação.
4. **Contato & SEO:** Informe telefone, WhatsApp (`55 + DDD + Número`), endereço, horários, Meta Title e Meta Description.
5. **Catálogo & Equipe:** Cadastre os serviços/procedimentos reais e os profissionais com suas respectivas comissões.
6. **Agente WhatsApp:**
   - Para uso imediato sem servidor extra, mantenha **Link Direto Inteligente (`wa.me`)**.
   - Para disparos automáticos em segundo plano, configure **Evolution API**, **WhatsApp Cloud API** ou **Webhook n8n** apontando o webhook de entrada para `https://clientedominio.com.br/api/public/whatsapp-webhook`.
7. **Teste Ponta a Ponta:** Faça um agendamento teste no site público (`/`), verifique se apareceu na Agenda do Dashboard, conclua o atendimento e gere um Relatório em PDF para validar a impressão.

---

## Etapa 6: Rotina de Backup

Como todo o banco de dados fica em `./data/database.sqlite` e as imagens enviadas em `./public/uploads/`, basta agendar um backup diário (cron) compactando essas duas pastas:

```bash
tar -czf /backups/cliente-x-$(date +%F).tar.gz /var/www/cliente-x/data /var/www/cliente-x/public/uploads
```
