const { google } = require('googleapis');

let sheetsClient = null;

function getAuth() {
  return new google.auth.GoogleAuth({
    credentials: {
      client_email: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
            private_key: (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').replace(/"/g, ''),
    },
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });
}

function getSheets() {
  if (!sheetsClient) {
    sheetsClient = google.sheets({ version: 'v4', auth: getAuth() });
  }
  return sheetsClient;
}

const SHEET_ID = () => process.env.GOOGLE_SHEETS_ID;

// ---------- helpers ----------

async function getRows(tab, range) {
  const res = await getSheets().spreadsheets.values.get({
    spreadsheetId: SHEET_ID(),
    range: `${tab}!${range || 'A:Z'}`,
  });
  return res.data.values || [];
}

async function appendRow(tab, values) {
  await getSheets().spreadsheets.values.append({
    spreadsheetId: SHEET_ID(),
    range: `${tab}!A:A`,
    valueInputOption: 'USER_ENTERED',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [values] },
  });
}

async function updateCell(tab, cell, value) {
  await getSheets().spreadsheets.values.update({
    spreadsheetId: SHEET_ID(),
    range: `${tab}!${cell}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [[value]] },
  });
}

async function updateRow(tab, rowIndex, values) {
  // rowIndex is 1-based (row 1 = header)
  await getSheets().spreadsheets.values.update({
    spreadsheetId: SHEET_ID(),
    range: `${tab}!A${rowIndex}`,
    valueInputOption: 'USER_ENTERED',
    requestBody: { values: [values] },
  });
}

async function deleteRow(tab, rowIndex, sheetGid) {
  await getSheets().spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID(),
    requestBody: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId: sheetGid,
            dimension: 'ROWS',
            startIndex: rowIndex - 1,
            endIndex: rowIndex,
          },
        },
      }],
    },
  });
}

// ---------- tab-specific helpers ----------

function weekOf(dateStr) {
  const d = new Date(dateStr);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d.setDate(diff));
  return monday.toISOString().split('T')[0];
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ---------- submissions ----------

async function saveSubmission(extracted, imageUrl) {
  const id = generateId();
  const timestamp = new Date().toISOString();
  const week = weekOf(extracted.date);

  // Tab 1: Submissions
  await appendRow('Submissions', [
    id,
    timestamp,
    week,
    extracted.submitted_by,
    extracted.score,
    extracted.coverage_pct,
    extracted.pass_pct,
    (extracted.properties_visited || []).length,
    (extracted.coaching_contacts || []).length,
    extracted.concerns || '',
    extracted.improvement || '',
    (extracted.flags || []).join('; '),
    JSON.stringify(extracted),
  ]);

  // Tab 2: Properties_Visited
  for (const p of extracted.properties_visited || []) {
    await appendRow('Properties_Visited', [
      id, week, p.name, p.cleaners_present, p.time_visited, p.cleanliness, p.delivery,
    ]);
  }

  // Tab 3: Coaching_Contacts
  for (const c of extracted.coaching_contacts || []) {
    await appendRow('Coaching_Contacts', [
      id, week, c.team_member, c.place, c.type, c.notes,
    ]);
  }

  // Tab 4: Property_Audits
  for (const a of extracted.property_audits || []) {
    await appendRow('Property_Audits', [
      id, week, a.location, a.cleaners, a.follow_up,
      a.entrance_hallways, a.office_spaces, a.conference_rooms,
      a.bathrooms, a.kitchens, a.floors,
    ]);
  }

  // Tab 5: Equipment
  for (const e of extracted.equipment || []) {
    await appendRow('Equipment', [
      id, week, e.property, e.vacuum, e.mop_bucket,
      e.paper_towels, e.trash_caddy, e.supply_closet,
    ]);
  }

  return { id, timestamp, week };
}

// ---------- accounts ----------

async function getAccounts() {
  const rows = await getRows('Accounts');
  if (rows.length <= 1) return [];
  return rows.slice(1).map((r, i) => ({
    rowIndex: i + 2,
    id: r[0],
    name: r[1],
    frequency: r[2],
    active: r[3] || 'Yes',
  }));
}

async function addAccount(name, frequency) {
  const id = generateId();
  await appendRow('Accounts', [id, name, frequency, 'Yes']);
  return { id, name, frequency, active: 'Yes' };
}

async function updateAccount(rowIndex, id, name, frequency, active) {
  await updateRow('Accounts', rowIndex, [id, name, frequency, active]);
}

async function deleteAccount(rowIndex, sheetGid) {
  await deleteRow('Accounts', rowIndex, sheetGid);
}

// ---------- cleaners ----------

async function getCleaners() {
  const rows = await getRows('Cleaners');
  if (rows.length <= 1) return [];
  return rows.slice(1).map((r, i) => ({
    rowIndex: i + 2,
    id: r[0],
    name: r[1],
    contact_frequency: r[2],
    active: r[3] || 'Yes',
  }));
}

async function addCleaner(name, contactFrequency) {
  const id = generateId();
  await appendRow('Cleaners', [id, name, contactFrequency, 'Yes']);
  return { id, name, contact_frequency: contactFrequency, active: 'Yes' };
}

async function updateCleaner(rowIndex, id, name, contactFrequency, active) {
  await updateRow('Cleaners', rowIndex, [id, name, contactFrequency, active]);
}

async function deleteCleaner(rowIndex, sheetGid) {
  await deleteRow('Cleaners', rowIndex, sheetGid);
}

// ---------- supervisors ----------

async function getSupervisors() {
  const rows = await getRows('Supervisors');
  if (rows.length <= 1) return [];
  return rows.slice(1).map((r, i) => ({
    rowIndex: i + 2,
    id: r[0],
    name: r[1],
    active: r[2] || 'Yes',
  }));
}

async function addSupervisor(name) {
  const id = generateId();
  await appendRow('Supervisors', [id, name, 'Yes']);
  return { id, name, active: 'Yes' };
}

async function updateSupervisor(rowIndex, id, name, active) {
  await updateRow('Supervisors', rowIndex, [id, name, active]);
}

async function deleteSupervisor(rowIndex, sheetGid) {
  await deleteRow('Supervisors', rowIndex, sheetGid);
}

// ---------- dashboard queries ----------

async function getSubmissions() {
  const rows = await getRows('Submissions');
  if (rows.length <= 1) return [];
  return rows.slice(1).map(r => ({
    id: r[0],
    timestamp: r[1],
    week_of: r[2],
    submitted_by: r[3],
    score: parseFloat(r[4]) || 0,
    coverage_pct: parseFloat(r[5]) || 0,
    pass_pct: parseFloat(r[6]) || 0,
    properties_visited_count: parseInt(r[7]) || 0,
    coaching_contacts_count: parseInt(r[8]) || 0,
    concerns: r[9] || '',
    improvement: r[10] || '',
    flags: r[11] || '',
    raw_json: r[12] || '{}',
  }));
}

async function getPropertiesVisited() {
  const rows = await getRows('Properties_Visited');
  if (rows.length <= 1) return [];
  return rows.slice(1).map(r => ({
    submission_id: r[0],
    week_of: r[1],
    property_name: r[2],
    cleaners_present: r[3],
    time_visited: r[4],
    cleanliness: r[5],
    delivery: r[6],
  }));
}

async function getCoachingContacts() {
  const rows = await getRows('Coaching_Contacts');
  if (rows.length <= 1) return [];
  return rows.slice(1).map(r => ({
    submission_id: r[0],
    week_of: r[1],
    team_member: r[2],
    place: r[3],
    type: r[4],
    notes: r[5],
  }));
}

async function getEquipmentRecords() {
  const rows = await getRows('Equipment');
  if (rows.length <= 1) return [];
  return rows.slice(1).map(r => ({
    submission_id: r[0],
    week_of: r[1],
    property: r[2],
    vacuum: r[3],
    mop_bucket: r[4],
    paper_towels: r[5],
    trash_caddy: r[6],
    supply_closet: r[7],
  }));
}

async function getPropertyAudits() {
  const rows = await getRows('Property_Audits');
  if (rows.length <= 1) return [];
  return rows.slice(1).map(r => ({
    submission_id: r[0],
    week_of: r[1],
    location: r[2],
    cleaners: r[3],
    follow_up: r[4],
    entrance_hallways: r[5],
    office_spaces: r[6],
    conference_rooms: r[7],
    bathrooms: r[8],
    kitchens: r[9],
    floors: r[10],
  }));
}

// ---------- sheet metadata (for delete by gid) ----------

async function getSheetGids() {
  const res = await getSheets().spreadsheets.get({
    spreadsheetId: SHEET_ID(),
    fields: 'sheets.properties',
  });
  const map = {};
  for (const s of res.data.sheets) {
    map[s.properties.title] = s.properties.sheetId;
  }
  return map;
}

// ---------- initialize sheets with headers + seed data ----------

async function initializeSheets() {
  const sheets = getSheets();

  // Check if Submissions tab exists by trying to read it
  try {
    await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID(),
      range: 'Submissions!A1',
    });
    console.log('Sheets already initialized');
    return;
  } catch {
    console.log('Initializing sheets...');
  }

  // Create all tabs
  const tabNames = [
    'Submissions', 'Properties_Visited', 'Coaching_Contacts',
    'Property_Audits', 'Equipment', 'Accounts', 'Cleaners', 'Supervisors',
  ];

  try {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID(),
      requestBody: {
        requests: tabNames.map(title => ({
          addSheet: { properties: { title } },
        })),
      },
    });
  } catch {
    // Tabs may already exist
  }

  // Set headers
  const headers = {
    Submissions: ['ID', 'Timestamp', 'Week_Of', 'Submitted_By', 'Score', 'Coverage_Pct', 'Pass_Pct', 'Properties_Visited_Count', 'Coaching_Contacts_Count', 'Concerns', 'Improvement', 'Flags', 'Raw_JSON'],
    Properties_Visited: ['Submission_ID', 'Week_Of', 'Property_Name', 'Cleaners_Present', 'Time_Visited', 'Cleanliness', 'Delivery'],
    Coaching_Contacts: ['Submission_ID', 'Week_Of', 'Team_Member', 'Place', 'Type', 'Notes'],
    Property_Audits: ['Submission_ID', 'Week_Of', 'Location', 'Cleaners', 'Follow_Up', 'Entrance_Hallways', 'Office_Spaces', 'Conference_Rooms', 'Bathrooms', 'Kitchens', 'Floors'],
    Equipment: ['Submission_ID', 'Week_Of', 'Property', 'Vacuum', 'Mop_Bucket', 'Paper_Towels', 'Trash_Caddy', 'Supply_Closet'],
    Accounts: ['ID', 'Name', 'Frequency', 'Active'],
    Cleaners: ['ID', 'Name', 'Contact_Frequency', 'Active'],
    Supervisors: ['ID', 'Name', 'Active'],
  };

  for (const [tab, cols] of Object.entries(headers)) {
    try {
      await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID(),
        range: `${tab}!A1`,
        valueInputOption: 'RAW',
        requestBody: { values: [cols] },
      });
    } catch {
      // ignore
    }
  }

  // Seed accounts
  const accounts = [
    ['Brookview Point Commons', 'weekly'], ['Mission Cancer + Blood', '2x-weekly'],
    ['Wellington Office and Gym', 'weekly'], ['Lakota Creek Kennels', 'bi-weekly'],
    ["Farmer's Business Network (FBN)", 'bi-weekly'], ['Wellington Apartments', 'bi-weekly'],
    ['The Barber House', 'monthly'], ['Anthologic', 'weekly'],
    ['Matta Family Dental', 'bi-weekly'], ['SprayTec', 'weekly'],
    ['Monarch Cement', 'weekly'], ['EcoSource', 'bi-weekly'],
    ['EcoWaste', 'bi-weekly'], ['Edward Jones - Beaverdale', 'monthly'],
    ['Trust Bridge', 'monthly'], ['Darling Suite 102 & 106', 'bi-weekly'],
    ['ClearResult', 'monthly'], ['Wells Porter Design', 'bi-weekly'],
    ['Frontier Coworking', 'weekly'], ['Iowa Clinic Indianola', 'bi-weekly'],
    ['AKP Health Insurance', 'monthly'], ['South Story Bank', 'weekly'],
    ['World Wide Fittings', 'monthly'], ['Caldwell Tanks', 'bi-weekly'],
    ['Westchester Church', 'bi-weekly'], ['4906 Ingersoll Apartments', 'bi-weekly'],
    ['Daida', 'bi-weekly'], ['Charlottes Kitchen', 'monthly'],
    ['Buenzow Insurance Group', 'monthly'], ['The 44 DSM', 'bi-weekly'],
    ['Performance Financial', 'bi-weekly'], ['TH Media', 'bi-weekly'],
    ['United Contractors', 'weekly'], ['Waldinger at DSM42', 'weekly'],
    ['Preferred Pest', 'bi-weekly'], ['275 Venture Drive', 'weekly'],
    ['West48', 'monthly'], ['Turner Construction DSM42', 'weekly'],
    ['Mercy One Suite D, E & F', 'weekly'], ['K&R', 'monthly'],
    ['IA Association of Electric Cooperatives', 'bi-weekly'],
    ['Hart Hammer', 'bi-weekly'], ['Family Legacy Waukee', 'weekly'],
    ['Family Legacy - Johnston', 'weekly'], ['PRSC', 'monthly'],
    ['Ahern Fire Protection', 'weekly'], ['Access 2 Care', 'bi-weekly'],
    ['Olsson', 'weekly'], ['Simonson and Associates', 'weekly'],
    ['IA Clinic Johnston', 'weekly'], ['Kavalier and Associates', 'bi-weekly'],
    ['DEKSIA', 'monthly'], ['Big Green Umbrella', 'bi-weekly'],
    ['Hansons', 'monthly'], ['Boyd Jones', 'bi-weekly'],
    ['2900 100th Anderson Properties', 'weekly'], ['2830 Ashland Building', 'weekly'],
    ['4451 Main Office Anderson', 'weekly'], ['Civil Design Advantage', 'weekly'],
    ['Edward Jones Urbandale', 'monthly'], ['Control Systems Software', 'bi-weekly'],
    ['Erickson Balmer Cleaning', 'bi-weekly'], ['AO Wealth', 'bi-weekly'],
    ['Seiler', 'monthly'], ['Harris Golf Cars', 'monthly'],
    ['Riverview Commons', 'weekly'],
  ];

  const accountRows = accounts.map(([name, freq]) => [generateId(), name, freq, 'Yes']);
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID(),
    range: 'Accounts!A:A',
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: accountRows },
  });

  // Seed cleaners
  const cleaners = [
    ['Daniel/Leticia', 'weekly'], ['Ismael/Maria', 'weekly'],
    ['Maria Del Carmen', 'weekly'], ['Jovita', '2x-weekly'],
    ['Celia', '3x-weekly'], ['Sonia', '2x-weekly'],
    ['Marisol', 'weekly'], ['Nicole', 'bi-weekly'],
    ['Beverlyn', 'weekly'], ['Tonya/Bill', 'weekly'],
    ['Laura Beth', 'monthly'],
  ];

  const cleanerRows = cleaners.map(([name, freq]) => [generateId(), name, freq, 'Yes']);
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID(),
    range: 'Cleaners!A:A',
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: cleanerRows },
  });

  // Seed supervisors
  await sheets.spreadsheets.values.append({
    spreadsheetId: SHEET_ID(),
    range: 'Supervisors!A:A',
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [[generateId(), 'Henry', 'Yes']] },
  });

  console.log('Sheets initialized with seed data');
}

module.exports = {
  initializeSheets,
  saveSubmission,
  getAccounts, addAccount, updateAccount, deleteAccount,
  getCleaners, addCleaner, updateCleaner, deleteCleaner,
  getSupervisors, addSupervisor, updateSupervisor, deleteSupervisor,
  getSubmissions, getPropertiesVisited, getCoachingContacts,
  getEquipmentRecords, getPropertyAudits,
  getSheetGids, weekOf,
};
