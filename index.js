require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { nanoid } = require('nanoid');

const app = express();

// Configuración del Pool optimizada para Railway
const poolConfig = process.env.DATABASE_URL 
  ? { 
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    }
  : {
      user: process.env.DB_USER,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
      password: process.env.DB_PASSWORD,
      port: process.env.DB_PORT,
      ssl: false
    };

const pool = new Pool(poolConfig);

// Inicializar base de datos con tablas de analíticas detalladas
const initDb = async () => {
  try {
    // Tabla principal de QRs
    await pool.query(`
      CREATE TABLE IF NOT EXISTS qrs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_url TEXT NOT NULL,
        scan_count INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    // Tabla detallada de escaneos
    await pool.query(`
      CREATE TABLE IF NOT EXISTS scans (
        id SERIAL PRIMARY KEY,
        qr_id TEXT REFERENCES qrs(id) ON DELETE CASCADE,
        ip_address TEXT,
        user_agent TEXT,
        browser TEXT,
        os TEXT,
        device_type TEXT,
        country TEXT,
        city TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('Base de datos PostgreSQL inicializada con Analíticas Pro');
  } catch (err) {
    console.error('Error al inicializar PostgreSQL:', err);
  }
};

initDb();

// Configuración de CORS segura
app.use(cors({
  origin: (origin, callback) => {
    const allowedOrigins = [
      process.env.FRONTEND_URL,
      'http://localhost:5173',
      'http://localhost:3000'
    ].filter(Boolean);
    
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('No permitido por CORS'));
    }
  }
}));

app.use(express.json());

// Helper para detectar Sistema Operativo y Navegador de forma simple
function parseUA(ua) {
  let os = "Desconocido";
  let browser = "Otro";
  let device = "Escritorio";

  if (/android/i.test(ua)) { os = "Android"; device = "Móvil"; }
  else if (/iphone|ipad|ipod/i.test(ua)) { os = "iOS"; device = "Móvil"; }
  else if (/windows/i.test(ua)) os = "Windows";
  else if (/mac/i.test(ua)) os = "macOS";
  else if (/linux/i.test(ua)) os = "Linux";

  if (/chrome|crios/i.test(ua)) browser = "Chrome";
  else if (/safari/i.test(ua) && !/chrome/i.test(ua)) browser = "Safari";
  else if (/firefox/i.test(ua)) browser = "Firefox";
  else if (/edge/i.test(ua)) browser = "Edge";

  return { os, browser, device };
}

// Redirección Dinámica con Analíticas Pro
app.get('/r/:id', async (req, res) => {
  const { id } = req.params;
  const ua = req.headers['user-agent'] || '';
  const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  
  // En Railway, x-forwarded-for suele contener la IP real
  const realIp = ip.split(',')[0].trim();

  try {
    const result = await pool.query('SELECT target_url FROM qrs WHERE id = $1', [id]);
    const qr = result.rows[0];

    if (qr) {
      // 1. Incrementar contador rápido
      pool.query('UPDATE qrs SET scan_count = scan_count + 1 WHERE id = $1', [id]);

      // 2. Registrar escaneo detallado (sin esperar a que termine para no retrasar al usuario)
      const { os, browser, device } = parseUA(ua);
      
      // Capturamos también cabeceras de Railway para el país si están disponibles
      const country = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || 'Desconocido';

      pool.query(
        'INSERT INTO scans (qr_id, ip_address, user_agent, browser, os, device_type, country) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [id, realIp, ua, browser, os, device, country]
      ).catch(err => console.error('Error al registrar escaneo detallado:', err));

      let url = qr.target_url;
      if (!/^https?:\/\//i.test(url)) {
        url = 'http://' + url;
      }
      return res.redirect(302, url);
    } else {
      return res.status(404).json({ error: 'Código QR no encontrado' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error en el servidor' });
  }
});

// API para obtener estadísticas globales de todos los QRs
app.get('/api/stats/global', async (req, res) => {
  try {
    const osStats = await pool.query('SELECT os, COUNT(*) as count FROM scans GROUP BY os ORDER BY count DESC');
    const browserStats = await pool.query('SELECT browser, COUNT(*) as count FROM scans GROUP BY browser ORDER BY count DESC');
    const countryStats = await pool.query('SELECT country, COUNT(*) as count FROM scans GROUP BY country ORDER BY count DESC');
    const deviceStats = await pool.query('SELECT device_type, COUNT(*) as count FROM scans GROUP BY device_type ORDER BY count DESC');
    
    res.json({
      os: osStats.rows,
      browsers: browserStats.rows,
      countries: countryStats.rows,
      devices: deviceStats.rows
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener estadísticas globales' });
  }
});

// API para obtener estadísticas detalladas de un QR
app.get('/api/qrs/:id/stats', async (req, res) => {
  const { id } = req.params;
  try {
    const osStats = await pool.query('SELECT os, COUNT(*) as count FROM scans WHERE qr_id = $1 GROUP BY os', [id]);
    const browserStats = await pool.query('SELECT browser, COUNT(*) as count FROM scans WHERE qr_id = $1 GROUP BY browser', [id]);
    const countryStats = await pool.query('SELECT country, COUNT(*) as count FROM scans WHERE qr_id = $1 GROUP BY country', [id]);
    const recentScans = await pool.query('SELECT * FROM scans WHERE qr_id = $1 ORDER BY created_at DESC LIMIT 10', [id]);

    res.json({
      os: osStats.rows,
      browsers: browserStats.rows,
      countries: countryStats.rows,
      recent: recentScans.rows
    });
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener estadísticas detalladas' });
  }
});

// API CRUD (Se mantiene igual, pero añadimos el ID en las rutas)
app.get('/api/qrs', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM qrs ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: 'Error al obtener los QRs' });
  }
});

app.post('/api/qrs', async (req, res) => {
  const { name, target_url } = req.body;
  if (!name || !target_url) {
    return res.status(400).json({ error: 'Nombre y URL son requeridos' });
  }

  const id = nanoid(10);
  try {
    await pool.query('INSERT INTO qrs (id, name, target_url) VALUES ($1, $2, $3)', [id, name, target_url]);
    const result = await pool.query('SELECT * FROM qrs WHERE id = $1', [id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    res.status(500).json({ error: 'Error al crear el QR' });
  }
});

app.put('/api/qrs/:id', async (req, res) => {
  const { id } = req.params;
  const { name, target_url } = req.body;
  try {
    const result = await pool.query('UPDATE qrs SET name = $1, target_url = $2 WHERE id = $3', [name, target_url, id]);
    if (result.rowCount > 0) res.json({ message: 'QR actualizado correctamente' });
    else res.status(404).json({ error: 'QR no encontrado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el QR' });
  }
});

app.delete('/api/qrs/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('DELETE FROM qrs WHERE id = $1', [id]);
    if (result.rowCount > 0) res.json({ message: 'QR eliminado correctamente' });
    else res.status(404).json({ error: 'QR no encontrado' });
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar el QR' });
  }
});

const PORT = process.env.PORT || 3001;

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Algo salió mal en el servidor', message: err.message });
});

app.listen(PORT, () => {
  console.log(`Servidor de Analíticas Pro corriendo en el puerto ${PORT}`);
});
