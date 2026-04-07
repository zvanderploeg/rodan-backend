const Anthropic = require('@anthropic-ai/sdk');

let client = null;

function getClient() {
  if (!client) {
    client = new Anthropic();
  }
  return client;
}

const EXTRACTION_PROMPT = `Extract all data from this Rodan Cleaning Nightly Field Report and return ONLY valid JSON with this exact structure:

{
  "date": "string (MM/DD/YYYY format)",
  "submitted_by": "string",
  "properties_visited": [
    {
      "name": "string",
      "cleaners_present": "Yes or No",
      "time_visited": "string",
      "cleanliness": "Pass or Fail",
      "delivery": "Yes or No"
    }
  ],
  "coaching_contacts": [
    {
      "team_member": "string",
      "place": "string",
      "type": "string (One-on-One / Coaching Form / Observation)",
      "notes": "string"
    }
  ],
  "property_audits": [
    {
      "location": "string",
      "cleaners": "string",
      "follow_up": "string",
      "entrance_hallways": "string",
      "office_spaces": "string",
      "conference_rooms": "string",
      "bathrooms": "string",
      "kitchens": "string",
      "floors": "string"
    }
  ],
  "equipment": [
    {
      "property": "string",
      "vacuum": "string (Good / Not Working / Needs Replaced)",
      "mop_bucket": "string",
      "paper_towels": "string",
      "trash_caddy": "string",
      "supply_closet": "string"
    }
  ],
  "concerns": "string",
  "improvement": "string"
}

Rules:
- Read every section of the handwritten form carefully
- If a section is blank or empty, use an empty array [] or empty string ""
- For checkboxes or marks, interpret as Yes/No or Pass/Fail as appropriate
- Return ONLY the JSON object, no markdown formatting, no explanation
- If you cannot read a word, make your best guess based on context`;

function calculateScore(data, totalAccounts) {
  let score = 0;
  const propertiesCount = (data.properties_visited || []).length;
  const coachingCount = (data.coaching_contacts || []).length;
  const auditsCount = (data.property_audits || []).length;

  // Coverage: properties visited / total accounts * 25
  const coveragePct = totalAccounts > 0
    ? Math.round((propertiesCount / totalAccounts) * 100)
    : 0;
  // We give partial credit for coverage based on nightly expectation
  // Assume ~8-12 accounts per night for a 66-account portfolio
  const nightlyTarget = Math.max(Math.ceil(totalAccounts / 7), 1);
  const coverageScore = Math.min(25, Math.round((propertiesCount / nightlyTarget) * 25));
  score += coverageScore;

  // Cleanliness pass rate * 25
  const passCount = (data.properties_visited || []).filter(
    p => (p.cleanliness || '').toLowerCase() === 'pass'
  ).length;
  const passPct = propertiesCount > 0
    ? Math.round((passCount / propertiesCount) * 100)
    : 0;
  score += propertiesCount > 0 ? Math.round((passCount / propertiesCount) * 25) : 0;

  // Coaching contacts: at least 1 per night = 25
  score += coachingCount >= 1 ? 25 : coachingCount > 0 ? 15 : 0;

  // Audits: at least 1 = 15
  score += auditsCount >= 1 ? 15 : 0;

  // Improvement submitted = 10
  score += (data.improvement && data.improvement.trim().length > 0) ? 10 : 0;

  // Generate flags
  const flags = [];
  if (propertiesCount === 0) flags.push('No properties visited');
  for (const p of data.properties_visited || []) {
    if ((p.cleanliness || '').toLowerCase() === 'fail') {
      flags.push(`Failed cleanliness: ${p.name}`);
    }
    if ((p.cleaners_present || '').toLowerCase() === 'no') {
      flags.push(`Cleaners absent: ${p.name}`);
    }
  }
  for (const e of data.equipment || []) {
    const issues = [];
    if (e.vacuum && e.vacuum.toLowerCase().includes('not working')) issues.push('vacuum');
    if (e.mop_bucket && e.mop_bucket.toLowerCase().includes('not working')) issues.push('mop');
    if (e.vacuum && e.vacuum.toLowerCase().includes('needs replaced')) issues.push('vacuum needs replaced');
    if (issues.length > 0) {
      flags.push(`Equipment issue at ${e.property}: ${issues.join(', ')}`);
    }
  }
  if (coachingCount === 0) flags.push('No coaching contacts made');
  if (!data.improvement || data.improvement.trim().length === 0) {
    flags.push('No weekly improvement submitted');
  }

  return {
    score: Math.min(100, score),
    coverage_pct: coveragePct,
    pass_pct: passPct,
    flags,
  };
}

async function extractReport(imageBase64, mimeType, totalAccounts) {
  const response = await getClient().messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 4096,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: mimeType,
              data: imageBase64,
            },
          },
          { type: 'text', text: EXTRACTION_PROMPT },
        ],
      },
    ],
  });

  const text = response.content[0].text.trim();

  // Parse JSON (strip markdown fences if present)
  let jsonStr = text;
  if (jsonStr.startsWith('```')) {
    jsonStr = jsonStr.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  const data = JSON.parse(jsonStr);

  // Calculate scores
  const { score, coverage_pct, pass_pct, flags } = calculateScore(data, totalAccounts);
  data.score = score;
  data.coverage_pct = coverage_pct;
  data.pass_pct = pass_pct;
  data.flags = flags;

  return data;
}

module.exports = { extractReport };
