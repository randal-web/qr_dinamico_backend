require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { nanoid } = require('nanoid');

const app = express();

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

// Inicializar base de datos
const initDb = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS qrs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_url TEXT NOT NULL,
        scan_count INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    
    // Asegurarse de que scan_count existe (en caso de que la tabla ya estuviera creada)
    try {
      await pool.query('ALTER TABLE qrs ADD COLUMN IF NOT EXISTS scan_count INTEGER DEFAULT 0');
    } catch (e) {
      console.log('La columna scan_count ya existe o hubo un error menor al añadirla');
    }

    console.log('Base de datos PostgreSQL inicializada con analíticas');
  } catch (err) {
    console.error('Error al inicializar PostgreSQL:', err);
    if (!process.env.DATABASE_URL && !process.env.DB_NAME) {
      console.error('ERROR: No se encontró DATABASE_URL ni variables de conexión individuales (DB_USER, DB_NAME, etc.)');
    } else {
      console.log('Asegúrate de haber creado la base de datos "' + (process.env.DB_NAME || 'en DATABASE_URL') + '" en tu servidor PostgreSQL.');
    }
  }
};

initDb();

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

// Middleware para normalizar URLs (quitar barras finales)
app.use((req, res, next) => {
  if (req.path.length > 1 && req.path.endsWith('/')) {
    const query = req.url.slice(req.path.length);
    const safepath = req.path.slice(0, -1);
    res.redirect(301, safepath + query);
  } else {
    next();
  }
});

// Ruta de salud
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Redirección Dinámica con Analíticas
app.get('/r/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('SELECT target_url FROM qrs WHERE id = $1', [id]);
    const qr = result.rows[0];

    if (qr) {
      // Incrementar contador de escaneos de forma asíncrona
      pool.query('UPDATE qrs SET scan_count = scan_count + 1 WHERE id = $1', [id])
        .catch(err => console.error('Error incrementando scan_count:', err));

      let url = qr.target_url;
      if (!/^https?:\/\//i.test(url)) {
        url = 'http://' + url;
      }
      return res.redirect(302, url);
    } else {
      return res.status(404).send('Código QR no encontrado');
    }
  } catch (err) {
    res.status(500).send('Error en el servidor');
  }
});

// API CRUD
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
    if (result.rowCount > 0) {
      res.json({ message: 'QR actualizado correctamente' });
    } else {
      res.status(404).json({ error: 'QR no encontrado' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error al actualizar el QR' });
  }
});

app.delete('/api/qrs/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('DELETE FROM qrs WHERE id = $1', [id]);
    if (result.rowCount > 0) {
      res.json({ message: 'QR eliminado correctamente' });
    } else {
      res.status(404).json({ error: 'QR no encontrado' });
    }
  } catch (err) {
    res.status(500).json({ error: 'Error al eliminar el QR' });
  }
});

const PORT = process.env.PORT || 3001;

// Middleware de error global para devolver siempre JSON
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Algo salió mal en el servidor', message: err.message });
});

app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
