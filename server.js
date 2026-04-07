require('dotenv').config();

const express = require('express');
const cors = require('cors');
const multer = require('multer');
const cron = require('node-cron');
const path = require('path');

const sheets = require('./lib/sheets');
const ai = require('./lib/ai');
const reports = require('./lib/reports');

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.use(cors());
app.use(express.json());

// ---- health check ----
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ---- submit report ----
app.post('/api/submit', upload.single('photo'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No photo uploaded' });
    }

    const { date, submitted_by } = req.body;
    if (!date || !submitted_by) {
      return res.status(400).json({ error: 'Date and submitted_by are required' });
    }

    // Get total active accounts for score calculation
    const accounts = await sheets.getAccounts();
    const activeAccounts = accounts.filter(a => a.active === 'Yes');

    // Extract data from photo using AI
    const imageBase64 = req.file.buffer.toString('base64');
    const mimeType = req.file.mimetype || 'image/jpeg';
    const extracted = await ai.extractReport(imageBase64, mimeType, activeAccounts.length);

    // Override date and submitted_by with form values
    extracted.date = date;
    extracted.submitted_by = submitted_by;

    // Save to Google Sheets
    const { id, timestamp, week } = await sheets.saveSubmission(extracted);

    res.json({
      success: true,
      submission_id: id,
      timestamp,
      week_of: week,
      score: extracted.score,
      coverage_pct: extracted.coverage_pct,
      pass_pct: extracted.pass_pct,
      properties_visited: extracted.properties_visited,
      coaching_contacts: extracted.coaching_contacts,
      property_audits: extracted.property_audits,
      equipment: extracted.equipment,
      concerns: extracted.concerns,
      improvement: extracted.improvement,
      flags: extracted.flags,
    });
  } catch (err) {
    console.error('Submit error:', err);
    res.status(500).json({ error: 'Failed to process report', details: err.message });
  }
});

// ---- dashboard data ----
app.get('/api/dashboard', async (req, res) => {
  try {
    const [submissions, properties, coaching, equipment, accounts, cleaners] = await Promise.all([
      sheets.getSubmissions(),
      sheets.getPropertiesVisited(),
      sheets.getCoachingContacts(),
      sheets.getEquipmentRecords(),
      sheets.getAccounts(),
      sheets.getCleaners(),
    ]);

    res.json({
      submissions,
      properties,
      coaching,
      equipment,
      accounts: accounts.filter(a => a.active === 'Yes'),
      cleaners: cleaners.filter(c => c.active === 'Yes'),
    });
  } catch (err) {
    console.error('Dashboard error:', err);
    res.status(500).json({ error: 'Failed to load dashboard data', details: err.message });
  }
});

// ---- submission detail ----
app.get('/api/submissions/:id', async (req, res) => {
  try {
    const submissions = await sheets.getSubmissions();
    const sub = submissions.find(s => s.id === req.params.id);
    if (!sub) return res.status(404).json({ error: 'Submission not found' });

    const properties = (await sheets.getPropertiesVisited()).filter(p => p.submission_id === sub.id);
    const coaching = (await sheets.getCoachingContacts()).filter(c => c.submission_id === sub.id);
    const audits = (await sheets.getPropertyAudits()).filter(a => a.submission_id === sub.id);
    const equipment = (await sheets.getEquipmentRecords()).filter(e => e.submission_id === sub.id);

    res.json({ ...sub, properties, coaching, audits, equipment });
  } catch (err) {
    console.error('Submission detail error:', err);
    res.status(500).json({ error: 'Failed to load submission', details: err.message });
  }
});

// ---- accounts CRUD ----
app.get('/api/accounts', async (req, res) => {
  try {
    const accounts = await sheets.getAccounts();
    res.json(accounts);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/accounts', async (req, res) => {
  try {
    const { name, frequency } = req.body;
    if (!name || !frequency) return res.status(400).json({ error: 'Name and frequency required' });
    const account = await sheets.addAccount(name, frequency);
    res.json(account);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/accounts/:rowIndex', async (req, res) => {
  try {
    const { id, name, frequency, active } = req.body;
    await sheets.updateAccount(parseInt(req.params.rowIndex), id, name, frequency, active);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/accounts/:rowIndex', async (req, res) => {
  try {
    const gids = await sheets.getSheetGids();
    await sheets.deleteAccount(parseInt(req.params.rowIndex), gids['Accounts']);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- cleaners CRUD ----
app.get('/api/cleaners', async (req, res) => {
  try {
    const cleaners = await sheets.getCleaners();
    res.json(cleaners);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cleaners', async (req, res) => {
  try {
    const { name, contact_frequency } = req.body;
    if (!name || !contact_frequency) return res.status(400).json({ error: 'Name and contact_frequency required' });
    const cleaner = await sheets.addCleaner(name, contact_frequency);
    res.json(cleaner);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/cleaners/:rowIndex', async (req, res) => {
  try {
    const { id, name, contact_frequency, active } = req.body;
    await sheets.updateCleaner(parseInt(req.params.rowIndex), id, name, contact_frequency, active);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/cleaners/:rowIndex', async (req, res) => {
  try {
    const gids = await sheets.getSheetGids();
    await sheets.deleteCleaner(parseInt(req.params.rowIndex), gids['Cleaners']);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- supervisors CRUD ----
app.get('/api/supervisors', async (req, res) => {
  try {
    const supervisors = await sheets.getSupervisors();
    res.json(supervisors);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/supervisors', async (req, res) => {
  try {
    const { name } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const sup = await sheets.addSupervisor(name);
    res.json(sup);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/supervisors/:rowIndex', async (req, res) => {
  try {
    const { id, name, active } = req.body;
    await sheets.updateSupervisor(parseInt(req.params.rowIndex), id, name, active);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/supervisors/:rowIndex', async (req, res) => {
  try {
    const gids = await sheets.getSheetGids();
    await sheets.deleteSupervisor(parseInt(req.params.rowIndex), gids['Supervisors']);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- report preview endpoints (for testing) ----
app.get('/api/reports/weekly', async (req, res) => {
  try {
    const { subject, html } = await reports.generateWeeklyReport();
    res.json({ subject, html });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/reports/monthly', async (req, res) => {
  try {
    const { subject, html } = await reports.generateMonthlyReport();
    res.json({ subject, html });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/reports/quarterly', async (req, res) => {
  try {
    const { subject, html } = await reports.generateQuarterlyReport();
    res.json({ subject, html });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- trigger report send manually ----
app.post('/api/reports/send/:type', async (req, res) => {
  try {
    if (req.params.type === 'weekly') await reports.sendWeeklyReport();
    else if (req.params.type === 'monthly') await reports.sendMonthlyReport();
    else if (req.params.type === 'quarterly') await reports.sendQuarterlyReport();
    else return res.status(400).json({ error: 'Invalid report type' });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- initialize sheets endpoint ----
app.post('/api/init', async (req, res) => {
  try {
    await sheets.initializeSheets();
    res.json({ success: true, message: 'Sheets initialized' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ---- scheduled reports ----
// Weekly: Monday 7:00 AM CT
cron.schedule('0 12 * * 1', async () => {
  console.log('Running weekly report...');
  try { await reports.sendWeeklyReport(); } catch (e) { console.error('Weekly report failed:', e); }
}, { timezone: 'America/Chicago' });

// Monthly: 1st of every month 7:00 AM CT
cron.schedule('0 12 1 * *', async () => {
  console.log('Running monthly report...');
  try { await reports.sendMonthlyReport(); } catch (e) { console.error('Monthly report failed:', e); }
}, { timezone: 'America/Chicago' });

// Quarterly: 1st of Jan, Apr, Jul, Oct 7:00 AM CT
cron.schedule('0 12 1 1,4,7,10 *', async () => {
  console.log('Running quarterly report...');
  try { await reports.sendQuarterlyReport(); } catch (e) { console.error('Quarterly report failed:', e); }
}, { timezone: 'America/Chicago' });

// ---- start server ----
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`Rodan Field Reports API running on port ${PORT}`);
});
