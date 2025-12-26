const express = require('express');
const router = express.Router();
const sessionStore = require('../core/sessionStore');
const { v4: uuidv4 } = require('uuid');

// Helper function to validate phone number
function validatePhoneNumber(phone) {
    if (!phone) return false;
    const cleaned = phone.replace(/\D/g, '');
    return cleaned.length >= 10 && cleaned.length <= 15;
}

// Helper function to validate session ID
function validateSessionId(sessionId) {
    return sessionId && typeof sessionId === 'string' && sessionId.length > 0;
}

// Get all sessions
router.get('/', async (req, res) => {
    try {
        console.log('📋 Fetching all sessions');
        const sessions = await sessionStore.getAllSessions();
        
        res.json({
            success: true,
            count: sessions.length,
            sessions: sessions,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        console.error('❌ Error fetching sessions:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch sessions',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Create new session
router.post('/', async (req, res) => {
    try {
        const { name, method, mobile } = req.body;
        
        console.log('🆕 Creating new session:', { name, method, mobile });

        // Validate method
        if (!method || !['qr', 'phone'].includes(method)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid method. Must be "qr" or "phone"'
            });
        }

        // Validate mobile for phone method
        if (method === 'phone' && (!mobile || !validatePhoneNumber(mobile))) {
            return res.status(400).json({
                success: false,
                error: 'Valid mobile number is required for phone login (10-15 digits)'
            });
        }

        // Generate unique session ID
        const timestamp = Date.now();
        const randomId = uuidv4().split('-')[0];
        const sessionId = `${method}_${timestamp}_${randomId}`;
        
        // Create session object
        const session = {
            sessionId,
            name: name || `${method.toUpperCase()} Session ${new Date().toLocaleTimeString()}`,
            mobile: mobile || '',
            method,
            status: 'REGISTERING',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        };

        // Save session to store
        await sessionStore.addSession(session);
        
        console.log(`✅ Session created: ${sessionId}`);

        res.status(201).json({
            success: true,
            message: `Session created successfully. Please complete ${method} login.`,
            session: session,
            socketEvents: {
                qr: `qr:${sessionId}`,
                pairing: `pairing:${sessionId}`,
                connection: `connection:${sessionId}`
            }
        });

    } catch (error) {
        console.error('❌ Error creating session:', error);
        res.status(500).json({
            success: false,
            error: 'Failed to create session',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Get specific session by ID
router.get('/:id', async (req, res) => {
    try {
        const sessionId = req.params.id;
        
        if (!validateSessionId(sessionId)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid session ID'
            });
        }

        console.log(`🔍 Fetching session: ${sessionId}`);
        const session = await sessionStore.getSession(sessionId);
        
        if (!session) {
            return res.status(404).json({
                success: false,
                error: `Session '${sessionId}' not found`
            });
        }

        res.json({
            success: true,
            session: session
        });

    } catch (error) {
        console.error(`❌ Error fetching session ${req.params.id}:`, error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch session',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Update session
router.put('/:id', async (req, res) => {
    try {
        const sessionId = req.params.id;
        const updates = req.body;
        
        if (!validateSessionId(sessionId)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid session ID'
            });
        }

        console.log(`✏️ Updating session: ${sessionId}`, updates);
        
        // Validate method if being updated
        if (updates.method && !['qr', 'phone'].includes(updates.method)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid method. Must be "qr" or "phone"'
            });
        }

        // Validate mobile if being updated and method is phone
        if (updates.method === 'phone' && updates.mobile && !validatePhoneNumber(updates.mobile)) {
            return res.status(400).json({
                success: false,
                error: 'Valid mobile number is required for phone login (10-15 digits)'
            });
        }

        const session = await sessionStore.updateSession(sessionId, updates);
        
        if (!session) {
            return res.status(404).json({
                success: false,
                error: `Session '${sessionId}' not found`
            });
        }

        console.log(`✅ Session updated: ${sessionId}`);

        res.json({
            success: true,
            message: 'Session updated successfully',
            session: session
        });

    } catch (error) {
        console.error(`❌ Error updating session ${req.params.id}:`, error);
        res.status(500).json({
            success: false,
            error: 'Failed to update session',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Delete session
router.delete('/:id', async (req, res) => {
    try {
        const sessionId = req.params.id;
        
        if (!validateSessionId(sessionId)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid session ID'
            });
        }

        console.log(`🗑️ Deleting session: ${sessionId}`);
        
        // Check if session exists
        const existingSession = await sessionStore.getSession(sessionId);
        if (!existingSession) {
            return res.status(404).json({
                success: false,
                error: `Session '${sessionId}' not found`
            });
        }

        // Try to logout from session manager if available
        try {
            const { sessionManager } = require('../server');
            const manager = sessionManager();
            if (manager && manager.logoutSession) {
                await manager.logoutSession(sessionId);
                console.log(`📴 Session logged out: ${sessionId}`);
            }
        } catch (managerError) {
            console.log(`Note: Could not logout session ${sessionId} from manager:`, managerError.message);
        }

        // Delete from store
        const success = await sessionStore.deleteSession(sessionId);
        
        if (!success) {
            return res.status(404).json({
                success: false,
                error: `Session '${sessionId}' not found`
            });
        }

        console.log(`✅ Session deleted: ${sessionId}`);

        res.json({
            success: true,
            message: 'Session deleted successfully',
            sessionId: sessionId
        });

    } catch (error) {
        console.error(`❌ Error deleting session ${req.params.id}:`, error);
        res.status(500).json({
            success: false,
            error: 'Failed to delete session',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Request re-login for session
router.post('/:id/relogin', async (req, res) => {
    try {
        const sessionId = req.params.id;
        
        if (!validateSessionId(sessionId)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid session ID'
            });
        }

        console.log(`🔄 Requesting re-login for session: ${sessionId}`);
        
        // Check if session exists
        const existingSession = await sessionStore.getSession(sessionId);
        if (!existingSession) {
            return res.status(404).json({
                success: false,
                error: `Session '${sessionId}' not found`
            });
        }

        // Update session status to REGISTERING
        await sessionStore.updateSession(sessionId, {
            status: 'REGISTERING',
            updatedAt: new Date().toISOString()
        });

        // Try to restart session via manager
        try {
            const { sessionManager } = require('../server');
            const manager = sessionManager();
            if (manager && manager.restartSession) {
                await manager.restartSession(sessionId);
                console.log(`🔄 Session restart triggered: ${sessionId}`);
            }
        } catch (managerError) {
            console.log(`Note: Could not restart session ${sessionId}:`, managerError.message);
        }

        res.json({
            success: true,
            message: 'Session marked for re-login',
            sessionId: sessionId,
            status: 'REGISTERING'
        });

    } catch (error) {
        console.error(`❌ Error requesting re-login for session ${req.params.id}:`, error);
        res.status(500).json({
            success: false,
            error: 'Failed to request re-login',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Get sessions by status
router.get('/status/:status', async (req, res) => {
    try {
        const status = req.params.status;
        const validStatuses = ['REGISTERING', 'CONNECTING', 'QR_GENERATED', 'READY', 'FAILED', 'LOGGED_OUT', 'RECONNECTING'];
        
        if (!validStatuses.includes(status)) {
            return res.status(400).json({
                success: false,
                error: `Invalid status. Must be one of: ${validStatuses.join(', ')}`
            });
        }

        console.log(`📊 Fetching sessions with status: ${status}`);
        const sessions = await sessionStore.getSessionsByStatus(status);
        
        res.json({
            success: true,
            count: sessions.length,
            status: status,
            sessions: sessions,
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error(`❌ Error fetching sessions by status ${req.params.status}:`, error);
        res.status(500).json({
            success: false,
            error: 'Failed to fetch sessions by status',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

// Session health check endpoint
router.get('/:id/health', async (req, res) => {
    try {
        const { sessionManager } = require('../server');
        const manager = sessionManager();
        
        if (!manager) {
            return res.json({ 
                success: false, 
                error: 'Session manager not available' 
            });
        }
        
        const health = await manager.checkSessionHealth(req.params.id);
        const sessionData = await sessionStore.getSession(req.params.id);
        
        res.json({
            success: true,
            sessionId: req.params.id,
            health: health,
            database: sessionData,
            activeInMemory: manager.getActiveSession(req.params.id) ? true : false,
            activeSessionsCount: manager.getAllActiveSessions().length,
            serverTime: new Date().toISOString()
        });
        
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Get session statistics
router.get('/stats/summary', async (req, res) => {
    try {
        const { sessionManager } = require('../server');
        const manager = sessionManager();
        
        if (!manager) {
            return res.json({ 
                success: false, 
                error: 'Session manager not available' 
            });
        }
        
        const stats = await manager.getSessionStats();
        
        res.json({
            success: true,
            stats: stats,
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        res.status(500).json({ 
            success: false, 
            error: error.message 
        });
    }
});

// Test endpoint - Check API health
router.get('/test/health', (req, res) => {
    res.json({
        success: true,
        message: 'Sessions API is operational',
        timestamp: new Date().toISOString(),
        version: '2.0.0',
        endpoints: {
            getAll: 'GET /api/sessions',
            create: 'POST /api/sessions',
            getOne: 'GET /api/sessions/:id',
            update: 'PUT /api/sessions/:id',
            delete: 'DELETE /api/sessions/:id',
            relogin: 'POST /api/sessions/:id/relogin',
            byStatus: 'GET /api/sessions/status/:status',
            health: 'GET /api/sessions/:id/health',
            stats: 'GET /api/sessions/stats/summary',
            test: 'GET /api/sessions/test/health'
        }
    });
});

module.exports = router;