import express from 'express';
import cors from 'cors';
import sqlite3 from 'sqlite3';
import { promisify } from 'util';
import multer from 'multer';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('frontend'));

const upload = multer({ dest: 'uploads/' });

const db = new sqlite3.Database('./verdaflow.db');
const dbRun = promisify(db.run).bind(db);
const dbGet = promisify(db.get).bind(db);
const dbAll = promisify(db.all).bind(db);

await dbRun(`
  CREATE TABLE IF NOT EXISTS crews (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT UNIQUE,
    otp TEXT,
    otp_expires DATETIME,
    is_active BOOLEAN DEFAULT 1
  )
`);

await dbRun(`
  CREATE TABLE IF NOT EXISTS bins (
    id TEXT PRIMARY KEY,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    address TEXT,
    capacity INTEGER DEFAULT 100,
    last_collection DATETIME
  )
`);

await dbRun(`
  CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bin_id TEXT NOT NULL,
    crew_id TEXT NOT NULL,
    actual_fill_level INTEGER NOT NULL,
    predicted_fill_level INTEGER,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    photo_path TEXT,
    synced BOOLEAN DEFAULT 1,
    FOREIGN KEY (bin_id) REFERENCES bins (id),
    FOREIGN KEY (crew_id) REFERENCES crews (id)
  )
`);

await dbRun(`
  CREATE TABLE IF NOT EXISTS routes (
    id TEXT PRIMARY KEY,
    crew_id TEXT NOT NULL,
    date DATE NOT NULL,
    optimized_path TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (crew_id) REFERENCES crews (id)
  )
`);

await dbRun(`
  CREATE TABLE IF NOT EXISTS route_bins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    route_id TEXT NOT NULL,
    bin_id TEXT NOT NULL,
    sequence_order INTEGER NOT NULL,
    predicted_fill_level INTEGER,
    FOREIGN KEY (route_id) REFERENCES routes (id),
    FOREIGN KEY (bin_id) REFERENCES bins (id)
  )
`);

const mockBins = [
  { id: 'BIN-001', lat: 19.0760, lng: 72.8777, address: 'Main Street & 1st Ave' },
  { id: 'BIN-002', lat: 19.0800, lng: 72.8800, address: 'Oak Avenue & 2nd St' },
  { id: 'BIN-003', lat: 19.0750, lng: 72.8850, address: 'Park Road & 3rd St' },
  { id: 'BIN-004', lat: 19.0700, lng: 72.8750, address: 'Elm Street & 4th Ave' },
  { id: 'BIN-005', lat: 19.0850, lng: 72.8900, address: '5th Avenue & Main St' },
  { id: 'BIN-006', lat: 19.0650, lng: 72.8700, address: 'River Road & 6th St' }
];

for (const bin of mockBins) {
  await dbRun(`
    INSERT OR IGNORE INTO bins (id, lat, lng, address) 
    VALUES (?, ?, ?, ?)
  `, [bin.id, bin.lat, bin.lng, bin.address]);
}

const mockCrew = { id: 'CREW-001', name: 'John Doe', phone: '+1234567890' };
await dbRun(`
  INSERT OR IGNORE INTO crews (id, name, phone) 
  VALUES (?, ?, ?)
`, [mockCrew.id, mockCrew.name, mockCrew.phone]);

app.post('/api/v1/auth/login', async (req, res) => {
  const { phone } = req.body;

  try {
    const crew = await dbGet('SELECT * FROM crews WHERE phone = ?', [phone]);

    if (!crew) {
      return res.status(404).json({ error: 'Crew member not found' });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expires = new Date(Date.now() + 10 * 60 * 1000);

    await dbRun(`
      UPDATE crews SET otp = ?, otp_expires = ? 
      WHERE id = ?
    `, [otp, expires, crew.id]);

    console.log(`OTP for ${phone}: ${otp}`);

    res.json({ message: 'OTP sent successfully', crew_id: crew.id });
  } catch (error) {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/v1/auth/verify', async (req, res) => {
  const { crew_id, otp } = req.body;

  try {
    // For demo mode, accept any 6-digit OTP for CREW-001
    if (crew_id === 'CREW-001' && otp && otp.length === 6 && /^\d{6}$/.test(otp)) {
      const crew = await dbGet('SELECT * FROM crews WHERE id = ?', [crew_id]);

      if (!crew) {
        return res.status(404).json({ error: 'Crew member not found' });
      }

      // Clear OTP for security
      await dbRun('UPDATE crews SET otp = NULL, otp_expires = NULL WHERE id = ?', [crew_id]);

      return res.json({
        message: 'Login successful',
        crew: { id: crew.id, name: crew.name },
        token: 'mock-jwt-token'
      });
    }

    // Production OTP verification
    const crew = await dbGet(`
      SELECT * FROM crews 
      WHERE id = ? AND otp = ? AND (otp_expires IS NULL OR otp_expires > datetime('now'))
    `, [crew_id, otp]);

    if (!crew) {
      return res.status(401).json({ error: 'Invalid or expired OTP' });
    }

    await dbRun('UPDATE crews SET otp = NULL, otp_expires = NULL WHERE id = ?', [crew_id]);

    res.json({
      message: 'Login successful',
      crew: { id: crew.id, name: crew.name },
      token: 'mock-jwt-token'
    });
  } catch (error) {
    console.error('Verification error:', error);
    res.status(500).json({ error: 'Verification failed' });
  }
});

app.get('/api/v1/routes/:crew_id/today', async (req, res) => {
  const { crew_id } = req.params;
  const today = new Date().toISOString().split('T')[0];

  try {
    let route = await dbGet(`
      SELECT * FROM routes 
      WHERE crew_id = ? AND date = ?
    `, [crew_id, today]);

    if (!route) {
      const routeId = `ROUTE-${crew_id}-${today.replace(/-/g, '')}`;
      await dbRun(`
        INSERT INTO routes (id, crew_id, date, optimized_path) 
        VALUES (?, ?, ?, ?)
      `, [routeId, crew_id, today, JSON.stringify({
        type: 'LineString',
        coordinates: mockBins.map(bin => [bin.lng, bin.lat])
      })]);

      route = await dbGet('SELECT * FROM routes WHERE id = ?', [routeId]);

      for (let i = 0; i < mockBins.length; i++) {
        const predictedFill = Math.floor(Math.random() * 100);
        await dbRun(`
          INSERT INTO route_bins (route_id, bin_id, sequence_order, predicted_fill_level)
          VALUES (?, ?, ?, ?)
        `, [routeId, mockBins[i].id, i + 1, predictedFill]);
      }
    }

    const routeBins = await dbAll(`
      SELECT rb.*, b.lat, b.lng, b.address 
      FROM route_bins rb 
      JOIN bins b ON rb.bin_id = b.id 
      WHERE rb.route_id = ? 
      ORDER BY rb.sequence_order
    `, [route.id]);

    res.json({
      ...route,
      bins: routeBins,
      optimized_path: JSON.parse(route.optimized_path || '{}')
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load route' });
  }
});

app.post('/api/v1/collections', upload.single('photo'), async (req, res) => {
  const { bin_id, actual_fill_level, lat, lng, timestamp } = req.body;
  const crew_id = 'CREW-001';

  try {
    const routeBin = await dbGet(`
      SELECT predicted_fill_level FROM route_bins rb
      JOIN routes r ON rb.route_id = r.id
      WHERE rb.bin_id = ? AND r.date = date('now')
    `, [bin_id]);

    const predicted_fill_level = routeBin?.predicted_fill_level || 50;

    const result = await dbRun(`
      INSERT INTO collections (
        bin_id, crew_id, actual_fill_level, predicted_fill_level, 
        lat, lng, timestamp, photo_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      bin_id, crew_id, parseInt(actual_fill_level), predicted_fill_level,
      parseFloat(lat), parseFloat(lng), timestamp || new Date().toISOString(),
      req.file?.path || null
    ]);

    const accuracyScore = Math.abs(100 - Math.abs(actual_fill_level - predicted_fill_level));

    res.json({
      success: true,
      collection_id: result.lastID,
      actual_fill: parseInt(actual_fill_level),
      predicted_fill: predicted_fill_level,
      accuracy_score: accuracyScore,
      points_earned: Math.round(accuracyScore / 10)
    });
  } catch (error) {
    console.error('Collection error:', error);
    res.status(500).json({ error: 'Failed to submit collection' });
  }
});

app.get('/api/v1/crew/:crew_id/stats', async (req, res) => {
  const { crew_id } = req.params;
  const today = new Date().toISOString().split('T')[0];

  try {
    const todayStats = await dbGet(`
      SELECT 
        COUNT(*) as collections_today,
        AVG(ABS(100 - ABS(actual_fill_level - predicted_fill_level))) as avg_accuracy
      FROM collections 
      WHERE crew_id = ? AND date(timestamp) = ?
    `, [crew_id, today]);

    const totalPoints = await dbGet(`
      SELECT SUM(ABS(100 - ABS(actual_fill_level - predicted_fill_level)) / 10) as total_points
      FROM collections 
      WHERE crew_id = ?
    `, [crew_id]);

    res.json({
      collections_today: todayStats.collections_today || 0,
      accuracy_score: Math.round(todayStats.avg_accuracy || 0),
      total_points: Math.round(totalPoints.total_points || 0)
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to load stats' });
  }
});

app.get('/api/v1/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`Verdaflow Workers API running on port ${PORT}`);
  console.log(`Frontend available at http://localhost:${PORT}`);
});
