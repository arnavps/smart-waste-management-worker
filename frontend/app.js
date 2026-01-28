class VerdaflowApp {
    constructor() {
        this.currentView = 'route';
        this.selectedBin = null;
        this.map = null;
        this.userLocation = null;
        this.offlineReports = [];
        this.db = null;
        this.initializeApp();
    }

    async initializeApp() {
        console.log('Verdaflow Workers App initialized');

        // Ensure result overlay is hidden on startup (multiple methods)
        const resultOverlay = document.getElementById('result-overlay');
        if (resultOverlay) {
            resultOverlay.classList.add('hidden');
            resultOverlay.style.display = 'none';
            console.log('Result overlay hidden on startup');
        }

        // Clear any existing result content
        const resultContent = document.getElementById('result-content');
        if (resultContent) {
            resultContent.innerHTML = '';
        }

        // Load IndexedDB
        this.loadScript('db.js', () => {
            this.initDatabase();
        });

        // Check authentication
        if (!this.checkAuth()) {
            window.location.href = '/auth.html';
            return;
        }

        // Initialize map
        this.initializeMap();

        // Load route data
        this.loadRoute();

        // Setup event listeners
        this.setupEventListeners();

        // Initialize service worker
        this.initializeServiceWorker();

        // Start GPS tracking
        this.startGPSTracking();

        // Setup online/offline listeners
        this.setupConnectivityListeners();
    }

    loadScript(src, callback) {
        const script = document.createElement('script');
        script.src = src;
        script.onload = callback;
        document.head.appendChild(script);
    }

    async initDatabase() {
        try {
            // Clear any old localStorage reports that might be causing issues
            localStorage.removeItem('offlineReports');
            console.log('Cleared old localStorage reports');

            // Clear IndexedDB for fresh start (debugging)
            if (window.indexedDB) {
                const deleteRequest = indexedDB.deleteDatabase('VerdaflowWorkers');
                deleteRequest.onsuccess = () => {
                    console.log('IndexedDB cleared for fresh start');
                };
                deleteRequest.onerror = () => {
                    console.log('Failed to clear IndexedDB');
                };
            }

            // Wait a bit for DB to clear, then initialize
            setTimeout(async () => {
                this.db = new VerdaflowDB();
                await this.db.init();
                console.log('IndexedDB initialized fresh');

                // Sync offline reports on startup (but don't show success message)
                this.syncOfflineReports(true);
            }, 500);
        } catch (error) {
            console.error('Failed to initialize IndexedDB:', error);
        }
    }

    checkAuth() {
        const token = localStorage.getItem('verdaflow_token');
        const user = localStorage.getItem('verdaflow_user');
        return token && user;
    }

    initializeMap() {
        this.map = L.map('map').setView([19.0760, 72.8777], 13);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap contributors',
            maxZoom: 19
        }).addTo(this.map);

        this.getUserLocation();
        this.addRouteLayer();
    }

    addRouteLayer() {
        const routeCoordinates = [
            [19.0760, 72.8777],
            [19.0800, 72.8800],
            [19.0750, 72.8850],
            [19.0700, 72.8750]
        ];

        this.routeLine = L.polyline(routeCoordinates, {
            color: '#16A34A',
            weight: 6,
            opacity: 0.8
        }).addTo(this.map);
    }

    startGPSTracking() {
        if (navigator.geolocation) {
            // Watch position for real-time tracking
            navigator.geolocation.watchPosition(
                (position) => {
                    this.userLocation = {
                        lat: position.coords.latitude,
                        lng: position.coords.longitude,
                        accuracy: position.coords.accuracy,
                        timestamp: position.timestamp
                    };

                    // Update map center
                    if (this.map) {
                        this.map.setView([this.userLocation.lat, this.userLocation.lng], 14);
                    }
                },
                (error) => {
                    console.error('GPS tracking error:', error);
                },
                {
                    enableHighAccuracy: true,
                    maximumAge: 30000,
                    timeout: 10000
                }
            );
        }
    }

    getUserLocation() {
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    this.userLocation = {
                        lat: position.coords.latitude,
                        lng: position.coords.longitude,
                        accuracy: position.coords.accuracy,
                        timestamp: position.timestamp
                    };

                    if (this.map) {
                        this.map.setView([this.userLocation.lat, this.userLocation.lng], 14);

                        L.marker([this.userLocation.lat, this.userLocation.lng], {
                            icon: L.divIcon({
                                className: 'user-location',
                                html: '<div style="background: #4285F4; width: 16px; height: 16px; border-radius: 50%; border: 3px solid white; box-shadow: 0 2px 4px rgba(0,0,0,0.3);"></div>',
                                iconSize: [22, 22]
                            })
                        }).addTo(this.map);
                    }
                },
                (error) => {
                    console.error('Location error:', error);
                }
            );
        }
    }

    async loadRoute() {
        try {
            const response = await fetch('/api/v1/routes/CREW-001/today');
            const route = await response.json();
            this.displayRoute(route);

            // Cache route in IndexedDB
            if (this.db) {
                await this.db.cacheRoute(route);
            }
        } catch (error) {
            console.error('Error loading route:', error);

            // Try to load from cache
            if (this.db) {
                const cachedRoute = await this.db.getCachedRoute('CREW-001', new Date().toISOString().split('T')[0]);
                if (cachedRoute) {
                    this.displayRoute(cachedRoute);
                    this.showMessage('Using cached route data', 'success');
                } else {
                    this.displayMockRoute();
                }
            } else {
                this.displayMockRoute();
            }
        }
    }

    displayRoute(route) {
        const binsList = document.getElementById('bins-list');
        binsList.innerHTML = '';

        // Clear existing route line
        if (this.map && this.routeLine) {
            this.map.removeLayer(this.routeLine);
        }

        // Add new route line
        if (this.map && route.optimized_path) {
            const coordinates = route.optimized_path.coordinates.map(coord => [coord[1], coord[0]]);
            this.routeLine = L.polyline(coordinates, {
                color: '#16A34A',
                weight: 6,
                opacity: 0.8
            }).addTo(this.map);
        }

        // Add bin markers and cards
        route.bins.forEach(bin => {
            const binCard = this.createBinCard(bin);
            binsList.appendChild(binCard);

            if (this.map) {
                const fillColor = bin.predicted_fill_level > 70 ? '#DC2626' :
                    bin.predicted_fill_level > 40 ? '#F59E0B' : '#16A34A';

                L.marker([bin.lat, bin.lng], {
                    icon: L.divIcon({
                        className: 'bin-marker',
                        html: `<div style="background: ${fillColor}; width: 24px; height: 24px; border-radius: 50%; border: 3px solid white; box-shadow: 0 2px 4px rgba(0,0,0,0.3); display: flex; align-items: center; justify-content: center; color: white; font-weight: bold; font-size: 10px;">${bin.id.split('-')[1]}</div>`,
                        iconSize: [30, 30]
                    })
                }).addTo(this.map);
            }
        });
    }

    createBinMarker(bin, color) {
        const el = document.createElement('div');
        el.style.background = color;
        el.style.width = '24px';
        el.style.height = '24px';
        el.style.borderRadius = '50%';
        el.style.border = '3px solid white';
        el.style.boxShadow = '0 2px 4px rgba(0,0,0,0.3)';
        el.style.display = 'flex';
        el.style.alignItems = 'center';
        el.style.justifyContent = 'center';
        el.style.color = 'white';
        el.style.fontWeight = 'bold';
        el.style.fontSize = '10px';
        el.textContent = bin.id.split('-')[1];
        return el;
    }

    displayMockRoute() {
        const mockBins = [
            { id: 'BIN-001', lat: 19.0760, lng: 72.8777, predicted_fill_level: 85, address: 'Main Street & 1st Ave' },
            { id: 'BIN-002', lat: 19.0800, lng: 72.8800, predicted_fill_level: 25, address: 'Oak Avenue & 2nd St' },
            { id: 'BIN-003', lat: 19.0750, lng: 72.8850, predicted_fill_level: 60, address: 'Park Road & 3rd St' },
            { id: 'BIN-004', lat: 19.0700, lng: 72.8750, predicted_fill_level: 35, address: 'Elm Street & 4th Ave' },
            { id: 'BIN-005', lat: 19.0820, lng: 72.8900, predicted_fill_level: 92, address: 'Western Express Highway & 5th St' },
            { id: 'BIN-006', lat: 19.0680, lng: 72.8700, predicted_fill_level: 78, address: 'Linking Road & 6th Ave' }
        ];

        // Create optimized route that only visits red bins (>70% fill)
        const priorityBins = mockBins.filter(bin => bin.predicted_fill_level > 70);
        const optimizedCoordinates = [
            [72.8777, 19.0760], // BIN-001 (85% - start here)
            [72.8900, 19.0820], // BIN-005 (92% - highest priority)
            [72.8700, 19.0680]  // BIN-006 (78% - final stop)
        ];

        const mockRoute = {
            bins: mockBins,
            optimized_path: {
                coordinates: optimizedCoordinates
            }
        };

        this.displayRoute(mockRoute);
    }

    createBinCard(bin) {
        const card = document.createElement('div');
        card.className = 'bin-card';

        if (bin.predicted_fill_level < 40) {
            card.classList.add('skip-recommended');
        }

        const fillClass = bin.predicted_fill_level > 70 ? 'fill-high' :
            bin.predicted_fill_level > 40 ? 'fill-medium' : 'fill-low';

        card.innerHTML = `
            <div class="bin-header">
                <div class="bin-id">${bin.id}</div>
                ${bin.predicted_fill_level < 40 ? '<div class="bin-badge badge-skip">SKIP RECOMMENDED</div>' : ''}
            </div>
            <div class="bin-address">${bin.address || 'Location unknown'}</div>
            <div class="bin-footer">
                <div class="fill-indicator">
                    <div class="fill-bar">
                        <div class="fill-level ${fillClass}" style="width: ${bin.predicted_fill_level}%"></div>
                    </div>
                    <div class="fill-text">${bin.predicted_fill_level}%</div>
                </div>
                <button class="btn btn-primary" onclick="app.selectBin('${bin.id}')">
                    Report
                </button>
            </div>
        `;

        return card;
    }

    selectBin(binId) {
        this.selectedBin = binId;
        this.switchView('scanner');
        this.updateSelectedBinInfo(binId);
    }

    updateSelectedBinInfo(binId) {
        const infoDiv = document.getElementById('selected-bin-info');
        infoDiv.innerHTML = `
            <h2 class="form-title">${binId}</h2>
            <p style="color: var(--text-secondary); margin-bottom: 16px;">Reporting collection status</p>
            <div style="display: flex; align-items: center; gap: 8px;">
                <span style="font-size: 14px; color: var(--text-secondary);">Expected Fill:</span>
                <span style="font-weight: 600; color: var(--primary);">75%</span>
            </div>
        `;
        document.getElementById('report-form').classList.remove('hidden');
    }

    setupEventListeners() {
        const slider = document.getElementById('fill-slider');
        const fillValue = document.getElementById('fill-value');

        if (slider && fillValue) {
            slider.addEventListener('input', (e) => {
                fillValue.textContent = e.target.value + '%';
            });
        }
    }

    async capturePhoto() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'environment' }
            });

            const video = document.createElement('video');
            video.srcObject = stream;
            video.play();

            const canvas = document.createElement('canvas');
            canvas.width = 800;
            canvas.height = 600;
            const context = canvas.getContext('2d');

            setTimeout(() => {
                context.drawImage(video, 0, 0, canvas.width, canvas.height);

                // Compress photo
                canvas.toBlob((blob) => {
                    const compressedData = URL.createObjectURL(blob);
                    document.getElementById('captured-photo').src = compressedData;
                    document.getElementById('photo-preview').classList.remove('hidden');

                    // Store compressed photo data
                    this.compressedPhoto = {
                        blob: blob,
                        dataUrl: compressedData,
                        size: blob.size,
                        timestamp: new Date().toISOString()
                    };

                    console.log(`Photo compressed: ${(blob.size / 1024).toFixed(2)} KB`);
                }, 'image/jpeg', 0.7);

                stream.getTracks().forEach(track => track.stop());
            }, 1000);
        } catch (error) {
            console.error('Camera error:', error);
            this.showMessage('Camera access denied or not available', 'error');
        }
    }

    async submitReport() {
        const fillLevel = document.getElementById('fill-slider').value;
        const photoData = this.compressedPhoto || null;

        const report = {
            bin_id: this.selectedBin,
            actual_fill_level: parseInt(fillLevel),
            lat: this.userLocation?.lat || 19.0760,
            lng: this.userLocation?.lng || 72.8777,
            timestamp: new Date().toISOString(),
            photo: photoData,
            accuracy: this.userLocation?.accuracy || null
        };

        try {
            // Try to submit online first
            const response = await this.submitReportOnline(report);

            if (response.ok) {
                const result = await response.json();
                this.showResult(result);
                this.resetReportForm();
            } else {
                throw new Error('Submission failed');
            }
        } catch (error) {
            console.error('Error submitting report:', error);

            // Store offline if online fails
            if (this.db) {
                try {
                    await this.db.addReport(report);
                    this.showMessage('Report saved offline. Will sync when connection returns.', 'success');
                    this.showOfflineMessage();
                    this.resetReportForm();
                } catch (dbError) {
                    console.error('Failed to store offline report:', dbError);
                    this.showMessage('Failed to save report. Please try again.', 'error');
                }
            } else {
                // Fallback to localStorage
                this.storeOfflineReport(report);
                this.showOfflineMessage();
                this.resetReportForm();
            }
        }
    }

    async submitReportOnline(report) {
        const formData = new FormData();

        // Add report data
        formData.append('bin_id', report.bin_id);
        formData.append('actual_fill_level', report.actual_fill_level);
        formData.append('lat', report.lat);
        formData.append('lng', report.lng);
        formData.append('timestamp', report.timestamp);
        formData.append('accuracy', report.accuracy || '');

        // Add photo if available
        if (report.photo && report.photo.blob) {
            formData.append('photo', report.photo.blob, `photo_${Date.now()}.jpg`);
        }

        const response = await fetch('/api/v1/collections', {
            method: 'POST',
            body: formData
        });

        return response;
    }

    async syncOfflineReports(isInitialSync = false) {
        console.log('syncOfflineReports called with isInitialSync:', isInitialSync);

        // If this is initial sync, don't process any reports
        if (isInitialSync) {
            console.log('Skipping sync during initial startup');
            return;
        }

        if (!this.db || !navigator.onLine) {
            console.log('Skipping sync - no DB or offline');
            return;
        }

        try {
            const unsyncedReports = await this.db.getUnsyncedReports();
            console.log('Found unsynced reports:', unsyncedReports.length);

            if (unsyncedReports.length === 0) {
                console.log('No unsynced reports to sync');
                return;
            }

            console.log(`Syncing ${unsyncedReports.length} offline reports...`);

            for (const report of unsyncedReports) {
                try {
                    console.log('Syncing report:', report.id);
                    const response = await this.submitReportOnline(report);

                    if (response.ok) {
                        await this.db.markReportSynced(report.id);
                        console.log(`Report ${report.id} synced successfully`);
                    } else {
                        console.error(`Failed to sync report ${report.id}`);
                    }
                } catch (error) {
                    console.error(`Error syncing report ${report.id}:`, error);
                }
            }

            // Only show success message if this is not an initial sync
            if (unsyncedReports.length > 0 && !isInitialSync) {
                console.log('Showing success message for manual sync');
                this.showMessage('Offline reports synced successfully!', 'success');
            } else {
                console.log('Not showing message - initial sync or no reports');
            }
        } catch (error) {
            console.error('Error during sync:', error);
        }
    }

    storeOfflineReport(report) {
        this.offlineReports.push(report);
        localStorage.setItem('offlineReports', JSON.stringify(this.offlineReports));
    }

    showMessage(message, type = 'success') {
        // Create toast notification
        const toast = document.createElement('div');
        toast.className = `message message-${type}`;
        toast.textContent = message;
        toast.style.cssText = `
            position: fixed;
            top: 20px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 3000;
            padding: 12px 20px;
            border-radius: 8px;
            font-size: 14px;
            font-weight: 500;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
            max-width: 400px;
            text-align: center;
        `;

        document.body.appendChild(toast);

        setTimeout(() => {
            if (toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, 4000);
    }

    showResult(result) {
        const overlay = document.getElementById('result-overlay');
        const content = document.getElementById('result-content');

        const accuracyScore = Math.abs(100 - Math.abs(result.actual_fill - result.predicted_fill));

        content.innerHTML = `
            <div class="points-animation">+${Math.round(accuracyScore / 10)} Points</div>
            <p style="margin: 16px 0;">Data Quality Score</p>
            <div class="accuracy-score">${accuracyScore}%</div>
            <p class="accuracy-text">Accuracy: ${result.actual_fill}% vs ${result.predicted_fill}% predicted</p>
        `;

        overlay.classList.remove('hidden');
    }

    showOfflineMessage() {
        const overlay = document.getElementById('result-overlay');
        const content = document.getElementById('result-content');

        content.innerHTML = `
            <div style="text-align: center;">
                <div style="font-size: 48px; margin-bottom: 16px;">📴</div>
                <h3 style="margin-bottom: 8px;">Offline Mode</h3>
                <p style="color: var(--text-secondary);">Report saved locally. Will sync when connection is restored.</p>
            </div>
        `;

        overlay.classList.remove('hidden');
    }

    resetReportForm() {
        document.getElementById('fill-slider').value = 50;
        document.getElementById('fill-value').textContent = '50%';
        document.getElementById('photo-preview').classList.add('hidden');
        document.getElementById('report-form').classList.add('hidden');
        document.getElementById('selected-bin-info').innerHTML = `
            <h2 class="form-title">Select a Bin</h2>
            <p style="color: var(--text-secondary);">Tap on a bin from the route to start reporting</p>
        `;
        this.compressedPhoto = null;
    }

    switchView(view) {
        document.querySelectorAll('.view').forEach(v => v.classList.add('hidden'));
        document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

        document.getElementById(`${view}-view`).classList.remove('hidden');
        event.currentTarget.classList.add('active');
        this.currentView = view;
    }

    setupConnectivityListeners() {
        window.addEventListener('online', () => {
            this.showMessage('Connection restored!', 'success');
            this.syncOfflineReports();
        });

        window.addEventListener('offline', () => {
            this.showMessage('Offline mode activated', 'error');
        });
    }

    initializeServiceWorker() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js')
                .then(registration => console.log('SW registered'))
                .catch(error => console.log('SW registration failed'));
        }
    }

    logout() {
        localStorage.removeItem('verdaflow_token');
        localStorage.removeItem('verdaflow_user');

        if (this.db) {
            this.db.clearSession();
        }

        window.location.href = '/auth.html';
    }
}

// Global functions
window.setFillLevel = (value) => {
    document.getElementById('fill-slider').value = value;
    document.getElementById('fill-value').textContent = value + '%';
};

window.capturePhoto = () => app.capturePhoto();
window.submitReport = () => app.submitReport();
window.switchView = (view) => app.switchView(view);
window.closeResult = () => {
    document.getElementById('result-overlay').classList.add('hidden');
};
window.logout = () => app.logout();

// Initialize app
const app = new VerdaflowApp();
