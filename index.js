require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { nanoid } = require('nanoid');

const app = express();

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
});

// Inicializar base de datos
const initDb = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS qrs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        target_url TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Base de datos PostgreSQL inicializada');
  } catch (err) {
    console.error('Error al inicializar PostgreSQL:', err);
    console.log('Asegúrate de haber creado la base de datos "' + process.env.DB_NAME + '" en tu servidor PostgreSQL.');
  }
};

initDb();

app.use(cors());
app.use(express.json());

// Redirección Dinámica
app.get('/r/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const result = await pool.query('SELECT target_url FROM qrs WHERE id = $1', [id]);
    const qr = result.rows[0];

    if (qr) {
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
app.listen(PORT, () => {
  console.log(`Servidor corriendo en http://localhost:${PORT}`);
});
