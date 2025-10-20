import 'dotenv/config';
import express from 'express';
import pino from 'pino';
import qrcode from 'qrcode';
import makeWASocket, { DisconnectReason, useMultiFileAuthState } from '@whiskeysockets/baileys';

const PORT = Number(process.env.PORT || 3000);
const API_TOKEN = process.env.API_TOKEN || 'comexchange123';
const ADMIN = (process.env.ADMIN_PHONE || '').replace(/\D+/g, ''); // só números

let sock;
let lastQR = '';       // armazena o QR em texto
let ready = false;     // indica conexão OK

async function startSock() {
  const { state, saveCreds } = await useMultiFileAuthState('auth_info');

  sock = makeWASocket({
    // aviso do Baileys: printQRInTerminal está deprecated, então vamos só ouvir o evento e exibir via /qr
    printQRInTerminal: false,
    auth: state,
    logger: pino({ level: 'silent' })
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      lastQR = qr;       // guardamos o QR atual para a rota /qr
      ready = false;
      console.log('🔗 QR atualizado. Abra /qr no navegador para escanear.');
    }

    if (connection === 'open') {
      ready = true;
      console.log('✅ Conectado ao WhatsApp!');
    }

    if (connection === 'close') {
      ready = false;
      const status = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = status === DisconnectReason.loggedOut;
      console.log('⚠️ Conexão fechada. status:', status, 'loggedOut:', loggedOut);
      // se não foi logout explícito, tenta reconectar
      if (!loggedOut) setTimeout(startSock, 1500);
    }
  });
}

// ----------------- Servidor HTTP -----------------
const app = express();
app.use(express.json());

app.get('/', (_req, res) => {
  res.type('text').send('Comexchange Whats Gateway OK');
});

// Mostra o QR atual como PNG no navegador
app.get('/qr', async (_req, res) => {
  try {
    if (!lastQR) return res.status(503).type('text').send('QR ainda não gerado. Aguarde...');
    const png = await qrcode.toBuffer(lastQR, { width: 320 });
    res.type('image/png').send(png);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Envia mensagem para o ADMIN
app.post('/send', async (req, res) => {
  try {
    const token = req.header('x-api-token');
    if (token !== API_TOKEN) return res.status(401).json({ error: 'Token inválido' });

    if (!ready) return res.status(503).json({ error: 'WhatsApp não conectado. Escaneie o QR em /qr.' });

    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'Campo "text" é obrigatório.' });

    await sock.sendMessage(`${ADMIN}@s.whatsapp.net`, { text });
    res.json({ success: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`🚀 Servidor HTTP em http://localhost:${PORT}`);
  startSock(); // inicia a conexão WA após o HTTP subir
});
