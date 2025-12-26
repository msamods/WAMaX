const { default: makeWASocket, DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const { Boom } = require('@hapi/boom');
const fs = require('fs').promises;
const path = require('path');
const qrcode = require('qrcode');
const aiTTS = require('./aiTTS');
const sessionStore = require('./sessionStore');

class BaileysSession {
    constructor(sessionId, io) {
        this.sessionId = sessionId;
        this.io = io;
        this.sock = null;
        this.status = 'CONNECTING';
        this.listeners = new Map();
        this.connectionAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 5000;
    }

    on(event, callback) {
        if (!this.listeners.has(event)) {
            this.listeners.set(event, []);
        }
        this.listeners.get(event).push(callback);
    }

    emit(event, data) {
        if (this.listeners.has(event)) {
            this.listeners.get(event).forEach(callback => callback(data));
        }
    }

    async start() {
        try {
            if (this.connectionAttempts >= this.maxReconnectAttempts) {
                throw new Error(`Max reconnect attempts (${this.maxReconnectAttempts}) exceeded`);
            }

            this.connectionAttempts++;
            console.log(`🔄 Connection attempt ${this.connectionAttempts}/${this.maxReconnectAttempts} for ${this.sessionId}`);

            // Create session directory
            const sessionDir = path.join(__dirname, '..', 'sessions', this.sessionId);
            await fs.mkdir(sessionDir, { recursive: true });

            // Load auth state
            const { state, saveCreds } = await useMultiFileAuthState(sessionDir);

            // Fetch latest version
            const { version } = await fetchLatestBaileysVersion();

            // Create socket with optimized settings
            this.sock = makeWASocket({
                version,
                auth: state,
                printQRInTerminal: true,
                defaultQueryTimeoutMs: 60000,
                emitOwnEvents: true,
                connectTimeoutMs: 30000,
                keepAliveIntervalMs: 15000,
                browser: ['WyWkCstmMsngr', 'Chrome', '110.0.0.0'],
                syncFullHistory: false,
                markOnlineOnConnect: false,
                generateHighQualityLinkPreview: false,
                getMessage: async () => ({})
            });

            // Handle credentials update
            this.sock.ev.on('creds.update', saveCreds);

            // Handle connection update
            this.sock.ev.on('connection.update', async (update) => {
                await this.handleConnectionUpdate(update);
            });

            // Handle incoming messages
            this.sock.ev.on('messages.upsert', (m) => {
                console.log('📨 Incoming message received');
                // You can add message processing here
            });

            console.log(`✅ Session ${this.sessionId} started (attempt ${this.connectionAttempts})`);

        } catch (error) {
            console.error(`❌ Error starting session ${this.sessionId}:`, error.message);
            this.status = 'FAILED';
            this.emit('status', this.status);
            
            // Auto-retry after delay
            if (this.connectionAttempts < this.maxReconnectAttempts) {
                console.log(`⏳ Retrying session ${this.sessionId} in ${this.reconnectDelay/1000} seconds...`);
                setTimeout(() => this.start(), this.reconnectDelay);
            } else {
                throw error;
            }
        }
    }

    async handleConnectionUpdate(update) {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            const qrImage = await qrcode.toDataURL(qr);
            this.emit('qr', qrImage);
            this.status = 'QR_GENERATED';
            this.emit('status', this.status);
            this.io.emit(`qr:${this.sessionId}`, qrImage);
        }

        if (connection === 'open') {
            console.log(`✅ Session ${this.sessionId} CONNECTED to WhatsApp`);
            this.status = 'READY';
            this.connectionAttempts = 0; // Reset attempts on success
            this.emit('status', this.status);
            
            // Update database
            try {
                await sessionStore.updateSession(this.sessionId, { status: 'READY' });
            } catch (error) {
                console.error(`Error updating session status:`, error);
            }
            
            this.io.emit(`connection:${this.sessionId}`, { connection: 'open' });
        }

        if (connection === 'close') {
            const shouldReconnect = (lastDisconnect?.error instanceof Boom)?.output?.statusCode !== DisconnectReason.loggedOut;
            
            if (shouldReconnect && this.connectionAttempts < this.maxReconnectAttempts) {
                this.status = 'RECONNECTING';
                this.emit('status', this.status);
                
                console.log(`🔄 Session ${this.sessionId} disconnected, reconnecting...`);
                setTimeout(() => this.start(), this.reconnectDelay);
            } else {
                this.status = 'LOGGED_OUT';
                this.emit('status', this.status);
                console.log(`❌ Session ${this.sessionId} logged out permanently`);
            }
        }
    }

    async sendMessage(to, message) {
        if (!this.sock || this.status !== 'READY') {
            throw new Error('Session not ready');
        }

        try {
            const jid = to.includes('@') ? to : `${to}@s.whatsapp.net`;
            
            let content;
            switch (message.type) {
                case 'text':
                    content = { text: message.text };
                    break;
                    
                case 'image':
                    content = {
                        image: { url: message.url },
                        caption: message.caption || ''
                    };
                    break;
                    
                case 'pdf':
                    content = {
                        document: { url: message.url },
                        mimetype: 'application/pdf',
                        fileName: message.fileName || 'document.pdf'
                    };
                    break;
                    
                case 'video':
                    content = {
                        video: { url: message.url },
                        caption: message.caption || ''
                    };
                    break;
                    
                case 'audio':
                    content = {
                        audio: { url: message.url },
                        mimetype: 'audio/mpeg',
                        ptt: false
                    };
                    break;
                    
                case 'voice':
                case 'voicenote':
                    let audioUrl = message.url;
                    
                    // If text is provided instead of URL, use AI TTS
                    if (message.text && !message.url) {
                        console.log(`🎤 Generating TTS for voice note...`);
                        const ttsResult = await aiTTS(message.text, message.voice || 'coral', message.speed || '1.00');
                        
                        if (ttsResult.error) {
                            throw new Error(`TTS failed: ${ttsResult.error}`);
                        }
                        
                        audioUrl = ttsResult.url;
                        console.log(`✅ TTS generated: ${audioUrl}`);
                    }
                    
                    content = {
                        audio: { url: audioUrl },
                        mimetype: 'audio/mpeg',
                        ptt: true,
                        seconds: message.duration || 5
                    };
                    break;
                    
                default:
                    throw new Error(`Unsupported message type: ${message.type}`);
            }

            console.log(`📤 Sending ${message.type} message to ${to}...`);
            const result = await this.sock.sendMessage(jid, content);
            
            console.log(`✅ Message sent! ID: ${result.key.id}`);
            return { success: true, messageId: result.key.id };

        } catch (error) {
            console.error('❌ Error sending message:', error.message);
            throw error;
        }
    }

    async logout() {
        if (this.sock) {
            try {
                await this.sock.logout();
                console.log(`✅ Session ${this.sessionId} logged out`);
            } catch (error) {
                console.error(`Error during logout:`, error);
            }
            this.sock = null;
        }
        this.status = 'LOGGED_OUT';
        this.emit('status', this.status);
    }

    async requestPairingCode(phoneNumber) {
        if (!this.sock) {
            throw new Error('Session not initialized');
        }

        try {
            const code = await this.sock.requestPairingCode(phoneNumber);
            this.emit('pairing_code', code);
            return code;
        } catch (error) {
            console.error('Error requesting pairing code:', error);
            throw error;
        }
    }

    getStatus() {
        return this.status;
    }

    isActive() {
        return this.sock && this.status === 'READY' && this.sock.user;
    }
}

module.exports = BaileysSession;