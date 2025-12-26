// Main application JavaScript for WhatsApp Session Manager

// Global variables
let socket = null;
let isConnected = false;
let reconnectAttempts = 0;
const maxReconnectAttempts = 5;

// Initialize socket connection
function initializeSocket() {
    const socketUrl = window.location.origin;
    
    // Connect to Socket.IO server
    socket = io(socketUrl, {
        reconnection: true,
        reconnectionAttempts: maxReconnectAttempts,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        timeout: 20000,
        transports: ['websocket', 'polling']
    });
    
    // Socket event handlers
    socket.on('connect', () => {
        console.log('✅ Socket.IO connected:', socket.id);
        isConnected = true;
        reconnectAttempts = 0;
        updateConnectionStatus(true);
        
        // Request sessions list
        socket.emit('get_sessions');
    });
    
    socket.on('disconnect', (reason) => {
        console.log('❌ Socket.IO disconnected:', reason);
        isConnected = false;
        updateConnectionStatus(false);
        
        if (reason === 'io server disconnect') {
            // Server intentionally disconnected, try to reconnect
            socket.connect();
        }
    });
    
    socket.on('connect_error', (error) => {
        console.error('Socket connection error:', error);
        reconnectAttempts++;
        
        if (reconnectAttempts >= maxReconnectAttempts) {
            console.error('Max reconnection attempts reached');
            showNotification('Connection failed. Please refresh the page.', 'error');
        }
    });
    
    socket.on('connected', (data) => {
        console.log('Server connected:', data);
        showNotification('Connected to WhatsApp Manager', 'success');
    });
    
    socket.on('sessions_list', (data) => {
        if (data.success) {
            updateSessionsList(data.active);
            updateDashboardStats(data.active);
        }
    });
    
    socket.on('session_created', (data) => {
        if (data.success) {
            showNotification('Session created successfully!', 'success');
            
            // If we're on the dashboard, refresh sessions
            if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
                socket.emit('get_sessions');
            }
        } else {
            showNotification('Failed to create session: ' + data.error, 'error');
        }
    });
    
    socket.on('error', (data) => {
        console.error('Socket error:', data);
        showNotification(data.error || 'An error occurred', 'error');
    });
    
    // Listen for session-specific events
    socket.onAny((eventName, ...args) => {
        // Handle QR code events
        if (eventName.startsWith('qr:')) {
            const sessionId = eventName.substring(3);
            console.log(`QR code received for session: ${sessionId}`);
            
            // If we have a QR display for this session, update it
            const qrDisplay = document.getElementById('qr-code');
            if (qrDisplay && args[0]) {
                qrDisplay.src = args[0];
                showNotification('QR code updated', 'info');
            }
        }
        
        // Handle pairing code events
        if (eventName.startsWith('pairing:')) {
            const sessionId = eventName.substring(8);
            console.log(`Pairing code received for session: ${sessionId}`, args[0]);
            
            // Update UI if we're on phone login page
            const pairingDisplay = document.getElementById('pairing-code');
            if (pairingDisplay && args[0]) {
                pairingDisplay.textContent = args[0];
                document.getElementById('pairing-code-display')?.classList.add('show');
                showNotification('Pairing code generated!', 'success');
            }
        }
        
        // Handle connection updates
        if (eventName.startsWith('connection:')) {
            const sessionId = eventName.substring(11);
            console.log(`Connection update for ${sessionId}:`, args[0]);
        }
    });
}

// Update connection status indicator
function updateConnectionStatus(connected) {
    const indicator = document.getElementById('status-indicator');
    const statusText = document.getElementById('connection-status');
    
    if (indicator && statusText) {
        if (connected) {
            indicator.className = 'status-indicator connected';
            statusText.textContent = 'Connected';
            
            // Also update WebSocket status if element exists
            const wsStatus = document.getElementById('websocket-status');
            if (wsStatus) {
                wsStatus.textContent = 'Connected';
                wsStatus.style.color = 'var(--whatsapp-green)';
            }
        } else {
            indicator.className = 'status-indicator disconnected';
            statusText.textContent = 'Disconnected';
            
            const wsStatus = document.getElementById('websocket-status');
            if (wsStatus) {
                wsStatus.textContent = 'Disconnected';
                wsStatus.style.color = 'var(--whatsapp-red)';
            }
        }
    }
}

// Update sessions list in sidebar
function updateSessionsList(sessions) {
    const sessionsList = document.getElementById('sessions-list');
    const readySessionsCount = document.getElementById('ready-sessions-count');
    const activeSessionsCount = document.getElementById('active-sessions-count');
    
    if (!sessionsList) return;
    
    // Clear existing list except loading indicator
    const loadingItems = sessionsList.querySelectorAll('.loading');
    loadingItems.forEach(item => item.remove());
    
    // Clear all items if we have no sessions
    if (!sessions || sessions.length === 0) {
        sessionsList.innerHTML = `
            <div class="session-item empty">
                <i class="fas fa-user-slash"></i>
                <span>No active sessions<br>
                <a href="login.html" style="color: var(--whatsapp-green); text-decoration: underline;">
                    Create a session
                </a></span>
            </div>
        `;
        
        if (readySessionsCount) readySessionsCount.textContent = '0 Ready';
        if (activeSessionsCount) activeSessionsCount.textContent = '0 Active';
        return;
    }
    
    // Count ready sessions
    const readySessions = sessions.filter(s => s.status === 'READY').length;
    if (readySessionsCount) readySessionsCount.textContent = `${readySessions} Ready`;
    if (activeSessionsCount) activeSessionsCount.textContent = `${sessions.length} Active`;
    
    // Create session items
    sessionsList.innerHTML = '';
    sessions.forEach(session => {
        const statusColors = {
            'READY': 'var(--whatsapp-green)',
            'REGISTERING': 'var(--whatsapp-orange)',
            'CONNECTING': 'var(--whatsapp-blue)',
            'QR_GENERATED': 'var(--whatsapp-purple)',
            'FAILED': 'var(--whatsapp-red)',
            'LOGGED_OUT': 'var(--whatsapp-text-secondary)',
            'RECONNECTING': 'var(--whatsapp-orange)'
        };
        
        const statusText = {
            'READY': 'Ready',
            'REGISTERING': 'Registering',
            'CONNECTING': 'Connecting',
            'QR_GENERATED': 'QR Generated',
            'FAILED': 'Failed',
            'LOGGED_OUT': 'Logged Out',
            'RECONNECTING': 'Reconnecting'
        };
        
        const sessionItem = document.createElement('div');
        sessionItem.className = 'session-item';
        sessionItem.innerHTML = `
            <div class="session-status" style="background: ${statusColors[session.status] || 'gray'}"></div>
            <div class="session-info">
                <strong>${session.sessionId}</strong>
                <small>${session.method || 'unknown'} • ${statusText[session.status] || session.status}</small>
            </div>
            ${session.status === 'READY' ? '<span class="session-ready"><i class="fas fa-check"></i></span>' : ''}
        `;
        
        // Add click handler for dashboard
        if (window.location.pathname === '/' || window.location.pathname === '/index.html') {
            sessionItem.style.cursor = 'pointer';
            sessionItem.onclick = () => {
                showSessionDetails(session.sessionId);
            };
        }
        
        sessionsList.appendChild(sessionItem);
    });
}

// Update dashboard statistics
function updateDashboardStats(sessions) {
    if (!sessions) return;
    
    // Update stats on dashboard
    const totalSessions = document.getElementById('total-sessions');
    const readySessions = document.getElementById('ready-sessions');
    const pendingSessions = document.getElementById('pending-sessions');
    
    if (totalSessions) {
        totalSessions.textContent = sessions.length;
    }
    
    if (readySessions) {
        const readyCount = sessions.filter(s => s.status === 'READY').length;
        readySessions.textContent = readyCount;
    }
    
    if (pendingSessions) {
        const pendingCount = sessions.filter(s => s.status !== 'READY').length;
        pendingSessions.textContent = pendingCount;
    }
    
    // Update recent sessions table
    updateRecentSessionsTable(sessions);
}

// Update recent sessions table on dashboard
function updateRecentSessionsTable(sessions) {
    const tableBody = document.getElementById('recent-sessions-table');
    if (!tableBody) return;
    
    // Clear table
    tableBody.innerHTML = '';
    
    if (!sessions || sessions.length === 0) {
        tableBody.innerHTML = `
            <tr>
                <td colspan="6" class="empty-cell">
                    <i class="fas fa-user-slash"></i>
                    <p>No sessions found</p>
                    <a href="login.html" style="color: var(--whatsapp-green); text-decoration: underline;">
                        Create your first session
                    </a>
                </td>
            </tr>
        `;
        return;
    }
    
    // Sort by last active (newest first) and take first 10
    const recentSessions = sessions
        .sort((a, b) => new Date(b.lastActive || b.createdAt) - new Date(a.lastActive || a.createdAt))
        .slice(0, 10);
    
    recentSessions.forEach(session => {
        const row = document.createElement('tr');
        
        // Format date
        const date = new Date(session.lastActive || session.createdAt);
        const formattedDate = date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});
        
        // Status badge
        let statusBadge = '';
        switch(session.status) {
            case 'READY':
                statusBadge = '<span class="status-badge status-ready">Ready</span>';
                break;
            case 'REGISTERING':
                statusBadge = '<span class="status-badge status-registering">Registering</span>';
                break;
            case 'CONNECTING':
                statusBadge = '<span class="status-badge status-connecting">Connecting</span>';
                break;
            case 'QR_GENERATED':
                statusBadge = '<span class="status-badge status-qr_generated">QR Generated</span>';
                break;
            case 'FAILED':
                statusBadge = '<span class="status-badge status-failed">Failed</span>';
                break;
            case 'LOGGED_OUT':
                statusBadge = '<span class="status-badge status-logged_out">Logged Out</span>';
                break;
            case 'RECONNECTING':
                statusBadge = '<span class="status-badge status-reconnecting">Reconnecting</span>';
                break;
            default:
                statusBadge = `<span class="status-badge">${session.status}</span>`;
        }
        
        // Method badge
        const methodBadge = session.method === 'qr' 
            ? '<span class="badge badge-qr">QR</span>'
            : '<span class="badge badge-phone">Phone</span>';
        
        row.innerHTML = `
            <td>
                <code class="session-id">${session.sessionId.substring(0, 12)}...</code>
            </td>
            <td>${session.name || 'Unnamed Session'}</td>
            <td>${methodBadge}</td>
            <td>${statusBadge}</td>
            <td>${formattedDate}</td>
            <td>
                <div class="action-buttons">
                    <button class="btn-small btn-info" onclick="viewSession('${session.sessionId}')" title="View">
                        <i class="fas fa-eye"></i>
                    </button>
                    ${session.status === 'READY' ? `
                        <button class="btn-small btn-primary" onclick="useSession('${session.sessionId}')" title="Use">
                            <i class="fas fa-paper-plane"></i>
                        </button>
                    ` : ''}
                    <button class="btn-small btn-warning" onclick="reloginSession('${session.sessionId}')" title="Re-login">
                        <i class="fas fa-sync-alt"></i>
                    </button>
                    <button class="btn-small btn-danger" onclick="deleteSession('${session.sessionId}')" title="Delete">
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            </td>
        `;
        
        tableBody.appendChild(row);
    });
}

// Show session details (for dashboard)
function showSessionDetails(sessionId) {
    showNotification(`Loading session details: ${sessionId}`, 'info');
    
    fetch(`/api/sessions/${sessionId}`)
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                const session = data.session;
                const message = `
                    <strong>${session.name}</strong><br>
                    ID: ${session.sessionId}<br>
                    Method: ${session.method}<br>
                    Status: ${session.status}<br>
                    Created: ${new Date(session.createdAt).toLocaleString()}
                `;
                
                showNotification(message, 'info', 10000);
            } else {
                showNotification('Failed to load session details: ' + data.error, 'error');
            }
        })
        .catch(error => {
            showNotification('Error: ' + error.message, 'error');
        });
}

// View session details
function viewSession(sessionId) {
    window.open(`/api/sessions/${sessionId}`, '_blank');
}

// Use session (redirect to send page)
function useSession(sessionId) {
    showNotification(`Using session: ${sessionId}`, 'info');
    window.location.href = `send.html?session=${sessionId}`;
}

// Re-login session
function reloginSession(sessionId) {
    if (!confirm('Request re-login for this session?')) return;
    
    showNotification(`Requesting re-login for: ${sessionId}`, 'info');
    
    fetch(`/api/sessions/${sessionId}/relogin`, {
        method: 'POST'
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            showNotification('Re-login requested successfully', 'success');
            // Refresh sessions list
            if (socket && isConnected) {
                socket.emit('get_sessions');
            }
        } else {
            showNotification('Failed to request re-login: ' + data.error, 'error');
        }
    })
    .catch(error => {
        showNotification('Error: ' + error.message, 'error');
    });
}

// Delete session
function deleteSession(sessionId) {
    if (!confirm('Are you sure you want to delete this session? This action cannot be undone.')) return;
    
    showNotification(`Deleting session: ${sessionId}`, 'warning');
    
    fetch(`/api/sessions/${sessionId}`, {
        method: 'DELETE'
    })
    .then(response => response.json())
    .then(data => {
        if (data.success) {
            showNotification('Session deleted successfully', 'success');
            // Refresh sessions list
            if (socket && isConnected) {
                socket.emit('get_sessions');
            }
        } else {
            showNotification('Failed to delete session: ' + data.error, 'error');
        }
    })
    .catch(error => {
        showNotification('Error: ' + error.message, 'error');
    });
}

// Show notification/toast
function showNotification(message, type = 'info', duration = 5000) {
    // Check if we're using the custom toast system
    const toastContainer = document.getElementById('toast-container');
    if (toastContainer) {
        // Use the existing toast system
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        
        let icon = 'info-circle';
        if (type === 'success') icon = 'check-circle';
        if (type === 'error') icon = 'exclamation-circle';
        if (type === 'warning') icon = 'exclamation-triangle';
        
        toast.innerHTML = `
            <i class="fas fa-${icon}"></i>
            <div>
                <p>${message}</p>
            </div>
            <button class="btn-icon" onclick="this.parentElement.remove()">
                <i class="fas fa-times"></i>
            </button>
        `;
        
        toastContainer.appendChild(toast);
        
        setTimeout(() => {
            if (toast.parentElement) {
                toast.remove();
            }
        }, duration);
    } else {
        // Fallback to browser notification
        console.log(`${type.toUpperCase()}: ${message}`);
        
        // Try to use browser notifications if available
        if ('Notification' in window && Notification.permission === 'granted') {
            new Notification('WhatsApp Manager', {
                body: message,
                icon: 'https://upload.wikimedia.org/wikipedia/commons/6/6b/WhatsApp.svg'
            });
        }
    }
}

// Check system health
function checkSystemHealth() {
    fetch('/api/health')
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                showNotification('System is healthy and running!', 'success');
                return data;
            } else {
                throw new Error('Health check failed');
            }
        })
        .catch(error => {
            showNotification('System health check failed: ' + error.message, 'error');
        });
}

// Initialize application
function initializeApp() {
    console.log('🚀 Initializing WhatsApp Session Manager v2.0');
    
    // Initialize Socket.IO connection
    initializeSocket();
    
    // Check if we're on a specific page that needs additional initialization
    const path = window.location.pathname;
    
    if (path === '/' || path === '/index.html' || path.endsWith('index.html')) {
        // Dashboard-specific initialization
        console.log('📊 Dashboard initialization');
        
        // Load initial data
        setTimeout(() => {
            if (socket && isConnected) {
                socket.emit('get_sessions');
            } else {
                // Fallback to fetch API
                fetch('/api/sessions')
                    .then(response => response.json())
                    .then(data => {
                        if (data.success) {
                            updateDashboardStats(data.sessions);
                        }
                    });
            }
            
            // Check system health
            checkSystemHealth();
        }, 1000);
    }
    
    // Set up periodic health checks
    setInterval(() => {
        if (socket && !isConnected) {
            console.log('Attempting to reconnect socket...');
            socket.connect();
        }
    }, 30000);
    
    // Set up beforeunload handler
    window.addEventListener('beforeunload', () => {
        if (socket) {
            socket.disconnect();
        }
    });
}

// Initialize when DOM is loaded
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeApp);
} else {
    initializeApp();
}

// Make functions available globally
window.socket = socket;
window.isConnected = isConnected;
window.showNotification = showNotification;
window.checkSystemHealth = checkSystemHealth;
window.viewSession = viewSession;
window.useSession = useSession;
window.reloginSession = reloginSession;
window.deleteSession = deleteSession;