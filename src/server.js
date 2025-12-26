require('dotenv').config();
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const cors = require('cors');
const fs = require('fs').promises;

const app = express();
const server = http.createServer(app);

// Configure Socket.IO
const io = socketIo(server, {
    cors: {
        origin: process.env.SOCKET_ORIGIN || "*",
        methods: ["GET", "POST"],
        credentials: true
    },
    transports: ['websocket', 'polling'],
    allowEIO3: true
});

// Middleware
app.use(cors({
    origin: process.env.SOCKET_ORIGIN || "*",
    credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'ui')));

// Create required directories
async function createDirectories() {
    const directories = [
        './src/store',
        './src/sessions',
        './src/ui/css',
        './src/ui/js'
    ];
    
    for (const dir of directories) {
        try {
            await fs.mkdir(dir, { recursive: true });
            console.log(`📁 Directory created/verified: ${dir}`);
        } catch (error) {
            console.log(`Note: Directory ${dir} already exists`);
        }
    }
    
    // Create sessions.json if it doesn't exist
    try {
        await fs.access('./src/store/sessions.json');
    } catch {
        await fs.writeFile('./src/store/sessions.json', JSON.stringify([], null, 2));
        console.log('📄 Created sessions.json file');
    }
}

// Import routes
let sessionRoutes, messageRoutes;
try {
    sessionRoutes = require('./routes/session.routes');
    messageRoutes = require('./routes/messages.routes');
    console.log('✅ Routes loaded successfully');
} catch (error) {
    console.error('❌ Error loading routes:', error.message);
    // Create simple placeholder routes
    sessionRoutes = require('express').Router();
    messageRoutes = require('express').Router();
}

// Use routes
app.use('/api/sessions', sessionRoutes);
app.use('/api/messages', messageRoutes);

// API Health Check
app.get('/api/health', (req, res) => {
    res.json({
        success: true,
        message: 'WhatsApp Session Manager API is running',
        timestamp: new Date().toISOString(),
        version: '2.0.0',
        environment: process.env.NODE_ENV || 'development',
        features: {
            tts: true,
            voiceNotes: true,
            multiSessions: process.env.ENABLE_MULTI_SESSIONS === 'true',
            messageHistory: process.env.ENABLE_MESSAGE_HISTORY === 'true'
        }
    });
});

// Serve UI files
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'ui', 'index.html'));
});

app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'ui', 'login.html'));
});

app.get('/login-phone', (req, res) => {
    res.sendFile(path.join(__dirname, 'ui', 'login-phone.html'));
});

app.get('/send', (req, res) => {
    res.sendFile(path.join(__dirname, 'ui', 'send.html'));
});

// API Documentation
app.get('/api/docs', (req, res) => {
    res.json({
        success: true,
        endpoints: {
            sessions: {
                getAll: 'GET /api/sessions',
                create: 'POST /api/sessions',
                getOne: 'GET /api/sessions/:id',
                update: 'PUT /api/sessions/:id',
                delete: 'DELETE /api/sessions/:id',
                relogin: 'POST /api/sessions/:id/relogin',
                health: 'GET /api/sessions/:id/health'
            },
            messages: {
                send: 'POST /api/messages/send',
                ttsTest: 'POST /api/messages/tts/test',
                ttsVoices: 'GET /api/messages/tts/voices',
                status: 'GET /api/messages/status/:messageId'
            },
            system: {
                health: 'GET /api/health',
                docs: 'GET /api/docs'
            }
        },
        messageTypes: ['text', 'image', 'pdf', 'video', 'audio', 'voice'],
        ttsVoices: ['nova', 'alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'sage', 'shimmer']
    });
});

// Import and initialize Session Manager
let sessionManager = null;

async function initializeSessionManager() {
    try {
        const SessionManager = require('./core/SessionManager');
        sessionManager = new SessionManager(io);
        
        // Start registering sessions after a short delay
        setTimeout(() => {
            sessionManager.startRegistering();
            console.log('✅ Session Manager initialized and started');
        }, 2000);
        
        return sessionManager;
    } catch (error) {
        console.error('❌ Error initializing Session Manager:', error.message);
        return null;
    }
}

// Socket.IO connection handler
io.on('connection', (socket) => {
    console.log('🔌 New client connected:', socket.id);
    
    // Send connection confirmation
    socket.emit('connected', {
        success: true,
        message: 'Connected to WhatsApp Session Manager',
        socketId: socket.id,
        timestamp: new Date().toISOString(),
        event: 'You can now listen for: qr:sessionId, pairing:sessionId, connection:sessionId'
    });
    
    // Handle client requests
    socket.on('get_sessions', async () => {
        try {
            if (sessionManager) {
                const activeSessions = sessionManager.getAllActiveSessions();
                socket.emit('sessions_list', {
                    success: true,
                    active: activeSessions
                });
            }
        } catch (error) {
            socket.emit('error', {
                success: false,
                error: error.message
            });
        }
    });
    
    socket.on('create_session', async (data) => {
        try {
            const response = await fetch(`http://localhost:${process.env.PORT || 4001}/api/sessions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await response.json();
            socket.emit('session_created', result);
        } catch (error) {
            socket.emit('error', {
                success: false,
                error: error.message
            });
        }
    });
    
    socket.on('disconnect', (reason) => {
        console.log(`🔌 Client disconnected: ${socket.id} (${reason})`);
    });
    
    socket.on('error', (error) => {
        console.error(`Socket error from ${socket.id}:`, error);
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('🚨 Server Error:', err.stack);
    res.status(500).json({
        success: false,
        error: process.env.NODE_ENV === 'development' ? err.message : 'Internal server error'
    });
});

// 404 handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Endpoint not found',
        path: req.path,
        method: req.method
    });
});

// Start server function
async function startServer() {
    try {
        // Create required directories
        await createDirectories();
        
        // Initialize session manager
        await initializeSessionManager();
        
        const PORT = process.env.PORT || 4001;
        
        server.listen(PORT, () => {
            console.log('\n' + '='.repeat(60));
            console.log('🚀 WHATSAPP SESSION MANAGER v2.0');
            console.log('='.repeat(60));
            console.log(`📡 Server running on: http://localhost:${PORT}`);
            console.log(`📱 App: ${process.env.APP_NAME || 'WyWkCstmMsngr'}`);
            console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log(`🔌 Socket.IO: ws://localhost:${PORT}`);
            console.log(`📁 Session store: ${process.env.SESSION_STORE || './src/store/sessions.json'}`);
            console.log(`🎤 Features: AI TTS, Voice Notes, Multi-session`);
            console.log('='.repeat(60));
            console.log('\n📋 Available Endpoints:');
            console.log('  GET  /              - Dashboard');
            console.log('  GET  /login         - QR Login');
            console.log('  GET  /login-phone   - Phone Login');
            console.log('  GET  /send          - Send Messages');
            console.log('  GET  /api/health    - Health Check');
            console.log('  GET  /api/sessions  - List all sessions');
            console.log('  POST /api/sessions  - Create new session');
            console.log('  POST /api/messages/send - Send message');
            console.log('  POST /api/messages/tts/test - Test TTS');
            console.log('='.repeat(60) + '\n');
        });
        
        // Handle server errors
        server.on('error', (error) => {
            if (error.code === 'EADDRINUSE') {
                console.error(`❌ Port ${PORT} is already in use`);
                console.log('💡 Try changing the PORT in .env file');
                process.exit(1);
            } else {
                console.error('❌ Server error:', error);
            }
        });
        
    } catch (error) {
        console.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

// Handle process termination
process.on('SIGINT', () => {
    console.log('\n🛑 Shutting down server...');
    if (sessionManager) {
        console.log('📴 Logging out all sessions...');
        // Clean up sessions
    }
    server.close(() => {
        console.log('✅ Server stopped');
        process.exit(0);
    });
});

process.on('uncaughtException', (error) => {
    console.error('🚨 Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('🚨 Unhandled Rejection at:', promise, 'reason:', reason);
});

// Export for use in other modules
module.exports = {
    app,
    server,
    io,
    sessionManager: () => sessionManager
};

// Start the server
startServer();