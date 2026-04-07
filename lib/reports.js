const { Resend } = require('resend');
const sheets = require('./sheets');

let resend = null;
function getResend() {
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

const OVERDUE_DAYS = {
  '3x-weekly': 2,
  '2x-weekly': 3,
  'weekly': 7,
  'bi-weekly': 14,
  'monthly': 31,
};

function daysAgo(dateStr) {
  if (!dateStr) return Infinity;
  const d = new Date(dateStr);
  const now = new Date();
  return Math.floor((now - d) / (1000 * 60 * 60 * 24));
}

function formatDate(d) {
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

function mondayOf(date) {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff));
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfQuarter(date) {
  const q = Math.floor(date.getMonth() / 3) * 3;
  return new Date(date.getFullYear(), q, 1);
}

// ---- data aggregation helpers ----

async function getDataForRange(startDate, endDate) {
  const submissions = await sheets.getSubmissions();
  const properties = await sheets.getPropertiesVisited();
  const coaching = await sheets.getCoachingContacts();
  const equipment = await sheets.getEquipmentRecords();
  const accounts = await sheets.getAccounts();
  const cleaners = await sheets.getCleaners();

  const filtered = submissions.filter(s => {
    const ts = new Date(s.timestamp);
    return ts >= startDate && ts <= endDate;
  });

  const subIds = new Set(filtered.map(s => s.id));

  return {
    submissions: filtered,
    properties: properties.filter(p => subIds.has(p.submission_id)),
    coaching: coaching.filter(c => subIds.has(c.submission_id)),
    equipment: equipment.filter(e => subIds.has(e.submission_id)),
    accounts: accounts.filter(a => a.active === 'Yes'),
    cleaners: cleaners.filter(c => c.active === 'Yes'),
  };
}

// ---- weekly report ----

async function generateWeeklyReport() {
  const now = new Date();
  const weekStart = mondayOf(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
  const weekEnd = new Date(weekStart.getTime() + 6 * 24 * 60 * 60 * 1000);

  const data = await getDataForRange(weekStart, weekEnd);

  const avgScore = data.submissions.length > 0
    ? Math.round(data.submissions.reduce((s, r) => s + r.score, 0) / data.submissions.length)
    : 0;

  const visitedNames = new Set(data.properties.map(p => p.property_name));
  const missedAccounts = data.accounts.filter(a => !visitedNames.has(a.name));
  const passPct = data.properties.length > 0
    ? Math.round(data.properties.filter(p => (p.cleanliness || '').toLowerCase() === 'pass').length / data.properties.length * 100)
    : 0;

  // Coaching per cleaner
  const coachingMap = {};
  for (const c of data.coaching) {
    coachingMap[c.team_member] = (coachingMap[c.team_member] || 0) + 1;
  }

  const allFlags = data.submissions.flatMap(s => s.flags ? s.flags.split('; ').filter(Boolean) : []);
  const concerns = data.submissions.map(s => s.concerns).filter(Boolean);
  const improvements = data.submissions.map(s => s.improvement).filter(Boolean);

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: #1F3864; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 22px;">Rodan Cleaning</h1>
        <p style="color: #FFD966; margin: 4px 0 0;">Weekly Field Report Summary</p>
      </div>
      <div style="padding: 20px;">
        <p><strong>Week:</strong> ${formatDate(weekStart)} to ${formatDate(weekEnd)}</p>
        <p><strong>Reports submitted:</strong> ${data.submissions.length}</p>
        <p><strong>Overall score:</strong> ${avgScore}/100</p>

        <h3 style="color: #1F3864;">Property Coverage</h3>
        <p>${visitedNames.size} of ${data.accounts.length} accounts visited</p>
        ${missedAccounts.length > 0 ? `<p style="color: #e03535;"><strong>Missed:</strong> ${missedAccounts.map(a => a.name).join(', ')}</p>` : '<p style="color: #1a9e5a;">All accounts covered</p>'}

        <h3 style="color: #1F3864;">Cleanliness</h3>
        <p>Pass rate: ${passPct}%</p>

        <h3 style="color: #1F3864;">Coaching Contacts</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr style="background: #f0f0f0;"><th style="text-align: left; padding: 6px;">Cleaner</th><th style="text-align: center; padding: 6px;">Required</th><th style="text-align: center; padding: 6px;">Actual</th></tr>
          ${data.cleaners.map(c => `<tr><td style="padding: 6px;">${c.name}</td><td style="text-align: center; padding: 6px;">${c.contact_frequency}</td><td style="text-align: center; padding: 6px;">${coachingMap[c.name] || 0}</td></tr>`).join('')}
        </table>

        ${allFlags.length > 0 ? `<h3 style="color: #e03535;">Flags</h3><ul>${allFlags.map(f => `<li>${f}</li>`).join('')}</ul>` : ''}
        ${concerns.length > 0 ? `<h3 style="color: #1F3864;">Concerns</h3><ul>${concerns.map(c => `<li>${c}</li>`).join('')}</ul>` : ''}
        ${improvements.length > 0 ? `<h3 style="color: #1F3864;">Improvement This Week</h3><p>${improvements[improvements.length - 1]}</p>` : ''}
      </div>
      <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #888;">
        Rodan Cleaning Field Report System
      </div>
    </div>
  `;

  return { subject: 'Rodan Cleaning - Weekly Field Report Summary', html };
}

// ---- monthly report ----

async function generateMonthlyReport() {
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
  const monthName = monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  // Also get prior month for comparison
  const priorStart = new Date(monthStart.getFullYear(), monthStart.getMonth() - 1, 1);
  const priorEnd = new Date(monthStart.getTime() - 1);

  const data = await getDataForRange(monthStart, monthEnd);
  const priorData = await getDataForRange(priorStart, priorEnd);

  const avgScore = data.submissions.length > 0
    ? Math.round(data.submissions.reduce((s, r) => s + r.score, 0) / data.submissions.length)
    : 0;
  const priorAvg = priorData.submissions.length > 0
    ? Math.round(priorData.submissions.reduce((s, r) => s + r.score, 0) / priorData.submissions.length)
    : null;

  const trend = priorAvg !== null ? (avgScore >= priorAvg ? 'up' : 'down') : 'N/A';

  const visitedNames = new Set(data.properties.map(p => p.property_name));
  const missedAccounts = data.accounts.filter(a => !visitedNames.has(a.name));

  const passPct = data.properties.length > 0
    ? Math.round(data.properties.filter(p => (p.cleanliness || '').toLowerCase() === 'pass').length / data.properties.length * 100)
    : 0;

  // Fail count per property
  const failCounts = {};
  for (const p of data.properties) {
    if ((p.cleanliness || '').toLowerCase() === 'fail') {
      failCounts[p.property_name] = (failCounts[p.property_name] || 0) + 1;
    }
  }
  const repeatedFails = Object.entries(failCounts).filter(([, c]) => c > 1);

  // Coaching per cleaner
  const coachingMap = {};
  for (const c of data.coaching) {
    coachingMap[c.team_member] = (coachingMap[c.team_member] || 0) + 1;
  }

  // Equipment issues
  const eqIssues = data.equipment.filter(e =>
    [e.vacuum, e.mop_bucket, e.paper_towels, e.trash_caddy, e.supply_closet]
      .some(v => v && (v.toLowerCase().includes('not working') || v.toLowerCase().includes('needs replaced')))
  );

  const improvements = data.submissions.map(s => s.improvement).filter(Boolean);

  // Assessment
  let assessment = 'On Track';
  if (avgScore < 50 || missedAccounts.length > data.accounts.length * 0.3) {
    assessment = 'Underperforming';
  } else if (avgScore < 70 || missedAccounts.length > data.accounts.length * 0.15) {
    assessment = 'Needs Attention';
  }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: #1F3864; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 22px;">Rodan Cleaning</h1>
        <p style="color: #FFD966; margin: 4px 0 0;">Monthly Supervisor Performance Report</p>
      </div>
      <div style="padding: 20px;">
        <h2 style="color: #1F3864;">${monthName} Overview</h2>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 16px;">
          <tr><td style="padding: 6px;">Reports submitted</td><td style="text-align: right; padding: 6px; font-weight: bold;">${data.submissions.length}</td></tr>
          <tr><td style="padding: 6px;">Average score</td><td style="text-align: right; padding: 6px; font-weight: bold;">${avgScore}/100</td></tr>
          <tr><td style="padding: 6px;">Trend vs prior month</td><td style="text-align: right; padding: 6px; font-weight: bold;">${trend === 'up' ? 'Improving' : trend === 'down' ? 'Declining' : 'No prior data'} ${priorAvg !== null ? `(${priorAvg} prev)` : ''}</td></tr>
        </table>

        <h3 style="color: #1F3864;">Account Coverage</h3>
        <p>${visitedNames.size} of ${data.accounts.length} accounts visited at least once</p>
        ${missedAccounts.length > 0 ? `<p style="color: #e03535;"><strong>Never visited:</strong> ${missedAccounts.map(a => a.name).join(', ')}</p>` : ''}

        <h3 style="color: #1F3864;">Cleaner Coaching</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr style="background: #f0f0f0;"><th style="text-align: left; padding: 6px;">Cleaner</th><th style="text-align: center; padding: 6px;">Required</th><th style="text-align: center; padding: 6px;">Actual</th></tr>
          ${data.cleaners.map(c => `<tr><td style="padding: 6px;">${c.name}</td><td style="text-align: center; padding: 6px;">${c.contact_frequency}</td><td style="text-align: center; padding: 6px;">${coachingMap[c.name] || 0}</td></tr>`).join('')}
        </table>

        <h3 style="color: #1F3864;">Cleanliness</h3>
        <p>Overall pass rate: ${passPct}%</p>
        ${repeatedFails.length > 0 ? `<p style="color: #e03535;"><strong>Failed more than once:</strong> ${repeatedFails.map(([n, c]) => `${n} (${c}x)`).join(', ')}</p>` : ''}

        ${eqIssues.length > 0 ? `<h3 style="color: #1F3864;">Equipment Issues</h3><ul>${eqIssues.map(e => `<li>${e.property}: vacuum=${e.vacuum}, mop=${e.mop_bucket}</li>`).join('')}</ul>` : ''}

        ${improvements.length > 0 ? `<h3 style="color: #1F3864;">Improvements Submitted (${improvements.length})</h3><ul>${improvements.map(i => `<li>${i}</li>`).join('')}</ul>` : ''}

        <h3 style="color: #1F3864;">Overall Assessment</h3>
        <p style="font-size: 18px; font-weight: bold; color: ${assessment === 'On Track' ? '#1a9e5a' : assessment === 'Needs Attention' ? '#e6a817' : '#e03535'};">${assessment}</p>
      </div>
      <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #888;">
        Rodan Cleaning Field Report System
      </div>
    </div>
  `;

  return { subject: `Rodan Cleaning - Monthly Supervisor Performance Report (${monthName})`, html };
}

// ---- quarterly report ----

async function generateQuarterlyReport() {
  const now = new Date();
  // Previous quarter
  const currentQ = Math.floor(now.getMonth() / 3);
  const prevQ = currentQ === 0 ? 3 : currentQ - 1;
  const prevQYear = currentQ === 0 ? now.getFullYear() - 1 : now.getFullYear();

  const qStart = new Date(prevQYear, prevQ * 3, 1);
  const qEnd = new Date(prevQYear, prevQ * 3 + 3, 0, 23, 59, 59);
  const qLabel = `Q${prevQ + 1} ${prevQYear}`;

  // Prior quarter for comparison
  const ppQ = prevQ === 0 ? 3 : prevQ - 1;
  const ppYear = prevQ === 0 ? prevQYear - 1 : prevQYear;
  const ppStart = new Date(ppYear, ppQ * 3, 1);
  const ppEnd = new Date(ppYear, ppQ * 3 + 3, 0, 23, 59, 59);

  const data = await getDataForRange(qStart, qEnd);
  const priorData = await getDataForRange(ppStart, ppEnd);

  const avgScore = data.submissions.length > 0
    ? Math.round(data.submissions.reduce((s, r) => s + r.score, 0) / data.submissions.length)
    : 0;
  const priorAvg = priorData.submissions.length > 0
    ? Math.round(priorData.submissions.reduce((s, r) => s + r.score, 0) / priorData.submissions.length)
    : null;

  // Weekly scores for trend
  const weeklyScores = {};
  for (const s of data.submissions) {
    const w = s.week_of;
    if (!weeklyScores[w]) weeklyScores[w] = [];
    weeklyScores[w].push(s.score);
  }
  const weeklyAvgs = Object.entries(weeklyScores)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, scores]) => ({
      week,
      avg: Math.round(scores.reduce((a, b) => a + b, 0) / scores.length),
    }));

  const visitedNames = new Set(data.properties.map(p => p.property_name));
  const coveragePct = data.accounts.length > 0
    ? Math.round((visitedNames.size / data.accounts.length) * 100)
    : 0;

  // Coaching compliance
  const coachingMap = {};
  for (const c of data.coaching) {
    coachingMap[c.team_member] = (coachingMap[c.team_member] || 0) + 1;
  }

  // Recurring flags
  const flagCounts = {};
  for (const s of data.submissions) {
    for (const f of (s.flags || '').split('; ').filter(Boolean)) {
      flagCounts[f] = (flagCounts[f] || 0) + 1;
    }
  }
  const recurring = Object.entries(flagCounts).filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]);

  // Recommendation
  let recommendation = 'Retain current supervisor arrangement';
  if (avgScore < 40) {
    recommendation = 'Escalate: significant performance concerns require immediate action';
  } else if (avgScore < 60) {
    recommendation = 'Adjust role: provide additional training and increase oversight frequency';
  }

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #333;">
      <div style="background: #1F3864; padding: 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 22px;">Rodan Cleaning</h1>
        <p style="color: #FFD966; margin: 4px 0 0;">Quarterly Supervisor Review - ${qLabel}</p>
      </div>
      <div style="padding: 20px;">
        <h2 style="color: #1F3864;">13-Week Performance Trend</h2>
        <table style="width: 100%; border-collapse: collapse;">
          <tr style="background: #f0f0f0;"><th style="text-align: left; padding: 6px;">Week</th><th style="text-align: center; padding: 6px;">Avg Score</th></tr>
          ${weeklyAvgs.map(w => `<tr><td style="padding: 6px;">${w.week}</td><td style="text-align: center; padding: 6px; font-weight: bold; color: ${w.avg >= 70 ? '#1a9e5a' : w.avg >= 50 ? '#e6a817' : '#e03535'}">${w.avg}</td></tr>`).join('')}
        </table>
        <p><strong>Quarter average:</strong> ${avgScore}/100 ${priorAvg !== null ? `(prior quarter: ${priorAvg})` : ''}</p>

        <h3 style="color: #1F3864;">Account Coverage</h3>
        <p>${coveragePct}% of accounts visited at least once during the quarter</p>

        <h3 style="color: #1F3864;">Coaching Compliance</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <tr style="background: #f0f0f0;"><th style="text-align: left; padding: 6px;">Cleaner</th><th style="text-align: center; padding: 6px;">Contacts</th></tr>
          ${data.cleaners.map(c => `<tr><td style="padding: 6px;">${c.name}</td><td style="text-align: center; padding: 6px;">${coachingMap[c.name] || 0}</td></tr>`).join('')}
        </table>

        ${recurring.length > 0 ? `<h3 style="color: #e03535;">Recurring Issues</h3><ul>${recurring.map(([f, c]) => `<li>${f} (${c} occurrences)</li>`).join('')}</ul>` : ''}

        <h3 style="color: #1F3864;">Recommendation</h3>
        <p style="font-size: 16px; font-weight: bold; padding: 12px; background: #f0f4ff; border-left: 4px solid #2E75B6;">${recommendation}</p>
      </div>
      <div style="background: #f5f5f5; padding: 12px; text-align: center; font-size: 12px; color: #888;">
        Rodan Cleaning Field Report System
      </div>
    </div>
  `;

  return { subject: `Rodan Cleaning - Quarterly Supervisor Review (${qLabel})`, html };
}

// ---- send email ----

async function sendReport(subject, html) {
  const to = (process.env.REPORT_EMAIL_TO || '').split(',').map(e => e.trim()).filter(Boolean);
  if (to.length === 0) {
    console.log('No recipients configured, skipping email');
    return;
  }

  try {
    await getResend().emails.send({
      from: process.env.REPORT_EMAIL_FROM || 'reports@rodancleaning.com',
      to,
      subject,
      html,
    });
    console.log(`Report sent: ${subject}`);
  } catch (err) {
    console.error('Failed to send report:', err.message);
  }
}

// ---- public API ----

async function sendWeeklyReport() {
  const { subject, html } = await generateWeeklyReport();
  await sendReport(subject, html);
}

async function sendMonthlyReport() {
  const { subject, html } = await generateMonthlyReport();
  await sendReport(subject, html);
}

async function sendQuarterlyReport() {
  const { subject, html } = await generateQuarterlyReport();
  await sendReport(subject, html);
}

module.exports = {
  sendWeeklyReport,
  sendMonthlyReport,
  sendQuarterlyReport,
  generateWeeklyReport,
  generateMonthlyReport,
  generateQuarterlyReport,
};
