const express = require('express');
const router = express.Router();
const SessionManager = require('../core/SessionManager');
const aiTTS = require('../core/aiTTS');

// Store session manager reference
let sessionManager;

// Initialize session manager when needed
function getSessionManager(io) {
    if (!sessionManager && io) {
        const SessionManager = require('../core/SessionManager');
        sessionManager = new SessionManager(io);
        sessionManager.startRegistering();
    }
    return sessionManager;
}

// Send message
router.post('/send', async (req, res) => {
    try {
        const { sessionId, to, type, text, url, caption, fileName, voice, speed, duration } = req.body;

        // Validation
        if (!sessionId || !to || !type) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields: sessionId, to, type'
            });
        }

        // Validate phone number
        const phoneRegex = /^[0-9]{10,15}$/;
        const cleanNumber = to.replace(/\D/g, '');
        if (!phoneRegex.test(cleanNumber)) {
            return res.status(400).json({
                success: false,
                error: 'Invalid phone number format. Use 10-15 digits'
            });
        }

        // Create message object
        const message = { type };
        
        switch (type) {
            case 'text':
                if (!text) {
                    return res.status(400).json({
                        success: false,
                        error: 'Text message requires "text" field'
                    });
                }
                message.text = text;
                break;
                
            case 'image':
                if (!url) {
                    return res.status(400).json({
                        success: false,
                        error: 'Image message requires "url" field'
                    });
                }
                message.url = url;
                message.caption = caption || '';
                break;
                
            case 'pdf':
                if (!url) {
                    return res.status(400).json({
                        success: false,
                        error: 'PDF message requires "url" field'
                    });
                }
                message.url = url;
                message.fileName = fileName || 'document.pdf';
                break;
                
            case 'video':
                if (!url) {
                    return res.status(400).json({
                        success: false,
                        error: 'Video message requires "url" field'
                    });
                }
                message.url = url;
                message.caption = caption || '';
                break;
                
            case 'audio':
                if (!url) {
                    return res.status(400).json({
                        success: false,
                        error: 'Audio message requires "url" field'
                    });
                }
                message.url = url;
                break;
                
            case 'voice':
            case 'voicenote':
                // For voice notes, either URL or text (for TTS) is required
                if (!url && !text) {
                    return res.status(400).json({
                        success: false,
                        error: 'Voice note requires either "url" or "text" field'
                    });
                }
                
                if (text && !url) {
                    // Use TTS to generate voice note
                    console.log('🎤 Generating TTS voice note...');
                    const ttsResult = await aiTTS(text, voice || 'coral', speed || '1.00');
                    
                    if (ttsResult.error) {
                        return res.status(500).json({
                            success: false,
                            error: `TTS failed: ${ttsResult.error}`
                        });
                    }
                    
                    message.url = ttsResult.url;
                    message.text = text; // Keep original text for reference
                    console.log(`✅ TTS generated: ${ttsResult.url}`);
                } else {
                    message.url = url;
                }
                
                message.voice = voice || 'coral';
                message.speed = speed || '1.00';
                message.duration = duration || 5;
                break;
                
            default:
                return res.status(400).json({
                    success: false,
                    error: `Unsupported message type: ${type}. Use "text", "image", "pdf", "video", "audio", or "voice"`
                });
        }

        // Get session manager from app context
        const { io } = require('../server');
        const manager = getSessionManager(io);
        
        if (!manager) {
            return res.status(500).json({
                success: false,
                error: 'Session manager not initialized'
            });
        }

        // Send message
        const result = await manager.sendMessage(sessionId, cleanNumber, message);
        
        res.json({
            success: true,
            message: 'Message sent successfully',
            data: result,
            ttsGenerated: (type === 'voice' || type === 'voicenote') && text && !url
        });

    } catch (error) {
        console.error('❌ Error sending message:', error);
        res.status(500).json({
            success: false,
            error: error.message || 'Failed to send message'
        });
    }
});

// TTS Test endpoint
router.post('/tts/test', async (req, res) => {
    try {
        const { text, voice, speed } = req.body;
        
        if (!text) {
            return res.status(400).json({
                success: false,
                error: 'Text is required for TTS'
            });
        }
        
        console.log(`🎤 Testing TTS: "${text.substring(0, 50)}..." with voice: ${voice || 'coral'}`);
        
        const result = await aiTTS(text, voice, speed);
        
        if (result.error) {
            return res.status(500).json({
                success: false,
                error: result.error
            });
        }
        
        res.json({
            success: true,
            message: 'TTS generated successfully',
            url: result.url,
            text: text,
            voice: voice || 'coral',
            speed: speed || '1.00',
            timestamp: new Date().toISOString()
        });
        
    } catch (error) {
        console.error('TTS test error:', error);
        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

// Get available voices
router.get('/tts/voices', (req, res) => {
    res.json({
        success: true,
        voices: [
            { id: 'nova', name: 'Nova', description: 'Clear and balanced' },
            { id: 'alloy', name: 'Alloy', description: 'Warm and friendly' },
            { id: 'ash', name: 'Ash', description: 'Calm and soothing' },
            { id: 'coral', name: 'Coral', description: 'Bright and energetic (Default)' },
            { id: 'echo', name: 'Echo', description: 'Deep and resonant' },
            { id: 'fable', name: 'Fable', description: 'Storytelling tone' },
            { id: 'onyx', name: 'Onyx', description: 'Professional and formal' },
            { id: 'sage', name: 'Sage', description: 'Wise and gentle' },
            { id: 'shimmer', name: 'Shimmer', description: 'Playful and cheerful' }
        ],
        default: 'coral',
        speeds: [
            { value: '0.75', label: 'Slow (0.75x)' },
            { value: '0.85', label: 'Medium Slow (0.85x)' },
            { value: '1.00', label: 'Normal (1.00x)' },
            { value: '1.15', label: 'Medium Fast (1.15x)' },
            { value: '1.25', label: 'Fast (1.25x)' }
        ],
        maxTextLength: 5000
    });
});

// Get message status (placeholder for future)
router.get('/status/:messageId', async (req, res) => {
    res.json({
        success: true,
        status: 'delivered',
        messageId: req.params.messageId,
        timestamp: new Date().toISOString()
    });
});

// Test endpoint
router.get('/test', (req, res) => {
    res.json({
        success: true,
        message: 'Messages API is working',
        timestamp: new Date().toISOString(),
        endpoints: {
            send: 'POST /api/messages/send',
            ttsTest: 'POST /api/messages/tts/test',
            ttsVoices: 'GET /api/messages/tts/voices',
            status: 'GET /api/messages/status/:messageId'
        },
        supportedTypes: ['text', 'image', 'pdf', 'video', 'audio', 'voice']
    });
});

module.exports = router;