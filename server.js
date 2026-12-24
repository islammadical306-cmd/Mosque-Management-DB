require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const path = require("path");

const {
  readTab,
  appendRow,
  updateRowById,
  deleteRowById,
  getSettings,
  saveSettings
} = require("./lib/sheets");
const {
  hashPassword,
  verifyPassword,
  createToken,
  revokeToken,
  requireLogin,
  requireRole
} = require("./lib/auth");
const {
  clean,
  parseAmount,
  todayStr,
  generateInvoiceNo,
  computePaymentBreakdown,
  logAudit,
  sendSms
} = require("./lib/helpers");

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 3000);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "2mb" }));
app.use(morgan("tiny"));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 240 }));

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

async function recordFinancialEntry({
  date,
  txType,
  subType,
  invoiceType,
  category,
  totalAmount,
  paidAmount,
  requestedStatus,
  paymentMethod,
  person,
  phone,
  referenceId,
  note,
  username
}) {
  const settings = await getSettings();
  const invNo = generateInvoiceNo(settings.invoice_prefix || "INV");
  const entryDate = clean(date, 20) || todayStr();
  const breakdown = computePaymentBreakdown(totalAmount, paidAmount, requestedStatus);
  const now = new Date().toISOString();

  const invoiceRecord = await appendRow("Invoices", {
    created_at: now,
    invoice_no: invNo,
    date: entryDate,
    invoice_type: invoiceType,
    tx_type: txType,
    category: clean(category, 100),
    person: clean(person, 120) || "-",
    phone: clean(phone, 30),
    reference_id: clean(referenceId, 80),
    total_amount: breakdown.total,
    paid_amount: breakdown.paid,
    due_amount: breakdown.due,
    status: breakdown.status,
    payment_method: clean(paymentMethod, 40) || "নগদ",
    note: clean(note, 500),
    created_by: clean(username, 80)
  });

  let txRecord = null;
  if (breakdown.paid > 0) {
    txRecord = await appendRow("Transactions", {
      created_at: now,
      date: entryDate,
      type: txType,
      sub_type: subType,
      category: clean(category, 100),
      amount: breakdown.paid,
      paid_amount: breakdown.paid,
      due_amount: breakdown.due,
      payment_status: breakdown.status,
      payment_method: clean(paymentMethod, 40) || "নগদ",
      person: clean(person, 120) || "-",
      phone: clean(phone, 30),
      reference_id: clean(referenceId, 80),
      note: clean(note, 500),
      invoice_no: invNo,
      created_by: clean(username, 80)
    });
  }

  return { invoice: invoiceRecord, transaction: txRecord, breakdown };
}

// --- Auth ---
app.post("/api/login", asyncRoute(async (req, res) => {
  const username = clean(req.body.username, 80);
  const password = String(req.body.password || "");
  if (!username || !password) {
    return res.status(400).json({ error: "ইউজারনেম এবং পাসওয়ার্ড দিন।" });
  }

  const envAdmin = clean(process.env.ADMIN_USERNAME || "admin", 80);
  const envPass = String(process.env.ADMIN_PASSWORD || "").trim();
  const inputPass = String(password || "").trim();
  if (
    envAdmin &&
    envPass &&
    !envPass.startsWith("CHANGE_") &&
    username === envAdmin &&
    inputPass === envPass
  ) {
    const user = { username, fullName: "Ruhul Amin", role: "Administrator" };
    const token = createToken(user);
    logAudit(username, "লগইন", "ব্যবহারকারী ও নিরাপত্তা", "অ্যাডমিনিস্ট্রেটর লগইন করেছেন");
    return res.json({ token, user });
  }

  try {
    const users = await readTab("Users");
    const found = users.find((u) => u.username === username && u.status !== "নিষ্ক্রিয়");
    if (found && verifyPassword(password, found.password_hash)) {
      const user = {
        id: found.id,
        username: found.username,
        fullName: found.full_name || found.username,
        role: found.role || "Viewer"
      };
      const token = createToken(user);
      updateRowById("Users", found.id, { last_login: new Date().toISOString() }).catch(() => {});
      logAudit(username, "লগইন", "ব্যবহারকারী ও নিরাপত্তা", `${user.role} হিসেবে লগইন`);
      return res.json({ token, user });
    }
  } catch (err) {
    console.error("Sheet user lookup skipped:", err.message);
  }

  if (!envPass || envPass.startsWith("CHANGE_")) {
    return res.status(401).json({ error: "সার্ভারে ADMIN_PASSWORD সেট করা হয়নি (Render Environment Variables চেক করুন)।" });
  }
  return res.status(401).json({ error: "ইউজারনেম বা পাসওয়ার্ড সঠিক নয়।" });
}));

app.post("/api/logout", requireLogin, asyncRoute(async (req, res) => {
  revokeToken(req.token);
  await logAudit(req.user.username, "লগ আউট", "ব্যবহারকারী ও নিরাপত্তা", "সিস্টেম থেকে লগ আউট");
  res.json({ ok: true });
}));

app.get("/api/me", requireLogin, asyncRoute(async (req, res) => {
  const settings = await getSettings();
  res.json({ user: req.user, settings });
}));

// --- Dashboard ---
app.get("/api/dashboard", requireLogin, asyncRoute(async (req, res) => {
  const [settings, members, tx, invoices, notices, events] = await Promise.all([
    getSettings(),
    readTab("Members"),
    readTab("Transactions"),
    readTab("Invoices"),
    readTab("Notices"),
    readTab("Events")
  ]);

  const txVal = (r) => Number(r.paid_amount || r.amount) || 0;
  const totalIncome = tx.filter((r) => r.type === "আয়").reduce((s, r) => s + txVal(r), 0);
  const expenseRows = tx.filter((r) => r.type === "ব্যয়");
  const totalExpense = expenseRows.reduce((s, r) => s + txVal(r), 0);
  const totalDonation = tx
    .filter((r) => r.type === "আয়" && (r.sub_type === "অনুদান" || (r.category || "").includes("অনুদান") || (r.category || "").includes("দান")))
    .reduce((s, r) => s + txVal(r), 0);
  const totalDue = invoices.reduce((s, r) => s + (Number(r.due_amount) || 0), 0);

  const nowDate = new Date();
  const dhakaToday = todayStr();
  const nowMonth = dhakaToday.slice(0, 7);
  const nowYear = dhakaToday.slice(0, 4);
  const nowBnMonth = nowDate.toLocaleDateString("bn-BD", { month: "long", year: "numeric", timeZone: "Asia/Dhaka" });
  const nowBnYear = nowDate.toLocaleDateString("bn-BD", { year: "numeric", timeZone: "Asia/Dhaka" });
  const nowBnMonthLower = nowBnMonth.toLowerCase();

  // Current Bangladesh week (Saturday to Friday)
  const [yy, mm, dd] = dhakaToday.split("-").map(Number);
  const dhakaMidday = new Date(Date.UTC(yy, mm - 1, dd, 6, 0, 0));
  const daysSinceSat = (dhakaMidday.getUTCDay() + 1) % 7;
  const weekStart = new Date(dhakaMidday.getTime() - daysSinceSat * 86_400_000);
  const weekEnd = new Date(weekStart.getTime() + 6 * 86_400_000);
  const weekStartStr = weekStart.toISOString().slice(0, 10);
  const weekEndStr = weekEnd.toISOString().slice(0, 10);

  const isFridayTx = (r) => {
    if (r.type !== "আয়") return false;
    const text = `${r.sub_type || ""} ${r.category || ""}`.toLowerCase();
    return text.includes("শুক্রবার") || text.includes("জুমা");
  };

  const fridayRows = tx
    .filter(isFridayTx)
    .sort((a, b) => String(b.date || b.created_at || "").localeCompare(String(a.date || a.created_at || "")));

  const latestFriday = fridayRows[0]
    ? {
        amount: txVal(fridayRows[0]),
        date: String(fridayRows[0].date || fridayRows[0].created_at || "").slice(0, 10),
        note: fridayRows[0].note || fridayRows[0].category || ""
      }
    : null;

  const thisWeekFridayTotal = fridayRows
    .filter((r) => {
      const d = String(r.date || r.created_at || "").slice(0, 10);
      return d >= weekStartStr && d <= weekEndStr;
    })
    .reduce((s, r) => s + txVal(r), 0);

  const thisWeekIncome = tx
    .filter((r) => {
      if (r.type !== "আয়") return false;
      const d = String(r.date || r.created_at || "").slice(0, 10);
      return d >= weekStartStr && d <= weekEndStr;
    })
    .reduce((s, r) => s + txVal(r), 0);

  const currentMonthFridayRows = fridayRows.filter(
    (r) => String(r.date || r.created_at || "").slice(0, 7) === nowMonth
  );
  const currentMonthFridayTotal = currentMonthFridayRows.reduce((s, r) => s + txVal(r), 0);
  const currentMonthFridayCount = currentMonthFridayRows.length;
  const currentYearFridayTotal = fridayRows
    .filter((r) => String(r.date || r.created_at || "").slice(0, 4) === nowYear)
    .reduce((s, r) => s + txVal(r), 0);

  const activeMembersList = members.filter((m) => m.status !== "নিষ্ক্রিয়");
  const monthlyExpected = activeMembersList.reduce((s, m) => s + (Number(m.monthly_fee) || 0), 0);
  const yearlyExpected = monthlyExpected * 12;

  const currentMonthIncome = tx
    .filter((r) => r.type === "আয়" && String(r.date || r.created_at || "").slice(0, 7) === nowMonth)
    .reduce((s, r) => s + txVal(r), 0);
  const currentMonthChanda = tx
    .filter((r) => r.type === "আয়" && (r.sub_type === "সদস্য চাঁদা" || (r.category || "").includes("চাঁদা")) && String(r.date || r.created_at || "").slice(0, 7) === nowMonth)
    .reduce((s, r) => s + txVal(r), 0);
  const currentYearIncome = tx
    .filter((r) => r.type === "আয়" && String(r.date || r.created_at || "").slice(0, 4) === nowYear)
    .reduce((s, r) => s + txVal(r), 0);

  const normPhone = (p) => String(p || "").replace(/\D/g, "").slice(-10);
  let currentMonthUnbilledDue = 0;
  for (const m of activeMembersList) {
    const fee = Number(m.monthly_fee) || 0;
    if (fee <= 0) continue;
    const mPhone = normPhone(m.phone);
    const mName = String(m.name || "").trim().toLowerCase();
    const hasMonthInv = invoices.some((inv) => {
      if (inv.invoice_type !== "সদস্য চাঁদার রসিদ") return false;
      const belongs =
        String(inv.reference_id) === String(m.id) ||
        (mPhone && normPhone(inv.phone) === mPhone) ||
        (mName && String(inv.person || "").trim().toLowerCase() === mName);
      if (!belongs) return false;
      return `${inv.category} ${inv.note}`.toLowerCase().includes(nowBnMonthLower);
    });
    if (!hasMonthInv) currentMonthUnbilledDue += fee;
  }
  const totalMemberPreviousDue = members.reduce((s, m) => s + Math.max(0, Number(m.previous_due) || 0), 0);
  const totalPendingDue = totalDue + totalMemberPreviousDue + currentMonthUnbilledDue;

  const sortedInvoices = [...invoices].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const latestInvoice = sortedInvoices[0] || null;

  const activities = [];
  for (const r of tx.slice(-10)) {
    activities.push({
      created_at: r.created_at,
      kind: r.type === "ব্যয়" ? "expense" : "income",
      title: `${r.sub_type || r.type}: ${settings.currency_symbol || "৳"}${txVal(r).toLocaleString("en-BD")} (${r.person || r.category || "-"})`,
      timeText: r.date || r.created_at
    });
  }
  for (const m of members.slice(-5)) {
    activities.push({
      created_at: m.created_at,
      kind: "member",
      title: `নতুন সদস্য: ${m.name}`,
      timeText: m.created_at
    });
  }
  for (const n of notices.slice(-5)) {
    activities.push({
      created_at: n.created_at,
      kind: "notice",
      title: `নোটিশ: ${n.title}`,
      timeText: n.date || n.created_at
    });
  }
  activities.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

  res.json({
    settings,
    stats: {
      members: members.length,
      activeMembers: members.filter((m) => m.status !== "নিষ্ক্রিয়").length,
      balance: totalIncome - totalExpense,
      totalIncome,
      totalExpense,
      totalDonation,
      expenseCount: expenseRows.length,
      totalDue,
      totalMemberPreviousDue,
      monthlyExpected,
      yearlyExpected,
      currentMonthIncome,
      currentMonthChanda,
      currentYearIncome,
      currentMonthUnbilledDue,
      totalPendingDue,
      currentMonthLabel: nowBnMonth,
      currentYearLabel: nowBnYear,
      latestFriday,
      thisWeekFridayTotal,
      thisWeekIncome,
      currentMonthFridayTotal,
      currentMonthFridayCount,
      currentYearFridayTotal,
      invoiceCount: invoices.length,
      upcomingEvents: events.filter((e) => e.status !== "সম্পন্ন").length
    },
    latestInvoice,
    recentActivities: activities.slice(0, 6)
  });
}));

// --- Mosque Profile & Settings & Prayer Times ---
app.get("/api/settings", requireLogin, asyncRoute(async (req, res) => {
  res.json(await getSettings());
}));

app.put("/api/settings", requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
  const allowed = [
    "mosque_name", "mosque_motto", "mosque_address", "mosque_phone", "mosque_email",
    "mosque_est_year", "mosque_reg_no", "mosque_capacity", "invoice_prefix",
    "currency_symbol", "default_print_format", "invoice_footer",
    "prayer_fajr", "prayer_dhuhr", "prayer_asr", "prayer_maghrib", "prayer_isha", "prayer_jummah"
  ];
  const patch = {};
  for (const k of allowed) {
    if (req.body[k] !== undefined) patch[k] = clean(req.body[k], 300);
  }
  const updated = await saveSettings(patch);
  await logAudit(req.user.username, "হালনাগাদ", "মসজিদ প্রোফাইল/সেটিংস", Object.keys(patch).join(", "));
  res.json(updated);
}));

// --- Members ---
app.get("/api/members", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Members");
  res.json([...rows].reverse());
}));

app.post("/api/members", requireLogin, requireRole("Administrator", "Secretary", "Treasurer"), asyncRoute(async (req, res) => {
  const name = clean(req.body.name, 120);
  const phone = clean(req.body.phone, 30);
  if (!name || !phone) return res.status(400).json({ error: "নাম ও মোবাইল নম্বর আবশ্যক।" });

  const existing = await readTab("Members");
  const code = clean(req.body.member_code, 30) || `MEM-${String(existing.length + 1).padStart(4, "0")}`;
  const monthlyFee = req.body.monthly_fee ? parseAmount(req.body.monthly_fee, true) : 0;
  const openingDue = req.body.opening_due ? parseAmount(req.body.opening_due, true) : 0;
  const openingMonths = openingDue > 0 && monthlyFee > 0 ? Math.max(1, Math.round(openingDue / monthlyFee)) : 0;
  const created = await appendRow("Members", {
    member_code: code,
    name,
    phone,
    group: clean(req.body.group, 80) || "সাধারণ সদস্য",
    donation_category: clean(req.body.donation_category, 60) || "টাকা",
    monthly_fee: monthlyFee,
    previous_due: openingDue,
    previous_due_months: openingMonths,
    address: clean(req.body.address, 200),
    status: clean(req.body.status, 30) || "সক্রিয়",
    notes: clean(req.body.notes, 300)
  });

  await logAudit(req.user.username, "সদস্য যোগ", "সদস্য ব্যবস্থাপনা", `${name} (${code})${openingDue > 0 ? ` - পূর্বের বকেয়া: ${openingMonths} মাস (৳${openingDue})` : ""}`);
  res.json(created);
}));

app.post("/api/members/:id/add-due", requireLogin, requireRole("Administrator", "Treasurer", "Secretary"), asyncRoute(async (req, res) => {
  const members = await readTab("Members", true);
  const member = members.find((m) => String(m.id) === String(req.params.id));
  if (!member) return res.status(404).json({ error: "সদস্য খুঁজে পাওয়া যায়নি।" });

  const dueAmount = parseAmount(req.body.amount, false);
  const mCount = Math.max(1, Number(req.body.month_count || 1));
  const currentDue = Math.max(0, Number(member.previous_due) || 0);
  const currentMonths = Math.max(0, Number(member.previous_due_months) || 0);
  const newDue = Math.round((currentDue + dueAmount) * 100) / 100;
  const newMonths = currentMonths + mCount;
  const extraNote = clean(req.body.note, 200);
  const patch = { previous_due: newDue, previous_due_months: newMonths };
  if (extraNote) patch.notes = extraNote;

  const updated = await updateRowById("Members", member.id, patch);
  await logAudit(req.user.username, "বকেয়া এন্ট্রি", "সদস্য বকেয়া", `[${member.member_code}] ${member.name}: +${mCount} মাস (+৳${dueAmount}), মোট বকেয়া: ${newMonths} মাস (৳${newDue})`);
  res.json(updated);
}));

app.post("/api/members/:id/pay-previous-due", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const members = await readTab("Members", true);
  const member = members.find((m) => String(m.id) === String(req.params.id));
  if (!member) return res.status(404).json({ error: "সদস্য খুঁজে পাওয়া যায়নি।" });

  const currentDue = Math.max(0, Number(member.previous_due) || 0);
  if (currentDue <= 0) return res.status(400).json({ error: "এই সদস্যের কোনো পূর্বের বকেয়া নেই।" });

  const payAmt = Math.min(currentDue, parseAmount(req.body.add_amount || currentDue, false));
  const remainDue = Math.round((currentDue - payAmt) * 100) / 100;
  const fee = Number(member.monthly_fee) || 0;
  const currentMonths = Math.max(0, Number(member.previous_due_months) || 0);
  const remainMonths = remainDue <= 0 ? 0 : (fee > 0 ? Math.max(1, Math.ceil(remainDue / fee)) : currentMonths);

  await updateRowById("Members", member.id, { previous_due: remainDue, previous_due_months: remainMonths });

  const result = await recordFinancialEntry({
    date: req.body.date,
    txType: "আয়",
    subType: "সদস্য চাঁদা",
    invoiceType: "সদস্য চাঁদার রসিদ",
    category: "পূর্বের বকেয়া চাঁদা আদায়",
    totalAmount: payAmt,
    paidAmount: payAmt,
    requestedStatus: "Paid",
    paymentMethod: req.body.payment_method || "নগদ",
    person: member.name,
    phone: member.phone,
    referenceId: member.id,
    note: clean(req.body.note, 300) || `পূর্বের বকেয়া হতে আদায় (অবশিষ্ট: ${remainMonths} মাস / ৳${remainDue})`,
    username: req.user.username
  });

  await logAudit(req.user.username, "পূর্বের বকেয়া পরিশোধ", "সদস্য বকেয়া", `[${member.member_code}] ${member.name}: ৳${payAmt} (বাকি: ${remainMonths} মাস / ৳${remainDue})`);
  res.json({ member: { ...member, previous_due: remainDue, previous_due_months: remainMonths }, invoice: result.invoice });
}));

app.put("/api/members/:id", requireLogin, requireRole("Administrator", "Secretary", "Treasurer"), asyncRoute(async (req, res) => {
  const patch = {};
  for (const k of ["name", "phone", "group", "donation_category", "address", "status", "notes"]) {
    if (req.body[k] !== undefined) patch[k] = clean(req.body[k], 200);
  }
  if (req.body.monthly_fee !== undefined) patch.monthly_fee = parseAmount(req.body.monthly_fee, true);
  if (req.body.previous_due !== undefined) patch.previous_due = parseAmount(req.body.previous_due, true);
  if (req.body.previous_due_months !== undefined) patch.previous_due_months = parseAmount(req.body.previous_due_months, true);
  const updated = await updateRowById("Members", req.params.id, patch);
  await logAudit(req.user.username, "সদস্য হালনাগাদ", "সদস্য ব্যবস্থাপনা", updated.name);
  res.json(updated);
}));

app.delete("/api/members/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  await deleteRowById("Members", req.params.id);
  await logAudit(req.user.username, "সদস্য মুছে ফেলা", "সদস্য ব্যবস্থাপনা", req.params.id);
  res.json({ ok: true });
}));

app.post("/api/members/:id/pay-fee", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const members = await readTab("Members");
  const member = members.find((m) => String(m.id) === String(req.params.id));
  if (!member) return res.status(404).json({ error: "সদস্য খুঁজে পাওয়া যায়নি।" });

  const month = clean(req.body.month, 60) || "মাসিক চাঁদা";
  const result = await recordFinancialEntry({
    date: req.body.date,
    txType: "আয়",
    subType: "সদস্য চাঁদা",
    invoiceType: "সদস্য চাঁদার রসিদ",
    category: `সদস্য চাঁদা (${month})`,
    totalAmount: req.body.total_amount || member.monthly_fee,
    paidAmount: req.body.paid_amount,
    requestedStatus: req.body.status,
    paymentMethod: req.body.payment_method,
    person: member.name,
    phone: member.phone,
    referenceId: member.id,
    note: req.body.note || `${member.member_code || ""} - ${month}`,
    username: req.user.username
  });
  await logAudit(req.user.username, "চাঁদা গ্রহণ", "সদস্য চাঁদার রসিদ", `${member.name} - ${result.invoice.invoice_no}`);
  res.json(result);
}));

// --- Staff (Imam, Muezzin, Khadem) ---
app.get("/api/staff", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Staff");
  res.json([...rows].reverse());
}));

app.post("/api/staff", requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
  const name = clean(req.body.name, 120);
  const designation = clean(req.body.designation, 80);
  if (!name || !designation) return res.status(400).json({ error: "নাম ও পদবি আবশ্যক।" });

  const created = await appendRow("Staff", {
    name,
    designation,
    phone: clean(req.body.phone, 30),
    salary: parseAmount(req.body.salary || 0, true),
    join_date: clean(req.body.join_date, 20) || todayStr(),
    status: clean(req.body.status, 30) || "কর্মরত",
    address: clean(req.body.address, 200)
  });
  await logAudit(req.user.username, "স্টাফ যোগ", "ইমাম ও মুয়াজ্জিন", `${name} (${designation})`);
  res.json(created);
}));

app.put("/api/staff/:id", requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
  const patch = {};
  for (const k of ["name", "designation", "phone", "join_date", "status", "address"]) {
    if (req.body[k] !== undefined) patch[k] = clean(req.body[k], 200);
  }
  if (req.body.salary !== undefined) patch.salary = parseAmount(req.body.salary, true);
  const updated = await updateRowById("Staff", req.params.id, patch);
  await logAudit(req.user.username, "স্টাফ হালনাগাদ", "ইমাম ও মুয়াজ্জিন", updated.name);
  res.json(updated);
}));

app.delete("/api/staff/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  await deleteRowById("Staff", req.params.id);
  await logAudit(req.user.username, "স্টাফ মুছে ফেলা", "ইমাম ও মুয়াজ্জিন", req.params.id);
  res.json({ ok: true });
}));

app.post("/api/staff/:id/pay-salary", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const staffList = await readTab("Staff");
  const staff = staffList.find((s) => String(s.id) === String(req.params.id));
  if (!staff) return res.status(404).json({ error: "কর্মচারী খুঁজে পাওয়া যায়নি।" });

  const month = clean(req.body.month, 60) || "মাসিক বেতন";
  const result = await recordFinancialEntry({
    date: req.body.date,
    txType: "ব্যয়",
    subType: "বেতন",
    invoiceType: "বেতন রসিদ",
    category: `বেতন ও ভাতা (${month})`,
    totalAmount: req.body.total_amount || staff.salary,
    paidAmount: req.body.paid_amount,
    requestedStatus: req.body.status,
    paymentMethod: req.body.payment_method,
    person: `${staff.name} (${staff.designation})`,
    phone: staff.phone,
    referenceId: staff.id,
    note: req.body.note || `${staff.designation} - ${month}`,
    username: req.user.username
  });
  await logAudit(req.user.username, "বেতন প্রদান", "ইমাম ও কর্মচারী বেতন", `${staff.name} - ${result.invoice.invoice_no}`);
  res.json(result);
}));

// --- Transactions & Donations ---
app.get("/api/transactions", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Transactions");
  res.json([...rows].reverse());
}));

app.post("/api/transactions", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const txType = ["আয়", "ব্যয়"].includes(req.body.type) ? req.body.type : null;
  if (!txType) return res.status(400).json({ error: "লেনদেনের ধরন (আয়/ব্যয়) নির্বাচন করুন।" });

  const subType = clean(req.body.sub_type, 60) || (txType === "আয়" ? "সাধারণ আয়" : "সাধারণ ব্যয়");
  let invoiceType = clean(req.body.invoice_type, 60);
  if (!invoiceType) {
    if (subType === "অনুদান") invoiceType = "অনুদানের ইনভয়েস";
    else if (subType === "সদস্য চাঁদা") invoiceType = "সদস্য চাঁদার রসিদ";
    else if (subType === "বেতন") invoiceType = "বেতন রসিদ";
    else invoiceType = txType === "আয়" ? "আয় ইনভয়েস" : "ব্যয় ইনভয়েস";
  }

  const result = await recordFinancialEntry({
    date: req.body.date,
    txType,
    subType,
    invoiceType,
    category: req.body.category || subType,
    totalAmount: req.body.amount,
    paidAmount: req.body.paid_amount,
    requestedStatus: req.body.status,
    paymentMethod: req.body.payment_method,
    person: req.body.person,
    phone: req.body.phone,
    referenceId: req.body.reference_id,
    note: req.body.note,
    username: req.user.username
  });

  await logAudit(req.user.username, `${subType} এন্ট্রি`, "আয়-ব্যয় ও ইনভয়েস", `${result.invoice.invoice_no} (${result.breakdown.total})`);
  res.json(result);
}));

// --- Invoices ---
app.get("/api/invoices", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Invoices");
  const q = clean(req.query.q, 120).toLowerCase();
  const status = clean(req.query.status, 30);
  const type = clean(req.query.type, 60);

  const filtered = rows.filter((r) => {
    if (status && r.status !== status) return false;
    if (type && r.invoice_type !== type) return false;
    if (q) {
      const hay = `${r.invoice_no} ${r.person} ${r.phone} ${r.category} ${r.invoice_type} ${r.note}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  res.json(filtered);
}));

app.post("/api/invoices/:id/pay", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const invoices = await readTab("Invoices", true);
  const inv = invoices.find((i) => String(i.id) === String(req.params.id));
  if (!inv) return res.status(404).json({ error: "ইনভয়েস পাওয়া যায়নি।" });

  const total = Number(inv.total_amount) || 0;
  const currentPaid = Number(inv.paid_amount) || 0;
  const currentDue = Math.max(0, total - currentPaid);
  if (currentDue <= 0) return res.status(400).json({ error: "এই ইনভয়েসটি ইতিমধ্যেই সম্পূর্ণ পরিশোধিত।" });

  const addAmount = Math.min(currentDue, parseAmount(req.body.add_amount || currentDue, false));
  const newPaid = Math.round((currentPaid + addAmount) * 100) / 100;
  const newDue = Math.round((total - newPaid) * 100) / 100;
  const newStatus = newDue <= 0 ? "Paid" : "Partial";

  const updated = await updateRowById("Invoices", inv.id, {
    paid_amount: newPaid,
    due_amount: newDue,
    status: newStatus
  });

  await appendRow("Transactions", {
    date: clean(req.body.date, 20) || todayStr(),
    type: inv.tx_type || "আয়",
    sub_type: "বকেয়া পরিশোধ",
    category: inv.category || inv.invoice_type,
    amount: addAmount,
    paid_amount: addAmount,
    due_amount: newDue,
    payment_status: newStatus,
    payment_method: clean(req.body.payment_method, 40) || inv.payment_method || "নগদ",
    person: inv.person,
    phone: inv.phone,
    reference_id: inv.id,
    note: clean(req.body.note, 300) || `বকেয়া পরিশোধ (${inv.invoice_no})`,
    invoice_no: inv.invoice_no,
    created_by: req.user.username
  });

  await logAudit(req.user.username, "বকেয়া পরিশোধ", "ইনভয়েস ব্যবস্থাপনা", `${inv.invoice_no}: +${addAmount} (${newStatus})`);
  res.json(updated);
}));

app.delete("/api/invoices/:id", requireLogin, requireRole("Administrator", "Treasurer"), asyncRoute(async (req, res) => {
  const invoices = await readTab("Invoices", true);
  const inv = invoices.find((i) => String(i.id) === String(req.params.id));
  if (!inv) return res.status(404).json({ error: "ইনভয়েস/হিস্টোরি পাওয়া যায়নি।" });

  await deleteRowById("Invoices", inv.id);

  if (inv.invoice_no) {
    const txRows = await readTab("Transactions", true);
    const linked = txRows.filter((t) => t.invoice_no === inv.invoice_no);
    for (const t of linked) {
      await deleteRowById("Transactions", t.id);
    }
  }

  await logAudit(req.user.username, "হিস্টোরি মুছে ফেলা", "জমা দানের হিস্টোরি", `${inv.invoice_no} (${inv.person}: ${inv.paid_amount})`);
  res.json({ ok: true });
}));

// --- Generic CRUD helper for Events, Notices, Meetings, Committee ---
function registerSimpleCrud(routePath, tabName, moduleLabel, requiredFields, allowedFields) {
  app.get(routePath, requireLogin, asyncRoute(async (req, res) => {
    const rows = await readTab(tabName);
    res.json([...rows].reverse());
  }));

  app.post(routePath, requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
    for (const f of requiredFields) {
      if (!clean(req.body[f], 200)) {
        return res.status(400).json({ error: `${f} তথ্যটি আবশ্যক।` });
      }
    }
    const payload = {};
    for (const f of allowedFields) {
      payload[f] = clean(req.body[f], 1000);
    }
    if (!payload.status) payload.status = "সক্রিয়";
    if (!payload.date && allowedFields.includes("date")) payload.date = todayStr();
    if (allowedFields.includes("published_by") && !payload.published_by) payload.published_by = req.user.fullName || req.user.username;

    const created = await appendRow(tabName, payload);
    await logAudit(req.user.username, "নতুন এন্ট্রি", moduleLabel, payload.title || payload.name || created.id);
    res.json(created);
  }));

  app.put(`${routePath}/:id`, requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
    const patch = {};
    for (const f of allowedFields) {
      if (req.body[f] !== undefined) patch[f] = clean(req.body[f], 1000);
    }
    const updated = await updateRowById(tabName, req.params.id, patch);
    await logAudit(req.user.username, "হালনাগাদ", moduleLabel, updated.title || updated.name || req.params.id);
    res.json(updated);
  }));

  app.delete(`${routePath}/:id`, requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
    await deleteRowById(tabName, req.params.id);
    await logAudit(req.user.username, "মুছে ফেলা", moduleLabel, req.params.id);
    res.json({ ok: true });
  }));
}

registerSimpleCrud("/api/events", "Events", "ইসলামিক ক্যালেন্ডার ও ইভেন্ট", ["title"], [
  "title", "event_type", "date", "time", "hijri_date", "venue", "organizer", "description", "status"
]);
registerSimpleCrud("/api/notices", "Notices", "নোটিশ ও ঘোষণা", ["title", "content"], [
  "title", "category", "priority", "date", "content", "published_by", "status"
]);
registerSimpleCrud("/api/meetings", "Meetings", "সভা ও মিটিং ব্যবস্থাপনা", ["title"], [
  "title", "date", "time", "location", "attendees", "agenda", "decisions", "status"
]);
registerSimpleCrud("/api/committee", "Committee", "কমিটি ও দায়িত্ব বণ্টন", ["name", "designation"], [
  "name", "designation", "responsibility", "phone", "term_start", "term_end", "status"
]);

// --- Assets & Maintenance ---
app.get("/api/assets", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Assets");
  res.json([...rows].reverse());
}));

app.post("/api/assets", requireLogin, requireRole("Administrator", "Secretary", "Treasurer"), asyncRoute(async (req, res) => {
  const name = clean(req.body.name, 120);
  if (!name) return res.status(400).json({ error: "সম্পদের নাম আবশ্যক।" });

  const existing = await readTab("Assets");
  const created = await appendRow("Assets", {
    asset_code: clean(req.body.asset_code, 30) || `AST-${String(existing.length + 1).padStart(3, "0")}`,
    name,
    category: clean(req.body.category, 80) || "সাধারণ সম্পদ",
    quantity: parseAmount(req.body.quantity || 1, true),
    unit_value: parseAmount(req.body.unit_value || 0, true),
    purchase_date: clean(req.body.purchase_date, 20) || todayStr(),
    condition: clean(req.body.condition, 40) || "ভালো",
    last_maintenance: clean(req.body.last_maintenance, 20),
    notes: clean(req.body.notes, 300)
  });
  await logAudit(req.user.username, "সম্পদ যোগ", "সম্পদ ও রক্ষণাবেক্ষণ", name);
  res.json(created);
}));

app.put("/api/assets/:id", requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
  const patch = {};
  for (const k of ["name", "category", "purchase_date", "condition", "last_maintenance", "notes"]) {
    if (req.body[k] !== undefined) patch[k] = clean(req.body[k], 300);
  }
  if (req.body.quantity !== undefined) patch.quantity = parseAmount(req.body.quantity, true);
  if (req.body.unit_value !== undefined) patch.unit_value = parseAmount(req.body.unit_value, true);
  const updated = await updateRowById("Assets", req.params.id, patch);
  await logAudit(req.user.username, "সম্পদ হালনাগাদ", "সম্পদ ও রক্ষণাবেক্ষণ", updated.name);
  res.json(updated);
}));

app.delete("/api/assets/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  await deleteRowById("Assets", req.params.id);
  await logAudit(req.user.username, "সম্পদ মুছে ফেলা", "সম্পদ ও রক্ষণাবেক্ষণ", req.params.id);
  res.json({ ok: true });
}));

app.post("/api/assets/:id/maintenance", requireLogin, requireRole("Administrator", "Treasurer", "Secretary"), asyncRoute(async (req, res) => {
  const assets = await readTab("Assets");
  const asset = assets.find((a) => String(a.id) === String(req.params.id));
  if (!asset) return res.status(404).json({ error: "সম্পদটি পাওয়া যায়নি।" });

  const date = clean(req.body.date, 20) || todayStr();
  const cost = req.body.cost ? parseAmount(req.body.cost, true) : 0;
  const condition = clean(req.body.condition, 40) || asset.condition || "ভালো";
  const note = clean(req.body.note, 300) || "নিয়মিত রক্ষণাবেক্ষণ";

  await updateRowById("Assets", asset.id, {
    last_maintenance: date,
    condition,
    notes: `${note} (${date})`
  });

  let financial = null;
  if (cost > 0) {
    financial = await recordFinancialEntry({
      date,
      txType: "ব্যয়",
      subType: "সম্পদ রক্ষণাবেক্ষণ",
      invoiceType: "ব্যয় ইনভয়েস",
      category: `রক্ষণাবেক্ষণ: ${asset.name}`,
      totalAmount: cost,
      paidAmount: cost,
      requestedStatus: "Paid",
      paymentMethod: req.body.payment_method || "নগদ",
      person: clean(req.body.vendor, 120) || "সার্ভিস/মেরামত",
      referenceId: asset.id,
      note,
      username: req.user.username
    });
  }

  await logAudit(req.user.username, "রক্ষণাবেক্ষণ", "সম্পদ ও রক্ষণাবেক্ষণ", `${asset.name} - খরচ: ${cost}`);
  res.json({ ok: true, financial });
}));

// --- Reports ---
app.get("/api/reports", requireLogin, asyncRoute(async (req, res) => {
  const [tx, invoices, members, staff, assets] = await Promise.all([
    readTab("Transactions"),
    readTab("Invoices"),
    readTab("Members"),
    readTab("Staff"),
    readTab("Assets")
  ]);

  const txVal = (r) => Number(r.paid_amount || r.amount) || 0;
  const incomeByCategory = {};
  const expenseByCategory = {};
  const monthly = {};

  for (const r of tx) {
    const val = txVal(r);
    const cat = r.category || r.sub_type || "অন্যান্য";
    const month = String(r.date || r.created_at || "").slice(0, 7) || "অজানা";
    if (!monthly[month]) monthly[month] = { income: 0, expense: 0 };

    if (r.type === "আয়") {
      incomeByCategory[cat] = (incomeByCategory[cat] || 0) + val;
      monthly[month].income += val;
    } else if (r.type === "ব্যয়") {
      expenseByCategory[cat] = (expenseByCategory[cat] || 0) + val;
      monthly[month].expense += val;
    }
  }

  const totalIncome = Object.values(incomeByCategory).reduce((a, b) => a + b, 0);
  const totalExpense = Object.values(expenseByCategory).reduce((a, b) => a + b, 0);
  const totalDue = invoices.reduce((s, i) => s + (Number(i.due_amount) || 0), 0);
  const totalAssetValue = assets.reduce((s, a) => s + (Number(a.quantity) || 0) * (Number(a.unit_value) || 0), 0);

  res.json({
    summary: {
      totalIncome,
      totalExpense,
      balance: totalIncome - totalExpense,
      totalDue,
      invoiceCount: invoices.length,
      paidInvoices: invoices.filter((i) => i.status === "Paid").length,
      unpaidInvoices: invoices.filter((i) => i.status === "Unpaid").length,
      partialInvoices: invoices.filter((i) => i.status === "Partial").length,
      totalMembers: members.length,
      activeMembers: members.filter((m) => m.status !== "নিষ্ক্রিয়").length,
      totalStaff: staff.length,
      totalMonthlySalary: staff.filter((s) => s.status !== "অব্যাহতি").reduce((sum, s) => sum + (Number(s.salary) || 0), 0),
      totalAssetValue
    },
    incomeByCategory,
    expenseByCategory,
    monthly
  });
}));

// --- SMS & Notifications ---
app.get("/api/sms/logs", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("SMS_Log");
  res.json([...rows].reverse());
}));

app.post("/api/sms/bulk", requireLogin, requireRole("Administrator", "Secretary"), asyncRoute(async (req, res) => {
  const message = clean(req.body.message, 500);
  if (!message) return res.status(400).json({ error: "SMS বার্তা লিখুন।" });

  const target = clean(req.body.group, 80) || "সব সদস্য";
  const customNumbers = clean(req.body.custom_numbers, 1000);
  let numbers = [];

  if (target === "কাস্টম নম্বর" && customNumbers) {
    numbers = customNumbers.split(/[\s,;]+/).map((n) => clean(n, 30)).filter(Boolean);
  } else if (target === "কমিটি") {
    const committee = await readTab("Committee");
    numbers = committee.filter((c) => c.status !== "নিষ্ক্রিয়").map((c) => clean(c.phone, 30)).filter(Boolean);
  } else if (target === "ইমাম ও স্টাফ") {
    const staff = await readTab("Staff");
    numbers = staff.filter((s) => s.status !== "অব্যাহতি").map((s) => clean(s.phone, 30)).filter(Boolean);
  } else {
    const all = await readTab("Members");
    numbers = all
      .filter((r) => r.status !== "নিষ্ক্রিয়" && (target === "সব সদস্য" || r.group === target))
      .map((r) => clean(r.phone, 30))
      .filter(Boolean);
  }

  numbers = [...new Set(numbers)];
  if (!numbers.length) return res.status(400).json({ error: "পাঠানোর মতো কোনো মোবাইল নম্বর পাওয়া যায়নি।" });

  let sent = 0;
  let failed = 0;
  const details = [];
  for (const number of numbers) {
    try {
      const result = await sendSms(number, message);
      sent++;
      details.push({ number, status: "sent", result });
    } catch (e) {
      failed++;
      details.push({ number, status: "failed", error: e.message });
    }
  }

  await appendRow("SMS_Log", {
    group: target,
    recipient_count: numbers.length,
    message,
    status: `sent:${sent},failed:${failed}`,
    provider_response: JSON.stringify(details).slice(0, 45000)
  });

  await logAudit(req.user.username, "Bulk SMS", "SMS ও নোটিফিকেশন", `${target}: মোট ${numbers.length}, সফল ${sent}`);
  res.json({ total: numbers.length, sent, failed, details });
}));

app.post("/api/sms/bulk-personalized", requireLogin, requireRole("Administrator", "Secretary", "Treasurer"), asyncRoute(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  const cleanItems = items
    .map((it) => ({
      name: clean(it.name, 120),
      phone: clean(it.phone, 30),
      message: clean(it.message, 500)
    }))
    .filter((it) => it.phone && it.message);

  if (!cleanItems.length) {
    return res.status(400).json({ error: "পাঠানোর মতো সঠিক মোবাইল নম্বর ও বার্তা পাওয়া যায়নি।" });
  }

  let sent = 0;
  let failed = 0;
  const details = [];
  for (const item of cleanItems) {
    try {
      const result = await sendSms(item.phone, item.message);
      sent++;
      details.push({ name: item.name, number: item.phone, status: "sent", result });
    } catch (e) {
      failed++;
      details.push({ name: item.name, number: item.phone, status: "failed", error: e.message });
    }
  }

  await appendRow("SMS_Log", {
    group: clean(req.body.label, 80) || "পাওনা অনুযায়ী ব্যক্তিগত SMS",
    recipient_count: cleanItems.length,
    message: cleanItems.length === 1 ? cleanItems[0].message : `[পাওনা অনুযায়ী ${cleanItems.length} জনকে ব্যক্তিগত বার্তা]`,
    status: `sent:${sent},failed:${failed}`,
    provider_response: JSON.stringify(details).slice(0, 45000)
  });

  await logAudit(req.user.username, "ব্যক্তিগত/পাওনা SMS", "SMS ও নোটিফিকেশন", `মোট ${cleanItems.length}, সফল ${sent}, ব্যর্থ ${failed}`);
  res.json({ total: cleanItems.length, sent, failed, details });
}));

// --- Users & Security ---
app.get("/api/users", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  const rows = await readTab("Users");
  res.json(rows.map(({ password_hash, ...safe }) => safe).reverse());
}));

app.post("/api/users", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  const username = clean(req.body.username, 60);
  const fullName = clean(req.body.full_name, 120);
  const password = String(req.body.password || "");
  if (!username || password.length < 4) {
    return res.status(400).json({ error: "ইউজারনেম এবং কমপক্ষে ৪ অক্ষরের পাসওয়ার্ড দিন।" });
  }
  const existing = await readTab("Users");
  if (username === process.env.ADMIN_USERNAME || existing.some((u) => u.username === username)) {
    return res.status(400).json({ error: "এই ইউজারনেম ইতিমধ্যেই ব্যবহৃত হচ্ছে।" });
  }

  const created = await appendRow("Users", {
    username,
    full_name: fullName || username,
    role: clean(req.body.role, 40) || "Treasurer",
    phone: clean(req.body.phone, 30),
    password_hash: hashPassword(password),
    status: "সক্রিয়",
    last_login: ""
  });
  await logAudit(req.user.username, "ব্যবহারকারী তৈরি", "ব্যবহারকারী ও নিরাপত্তা", `${username} (${created.role})`);
  const { password_hash, ...safe } = created;
  res.json(safe);
}));

app.put("/api/users/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  const patch = {};
  for (const k of ["full_name", "role", "phone", "status"]) {
    if (req.body[k] !== undefined) patch[k] = clean(req.body[k], 120);
  }
  if (req.body.password && String(req.body.password).length >= 4) {
    patch.password_hash = hashPassword(req.body.password);
  }
  const updated = await updateRowById("Users", req.params.id, patch);
  await logAudit(req.user.username, "ব্যবহারকারী হালনাগাদ", "ব্যবহারকারী ও নিরাপত্তা", updated.username);
  const { password_hash, ...safe } = updated;
  res.json(safe);
}));

app.delete("/api/users/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  await deleteRowById("Users", req.params.id);
  await logAudit(req.user.username, "ব্যবহারকারী মুছে ফেলা", "ব্যবহারকারী ও নিরাপত্তা", req.params.id);
  res.json({ ok: true });
}));

// --- Audit Log ---
app.get("/api/audit-logs", requireLogin, asyncRoute(async (req, res) => {
  const rows = await readTab("Audit_Log");
  res.json([...rows].reverse().slice(0, 200));
}));

app.delete("/api/audit-logs/:id", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  await deleteRowById("Audit_Log", req.params.id);
  res.json({ ok: true });
}));

// --- Backup JSON ---
app.get("/api/backup", requireLogin, requireRole("Administrator"), asyncRoute(async (req, res) => {
  const tabs = [
    "Mosque_Profile", "Members", "Staff", "Transactions", "Invoices",
    "Events", "Notices", "Meetings", "Assets", "Committee", "SMS_Log", "Audit_Log"
  ];
  const data = {};
  for (const t of tabs) {
    data[t] = await readTab(t);
  }
  await logAudit(req.user.username, "ব্যাকআপ ডাউনলোড", "সেটিংস", "সম্পূর্ণ সিস্টেম JSON ব্যাকআপ");
  res.setHeader("Content-Disposition", `attachment; filename="mosque-backup-${todayStr()}.json"`);
  res.json({ exported_at: new Date().toISOString(), data });
}));

app.get("/api/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || "সার্ভারে সমস্যা হয়েছে।" });
});

app.listen(PORT, () => console.log(`Mosque Management running: http://localhost:${PORT}`));
