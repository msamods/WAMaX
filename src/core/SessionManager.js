const BaileysSession = require('./BaileysSession');
const sessionStore = require('./sessionStore');

class SessionManager {
    constructor(io) {
        this.io = io;
        this.activeSessions = new Map(); // Stores active BaileysSession instances
        this.messageQueue = new Map(); // Queue for rate limiting
        this.setupCleanupInterval();
    }

    async startRegistering() {
        console.log('🔄 Starting session registration check...');
        
        // Load ALL sessions from database
        const allSessions = await sessionStore.getAllSessions();
        console.log(`📋 Found ${allSessions.length} total sessions in database`);
        
        // Start sessions that should be active
        for (const session of allSessions) {
            if (session.status === 'READY' || session.status === 'REGISTERING') {
                console.log(`🚀 Starting ${session.status} session: ${session.sessionId}`);
                await this.startSession(session.sessionId);
            } else {
                console.log(`⏸️ Skipping ${session.status} session: ${session.sessionId}`);
            }
        }
        
        // Periodically check for new REGISTERING sessions
        setInterval(async () => {
            try {
                const newSessions = await sessionStore.getSessionsByStatus('REGISTERING');
                for (const session of newSessions) {
                    if (!this.activeSessions.has(session.sessionId)) {
                        console.log(`🔄 Auto-starting new session: ${session.sessionId}`);
                        await this.startSession(session.sessionId);
                    }
                }
            } catch (error) {
                console.error('Error in auto-start interval:', error);
            }
        }, 30000);
    }

    async startSession(sessionId) {
        try {
            const sessionData = await sessionStore.getSession(sessionId);
            if (!sessionData) {
                console.error(`❌ Session ${sessionId} not found in database`);
                return;
            }

            // Don't start if already active
            if (this.activeSessions.has(sessionId)) {
                console.log(`⏭️ Session ${sessionId} already active, skipping`);
                return;
            }

            console.log(`🚀 Starting session: ${sessionId} (${sessionData.method}, status: ${sessionData.status})`);
            
            const baileysSession = new BaileysSession(sessionId, this.io);
            this.activeSessions.set(sessionId, baileysSession);

            // Setup event handlers
            baileysSession.on('status', async (status) => {
                console.log(`📊 Session ${sessionId} status changed to: ${status}`);
                await sessionStore.updateSession(sessionId, { status });
                
                // Remove from active if failed or logged out
                if (status === 'FAILED' || status === 'LOGGED_OUT') {
                    console.log(`🗑️ Removing ${status} session from active: ${sessionId}`);
                    this.activeSessions.delete(sessionId);
                }
                
                // If session becomes READY, ensure it stays active
                if (status === 'READY' && !this.activeSessions.has(sessionId)) {
                    console.log(`🔧 Adding READY session back to active: ${sessionId}`);
                    this.activeSessions.set(sessionId, baileysSession);
                }
            });

            baileysSession.on('qr', (qr) => {
                console.log(`📱 QR generated for ${sessionId}`);
                this.io.emit(`qr:${sessionId}`, qr);
            });

            baileysSession.on('pairing_code', (code) => {
                console.log(`📞 Pairing code for ${sessionId}: ${code}`);
                this.io.emit(`pairing:${sessionId}`, code);
            });

            baileysSession.on('connection_update', (update) => {
                this.io.emit(`connection:${sessionId}`, update);
            });

            // Start the WhatsApp connection
            await baileysSession.start();
            
            console.log(`✅ Session ${sessionId} started successfully`);

        } catch (error) {
            console.error(`❌ Error starting session ${sessionId}:`, error.message);
            
            // Update status in database
            try {
                await sessionStore.updateSession(sessionId, { status: 'FAILED' });
            } catch (dbError) {
                console.error('Error updating session status:', dbError);
            }
            
            // Remove from active sessions
            this.activeSessions.delete(sessionId);
        }
    }

    async sendMessage(sessionId, to, message) {
        try {
            console.log(`📤 Attempting to send message via: ${sessionId}`);
            console.log(`📱 Recipient: ${to}, Type: ${message.type}`);
            
            // Apply rate limiting
            await this.applyRateLimit(sessionId);
            
            // STEP 1: Check if session is already active
            let session = this.activeSessions.get(sessionId);
            
            if (!session) {
                console.log(`⚠️ Session ${sessionId} not in active sessions. Checking database...`);
                
                // STEP 2: Check database
                const sessionData = await sessionStore.getSession(sessionId);
                if (!sessionData) {
                    throw new Error(`Session ${sessionId} not found in database`);
                }
                
                console.log(`📊 Found session in DB. Status: ${sessionData.status}, Method: ${sessionData.method}`);
                
                // STEP 3: If session should be active, start it
                if (sessionData.status === 'READY' || sessionData.status === 'REGISTERING') {
                    console.log(`🚀 Starting session from DB: ${sessionId} (status: ${sessionData.status})`);
                    await this.startSession(sessionId);
                    
                    // Wait for connection to establish
                    console.log(`⏳ Waiting for session to initialize...`);
                    await new Promise(resolve => setTimeout(resolve, 3000));
                    
                    session = this.activeSessions.get(sessionId);
                    if (!session) {
                        throw new Error(`Failed to activate session ${sessionId}. Check server logs.`);
                    }
                    
                    console.log(`✅ Session ${sessionId} activated successfully`);
                } else {
                    throw new Error(`Session ${sessionId} is ${sessionData.status}, needs to be READY`);
                }
            }
            
            // STEP 4: Check session status
            const status = session.getStatus ? session.getStatus() : 'UNKNOWN';
            console.log(`📡 Session ${sessionId} current status: ${status}`);
            
            if (status !== 'READY') {
                // Try to wait a bit if connecting
                if (status === 'CONNECTING' || status === 'QR_GENERATED') {
                    console.log(`⏳ Session is ${status}, waiting 2 seconds...`);
                    await new Promise(resolve => setTimeout(resolve, 2000));
                    
                    const newStatus = session.getStatus ? session.getStatus() : 'UNKNOWN';
                    if (newStatus !== 'READY') {
                        throw new Error(`Session ${sessionId} is ${newStatus}, not READY. Please check connection.`);
                    }
                } else {
                    throw new Error(`Session ${sessionId} is ${status}, not READY`);
                }
            }
            
            // STEP 5: Send the message
            console.log(`✅ Sending to ${to}: ${message.type === 'text' ? message.text?.substring(0, 50) + '...' : message.type}`);
            
            const result = await session.sendMessage(to, message);
            
            console.log(`🎉 Message sent successfully! ID: ${result.messageId}`);
            return result;
            
        } catch (error) {
            console.error(`❌ Error in sendMessage for ${sessionId}:`, error.message);
            
            // Provide helpful error messages
            let userMessage = error.message;
            if (error.message.includes('not active') || error.message.includes('not READY')) {
                userMessage = `Session ${sessionId} is not active. Please ensure: 
                1. WhatsApp is connected (session status is READY)
                2. Server was restarted after session creation
                3. Check /login page to verify connection`;
            }
            
            throw new Error(userMessage);
        }
    }

    async applyRateLimit(sessionId) {
        if (process.env.ENABLE_MULTI_SECURITY !== 'true') {
            return;
        }
        
        const now = Date.now();
        const queue = this.messageQueue.get(sessionId) || [];
        const maxMessages = parseInt(process.env.MAX_MESSAGES_PER_MINUTE) || 30;
        const delayMs = parseInt(process.env.QUEUE_DELAY_MS) || 1000;
        
        // Remove old entries (older than 1 minute)
        const oneMinuteAgo = now - 60000;
        const recentMessages = queue.filter(time => time > oneMinuteAgo);
        
        // Check if rate limit exceeded
        if (recentMessages.length >= maxMessages) {
            const waitTime = 60000 - (now - recentMessages[0]);
            console.log(`⏳ Rate limit exceeded for ${sessionId}. Waiting ${Math.ceil(waitTime/1000)} seconds...`);
            await new Promise(resolve => setTimeout(resolve, waitTime));
        }
        
        // Apply delay between messages
        if (queue.length > 0) {
            const lastMessageTime = queue[queue.length - 1];
            const timeSinceLast = now - lastMessageTime;
            
            if (timeSinceLast < delayMs) {
                const waitTime = delayMs - timeSinceLast;
                console.log(`⏳ Delaying message by ${waitTime}ms for natural sending...`);
                await new Promise(resolve => setTimeout(resolve, waitTime));
            }
        }
        
        // Update queue
        recentMessages.push(now);
        this.messageQueue.set(sessionId, recentMessages.slice(-maxMessages));
    }

    async logoutSession(sessionId) {
        try {
            const session = this.activeSessions.get(sessionId);
            if (session) {
                console.log(`📴 Logging out session: ${sessionId}`);
                await session.logout();
                this.activeSessions.delete(sessionId);
                this.messageQueue.delete(sessionId);
            }
            
            // Remove from database
            await sessionStore.deleteSession(sessionId);
            console.log(`✅ Session ${sessionId} logged out and removed`);
            
        } catch (error) {
            console.error(`Error logging out session ${sessionId}:`, error);
            throw error;
        }
    }

    getActiveSession(sessionId) {
        return this.activeSessions.get(sessionId);
    }

    getAllActiveSessions() {
        const activeList = [];
        for (const [sessionId, session] of this.activeSessions.entries()) {
            activeList.push({
                sessionId: sessionId,
                status: session.getStatus ? session.getStatus() : 'UNKNOWN',
                method: 'unknown',
                lastActive: new Date().toISOString()
            });
        }
        return activeList;
    }

    // Get session statistics
    async getSessionStats() {
        const allSessions = await sessionStore.getAllSessions();
        const activeSessions = this.getAllActiveSessions();
        
        return {
            totalInDatabase: allSessions.length,
            totalActive: activeSessions.length,
            byStatus: allSessions.reduce((acc, session) => {
                acc[session.status] = (acc[session.status] || 0) + 1;
                return acc;
            }, {}),
            byMethod: allSessions.reduce((acc, session) => {
                acc[session.method] = (acc[session.method] || 0) + 1;
                return acc;
            }, {}),
            activeSessionIds: activeSessions.map(s => s.sessionId)
        };
    }

    // Check session health
    async checkSessionHealth(sessionId) {
        const session = this.activeSessions.get(sessionId);
        if (!session) {
            return { healthy: false, reason: 'Not in active sessions' };
        }
        
        const status = session.getStatus();
        const isActive = session.isActive ? session.isActive() : false;
        
        return {
            healthy: status === 'READY' && isActive,
            status: status,
            isActive: isActive,
            user: session.sock?.user?.id || null,
            timestamp: new Date().toISOString()
        };
    }

    // Force restart a session
    async restartSession(sessionId) {
        console.log(`🔄 Force restarting session: ${sessionId}`);
        
        // Remove from active if exists
        if (this.activeSessions.has(sessionId)) {
            try {
                const session = this.activeSessions.get(sessionId);
                await session.logout();
            } catch (error) {
                console.log(`Note: Error during logout: ${error.message}`);
            }
            this.activeSessions.delete(sessionId);
        }
        
        // Update status to REGISTERING to trigger restart
        await sessionStore.updateSession(sessionId, { 
            status: 'REGISTERING',
            updatedAt: new Date().toISOString()
        });
        
        // Start fresh
        await this.startSession(sessionId);
        
        return { success: true, message: `Session ${sessionId} restart initiated` };
    }

    setupCleanupInterval() {
        // Cleanup old sessions every hour
        setInterval(async () => {
            try {
                const cleaned = await sessionStore.cleanupOldSessions(7);
                if (cleaned > 0) {
                    console.log(`🧹 Cleaned up ${cleaned} old sessions`);
                }
            } catch (error) {
                console.error('Error in cleanup interval:', error);
            }
        }, 3600000); // 1 hour
    }
}

module.exports = SessionManager;