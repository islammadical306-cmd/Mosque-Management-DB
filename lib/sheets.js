const crypto = require("crypto");
const { google } = require("googleapis");

const sheetsApi = google.sheets("v4");

const TAB_HEADERS = {
  Mosque_Profile: ["key", "value", "updated_at"],
  Members: ["id", "created_at", "member_code", "name", "phone", "group", "donation_category", "monthly_fee", "previous_due", "previous_due_months", "address", "status", "notes"],
  Staff: ["id", "created_at", "name", "designation", "phone", "salary", "join_date", "status", "address"],
  Transactions: [
    "id", "created_at", "date", "type", "sub_type", "category",
    "amount", "paid_amount", "due_amount", "payment_status",
    "payment_method", "person", "phone", "reference_id", "note", "invoice_no", "created_by"
  ],
  Invoices: [
    "id", "created_at", "invoice_no", "date", "invoice_type", "tx_type",
    "category", "person", "phone", "reference_id", "total_amount", "paid_amount", "due_amount",
    "status", "payment_method", "note", "created_by"
  ],
  Events: ["id", "created_at", "title", "event_type", "date", "time", "hijri_date", "venue", "organizer", "description", "status"],
  Notices: ["id", "created_at", "title", "category", "priority", "date", "content", "published_by", "status"],
  Meetings: ["id", "created_at", "title", "date", "time", "location", "attendees", "agenda", "decisions", "status"],
  Assets: ["id", "created_at", "asset_code", "name", "category", "quantity", "unit_value", "purchase_date", "condition", "last_maintenance", "notes"],
  Committee: ["id", "created_at", "name", "designation", "responsibility", "phone", "term_start", "term_end", "status"],
  SMS_Log: ["id", "created_at", "group", "recipient_count", "message", "status", "provider_response"],
  Users: ["id", "created_at", "username", "full_name", "role", "phone", "password_hash", "status", "last_login"],
  Audit_Log: ["id", "created_at", "username", "action", "module", "details"]
};

const DEFAULT_SETTINGS = {
  mosque_name: "ইসলামিয়া জামে মসজিদ",
  mosque_motto: "সত্যের পথে, শান্তির বার্তা",
  mosque_address: "ঢাকা, বাংলাদেশ",
  mosque_phone: "01700-000000",
  mosque_email: "info@mosque.local",
  mosque_est_year: "১৯৯৮",
  mosque_reg_no: "REG-MOS-2026",
  mosque_capacity: "৫০০",
  invoice_prefix: "INV",
  currency_symbol: "৳",
  default_print_format: "A4",
  invoice_footer: "আল্লাহ আপনার দান কবুল করুন। জাযাকাল্লাহু খাইরান।",
  prayer_fajr: "05:12",
  prayer_dhuhr: "12:30",
  prayer_asr: "15:55",
  prayer_maghrib: "17:17",
  prayer_isha: "18:36",
  prayer_jummah: "13:15"
};

const CACHE_TTL_MS = 15_000;
const tabCache = new Map(); // tabName -> { rows, headers, ts }
const sheetIds = new Map(); // tabName -> numeric sheetId
let initialized = false;
let ensurePromise = null;

function getSpreadsheetId() {
  const id = process.env.GOOGLE_SHEET_ID;
  if (!id) throw new Error("GOOGLE_SHEET_ID সেট করা হয়নি।");
  return id;
}

async function getClient() {
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    throw new Error("Google service account কনফিগার করা হয়নি।");
  }
  const credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"]
  });
  return auth.getClient();
}

function invalidateCache(tabName) {
  if (tabName) tabCache.delete(tabName);
  else tabCache.clear();
}

async function ensureSheets() {
  if (initialized) return;
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    const client = await getClient();
    const spreadsheetId = getSpreadsheetId();
    const meta = await sheetsApi.spreadsheets.get({ auth: client, spreadsheetId });
    const existing = new Map();
    for (const s of meta.data.sheets || []) {
      existing.set(s.properties.title, s.properties.sheetId);
      sheetIds.set(s.properties.title, s.properties.sheetId);
    }

    const addRequests = Object.keys(TAB_HEADERS)
      .filter((title) => !existing.has(title))
      .map((title) => ({ addSheet: { properties: { title } } }));

    if (addRequests.length) {
      const res = await sheetsApi.spreadsheets.batchUpdate({
        auth: client,
        spreadsheetId,
        requestBody: { requests: addRequests }
      });
      for (const reply of res.data.replies || []) {
        if (reply.addSheet?.properties) {
          const p = reply.addSheet.properties;
          sheetIds.set(p.title, p.sheetId);
        }
      }
    }

    const ranges = Object.keys(TAB_HEADERS).map((t) => `${t}!A1:Z1`);
    const headerRes = await sheetsApi.spreadsheets.values.batchGet({
      auth: client,
      spreadsheetId,
      ranges
    });

    const headerUpdates = [];
    const tabNames = Object.keys(TAB_HEADERS);
    (headerRes.data.valueRanges || []).forEach((vr, idx) => {
      const tab = tabNames[idx];
      const expected = TAB_HEADERS[tab];
      const current = (vr.values && vr.values[0]) || [];
      if (current.length === 0) {
        headerUpdates.push({ range: `${tab}!A1`, values: [expected] });
      } else {
        const missing = expected.filter((col) => !current.includes(col));
        if (missing.length > 0) {
          headerUpdates.push({ range: `${tab}!A1`, values: [[...current, ...missing]] });
        }
      }
    });

    if (headerUpdates.length) {
      await sheetsApi.spreadsheets.values.batchUpdate({
        auth: client,
        spreadsheetId,
        requestBody: { valueInputOption: "RAW", data: headerUpdates }
      });
    }

    initialized = true;
  })().finally(() => {
    ensurePromise = null;
  });

  return ensurePromise;
}

function colLetter(index) {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

async function readTabRaw(tabName, force = false) {
  await ensureSheets();
  const cached = tabCache.get(tabName);
  if (!force && cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached;
  }

  const client = await getClient();
  const spreadsheetId = getSpreadsheetId();
  const res = await sheetsApi.spreadsheets.values.get({
    auth: client,
    spreadsheetId,
    range: `${tabName}!A1:Z`
  });

  const allRows = res.data.values || [];
  const headers = allRows[0] || TAB_HEADERS[tabName] || [];
  const rows = [];
  for (let i = 1; i < allRows.length; i++) {
    const raw = allRows[i];
    if (!raw || raw.every((cell) => String(cell ?? "").trim() === "")) continue;
    const obj = { _rowIndex: i + 1 };
    headers.forEach((h, idx) => {
      obj[h] = raw[idx] !== undefined ? raw[idx] : "";
    });
    if (!obj.id) obj.id = `row_${i + 1}`;
    rows.push(obj);
  }

  const entry = { headers, rows, ts: Date.now() };
  tabCache.set(tabName, entry);
  return entry;
}

async function readTab(tabName, force = false) {
  const { rows } = await readTabRaw(tabName, force);
  return rows;
}

async function appendRow(tabName, record) {
  const { headers } = await readTabRaw(tabName);
  const client = await getClient();
  const spreadsheetId = getSpreadsheetId();

  const item = {
    id: record.id || crypto.randomUUID(),
    created_at: record.created_at || new Date().toISOString(),
    ...record
  };

  const values = headers.map((h) => (item[h] !== undefined && item[h] !== null ? String(item[h]) : ""));
  await sheetsApi.spreadsheets.values.append({
    auth: client,
    spreadsheetId,
    range: `${tabName}!A1`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [values] }
  });

  invalidateCache(tabName);
  return item;
}

async function findRowById(tabName, id) {
  const { headers, rows } = await readTabRaw(tabName, true);
  const found = rows.find((r) => String(r.id) === String(id) || String(r._rowIndex) === String(id));
  return { headers, row: found || null };
}

async function updateRowById(tabName, id, patch) {
  const { headers, row } = await findRowById(tabName, id);
  if (!row) throw new Error("তথ্যটি খুঁজে পাওয়া যায়নি।");

  const merged = { ...row, ...patch };
  const values = headers.map((h) => (merged[h] !== undefined && merged[h] !== null ? String(merged[h]) : ""));
  const endCol = colLetter(Math.max(headers.length - 1, 0));

  const client = await getClient();
  const spreadsheetId = getSpreadsheetId();
  await sheetsApi.spreadsheets.values.update({
    auth: client,
    spreadsheetId,
    range: `${tabName}!A${row._rowIndex}:${endCol}${row._rowIndex}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [values] }
  });

  invalidateCache(tabName);
  return merged;
}

async function deleteRowById(tabName, id) {
  const { row } = await findRowById(tabName, id);
  if (!row) throw new Error("মুছে ফেলার মতো তথ্য পাওয়া যায়নি।");

  const sheetId = sheetIds.get(tabName);
  if (sheetId === undefined) throw new Error(`Sheet ID পাওয়া যায়নি: ${tabName}`);

  const client = await getClient();
  const spreadsheetId = getSpreadsheetId();
  await sheetsApi.spreadsheets.batchUpdate({
    auth: client,
    spreadsheetId,
    requestBody: {
      requests: [{
        deleteDimension: {
          range: {
            sheetId,
            dimension: "ROWS",
            startIndex: row._rowIndex - 1,
            endIndex: row._rowIndex
          }
        }
      }]
    }
  });

  invalidateCache(tabName);
  return true;
}

async function getSettings() {
  const rows = await readTab("Mosque_Profile");
  const settings = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key) settings[r.key] = r.value ?? "";
  }
  return settings;
}

async function saveSettings(patch) {
  const { rows } = await readTabRaw("Mosque_Profile", true);
  const existingMap = new Map(rows.map((r) => [r.key, r]));
  const client = await getClient();
  const spreadsheetId = getSpreadsheetId();
  const now = new Date().toISOString();

  const updates = [];
  const appends = [];

  for (const [key, rawVal] of Object.entries(patch)) {
    const val = String(rawVal ?? "").trim();
    const existing = existingMap.get(key);
    if (existing) {
      updates.push({
        range: `Mosque_Profile!A${existing._rowIndex}:C${existing._rowIndex}`,
        values: [[key, val, now]]
      });
    } else {
      appends.push([key, val, now]);
    }
  }

  if (updates.length) {
    await sheetsApi.spreadsheets.values.batchUpdate({
      auth: client,
      spreadsheetId,
      requestBody: { valueInputOption: "USER_ENTERED", data: updates }
    });
  }
  if (appends.length) {
    await sheetsApi.spreadsheets.values.append({
      auth: client,
      spreadsheetId,
      range: "Mosque_Profile!A1",
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values: appends }
    });
  }

  invalidateCache("Mosque_Profile");
  return getSettings();
}

module.exports = {
  TAB_HEADERS,
  DEFAULT_SETTINGS,
  ensureSheets,
  readTab,
  appendRow,
  updateRowById,
  deleteRowById,
  getSettings,
  saveSettings,
  invalidateCache
};
