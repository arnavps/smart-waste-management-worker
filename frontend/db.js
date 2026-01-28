class VerdaflowDB {
    constructor() {
        this.dbName = 'VerdaflowWorkers';
        this.dbVersion = 1;
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Offline reports store
                if (!db.objectStoreNames.contains('reports')) {
                    const reportStore = db.createObjectStore('reports', { 
                        keyPath: 'id', 
                        autoIncrement: true 
                    });
                    reportStore.createIndex('timestamp', 'timestamp', { unique: false });
                    reportStore.createIndex('bin_id', 'bin_id', { unique: false });
                    reportStore.createIndex('synced', 'synced', { unique: false });
                }

                // Routes cache store
                if (!db.objectStoreNames.contains('routes')) {
                    const routeStore = db.createObjectStore('routes', { 
                        keyPath: 'id' 
                    });
                    routeStore.createIndex('crew_id', 'crew_id', { unique: false });
                    routeStore.createIndex('date', 'date', { unique: false });
                }

                // Bins cache store
                if (!db.objectStoreNames.contains('bins')) {
                    const binStore = db.createObjectStore('bins', { 
                        keyPath: 'id' 
                    });
                    binStore.createIndex('location', 'location', { unique: false });
                }

                // User session store
                if (!db.objectStoreNames.contains('sessions')) {
                    db.createObjectStore('sessions', { 
                        keyPath: 'id' 
                    });
                }
            };
        });
    }

    async addReport(reportData) {
        const transaction = this.db.transaction(['reports'], 'readwrite');
        const store = transaction.objectStore('reports');
        
        const report = {
            ...reportData,
            timestamp: new Date().toISOString(),
            synced: false,
            id: crypto.randomUUID()
        };

        return new Promise((resolve, reject) => {
            const request = store.add(report);
            request.onsuccess = () => resolve(report);
            request.onerror = () => reject(request.error);
        });
    }

    async getUnsyncedReports() {
        const transaction = this.db.transaction(['reports'], 'readonly');
        const store = transaction.objectStore('reports');
        const index = store.index('synced');
        
        return new Promise((resolve, reject) => {
            const request = index.getAll(false);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async markReportSynced(reportId) {
        const transaction = this.db.transaction(['reports'], 'readwrite');
        const store = transaction.objectStore('reports');
        
        return new Promise((resolve, reject) => {
            const getRequest = store.get(reportId);
            getRequest.onsuccess = () => {
                const report = getRequest.result;
                if (report) {
                    report.synced = true;
                    report.syncedAt = new Date().toISOString();
                    const updateRequest = store.put(report);
                    updateRequest.onsuccess = () => resolve(report);
                    updateRequest.onerror = () => reject(updateRequest.error);
                } else {
                    reject(new Error('Report not found'));
                }
            };
            getRequest.onerror = () => reject(getRequest.error);
        });
    }

    async cacheRoute(routeData) {
        const transaction = this.db.transaction(['routes'], 'readwrite');
        const store = transaction.objectStore('routes');
        
        return new Promise((resolve, reject) => {
            const request = store.put(routeData);
            request.onsuccess = () => resolve(routeData);
            request.onerror = () => reject(request.error);
        });
    }

    async getCachedRoute(crewId, date) {
        const transaction = this.db.transaction(['routes'], 'readonly');
        const store = transaction.objectStore('routes');
        const index = store.index('crew_id');
        
        return new Promise((resolve, reject) => {
            const request = index.getAll(crewId);
            request.onsuccess = () => {
                const routes = request.result;
                const route = routes.find(r => r.date === date);
                resolve(route);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async cacheBins(binsData) {
        const transaction = this.db.transaction(['bins'], 'readwrite');
        const store = transaction.objectStore('routes');
        
        const promises = binsData.map(bin => {
            return new Promise((resolve, reject) => {
                const request = store.put(bin);
                request.onsuccess = () => resolve(bin);
                request.onerror = () => reject(request.error);
            });
        });

        return Promise.all(promises);
    }

    async getCachedBin(binId) {
        const transaction = this.db.transaction(['bins'], 'readonly');
        const store = transaction.objectStore('bins');
        
        return new Promise((resolve, reject) => {
            const request = store.get(binId);
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async storeSession(sessionData) {
        const transaction = this.db.transaction(['sessions'], 'readwrite');
        const store = transaction.objectStore('sessions');
        
        const session = {
            ...sessionData,
            id: 'current',
            createdAt: new Date().toISOString()
        };

        return new Promise((resolve, reject) => {
            const request = store.put(session);
            request.onsuccess = () => resolve(session);
            request.onerror = () => reject(request.error);
        });
    }

    async getSession() {
        const transaction = this.db.transaction(['sessions'], 'readonly');
        const store = transaction.objectStore('sessions');
        
        return new Promise((resolve, reject) => {
            const request = store.get('current');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async clearSession() {
        const transaction = this.db.transaction(['sessions'], 'readwrite');
        const store = transaction.objectStore('sessions');
        
        return new Promise((resolve, reject) => {
            const request = store.delete('current');
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async getStorageStats() {
        const reports = await this.getUnsyncedReports();
        const session = await this.getSession();
        
        return {
            unsyncedReports: reports.length,
            hasActiveSession: !!session,
            dbVersion: this.dbVersion,
            dbName: this.dbName
        };
    }
}

// Export for use in main app
window.VerdaflowDB = VerdaflowDB;
