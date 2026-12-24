const crypto = require("crypto");
const { appendRow } = require("./sheets");

function clean(v, max = 500) {
  return String(v ?? "").normalize("NFC").trim().slice(0, max);
}

function parseAmount(v, allowZero = false) {
  const n = Number(v);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0)) {
    throw new Error("সঠিক টাকার পরিমাণ লিখুন।");
  }
  return Math.round(n * 100) / 100;
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function generateInvoiceNo(prefix = "INV") {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  return `${clean(prefix, 8) || "INV"}-${date}-${suffix}`;
}

function computePaymentBreakdown(totalAmount, rawPaidAmount, requestedStatus) {
  const total = parseAmount(totalAmount, false);
  let paid = rawPaidAmount !== undefined && rawPaidAmount !== "" ? parseAmount(rawPaidAmount, true) : null;

  if (paid === null) {
    if (requestedStatus === "Unpaid") paid = 0;
    else paid = total;
  }
  if (paid > total) paid = total;
  const due = Math.round((total - paid) * 100) / 100;

  let status = "Paid";
  if (due <= 0) status = "Paid";
  else if (paid <= 0) status = "Unpaid";
  else status = "Partial";

  return { total, paid, due, status };
}

async function logAudit(username, action, moduleName, details) {
  try {
    await appendRow("Audit_Log", {
      username: clean(username || "system", 80),
      action: clean(action, 80),
      module: clean(moduleName, 80),
      details: clean(details, 500)
    });
  } catch (err) {
    console.error("Audit log failed:", err.message);
  }
}

async function sendSms(number, message) {
  const url = process.env.SMS_API_URL;
  const key = process.env.SMS_API_KEY;
  if (!url || !key || url.includes("your-sms-provider.example") || key === "YOUR_SMS_API_KEY") {
    throw new Error("SMS Gateway URL/API Key সঠিকভাবে .env ফাইলে সেট করা হয়নি।");
  }
  const payload = {};
  payload[process.env.SMS_API_KEY_FIELD || "api_key"] = key;
  payload[process.env.SMS_SENDER_FIELD || "sender_id"] = process.env.SMS_SENDER_ID || "";
  payload[process.env.SMS_NUMBER_FIELD || "number"] = number;
  payload[process.env.SMS_MESSAGE_FIELD || "message"] = message;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`SMS provider HTTP ${response.status}: ${body.slice(0, 300)}`);
  return body.slice(0, 1000);
}

module.exports = {
  clean,
  parseAmount,
  todayStr,
  generateInvoiceNo,
  computePaymentBreakdown,
  logAudit,
  sendSms
};
