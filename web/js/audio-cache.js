// ==================== IndexedDB TTS 缓存管理 ====================
class AudioCacheManager {
    constructor() {
        this.dbName = 'ShadowEbookTTS';
        this.dbVersion = 1;
        this.storeName = 'audio_cache';
        this.db = null;
        this.cacheProgress = {};
    }

    async open() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => { this.db = request.result; resolve(this.db); };
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains(this.storeName)) {
                    const store = db.createObjectStore(this.storeName, { keyPath: 'id' });
                    store.createIndex('bookId', 'bookId', { unique: false });
                    store.createIndex('sentenceIndex', 'sentenceIndex', { unique: false });
                }
            };
        });
    }

    async getSentenceId(bookId, sentenceIndex, text) {
        const textHash = await this.hashText(text + (typeof voiceForRequest === 'function' ? voiceForRequest() : currentVoice));
        return `${bookId}_${sentenceIndex}_${textHash}`;
    }

    async hashText(text) {
        const encoder = new TextEncoder();
        const data = encoder.encode(text);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        const hashArray = Array.from(new Uint8Array(hashBuffer));
        return hashArray.map(b => b.toString(16).padStart(2, '0')).join('').substring(0, 16);
    }

    async getAudio(bookId, sentenceIndex, text) {
        await this.ensureOpen();
        const id = await this.getSentenceId(bookId, sentenceIndex, text);
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(this.storeName, 'readonly');
            const request = tx.objectStore(this.storeName).get(id);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve(request.result?.audio || null);
        });
    }

    async saveAudio(bookId, sentenceIndex, text, audioBlob) {
        await this.ensureOpen();
        const id = await this.getSentenceId(bookId, sentenceIndex, text);
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(this.storeName, 'readwrite');
            const request = tx.objectStore(this.storeName).put({
                id, bookId, sentenceIndex, text, audio: audioBlob,
                voice: (typeof voiceForRequest === 'function' ? voiceForRequest() : currentVoice), cachedAt: Date.now()
            });
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                if (!this.cacheProgress[bookId]) this.cacheProgress[bookId] = { cached: 0, total: 0 };
                this.cacheProgress[bookId].cached++;
                resolve(id);
            };
        });
    }

    async getBookProgress(bookId) {
        await this.ensureOpen();
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(this.storeName, 'readonly');
            const request = tx.objectStore(this.storeName).index('bookId').getAll(bookId);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const cached = request.result || [];
                resolve({ cached: cached.length, total: this.cacheProgress[bookId]?.total || 0 });
            };
        });
    }

    setBookTotal(bookId, total) {
        if (!this.cacheProgress[bookId]) this.cacheProgress[bookId] = { cached: 0, total: 0 };
        this.cacheProgress[bookId].total = total;
    }

    async clearBookCache(bookId) {
        await this.ensureOpen();
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(this.storeName, 'readwrite');
            const cursor = tx.objectStore(this.storeName).index('bookId').openCursor(bookId);
            cursor.onerror = () => reject(cursor.error);
            cursor.onsuccess = (event) => {
                const cur = event.target.result;
                if (cur) { cur.delete(); cur.continue(); }
                else { if (this.cacheProgress[bookId]) this.cacheProgress[bookId].cached = 0; resolve(); }
            };
        });
    }

    async ensureOpen() {
        if (!this.db) await this.open();
    }
}
