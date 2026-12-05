require('dotenv').config();
const path = require('path');
const express = require('express');
const db = require('./db');
const routes = require('./routes');

const app = express();
const PORT = process.env.PORT || 3000;

// Large enough for one resized reference photo sent as base64.
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    database: db.status(),
    host: process.env.RENDER ? 'online' : 'local',
    uptime: Math.round(process.uptime()),
  });
});

app.use('/api', routes);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON in request body' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

if (!process.env.ADMIN_PIN) console.warn('ADMIN_PIN not set, staff PIN is 1234');

db.connect()
  .then(() => app.listen(PORT, () => console.log(`Server running on port ${PORT}`)))
  .catch((err) => {
    console.error('Could not connect to the database:', err.message);
    process.exit(1);
  });
