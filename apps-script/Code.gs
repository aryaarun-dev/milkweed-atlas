const SOURCE_TAB = 'Form Responses 1';
const SOURCE_GID = 47534679;
const SOURCE_SPREADSHEET_ID = '1bMGGPY72SrMBFVWr4tYSGOUox5HPpPmXrjsBGp_FkW0';
const RESPONSE_HEADERS = {
  timestamp: ['timestamp', 'w'],
  garden: ['where is the garden'],
  date: ['date'],
  sunlight: ['is the plant getting enough sunlight'],
  sighting: ['do you see any chrysalis caterpillars or butterflies'],
  count: ['how many chrysalis caterpillars or butterflies do you see put n a if you answered no to previous question'],
  soil: ['how does the soil feel'],
  plants: ['how does the plants look'],
  care: ['does the garden need care', 'what maintenance does the garden need'],
  urgency: ['how urgent is the problem'],
  pests: ['do you notice any signs of pests or plant disease'],
  maintenance: ['what maintenance does the garden need'],
  beneficialInsects: ['do you see any beneficial insects or monarch eggs'],
  resolution: ['resolution status']
};
const GARDENS = [
  { id: 'MG-001', name: 'TMSA Apex', lat: 35.7327, lng: -78.8503, approximate: true },
  { id: 'MG-002', name: 'TMSA Triangle High School' },
  { id: 'MG-003', name: 'TMSA Triangle Cary' },
  { id: 'MG-004', name: 'TMSA Triangle Durham' },
  { id: 'MG-005', name: 'TMSA Triad Greensboro Elementary', aliases: ['TMSA Triad Greensboro Elemntary'] },
  { id: 'MG-006', name: 'TMSA Triad Greensboro Secondary' },
  { id: 'MG-007', name: 'TMSA Triad McLeansville' },
  { id: 'MG-008', name: 'TMSA Charlotte Elementary' },
  { id: 'MG-009', name: 'TMSA Charlotte Secondary' },
  { id: 'MG-010', name: 'TMSA Concord Elementary' }
];
const CHOICES = {
  sunlight: { yes: 'Enough sunlight', no: 'Insufficient sunlight', 'not sure': 'Unsure' },
  sighting: { butterflies: 'Butterflies', caterpillars: 'Caterpillars', chrysalis: 'Chrysalis', "i can't see": 'Unsure', no: 'None seen' },
  soil: { dry: 'Dry', moist: 'Moist', wet: 'Wet', "don't know": 'Unsure' },
  plants: { healthy: 'Healthy', 'needs attention': 'Needs attention', 'not tested': 'Not tested' },
  care: {
    no: 'No care needed', 'yes, needs water': 'Needs water',
    'yes, needs the weeds to be remove': 'Needs weeding',
    'yes to many animals are getting in.': 'Animal activity'
  },
  urgency: {
    'not an immediate problem': 'Low urgency', 'needs attention': 'Needs attention',
    'very urgent': 'Very urgent', 'there was no problem': 'No problem'
  }
};

// Run once from the Apps Script editor as an authorized spreadsheet user.
function setupAtlas() {
  const book = SpreadsheetApp.openById(SOURCE_SPREADSHEET_ID);
  const source = responseSheet_(book);
  responseColumns_(source.getRange(1, 1, 1, source.getLastColumn()).getDisplayValues()[0]);
  PropertiesService.getScriptProperties().setProperty('ATLAS_SPREADSHEET_ID', book.getId());
}

function responseSheet_(book) {
  const sheet = book.getSheetByName(SOURCE_TAB);
  if (!sheet || sheet.getSheetId() !== SOURCE_GID) throw new Error('Response tab mismatch.');
  return sheet;
}

function responseColumns_(headers) {
  const normalized = headers.map(header => normalize_(header).replace(/[^a-z0-9]+/g, ' ').trim());
  const columns = Object.fromEntries(Object.entries(RESPONSE_HEADERS).map(([field, aliases]) =>
    [field, normalized.findIndex(header => aliases.includes(header))]));
  if (['timestamp', 'garden', 'date'].some(field => columns[field] < 0)) {
    throw new Error('Required response columns were not found.');
  }
  return columns;
}

function normalize_(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/’/g, "'");
}

function project_(row, timezone, columns) {
  const location = normalize_(row[columns.garden]);
  const garden = GARDENS.find(item => [item.name, ...(item.aliases || [])]
    .some(name => normalize_(name) === location));
  const timestamp = row[columns.timestamp];
  const observed = row[columns.date];
  if (!garden || !(timestamp instanceof Date) || !(observed instanceof Date) ||
      !Number.isFinite(+timestamp) || !Number.isFinite(+observed)) return null;

  const report = { gardenId: garden.id, date: Utilities.formatDate(observed, timezone, 'yyyy-MM-dd') };
  for (const [field, choices] of Object.entries(CHOICES)) {
    const value = normalize_(row[columns[field]]);
    if (Object.prototype.hasOwnProperty.call(choices, value)) report[field] = choices[value];
  }
  // Older submissions retained urgency answers in the renamed maintenance column.
  const previousUrgency = normalize_(row[columns.care]);
  if (!report.urgency && Object.prototype.hasOwnProperty.call(CHOICES.urgency, previousUrgency)) {
    report.urgency = CHOICES.urgency[previousUrgency];
  }
  // Publish only explicitly selected observation fields, never whole rows.
  for (const field of ['pests', 'maintenance', 'beneficialInsects']) {
    const answer = String(row[columns[field]] ?? '').trim();
    if (!answer) continue;
    if (field === 'maintenance' &&
        Object.prototype.hasOwnProperty.call(CHOICES.urgency, normalize_(answer))) continue;
    report[field] = answer;
  }
  const count = String(row[columns.count] ?? '').trim();
  if (['Butterflies', 'Caterpillars', 'Chrysalis'].includes(report.sighting) && /^\d{1,3}$/.test(count)) {
    report.count = Number(count);
  }
  const statuses = { open: 'Open', 'in progress': 'In progress', resolved: 'Resolved' };
  const status = normalize_(row[columns.resolution]);
  if (Object.prototype.hasOwnProperty.call(statuses, status)) report.resolutionStatus = statuses[status];
  return report;
}

function doGet(event) {
  let payload;
  try {
    const book = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('ATLAS_SPREADSHEET_ID'));
    const source = responseSheet_(book);
    const count = source.getLastRow() - 1;
    const timezone = book.getSpreadsheetTimeZone();
    const width = source.getLastColumn();
    const columns = responseColumns_(source.getRange(1, 1, 1, width).getDisplayValues()[0]);
    const observations = [];
    if (count) {
      for (const row of source.getRange(2, 1, count, width).getValues()) {
        const report = project_(row, timezone, columns);
        if (report) observations.push({ report, submitted: +row[columns.timestamp] });
      }
    }
    observations.sort((a, b) => b.report.date.localeCompare(a.report.date) || b.submitted - a.submitted);
    const reports = observations.map(item => item.report);
    const gardens = GARDENS.map(({ id, name, lat, lng, approximate }) => ({ id, name, lat, lng, approximate }));
    payload = { ok: true, gardens, reports };
  } catch (error) {
    payload = { ok: false, error: 'The observation feed is temporarily unavailable.' };
  }
  const json = JSON.stringify(payload);
  const params = event && event.parameter;
  if (params && params.format === 'jsonp' && /^\d{13}$/.test(params.request)) {
    return ContentService.createTextOutput(
      'window.milkweedAtlasFeed?.(' + JSON.stringify(params.request) + ',' + json + ');'
    )
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}
