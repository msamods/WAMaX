const fs = require('fs').promises;
const path = require('path');

class SessionStore {
    constructor() {
        this.storePath = process.env.SESSION_STORE || './src/store/sessions.json';
        this.ensureStoreExists();
    }

    async ensureStoreExists() {
        try {
            await fs.access(this.storePath);
        } catch (error) {
            await fs.writeFile(this.storePath, JSON.stringify([], null, 2));
        }
    }

    async readSessions() {
        try {
            const data = await fs.readFile(this.storePath, 'utf8');
            return JSON.parse(data);
        } catch (error) {
            console.error('Error reading sessions:', error);
            return [];
        }
    }

    async writeSessions(sessions) {
        try {
            await fs.writeFile(this.storePath, JSON.stringify(sessions, null, 2));
        } catch (error) {
            console.error('Error writing sessions:', error);
        }
    }

    async addSession(session) {
        const sessions = await this.readSessions();
        sessions.push({
            ...session,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
        });
        await this.writeSessions(sessions);
        return session;
    }

    async getSession(sessionId) {
        const sessions = await this.readSessions();
        return sessions.find(s => s.sessionId === sessionId);
    }

    async updateSession(sessionId, updates) {
        const sessions = await this.readSessions();
        const index = sessions.findIndex(s => s.sessionId === sessionId);
        
        if (index !== -1) {
            sessions[index] = {
                ...sessions[index],
                ...updates,
                updatedAt: new Date().toISOString()
            };
            await this.writeSessions(sessions);
            return sessions[index];
        }
        return null;
    }

    async deleteSession(sessionId) {
        const sessions = await this.readSessions();
        const filtered = sessions.filter(s => s.sessionId !== sessionId);
        await this.writeSessions(filtered);
        return true;
    }

    async getSessionsByStatus(status) {
        const sessions = await this.readSessions();
        return sessions.filter(s => s.status === status);
    }

    async getAllSessions() {
        return await this.readSessions();
    }

    async getReadySessions() {
        const sessions = await this.readSessions();
        return sessions.filter(s => s.status === 'READY');
    }

    async getActiveSessions() {
        const sessions = await this.readSessions();
        return sessions.filter(s => ['READY', 'CONNECTING', 'REGISTERING'].includes(s.status));
    }

    async cleanupOldSessions(days = 7) {
        const sessions = await this.readSessions();
        const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        
        const filtered = sessions.filter(session => {
            const sessionDate = new Date(session.updatedAt || session.createdAt);
            return sessionDate > cutoff || ['READY', 'REGISTERING'].includes(session.status);
        });
        
        if (filtered.length !== sessions.length) {
            await this.writeSessions(filtered);
            return sessions.length - filtered.length;
        }
        return 0;
    }
}

module.exports = new SessionStore();