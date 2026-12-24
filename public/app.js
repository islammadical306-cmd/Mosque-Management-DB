let token = localStorage.getItem("mosque_token") || "";
let currentUser = JSON.parse(localStorage.getItem("mosque_user") || "null");
let appSettings = {};
let cacheData = { members: [], staff: [], invoices: [], transactions: [], events: [], notices: [], meetings: [], assets: [], committee: [] };
let activeInvoice = null;
let prayerTimer = null;

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").normalize("NFC").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => `${appSettings.currency_symbol || "৳"}${Number(n || 0).toLocaleString("en-BD", { maximumFractionDigits: 2 })}`;
const bnNum = (n) => Number(n || 0).toLocaleString("bn-BD");

function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.style.background = isError ? "#991b1b" : "#0e3d30";
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 3600);
}

function customConfirm({
  title = "নিশ্চিত করুন",
  message = "আপনি কি এই কাজটি করতে নিশ্চিত?",
  icon = "⚠️",
  confirmText = "হ্যাঁ, নিশ্চিত",
  cancelText = "বাতিল",
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const modal = $("#confirmModal");
    const iconEl = $("#confirmModalIcon");
    const okBtn = $("#confirmOkBtn");
    const cancelBtn = $("#confirmCancelBtn");

    $("#confirmModalTitle").textContent = title;
    $("#confirmModalMessage").textContent = message;
    iconEl.textContent = icon;
    iconEl.className = `confirm-icon ${danger ? "danger" : "info"}`;
    okBtn.textContent = confirmText;
    okBtn.className = danger ? "primary danger-solid" : "primary";
    cancelBtn.textContent = cancelText;

    const cleanup = (res) => {
      modal.classList.add("hidden");
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      modal.onclick = null;
      document.removeEventListener("keydown", onKey);
      resolve(res);
    };
    const onKey = (e) => { if (e.key === "Escape") cleanup(false); };

    okBtn.onclick = () => cleanup(true);
    cancelBtn.onclick = () => cleanup(false);
    modal.onclick = (e) => { if (e.target === modal) cleanup(false); };
    document.addEventListener("keydown", onKey);

    modal.classList.remove("hidden");
    okBtn.focus();
  });
}

async function api(url, options = {}) {
  const res = await fetch("/api" + url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      ...(options.headers || {})
    }
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== "/login") {
    doLogoutUI();
    throw new Error(data.error || "সেশন শেষ হয়েছে, অনুগ্রহ করে আবার লগইন করুন।");
  }
  if (!res.ok) throw new Error(data.error || "অনুরোধ সম্পন্ন হয়নি।");
  return data;
}

function formatDateBn(dateInput) {
  if (!dateInput) return "-";
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return esc(dateInput);
  return d.toLocaleDateString("bn-BD", { day: "numeric", month: "long", year: "numeric" });
}

function getHijriDateStr(d = new Date()) {
  try {
    return new Intl.DateTimeFormat("bn-BD-u-ca-islamic-umalqura", {
      day: "numeric", month: "long", year: "numeric"
    }).format(d);
  } catch {
    return "";
  }
}

function formatTime12(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return hhmm || "--";
  const [hStr, mStr] = hhmm.split(":");
  let h = Number(hStr);
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${mStr} ${ampm}`;
}

function updateHeaderInfo() {
  const now = new Date();
  const mosqueName = appSettings.mosque_name || "ইসলামিয়া জামে মসজিদ";
  $("#hdrMosqueName").textContent = mosqueName;
  $("#hdrMosqueMotto").textContent = appSettings.mosque_motto || "সত্যের পথে, শান্তির বার্তা";
  document.title = `${mosqueName} — মসজিদ ব্যবস্থাপনা`;
  $("#hdrGregorianDate").textContent = now.toLocaleDateString("bn-BD", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const hijri = getHijriDateStr(now);
  $("#hdrHijriDate").textContent = hijri ? `হিজরি: ${hijri}` : "";
  if ($("#dashPrayerDate")) $("#dashPrayerDate").textContent = formatDateBn(now);
  if ($("#eventHijriToday")) $("#eventHijriToday").textContent = hijri ? `আজকের হিজরি: ${hijri}` : "";

  if (currentUser) {
    const name = currentUser.fullName || currentUser.username || "Admin";
    $("#hdrUserName").textContent = name;
    $("#hdrUserRole").textContent = currentUser.role || "Administrator";
    $("#hdrAvatar").textContent = name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  }
}

function renderPrayerWidget() {
  const container = $("#dashPrayerList");
  if (!container) return;
  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();

  const prayers = [
    {
      key: "prayer_fajr", name: "ফজর", def: "05:12",
      icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M4 17h16" stroke="#f59e0b" stroke-width="2" stroke-linecap="round"/><path d="M7 17a5 5 0 0 1 10 0" fill="#fbbf24" stroke="#f59e0b" stroke-width="1.6"/><path d="M12 6v3M6.5 9.5l2 1.8M17.5 9.5l-2 1.8" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/></svg>`
    },
    {
      key: "prayer_dhuhr", name: "যোহর", def: "12:30",
      icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><circle cx="12" cy="12" r="4.5" fill="#fbbf24" stroke="#f59e0b" stroke-width="1.6"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"/></svg>`
    },
    {
      key: "prayer_asr", name: "আসর", def: "15:55",
      icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><circle cx="15" cy="9" r="3.5" fill="#fbbf24"/><path d="M7 17h9a3.5 3.5 0 0 0 .4-7 4.5 4.5 0 0 0-8.6-1A3.5 3.5 0 0 0 7 17Z" fill="#cbd5e1" stroke="#94a3b8" stroke-width="1.4"/></svg>`
    },
    {
      key: "prayer_maghrib", name: "মাগরিব", def: "17:17",
      icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M3 16h18" stroke="#ea580c" stroke-width="2" stroke-linecap="round"/><path d="M7 16a5 5 0 0 1 10 0" fill="#fb923c" stroke="#ea580c" stroke-width="1.6"/><path d="M5 19h14" stroke="#fdba74" stroke-width="1.6" stroke-linecap="round"/></svg>`
    },
    {
      key: "prayer_isha", name: "এশা", def: "18:36",
      icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="M19 14.5A7 7 0 0 1 9.5 5a7 7 0 1 0 9.5 9.5Z" fill="#1d4ed8" stroke="#1e40af" stroke-width="1.5"/></svg>`
    }
  ];

  let nextAssigned = false;
  container.innerHTML = prayers.map((p) => {
    const raw = appSettings[p.key] || p.def;
    const [hh, mm] = raw.split(":").map(Number);
    const pMins = (hh || 0) * 60 + (mm || 0);
    const diff = pMins - nowMins;
    let statusHtml = "";
    if (diff < 0) {
      statusHtml = `<span class="prayer-status prayer-done">নামাজ আদায় হয়েছে</span>`;
    } else {
      const hLeft = Math.floor(diff / 60);
      const mLeft = diff % 60;
      const text = `বাকি: ${hLeft > 0 ? `${bnNum(hLeft)} ঘণ্টা ` : ""}${bnNum(mLeft)} মিনিট`;
      const cls = !nextAssigned ? "prayer-next" : "prayer-wait";
      nextAssigned = true;
      statusHtml = `<span class="prayer-status ${cls}">${text}</span>`;
    }
    return `
      <div class="prayer-row">
        <div class="prayer-name">${p.icon}<span>${p.name}</span></div>
        <div class="prayer-time">${formatTime12(raw)}</div>
        ${statusHtml}
      </div>
    `;
  }).join("");
}

function fillForm(formEl, data) {
  if (!formEl || !data) return;
  for (const el of formEl.elements) {
    if (!el.name || data[el.name] === undefined) continue;
    el.value = data[el.name];
  }
}

function showPage(page) {
  document.querySelectorAll(".page").forEach((p) => p.classList.add("hidden"));
  const target = $("#page-" + page);
  if (target) target.classList.remove("hidden");
  document.querySelectorAll(".nav-item[data-page]").forEach((b) => b.classList.toggle("active", b.dataset.page === page));
  $("#sidebar").classList.remove("open");
  $("#sidebarBackdrop").classList.add("hidden");

  const loaders = {
    dashboard: loadDashboard,
    profile: loadSettingsViews,
    prayers: loadSettingsViews,
    settings: loadSettingsViews,
    members: loadMembers,
    staff: loadStaff,
    donations: loadDonations,
    transactions: loadTransactions,
    ledger: loadLedger,
    invoices: loadInvoices,
    events: loadEvents,
    notices: loadNotices,
    meetings: loadMeetings,
    assets: loadAssets,
    reports: loadReports,
    committee: loadCommittee,
    sms: loadSmsLogs,
    users: loadUsers,
    audit: loadAuditLogs
  };
  if (loaders[page]) loaders[page]();
}

function doLogoutUI() {
  localStorage.removeItem("mosque_token");
  localStorage.removeItem("mosque_user");
  token = "";
  currentUser = null;
  clearInterval(prayerTimer);
  $("#appView").classList.add("hidden");
  $("#loginView").classList.remove("hidden");
}

function showApp() {
  $("#loginView").classList.add("hidden");
  $("#appView").classList.remove("hidden");
  updateHeaderInfo();
  clearInterval(prayerTimer);
  prayerTimer = setInterval(renderPrayerWidget, 30_000);
  showPage("dashboard");
}

// --- 1. Dashboard ---
async function loadDashboard() {
  try {
    const data = await api("/dashboard");
    appSettings = data.settings || appSettings;
    updateHeaderInfo();
    renderPrayerWidget();

    const s = data.stats;
    $("#kpiMembers").textContent = bnNum(s.members);
    $("#kpiBalance").textContent = money(s.balance);
    $("#kpiDonation").textContent = money(s.totalDonation);
    $("#kpiExpenses").textContent = bnNum(s.expenseCount);

    const mExp = Number(s.monthlyExpected) || 0;
    const mPaid = Number(s.currentMonthIncome) || 0;
    const mChanda = Number(s.currentMonthChanda) || 0;
    const pct = mExp > 0 ? Math.min(100, Math.round((mChanda / mExp) * 100)) : (mPaid > 0 ? 100 : 0);

    const friAmt = s.thisWeekFridayTotal > 0 ? s.thisWeekFridayTotal : (s.latestFriday?.amount || 0);
    $("#colLatestFriday").textContent = money(friAmt);
    $("#colFridaySub").textContent = s.latestFriday
      ? `সর্বশেষ: ${formatDateBn(s.latestFriday.date)} | সপ্তাহে আয়: ${money(s.thisWeekIncome || 0)}`
      : `চলতি সপ্তাহে মোট আয়: ${money(s.thisWeekIncome || 0)}`;

    $("#colMonthLabel").textContent = s.currentMonthLabel || getDefaultMonthLabel();
    $("#colMonthlyExpected").textContent = money(mExp);
    $("#colActiveMembersNote").textContent = `সক্রিয় সদস্য: ${bnNum(s.activeMembers || 0)} জন | সপ্তাহে আয়: ${money(s.thisWeekIncome || 0)}`;

    $("#colCurrentMonthPaid").textContent = money(mPaid);
    $("#colMonthPct").textContent = `${bnNum(pct)}%`;
    $("#colProgressBar").style.width = `${pct}%`;
    $("#colCurrentMonthChanda").textContent = `চাঁদা: ${money(mChanda)} | শুক্রবার: ${money(s.currentMonthFridayTotal || 0)}`;

    $("#colYearBadge").textContent = s.currentYearLabel || new Date().toLocaleDateString("bn-BD", { year: "numeric" });
    $("#colYearCollected").textContent = money(s.currentYearIncome || 0);
    $("#colYearlyExpectedNote").textContent = `বাৎসরিক নির্ধারিত: ${money(s.yearlyExpected || 0)} | অটো সাল`;

    $("#colTotalDue").textContent = money(s.totalPendingDue ?? s.totalDue ?? 0);
    $("#colDueBreakdown").textContent = `ইনভয়েস বকেয়া: ${money(s.totalDue || 0)} | চলতি মাস: ${money(s.currentMonthUnbilledDue || 0)}`;

    const invBox = $("#dashLatestInvoice");
    if (data.latestInvoice) {
      const inv = data.latestInvoice;
      cacheData.latestInvoice = inv;
      invBox.innerHTML = `
        <div class="inv-kv"><span>ইনভয়েস নং:</span><span class="inv-no-pill">${esc(inv.invoice_no)}</span></div>
        <div class="inv-kv"><span>তারিখ :</span><b>${formatDateBn(inv.date || inv.created_at)}</b></div>
        <div class="inv-kv"><span>ধরন :</span><b>${esc(inv.invoice_type)}</b></div>
        <div class="inv-kv"><span>দাতা :</span><b>${esc(inv.person)}</b></div>
        <div class="inv-kv" style="border-bottom:0"><span>পরিমাণ :</span><b>${money(inv.total_amount)}</b></div>
        <div class="stamp-wrap"><span class="stamp ${esc(inv.status)}">${inv.status === "Paid" ? "✓ " : ""}${esc(inv.status)}</span></div>
        <button class="latest-inv-print-btn" type="button" id="dashPrintLatestBtn">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/></svg>
          প্রিন্ট করুন
        </button>
      `;
      $("#dashPrintLatestBtn").onclick = () => openInvoiceModal(inv);
    } else {
      invBox.innerHTML = `<p class="muted">এখনো কোনো ইনভয়েস তৈরি হয়নি।</p>`;
    }

    const actBox = $("#dashActivities");
    if (data.recentActivities?.length) {
      const actIcons = {
        income: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M9 11h6"/></svg>`,
        expense: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18"/></svg>`,
        member: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.5 3.1-5.5 7-5.5s7 2 7 5.5"/></svg>`,
        notice: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m3 11 13-5v12L3 13v-2Z"/></svg>`
      };
      actBox.innerHTML = data.recentActivities.map((a) => `
        <div class="activity-item">
          <div class="act-left">
            <span class="act-badge ${esc(a.kind)}">${actIcons[a.kind] || actIcons.notice}</span>
            <span>${esc(a.title)}</span>
          </div>
          <small>${formatDateBn(a.timeText)}</small>
        </div>
      `).join("");
    } else {
      actBox.innerHTML = `<p class="muted">কোনো সাম্প্রতিক কার্যক্রম নেই।</p>`;
    }
  } catch (e) {
    toast(e.message, true);
  }
}

// --- 2, 5, 18. Settings / Profile / Prayer Times ---
async function loadSettingsViews() {
  try {
    appSettings = await api("/settings");
    updateHeaderInfo();
    fillForm($("#profileForm"), appSettings);
    fillForm($("#prayerForm"), appSettings);
    fillForm($("#settingsForm"), appSettings);
  } catch (e) {
    toast(e.message, true);
  }
}

async function submitSettingsForm(formEl, successMsg) {
  try {
    const payload = Object.fromEntries(new FormData(formEl));
    appSettings = await api("/settings", { method: "PUT", body: JSON.stringify(payload) });
    updateHeaderInfo();
    renderPrayerWidget();
    toast(successMsg);
  } catch (e) {
    toast(e.message, true);
  }
}

// --- 3. Members, Musalli History, Due List & Popups ---
window.closeModal = (id) => {
  const el = document.getElementById(id);
  if (el) el.classList.add("hidden");
};

function switchMemberTab(tab) {
  document.querySelectorAll("#memberSubNav .subnav-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.memTab === tab);
  });
  document.querySelectorAll("#page-members .mem-tab").forEach((p) => {
    p.classList.toggle("hidden", p.id !== `memTab-${tab}`);
  });
  if (tab === "due") renderDueList();
  if (tab === "category") renderDonationCategoryPanel();
  if (tab === "history") renderMusalliHistory();
}

function getDefaultMonthLabel() {
  const now = new Date();
  return now.toLocaleDateString("bn-BD", { month: "long", year: "numeric" });
}

function getMonthOptionsList() {
  const now = new Date();
  const list = [];
  for (let offset = -3; offset <= 8; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    list.push(d.toLocaleDateString("bn-BD", { month: "long", year: "numeric" }));
  }
  return list;
}

function normalizePhone(p) {
  return String(p || "").replace(/\D/g, "").slice(-10);
}

function formatBdWaPhone(p) {
  const digits = String(p || "").replace(/\D/g, "");
  if (digits.startsWith("880")) return digits;
  if (digits.startsWith("0")) return "88" + digits;
  return digits;
}

function getMemberInvoices(member) {
  const mPhone = normalizePhone(member.phone);
  const mName = String(member.name || "").normalize("NFC").trim().toLowerCase();
  const mCode = String(member.member_code || "").trim().toLowerCase();
  const txMatchedInvoiceNos = new Set(
    cacheData.transactions
      .filter((t) => {
        if (t.type === "ব্যয়") return false;
        if (String(t.reference_id) === String(member.id)) return true;
        if (mPhone && normalizePhone(t.phone) === mPhone) return true;
        const tp = String(t.person || "").normalize("NFC").trim().toLowerCase();
        if (mName && (tp === mName || tp.startsWith(mName + " ("))) return true;
        return false;
      })
      .map((t) => t.invoice_no)
  );
  return cacheData.invoices.filter((inv) => {
    if (inv.tx_type === "ব্যয়") return false;
    if (String(inv.reference_id) === String(member.id)) return true;
    if (txMatchedInvoiceNos.has(inv.invoice_no)) return true;
    if (mPhone && normalizePhone(inv.phone) === mPhone) return true;
    const ip = String(inv.person || "").normalize("NFC").trim().toLowerCase();
    if (mName && (ip === mName || ip.startsWith(mName + " ("))) return true;
    if (mCode && String(inv.note || "").toLowerCase().includes(mCode)) return true;
    return false;
  });
}

function getMemberDueSummary(member) {
  const previousDue = Math.max(0, Number(member.previous_due) || 0);
  const unpaidInvoices = getMemberInvoices(member).filter((i) => Number(i.due_amount) > 0);
  const invoiceDue = unpaidInvoices.reduce((s, i) => s + (Number(i.due_amount) || 0), 0);
  const totalDue = Math.round((previousDue + invoiceDue) * 100) / 100;
  const parts = [];
  if (previousDue > 0) parts.push("পূর্বের বকেয়া");
  unpaidInvoices.forEach((i) => parts.push(i.category.replace(/^বকেয়া চাঁদা\s*\(|\)$/g, "")));
  return { previousDue, invoiceDue, totalDue, unpaidInvoices, dueMonthsText: parts.join(", ") };
}

async function loadMembers() {
  try {
    const [rows, invoices, transactions, auditLogs] = await Promise.all([
      api("/members"),
      api("/invoices"),
      api("/transactions"),
      api("/audit-logs").catch(() => [])
    ]);
    cacheData.members = rows;
    cacheData.invoices = invoices;
    cacheData.transactions = transactions;
    cacheData.auditLogs = auditLogs;

    renderMembersTable();

    const histSel = $("#historyMemberSelect");
    const prevHist = histSel.value;
    histSel.innerHTML = `<option value="">-- সকল সদস্য ও মুসল্লির জমা দান --</option>` +
      rows.map((m) => `<option value="${esc(m.id)}">${esc(m.name)} (${esc(m.phone || m.member_code)})</option>`).join("");
    if (prevHist && rows.some((m) => String(m.id) === String(prevHist))) {
      histSel.value = prevHist;
    }

let dueDateInitialized = false;
function initDueMonthYearSelects() {
  if (dueDateInitialized) return;
  const now = new Date();
  const curMonth = now.toLocaleDateString("bn-BD", { month: "long" });
  const curYear = now.toLocaleDateString("bn-BD", { year: "numeric" });
  const mSel = $("#dueMonthNameSelect");
  const ySel = $("#dueYearSelect");
  if (mSel && [...mSel.options].some((o) => o.value === curMonth)) mSel.value = curMonth;
  if (ySel && [...ySel.options].some((o) => o.value === curYear)) ySel.value = curYear;
  dueDateInitialized = true;
}

    initDueMonthYearSelects();

    renderDueList();
    renderDonationCategoryPanel();
    renderMusalliHistory();
  } catch (e) {
    toast(e.message, true);
  }
}

let activeDonationCategory = "";

function renderDonationCategoryPanel() {
  const grid = $("#categoryCardsGrid");
  const tbody = $("#categoryMemberRows");
  if (!grid || !tbody) return;

  const cats = [
    { key: "টাকা", label: "টাকা", icon: "💵", cls: "kpi-green" },
    { key: "ধান", label: "ধান", icon: "🌾", cls: "kpi-orange" },
    { key: "অন্যান্য", label: "অন্যান্য", icon: "📦", cls: "kpi-blue" }
  ];

  grid.innerHTML = cats.map((c) => {
    const count = cacheData.members.filter((m) => (m.donation_category || "টাকা") === c.key).length;
    const isSelected = activeDonationCategory === c.key;
    return `
      <article class="kpi-card ${c.cls}" style="cursor:pointer;outline:${isSelected ? "2px solid #0b5d40" : "none"}" onclick="selectDonationCategoryCard('${c.key}')">
        <div class="kpi-icon-plain" style="font-size:30px">${c.icon}</div>
        <div class="kpi-body">
          <b>${bnNum(count)} জন</b>
          <span>${c.label} দাতা</span>
          <button class="link-btn" type="button">${isSelected ? "সবগুলো দেখুন" : "তালিকা দেখুন →"}</button>
        </div>
      </article>
    `;
  }).join("");

  const filtered = activeDonationCategory
    ? cacheData.members.filter((m) => (m.donation_category || "টাকা") === activeDonationCategory)
    : cacheData.members;

  tbody.innerHTML = filtered.map((m) => `
    <tr>
      <td>${esc(m.member_code)}</td>
      <td><b>${esc(m.name)}</b></td>
      <td>${esc(m.phone)}</td>
      <td><span class="badge সক্রিয়">${esc(m.donation_category || "টাকা")}</span></td>
      <td>${esc(m.group)}</td>
      <td>${money(m.monthly_fee)}</td>
      <td><span class="badge ${esc(m.status)}">${esc(m.status)}</span></td>
      <td class="btn-row">
        <button class="mini-btn" onclick="openCollectModal('${esc(m.id)}')">💰 আদায়</button>
        <button class="mini-btn" onclick="editMember('${esc(m.id)}')">এডিট</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="8">এই ক্যাটাগরিতে কোনো সদস্য নেই।</td></tr>`;
}

window.selectDonationCategoryCard = (cat) => {
  activeDonationCategory = activeDonationCategory === cat ? "" : cat;
  renderDonationCategoryPanel();
};

function getFilteredMembers() {
  const q = ($("#memberSearch").value || "").toLowerCase();
  const grp = $("#memberGroupFilter").value;
  const cat = $("#memberCategoryFilter").value;
  const st = $("#memberStatusFilter").value;
  return cacheData.members.filter((m) => {
    if (grp && m.group !== grp) return false;
    if (cat && (m.donation_category || "টাকা") !== cat) return false;
    if (st && m.status !== st) return false;
    return `${m.member_code} ${m.name} ${m.phone} ${m.group} ${m.donation_category || "টাকা"} ${m.address}`.toLowerCase().includes(q);
  });
}

function getMemberPaidBadge(member, dueInfo) {
  const fee = Number(member.monthly_fee) || 0;
  if (fee <= 0) return "";
  const invs = getMemberInvoices(member);
  const nowDhaka = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });
  const nowYear = nowDhaka.slice(0, 4);
  const nowMonth = nowDhaka.slice(0, 7);
  const nowBnMonthLower = getDefaultMonthLabel().toLowerCase();

  const yearlyPaid = invs
    .filter((inv) => String(inv.date || inv.created_at || "").slice(0, 4) === nowYear)
    .reduce((s, inv) => s + (Number(inv.paid_amount) || 0), 0);

  const currentMonthPaid = invs
    .filter((inv) => {
      if (inv.invoice_type !== "সদস্য চাঁদার রসিদ") return false;
      const d = String(inv.date || inv.created_at || "");
      return d.slice(0, 7) === nowMonth || `${inv.category} ${inv.note}`.toLowerCase().includes(nowBnMonthLower);
    })
    .reduce((s, inv) => s + (Number(inv.paid_amount) || 0), 0);

  const isYearlyPaid = yearlyPaid >= fee * 12;
  const isMonthlyPaid = dueInfo.totalDue === 0 && currentMonthPaid >= fee;
  if (isYearlyPaid || isMonthlyPaid) {
    return `<span class="paid-mini-tag" title="${isYearlyPaid ? "বাৎসরিক পেইড" : "পেইড"}">পেইড</span>`;
  }
  return "";
}

function renderMembersTable() {
  const rows = getFilteredMembers();
  $("#memberRows").innerHTML = rows.map((m) => {
    const dueInfo = getMemberDueSummary(m);
    const cat = m.donation_category || "টাকা";
    const paidTag = getMemberPaidBadge(m, dueInfo);
    return `
      <tr>
        <td>${esc(m.member_code)}</td>
        <td>
          <div class="member-name-cell">
            <b>${esc(m.name)}</b>
            <button class="msg-inline-btn" type="button" onclick="openMemberSmsModal('${esc(m.id)}')" title="মেসেজ পাঠান">💬 মেসেজ</button>
          </div>
        </td>
        <td>${esc(m.phone)}</td>
        <td>${esc(m.group)}</td>
        <td><span class="badge সক্রিয়">${esc(cat)}</span></td>
        <td>${money(m.monthly_fee)}${paidTag}</td>
        <td><b style="color:${dueInfo.totalDue > 0 ? "#b91c1c" : "#15803d"}">${money(dueInfo.totalDue)}</b></td>
        <td><span class="badge ${esc(m.status)}">${esc(m.status)}</span></td>
        <td class="btn-row">
          <button class="mini-btn" onclick="openCollectModal('${esc(m.id)}')">💰 আদায়</button>
          <button class="mini-btn" onclick="viewMemberHistory('${esc(m.id)}')">হিস্টোরি</button>
          <button class="mini-btn" onclick="editMember('${esc(m.id)}')">এডিট</button>
          <button class="danger-btn" onclick="deleteRecord('/members','${esc(m.id)}',loadMembers)">মুছুন</button>
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="9">কোনো সদস্য পাওয়া যায়নি।</td></tr>`;
}

window.editMember = (id) => {
  const m = cacheData.members.find((x) => String(x.id) === String(id));
  if (!m) return;
  fillForm($("#editMemberForm"), { donation_category: "টাকা", ...m });
  $("#editMemberModal").classList.remove("hidden");
};

window.viewMemberHistory = (id) => {
  $("#historyMemberSelect").value = id;
  $("#historySearchInput").value = "";
  switchMemberTab("history");
  renderMusalliHistory();
};

// --- Collect Payment Popup with Auto Month Calculation ---
let collectContext = { member: null, unpaidInvoices: [], selectedMonths: [] };

window.openCollectModal = (memberId, presetMonth = "") => {
  const member = cacheData.members.find((m) => String(m.id) === String(memberId));
  if (!member) return;
  const dueInfo = getMemberDueSummary(member);
  const defMonth = presetMonth || getDefaultMonthLabel();

  collectContext = {
    member,
    previousDue: dueInfo.previousDue,
    unpaidInvoices: dueInfo.unpaidInvoices,
    selectedMonths: dueInfo.totalDue > 0 && !presetMonth ? [] : [defMonth]
  };

  $("#collectPaymentForm").reset();
  $("#collectPaymentForm [name=member_id]").value = member.id;
  $("#collectMemberHeader").innerHTML = `
    <span>নাম: <b>${esc(member.name)}</b> (${esc(member.phone)})</span>
    <span>মাসিক চাঁদা: <b>${money(member.monthly_fee)}</b></span>
    <span>পূর্বের বকেয়া: <b style="color:#b91c1c">${money(dueInfo.totalDue)}</b></span>
  `;

  const duesWrap = $("#collectExistingDuesWrap");
  const dueCards = [];
  if (dueInfo.previousDue > 0) {
    dueCards.push(`
      <label style="display:flex;align-items:center;justify-content:space-between;margin:0;padding:8px 10px;border:1px solid #fecaca;background:#fff7f7;border-radius:10px;font-weight:600">
        <span style="display:flex;align-items:center;gap:8px">
          <input type="checkbox" id="collectPrevDueChk" class="collect-due-chk" value="__PREV_DUE__" data-due="${dueInfo.previousDue}" checked style="width:auto">
          <span>এন্ট্রিকৃত পূর্বের বকেয়া (${esc(member.notes || "মাসিক বকেয়া")})</span>
        </span>
        <b style="color:#b91c1c">${money(dueInfo.previousDue)}</b>
      </label>
    `);
  }
  for (const inv of dueInfo.unpaidInvoices) {
    dueCards.push(`
      <label style="display:flex;align-items:center;justify-content:space-between;margin:0;padding:8px 10px;border:1px solid #fecaca;background:#fff7f7;border-radius:10px;font-weight:600">
        <span style="display:flex;align-items:center;gap:8px">
          <input type="checkbox" class="collect-due-chk" value="${esc(inv.id)}" data-due="${Number(inv.due_amount) || 0}" checked style="width:auto">
          <span>${esc(inv.invoice_no)} — ${esc(inv.category)}</span>
        </span>
        <b style="color:#b91c1c">${money(inv.due_amount)}</b>
      </label>
    `);
  }
  if (dueCards.length) {
    duesWrap.innerHTML = `
      <span style="font-size:13px;font-weight:700;color:#991b1b;display:block;margin-bottom:6px">পূর্বের বকেয়া (আগে পরিশোধের জন্য টিক দিন):</span>
      <div class="cards-stack" style="gap:6px;margin-bottom:8px">${dueCards.join("")}</div>
    `;
    duesWrap.querySelectorAll(".collect-due-chk").forEach((chk) => {
      chk.addEventListener("change", () => syncCollectTotals(false));
    });
  } else {
    duesWrap.innerHTML = "";
  }

  const chipsWrap = $("#collectMonthChips");
  const months = getMonthOptionsList();
  chipsWrap.innerHTML = months.map((m) => `
    <button type="button" class="month-chip ${collectContext.selectedMonths.includes(m) ? "selected" : ""}" data-m="${esc(m)}">${esc(m)}</button>
  `).join("");
  chipsWrap.querySelectorAll(".month-chip").forEach((btn) => {
    btn.onclick = () => {
      const m = btn.dataset.m;
      if (collectContext.selectedMonths.includes(m)) {
        collectContext.selectedMonths = collectContext.selectedMonths.filter((x) => x !== m);
      } else {
        collectContext.selectedMonths.push(m);
      }
      btn.classList.toggle("selected");
      $("#collectMonthCount").value = collectContext.selectedMonths.length;
      $("#collectMonthLabel").value = collectContext.selectedMonths.join(", ");
      syncCollectTotals(false);
    };
  });

  $("#collectMonthCount").value = collectContext.selectedMonths.length;
  $("#collectMonthLabel").value = collectContext.selectedMonths.join(", ");
  syncCollectTotals(false);
  $("#collectPaymentModal").classList.remove("hidden");
};

function syncCollectTotals(fromPaidInput = false) {
  const member = collectContext.member;
  if (!member) return;
  const fee = Number(member.monthly_fee) || 0;
  const dueSum = [...document.querySelectorAll(".collect-due-chk:checked")]
    .reduce((s, el) => s + (Number(el.dataset.due) || 0), 0);

  let mCount = Math.max(0, Number($("#collectMonthCount").value || 0));

  if (fromPaidInput && fee > 0) {
    const typedPaid = Math.max(0, Number($("#collectPaidAmount").value || 0));
    const remAfterDues = Math.max(0, typedPaid - dueSum);
    if (remAfterDues > 0) {
      mCount = Math.ceil(remAfterDues / fee);
      $("#collectMonthCount").value = mCount;
      const chipBtns = [...document.querySelectorAll("#collectMonthChips .month-chip")];
      const defIdx = Math.max(0, chipBtns.findIndex((b) => b.dataset.m === getDefaultMonthLabel()));
      const autoMonths = [];
      chipBtns.forEach((b) => b.classList.remove("selected"));
      for (let i = 0; i < mCount; i++) {
        const btn = chipBtns[defIdx + i];
        if (btn) {
          btn.classList.add("selected");
          autoMonths.push(btn.dataset.m);
        }
      }
      collectContext.selectedMonths = autoMonths;
      if (autoMonths.length) $("#collectMonthLabel").value = autoMonths.join(", ");
    } else if (dueSum > 0) {
      mCount = 0;
      $("#collectMonthCount").value = 0;
      document.querySelectorAll("#collectMonthChips .month-chip").forEach((b) => b.classList.remove("selected"));
      collectContext.selectedMonths = [];
      $("#collectMonthLabel").value = "";
    }
  }

  const newMonthsTotal = mCount * fee;
  const grandTotal = dueSum + newMonthsTotal;
  $("#collectTotalAmount").value = grandTotal;

  if (!fromPaidInput) {
    $("#collectPaidAmount").value = grandTotal > 0 ? grandTotal : "";
  }

  const paidNow = Math.max(0, Number($("#collectPaidAmount").value || 0));
  const duePaid = Math.min(dueSum, paidNow);
  const forNewMonths = Math.max(0, paidNow - dueSum);
  const remainingDue = Math.max(0, grandTotal - paidNow);

  let coverText = "";
  if (fee > 0 && forNewMonths > 0) {
    const fullM = Math.floor(forNewMonths / fee);
    const partAmt = forNewMonths % fee;
    coverText = ` | নতুন চাঁদা কভার: ${bnNum(fullM)} মাস পূর্ণ${partAmt > 0 ? ` + ${money(partAmt)} আংশিক` : ""}`;
  }

  $("#collectAutoSummary").innerHTML = `
    <b>অটো হিসাব:</b>
    পূর্বের বকেয়া বাবদ: <b>${money(duePaid)}</b>
    ${mCount > 0 ? `| নির্বাচিত ${bnNum(mCount)} মাস: <b>${money(newMonthsTotal)}</b>` : ""}
    ${coverText}
    | <span style="color:${remainingDue > 0 ? "#b91c1c" : "#15803d"}">আদায়ের পর বাকি থাকবে: <b>${money(remainingDue)}</b></span>
  `;
}

// --- Single & Bulk Personalized SMS Modals ---
function refreshSingleSmsLinks() {
  const phone = $("#singleSmsPhone").value.trim();
  const msg = $("#singleSmsMessage").value;
  const encMsg = encodeURIComponent(msg);
  $("#singleSmsPhoneLink").href = `sms:${phone}?body=${encMsg}`;
  $("#singleSmsWaLink").href = `https://wa.me/${formatBdWaPhone(phone)}?text=${encMsg}`;
}

window.openMemberSmsModal = (memberId) => {
  const member = cacheData.members.find((m) => String(m.id) === String(memberId));
  if (!member) return;
  const dueInfo = getMemberDueSummary(member);
  const mosqueName = appSettings.mosque_name || "মসজিদ";

  $("#memberSmsForm [name=name]").value = member.name;
  $("#singleSmsPhone").value = member.phone || "";
  $("#singleSmsDueInfo").innerHTML = `
    <span>সদস্য: <b>${esc(member.name)}</b></span>
    <span>বর্তমান বকেয়া: <b style="color:${dueInfo.totalDue > 0 ? "#b91c1c" : "#15803d"}">${money(dueInfo.totalDue)}</b></span>
  `;

  $("#singleSmsMessage").value = dueInfo.totalDue > 0
    ? `আসসালামু আলাইকুম ${member.name}, ${mosqueName}-এর মাসিক চাঁদা (${dueInfo.dueMonthsText || "বকেয়া"}) বাবদ আপনার মোট ৳${dueInfo.totalDue} বকেয়া রয়েছে। অনুগ্রহ করে পরিশোধ করুন। জাযাকাল্লাহু খাইরান।`
    : `আসসালামু আলাইকুম ${member.name}, ${mosqueName}-এর পক্ষ থেকে আপনাকে আন্তরিক শুভেচ্ছা।`;

  refreshSingleSmsLinks();
  $("#memberSmsModal").classList.remove("hidden");
};

function getAllMembersWithDuesForSms() {
  const dueData = getDueListData();
  const map = new Map();

  for (const item of dueData.items) {
    const key = normalizePhone(item.phone) || item.name;
    if (!key) continue;
    const prev = map.get(key) || { name: item.name, phone: item.phone, due: 0, months: [] };
    prev.due += item.due;
    prev.months.push(item.label.replace(/^সদস্য চাঁদার রসিদ\s*—\s*|^বকেয়া চাঁদা\s*\(|\)$/g, ""));
    map.set(key, prev);
  }
  return [...map.values()].filter((x) => x.due > 0 && x.phone && x.phone !== "-");
}

function renderBulkDueSmsPreview() {
  const list = getAllMembersWithDuesForSms();
  const tpl = $("#bulkDueTemplate").value;
  const mosqueName = appSettings.mosque_name || "মসজিদ";

  const prepared = list.map((item) => {
    const msg = tpl
      .replace(/\{name\}/g, item.name)
      .replace(/\{due\}/g, String(item.due))
      .replace(/\{months\}/g, item.months.join(", "))
      .replace(/\{mosque\}/g, mosqueName);
    return { ...item, message: msg };
  });

  $("#bulkDueSmsCountText").textContent = `মোট পাওনাদার: ${bnNum(prepared.length)} জন`;
  $("#bulkDuePreviewRows").innerHTML = prepared.map((p) => `
    <tr>
      <td><b>${esc(p.name)}</b></td>
      <td>${esc(p.phone)}</td>
      <td style="color:#b91c1c;font-weight:700">${money(p.due)}</td>
      <td style="font-size:12px">${esc(p.message)}</td>
      <td><a class="mini-btn link-as-btn" href="https://wa.me/${formatBdWaPhone(p.phone)}?text=${encodeURIComponent(p.message)}" target="_blank" rel="noopener">WhatsApp</a></td>
    </tr>
  `).join("") || `<tr><td colspan="5">মেসেজ পাঠানোর মতো কোনো বকেয়া সদস্য পাওয়া যায়নি।</td></tr>`;

  return prepared;
}

function openBulkDueSmsModal() {
  renderBulkDueSmsPreview();
  $("#bulkDueSmsModal").classList.remove("hidden");
}

function getMusalliHistoryData() {
  const memberId = $("#historyMemberSelect").value;
  const query = ($("#historySearchInput").value || "").normalize("NFC").trim().toLowerCase();
  const member = memberId ? cacheData.members.find((m) => String(m.id) === String(memberId)) : null;

  if (!member && !query) {
    const allIncomeInvoices = cacheData.invoices
      .filter((inv) => inv.tx_type !== "ব্যয়")
      .sort((a, b) => String(b.created_at || b.date).localeCompare(String(a.created_at || a.date)));
    const total = allIncomeInvoices.reduce((s, r) => s + (Number(r.total_amount) || 0), 0);
    const paid = allIncomeInvoices.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0);
    const prevDueAll = cacheData.members.reduce((s, m) => s + Math.max(0, Number(m.previous_due) || 0), 0);
    const due = allIncomeInvoices.reduce((s, r) => s + (Number(r.due_amount) || 0), 0) + prevDueAll;
    return {
      title: "সকল সদস্য ও মুসল্লির জমা দান",
      isAll: true,
      member: null,
      rows: allIncomeInvoices,
      dueLogs: [],
      previousDue: prevDueAll,
      previousDueMonths: 0,
      total: total + prevDueAll,
      paid,
      due
    };
  }

  const mName = member ? member.name.normalize("NFC").trim().toLowerCase() : "";
  const matched = member
    ? getMemberInvoices(member)
    : cacheData.invoices.filter((inv) => {
        if (inv.tx_type === "ব্যয়") return false;
        const hay = `${inv.person} ${inv.phone} ${inv.invoice_no} ${inv.category} ${inv.note}`.normalize("NFC").toLowerCase();
        return hay.includes(query);
      });

  matched.sort((a, b) => String(b.created_at || b.date).localeCompare(String(a.created_at || a.date)));

  const dueLogs = (cacheData.auditLogs || []).filter((a) => {
    if (a.action !== "বকেয়া এন্ট্রি") return false;
    const det = String(a.details || "").normalize("NFC");
    if (member) {
      return (member.member_code && det.includes(`[${member.member_code}]`)) ||
        (mName && det.toLowerCase().includes(mName));
    }
    return query && det.toLowerCase().includes(query);
  });

  const previousDue = member ? Math.max(0, Number(member.previous_due) || 0) : 0;
  const previousDueMonths = member ? Math.max(0, Number(member.previous_due_months) || 0) : 0;

  const total = matched.reduce((s, r) => s + (Number(r.total_amount) || 0), 0) + previousDue;
  const paid = matched.reduce((s, r) => s + (Number(r.paid_amount) || 0), 0);
  const due = matched.reduce((s, r) => s + (Number(r.due_amount) || 0), 0) + previousDue;
  const title = member ? `${member.name} (${member.phone || member.member_code})` : $("#historySearchInput").value.trim();

  return { title, isAll: false, member, rows: matched, dueLogs, previousDue, previousDueMonths, total, paid, due };
}

function renderMusalliHistory() {
  const data = getMusalliHistoryData();
  const sumEl = $("#historySummary");

  sumEl.classList.remove("hidden");
  sumEl.innerHTML = `
    <span>মুসল্লি/দাতা: <b>${esc(data.title)}</b></span>
    <span>মোট রসিদ: <b>${bnNum(data.rows.length)}টি</b></span>
    <span>মোট জমা: <b style="color:#15803d">${money(data.paid)}</b></span>
    ${!data.isAll && (data.previousDue > 0 || data.previousDueMonths > 0)
      ? `<span>এন্ট্রিকৃত বকেয়া: <b style="color:#b45309">${bnNum(data.previousDueMonths)} মাস (${money(data.previousDue)})</b></span>`
      : ""}
    <span>সর্বমোট বাকি: <b style="color:#b91c1c">${money(data.due)}</b></span>
  `;

  const timeline = [];
  for (const l of data.dueLogs) {
    timeline.push({ sortKey: l.created_at, kind: "due_log", item: l });
  }
  for (const inv of data.rows) {
    timeline.push({ sortKey: inv.created_at || inv.date, kind: "invoice", item: inv });
  }
  timeline.sort((a, b) => String(b.sortKey).localeCompare(String(a.sortKey)));

  if (!timeline.length && !data.isAll && data.previousDue > 0) {
    timeline.push({
      sortKey: new Date().toISOString(),
      kind: "prev_summary",
      item: { months: data.previousDueMonths, amount: data.previousDue }
    });
  }

  $("#historyRows").innerHTML = timeline.map((entry) => {
    if (entry.kind === "due_log") {
      const l = entry.item;
      return `
        <tr style="background:#fffaf0">
          <td>${formatDateBn(l.created_at)}</td>
          <td><span class="badge Partial">বকেয়া এন্ট্রি</span></td>
          <td>মাসিক বকেয়া যোগ</td>
          <td colspan="4"><b>${esc(l.details)}</b></td>
          <td><span class="badge Unpaid">বাকি</span></td>
          <td class="btn-row">
            ${data.member ? `<button class="mini-btn" onclick="payMemberPreviousDue('${esc(data.member.id)}')">পরিশোধ</button>` : ""}
            <button class="danger-btn" onclick="deleteRecord('/audit-logs','${esc(l.id)}',loadMembers)">মুছুন</button>
          </td>
        </tr>
      `;
    }
    if (entry.kind === "prev_summary") {
      const p = entry.item;
      return `
        <tr style="background:#fffaf0">
          <td>-</td>
          <td><span class="badge Partial">পূর্বের বকেয়া</span></td>
          <td>মাসিক বকেয়া</td>
          <td>${bnNum(p.months)} মাসের বকেয়া</td>
          <td>${money(p.amount)}</td>
          <td>${money(0)}</td>
          <td style="color:#b91c1c;font-weight:700">${money(p.amount)}</td>
          <td><span class="badge Unpaid">বাকি</span></td>
          <td>${data.member ? `<button class="mini-btn" onclick="payMemberPreviousDue('${esc(data.member.id)}')">পরিশোধ</button>` : "-"}</td>
        </tr>
      `;
    }
    const inv = entry.item;
    return `
      <tr>
        <td>${formatDateBn(inv.date || inv.created_at)}</td>
        <td><span class="inv-no-pill">${esc(inv.invoice_no)}</span></td>
        <td>${esc(inv.invoice_type)}</td>
        <td><b>${esc(inv.person)}</b> — ${esc(inv.category)}${inv.note ? `<br><small class="muted">${esc(inv.note)}</small>` : ""}</td>
        <td>${money(inv.total_amount)}</td>
        <td style="color:#15803d;font-weight:700">${money(inv.paid_amount)}</td>
        <td style="color:#b91c1c;font-weight:700">${money(inv.due_amount)}</td>
        <td><span class="badge ${esc(inv.status)}">${esc(inv.status)}</span></td>
        <td class="btn-row">
          <button class="mini-btn" onclick="openInvoiceById('${esc(inv.id)}')">রসিদ</button>
          ${Number(inv.due_amount) > 0 ? `<button class="mini-btn" onclick="payDueInvoice('${esc(inv.id)}')">পরিশোধ</button>` : ""}
          <button class="danger-btn" onclick="deleteHistoryInvoice('${esc(inv.id)}')">মুছুন</button>
        </td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="9">এখনো কোনো টাকা জমা দানের হিস্টোরি নেই।</td></tr>`;
}

window.deleteHistoryInvoice = async (id) => {
  const ok = await customConfirm({
    title: "হিস্টোরি মুছে ফেলা নিশ্চিত করুন",
    message: "আপনি কি নিশ্চিতভাবে এই জমা দানের হিস্টোরি ও রসিদটি মুছে ফেলতে চান? সংশ্লিষ্ট লেনদেনও মুছে যাবে।",
    icon: "🗑️",
    confirmText: "হ্যাঁ, মুছে ফেলুন",
    cancelText: "বাতিল",
    danger: true
  });
  if (!ok) return;
  try {
    await api(`/invoices/${id}`, { method: "DELETE" });
    toast("জমা দানের হিস্টোরি মুছে ফেলা হয়েছে।");
    loadMembers();
  } catch (e) {
    toast(e.message, true);
  }
};

function getPriorMonthNames(count, skipCurrent = false) {
  const n = Math.max(0, Math.min(24, Number(count) || 0));
  if (!n) return [];
  const now = new Date();
  const names = [];
  const startOffset = skipCurrent ? 1 : 0;
  for (let i = n - 1 + startOffset; i >= startOffset; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    names.push(d.toLocaleDateString("bn-BD", { month: "long", year: "numeric" }));
  }
  return names;
}

function getDueListData() {
  const mNameSel = $("#dueMonthNameSelect")?.value || new Date().toLocaleDateString("bn-BD", { month: "long" });
  const ySel = $("#dueYearSelect")?.value || new Date().toLocaleDateString("bn-BD", { year: "numeric" });
  const monthLabel = `${mNameSel} ${ySel}`.trim();
  const mode = $("#dueModeSelect").value || "all";
  const catFilter = $("#dueCategoryFilter")?.value || "";
  const byPerson = new Map(); // Consolidate: 1 person = 1 row = 1 serial

  const matchesCategory = (m) => !catFilter || (m.donation_category || "টাকা") === catFilter;

  const ensureEntry = (key, base, matchedMember = null) => {
    if (!byPerson.has(key)) {
      const memberPaid = matchedMember
        ? getMemberInvoices(matchedMember).reduce((s, inv) => s + (Number(inv.paid_amount) || 0), 0)
        : 0;
      byPerson.set(key, {
        ...base,
        parts: [],
        monthNames: [],
        total: memberPaid,
        paid: memberPaid,
        due: 0,
        hasPrevDue: false,
        hasMonthlyDue: false,
        invoiceIds: []
      });
    }
    return byPerson.get(key);
  };

  if (mode === "all" || mode === "previous") {
    for (const m of cacheData.members) {
      if (!matchesCategory(m)) continue;
      const prevDue = Math.max(0, Number(m.previous_due) || 0);
      const fee = Number(m.monthly_fee) || 0;
      const prevMonths = Math.max(0, Number(m.previous_due_months) || 0) || (fee > 0 && prevDue > 0 ? Math.max(1, Math.ceil(prevDue / fee)) : 0);
      if (prevDue > 0) {
        const entry = ensureEntry(`mem_${m.id}`, {
          memberId: m.id,
          name: m.name,
          code: m.member_code,
          phone: m.phone,
          monthlyFee: fee
        }, m);
        entry.hasPrevDue = true;
        entry.total += prevDue;
        entry.due += prevDue;
        const mNames = prevMonths > 0 ? getPriorMonthNames(prevMonths, true) : [];
        entry.monthNames.push(...mNames);
        const monthListStr = mNames.length ? mNames.join(", ") : "পূর্বের মাস";
        entry.parts.push(
          `পূর্বের বকেয়া [${monthListStr}] (${fee > 0 ? `ধার্য: ${money(fee)}/মাস, ` : ""}বাকি: ${money(prevDue)})`
        );
      }
    }
  }

  if (mode === "all" || mode === "monthly") {
    const activeMembers = cacheData.members.filter((m) => m.status !== "নিষ্ক্রিয়" && Number(m.monthly_fee) > 0 && matchesCategory(m));
    const monthLower = monthLabel.toLowerCase();

    for (const m of activeMembers) {
      const memberInvs = getMemberInvoices(m);
      const monthInvoices = memberInvs.filter((inv) => {
        if (inv.invoice_type !== "সদস্য চাঁদার রসিদ") return false;
        return `${inv.category} ${inv.note}`.toLowerCase().includes(monthLower);
      });

      const fee = Number(m.monthly_fee) || 0;
      const paidForMonth = monthInvoices.reduce((s, i) => s + (Number(i.paid_amount) || 0), 0);
      const dueForMonth = Math.max(0, fee - paidForMonth);

      if (dueForMonth > 0 && monthInvoices.length === 0) {
        const entry = ensureEntry(`mem_${m.id}`, {
          memberId: m.id,
          name: m.name,
          code: m.member_code,
          phone: m.phone,
          monthlyFee: fee
        }, m);
        entry.hasMonthlyDue = true;
        entry.monthlyDueAmt = dueForMonth;
        entry.total += dueForMonth;
        entry.due += dueForMonth;
        if (!entry.monthNames.includes(monthLabel)) entry.monthNames.push(monthLabel);
        entry.parts.push(`চলতি মাস [${monthLabel}] (ধার্য: ${money(fee)}, বাকি: ${money(dueForMonth)})`);
      }
    }
  }

  if (mode === "all" || mode === "invoices") {
    const dueInvoices = cacheData.invoices.filter((inv) => Number(inv.due_amount) > 0);
    for (const inv of dueInvoices) {
      const invPhone = normalizePhone(inv.phone);
      const invName = String(inv.person || "").normalize("NFC").trim().toLowerCase();
      const matchedMember = cacheData.members.find((m) =>
        (inv.reference_id && String(m.id) === String(inv.reference_id)) ||
        (invPhone && normalizePhone(m.phone) === invPhone) ||
        (invName && m.name.normalize("NFC").trim().toLowerCase() === invName)
      );
      if (catFilter) {
        if (matchedMember && !matchesCategory(matchedMember)) continue;
        if (!matchedMember && catFilter !== "টাকা") continue;
      }

      const key = matchedMember ? `mem_${matchedMember.id}` : `inv_${inv.id}`;
      const entry = ensureEntry(key, {
        memberId: matchedMember ? matchedMember.id : "",
        name: matchedMember ? matchedMember.name : inv.person,
        code: matchedMember ? matchedMember.member_code : inv.invoice_no,
        phone: (matchedMember ? matchedMember.phone : inv.phone) || "-",
        monthlyFee: matchedMember ? Number(matchedMember.monthly_fee) || 0 : 0
      }, matchedMember);
      const invDue = Number(inv.due_amount) || 0;
      entry.invoiceIds.push(inv.id);
      if (!matchedMember) {
        entry.paid += Number(inv.paid_amount) || 0;
        entry.total += Number(inv.total_amount) || 0;
      } else {
        entry.total += invDue;
      }
      entry.due += invDue;
      entry.parts.push(`${inv.category || inv.invoice_no} (মোট: ${money(inv.total_amount)}, পরিশোধিত: ${money(inv.paid_amount)}, বাকি: ${money(invDue)})`);
    }
  }

  const items = [...byPerson.values()]
    .filter((item) => item.due > 0)
    .map((item) => ({
      ...item,
      label: item.parts.join(" + "),
      monthsSummary: item.monthNames.length ? item.monthNames.join(", ") : ""
    }));

  const totalDue = items.reduce((s, i) => s + i.due, 0);
  const totalPaid = items.reduce((s, i) => s + i.paid, 0);
  return { monthLabel, mode, catFilter, items, totalDue, totalPaid };
}

function renderDueList() {
  const data = getDueListData();
  $("#dueSummary").innerHTML = `
    <span>মাস: <b>${esc(data.monthLabel)}</b></span>
    <span>মোট বকেয়া সদস্য/ব্যক্তি: <b>${bnNum(data.items.length)} জন</b></span>
    <span>মোট পরিশোধিত: <b style="color:#15803d">${money(data.totalPaid)}</b></span>
    <span>সর্বমোট বাকি: <b style="color:#b91c1c">${money(data.totalDue)}</b></span>
  `;

  $("#dueRows").innerHTML = data.items.map((item, idx) => {
    let actionBtns = "";
    if (item.memberId) {
      if (item.hasPrevDue && !item.hasMonthlyDue && item.invoiceIds.length === 0) {
        actionBtns = `<button class="mini-btn" onclick="payMemberPreviousDue('${esc(item.memberId)}')">পরিশোধ</button>`;
      } else {
        actionBtns = `<button class="mini-btn" onclick="openCollectModal('${esc(item.memberId)}', '${item.hasMonthlyDue ? esc(data.monthLabel) : ""}')">💰 আদায় / পরিশোধ</button>`;
      }
      actionBtns += ` <button class="mini-btn" onclick="viewMemberHistory('${esc(item.memberId)}')">হিস্টোরি</button>`;
    } else if (item.invoiceIds.length) {
      actionBtns = `<button class="mini-btn" onclick="payDueInvoice('${esc(item.invoiceIds[0])}')">পরিশোধ</button>
        <button class="mini-btn" onclick="openInvoiceById('${esc(item.invoiceIds[0])}')">রসিদ</button>`;
    }

    return `
      <tr>
        <td>${bnNum(idx + 1)}</td>
        <td><b>${esc(item.name)}</b><br><small class="muted">${esc(item.code || "")}</small></td>
        <td>${esc(item.phone || "-")}</td>
        <td>${esc(item.label)}</td>
        <td>${money(item.total)}</td>
        <td style="color:#15803d;font-weight:700">${money(item.paid)}</td>
        <td style="color:#b91c1c;font-weight:700">${money(item.due)}</td>
        <td class="btn-row">${actionBtns}</td>
      </tr>
    `;
  }).join("") || `<tr><td colspan="8">এই ফিল্টারে কোনো বাকি পাওয়া যায়নি। আলহামদুলিল্লাহ!</td></tr>`;
}

window.collectMemberDue = (memberId, dueAmount, monthLabel) => {
  openCollectModal(memberId, monthLabel);
};

function openReportPrintModal(title, subtitle, bodyHtml) {
  activeInvoice = null;
  const area = $("#printArea");
  area.className = "invoice-sheet format-a4";
  document.body.classList.remove("print-80mm");
  $("#print80Btn").classList.add("hidden");
  $("#modalPayDueBtn").classList.add("hidden");

  area.innerHTML = `
    <div class="inv-header">
      <h2>☪ ${esc(appSettings.mosque_name || "ইসলামিয়া জামে মসজিদ")}</h2>
      <p>${esc(appSettings.mosque_address || "")}</p>
      <p>ফোন: ${esc(appSettings.mosque_phone || "")}</p>
    </div>
    <div class="inv-title-bar">
      <span>${esc(title)}</span>
      <span style="font-size:12px;font-weight:600">তারিখ: ${formatDateBn(new Date())}</span>
    </div>
    ${subtitle ? `<p style="margin:0 0 10px;font-size:13px;color:#334155">${subtitle}</p>` : ""}
    ${bodyHtml}
    <div class="inv-signs">
      <div>প্রস্তুতকারী / আদায়কারী</div>
      <div>কোষাধ্যক্ষ / সভাপতি</div>
    </div>
  `;
  $("#invoiceModal").classList.remove("hidden");
}

function printCategoryList() {
  const rows = activeDonationCategory
    ? cacheData.members.filter((m) => (m.donation_category || "টাকা") === activeDonationCategory)
    : cacheData.members;
  const catTitle = activeDonationCategory || "সকল ক্যাটাগরি (টাকা, ধান ও অন্যান্য)";
  const totalFee = rows.reduce((s, m) => s + (Number(m.monthly_fee) || 0), 0);
  const body = `
    <table class="inv-table">
      <thead>
        <tr><th>#</th><th>কোড</th><th>নাম</th><th>মোবাইল</th><th>দানের ক্যাটাগরি</th><th>গ্রুপ</th><th style="text-align:right">মাসিক পরিমাণ</th><th>অবস্থা</th></tr>
      </thead>
      <tbody>
        ${rows.map((m, i) => `
          <tr>
            <td>${bnNum(i + 1)}</td>
            <td>${esc(m.member_code)}</td>
            <td><b>${esc(m.name)}</b></td>
            <td>${esc(m.phone)}</td>
            <td>${esc(m.donation_category || "টাকা")}</td>
            <td>${esc(m.group)}</td>
            <td style="text-align:right">${money(m.monthly_fee)}</td>
            <td>${esc(m.status)}</td>
          </tr>
        `).join("") || `<tr><td colspan="8">এই ক্যাটাগরিতে কোনো সদস্য নেই।</td></tr>`}
      </tbody>
    </table>
    <div class="inv-totals">
      <div class="row"><span>মোট সদস্য:</span><b>${bnNum(rows.length)} জন</b></div>
      <div class="row"><span>মোট মাসিক নির্ধারিত:</span><b>${money(totalFee)}</b></div>
    </div>
  `;
  openReportPrintModal("দানের ক্যাটাগরি অনুযায়ী তালিকা", `ক্যাটাগরি: <b>${esc(catTitle)}</b>`, body);
}

function printMembersList() {
  const rows = getFilteredMembers();
  const totalFee = rows.reduce((s, m) => s + (Number(m.monthly_fee) || 0), 0);
  let totalDueSum = 0;

  const grpF = $("#memberGroupFilter").value;
  const catF = $("#memberCategoryFilter").value;
  const stF = $("#memberStatusFilter").value;
  const qF = ($("#memberSearch").value || "").trim();
  const filterNotes = [
    grpF ? `গ্রুপ: <b>${esc(grpF)}</b>` : "",
    catF ? `দানের ক্যাটাগরি: <b>${esc(catF)}</b>` : "",
    stF ? `অবস্থা: <b>${esc(stF)}</b>` : "",
    qF ? `অনুসন্ধান: <b>${esc(qF)}</b>` : ""
  ].filter(Boolean).join(" | ");

  const body = `
    <div style="overflow-x:auto">
      <table class="inv-table">
        <thead>
          <tr>
            <th>#</th>
            <th>নাম</th>
            <th>মোবাইল</th>
            <th>গ্রুপ</th>
            <th>দানের ক্যাটাগরি</th>
            <th style="text-align:right">মাসিক চাঁদা</th>
            <th style="text-align:right">মোট বকেয়া</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((m, i) => {
            const dueInfo = getMemberDueSummary(m);
            const paidTag = getMemberPaidBadge(m, dueInfo);
            totalDueSum += dueInfo.totalDue;
            return `
              <tr>
                <td>${bnNum(i + 1)}</td>
                <td><b>${esc(m.name)}</b></td>
                <td>${esc(m.phone)}</td>
                <td>${esc(m.group)}</td>
                <td>${esc(m.donation_category || "টাকা")}</td>
                <td style="text-align:right">${money(m.monthly_fee)}${paidTag}</td>
                <td style="text-align:right;color:${dueInfo.totalDue > 0 ? "#b91c1c" : "#15803d"};font-weight:700">${money(dueInfo.totalDue)}</td>
              </tr>
            `;
          }).join("") || `<tr><td colspan="7">কোনো সদস্য নেই।</td></tr>`}
        </tbody>
      </table>
    </div>
    <div class="inv-totals">
      <div class="row"><span>মোট সদস্য:</span><b>${bnNum(rows.length)} জন</b></div>
      <div class="row"><span>মোট মাসিক চাঁদা:</span><b>${money(totalFee)}</b></div>
      <div class="row"><span>সর্বমোট বকেয়া:</span><b style="color:#b91c1c">${money(totalDueSum)}</b></div>
    </div>
  `;
  openReportPrintModal("সদস্য ও মুসল্লি তালিকা", filterNotes || "", body);
}

function printMusalliHistory() {
  const data = getMusalliHistoryData();
  if (!data.title) return toast("আগে একজন সদস্য বা মুসল্লি নির্বাচন করুন।", true);
  const body = `
    <table class="inv-table">
      <thead>
        <tr><th>#</th><th>তারিখ</th><th>ইনভয়েস নং</th><th>ধরন</th><th>খাত / বিবরণ</th><th style="text-align:right">মোট</th><th style="text-align:right">জমা</th><th style="text-align:right">বকেয়া</th><th>স্ট্যাটাস</th></tr>
      </thead>
      <tbody>
        ${data.rows.map((inv, i) => `
          <tr>
            <td>${bnNum(i + 1)}</td>
            <td>${formatDateBn(inv.date || inv.created_at)}</td>
            <td>${esc(inv.invoice_no)}</td>
            <td>${esc(inv.invoice_type)}</td>
            <td>${esc(inv.category)}</td>
            <td style="text-align:right">${money(inv.total_amount)}</td>
            <td style="text-align:right">${money(inv.paid_amount)}</td>
            <td style="text-align:right">${money(inv.due_amount)}</td>
            <td>${esc(inv.status)}</td>
          </tr>
        `).join("") || `<tr><td colspan="9">কোনো হিস্টোরি নেই।</td></tr>`}
      </tbody>
    </table>
    <div class="inv-totals">
      <div class="row"><span>মোট রসিদ:</span><b>${bnNum(data.rows.length)} টি</b></div>
      <div class="row"><span>মোট বিল:</span><b>${money(data.total)}</b></div>
      <div class="row"><span>মোট জমা:</span><b>${money(data.paid)}</b></div>
      ${data.previousDue > 0 || data.previousDueMonths > 0
        ? `<div class="row"><span>এন্ট্রিকৃত বকেয়া:</span><b>${bnNum(data.previousDueMonths)} মাস (${money(data.previousDue)})</b></div>`
        : ""}
      <div class="row"><span>সর্বমোট বাকি:</span><b>${money(data.due)}</b></div>
    </div>
  `;
  openReportPrintModal("টাকা জমা দানের হিস্টোরি", `মুসল্লি / দাতা: <b>${esc(data.title)}</b>`, body);
}

function printDueList() {
  const data = getDueListData();
  const body = `
    <table class="inv-table">
      <thead>
        <tr><th>#</th><th>নাম / কোড</th><th>মোবাইল</th><th>বাকির বিবরণ / মাস</th><th style="text-align:right">মোট হিসাব</th><th style="text-align:right">মোট পরিশোধিত</th><th style="text-align:right">বাকি পরিমাণ</th><th>আদায়ের টিক</th></tr>
      </thead>
      <tbody>
        ${data.items.map((item, i) => `
          <tr>
            <td>${bnNum(i + 1)}</td>
            <td><b>${esc(item.name)}</b><br><small>${esc(item.code || "")}</small></td>
            <td>${esc(item.phone || "-")}</td>
            <td>${esc(item.label)}</td>
            <td style="text-align:right">${money(item.total)}</td>
            <td style="text-align:right">${money(item.paid)}</td>
            <td style="text-align:right"><b>${money(item.due)}</b></td>
            <td></td>
          </tr>
        `).join("") || `<tr><td colspan="8">কোনো বাকি নেই।</td></tr>`}
      </tbody>
    </table>
    <div class="inv-totals">
      <div class="row"><span>মোট বকেয়া সদস্য/এন্ট্রি:</span><b>${bnNum(data.items.length)} জন</b></div>
      <div class="row"><span>মোট পরিশোধিত:</span><b>${money(data.totalPaid)}</b></div>
      <div class="row"><span>সর্বমোট বাকি:</span><b>${money(data.totalDue)}</b></div>
    </div>
  `;
  openReportPrintModal("মসজিদ বাকি লিস্ট", `হিসাবের মাস: <b>${esc(data.monthLabel)}</b>`, body);
}

// --- 4. Staff ---
async function loadStaff() {
  try {
    const rows = await api("/staff");
    cacheData.staff = rows;
    $("#staffRows").innerHTML = rows.map((s) => `
      <tr>
        <td><b>${esc(s.name)}</b></td>
        <td>${esc(s.designation)}</td>
        <td>${esc(s.phone)}</td>
        <td>${money(s.salary)}</td>
        <td>${formatDateBn(s.join_date)}</td>
        <td><span class="badge ${esc(s.status)}">${esc(s.status)}</span></td>
        <td class="btn-row">
          <button class="mini-btn" onclick="editStaff('${esc(s.id)}')">সম্পাদনা</button>
          <button class="danger-btn" onclick="deleteRecord('/staff','${esc(s.id)}',loadStaff)">মুছুন</button>
        </td>
      </tr>
    `).join("") || `<tr><td colspan="7">কোনো স্টাফ নিবন্ধিত নেই।</td></tr>`;

    const sel = $("#salaryStaffSelect");
    sel.innerHTML = rows.length
      ? rows.map((s) => `<option value="${esc(s.id)}" data-salary="${esc(s.salary)}">${esc(s.name)} (${esc(s.designation)})</option>`).join("")
      : `<option value="">আগে ইমাম/কর্মচারী যোগ করুন</option>`;
    if (rows[0]) {
      $("#salaryForm [name=total_amount]").value = rows[0].salary || 0;
    }
  } catch (e) {
    toast(e.message, true);
  }
}

window.editStaff = (id) => {
  const s = cacheData.staff.find((x) => String(x.id) === String(id));
  if (!s) return;
  fillForm($("#staffForm"), s);
  $("#staffCancelEdit").classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
};

// --- 6. Donations ---
async function loadDonations() {
  try {
    const [tx, inv] = await Promise.all([api("/transactions"), api("/invoices")]);
    cacheData.transactions = tx;
    cacheData.invoices = inv;
    const donations = inv.filter((i) => i.invoice_type === "অনুদানের ইনভয়েস");
    $("#donationRows").innerHTML = donations.map((d) => `
      <tr>
        <td>${formatDateBn(d.date || d.created_at)}</td>
        <td><span class="inv-no-pill">${esc(d.invoice_no)}</span></td>
        <td><b>${esc(d.person)}</b></td>
        <td>${esc(d.category)}</td>
        <td>${money(d.total_amount)} <span class="badge ${esc(d.status)}">${esc(d.status)}</span></td>
        <td>${esc(d.payment_method)}</td>
        <td><button class="mini-btn" onclick="openInvoiceByNo('${esc(d.invoice_no)}')">রসিদ দেখুন</button></td>
      </tr>
    `).join("") || `<tr><td colspan="7">এখনো কোনো অনুদান নেই।</td></tr>`;
  } catch (e) {
    toast(e.message, true);
  }
}

// --- 7. Transactions ---
function setFridayTransactionPreset() {
  const form = $("#transactionForm");
  if (!form) return;
  form.querySelector("[name=type]").value = "আয়";
  form.querySelector("[name=sub_type]").value = "শুক্রবারের আদায়";
  form.querySelector("[name=category]").value = "জুমার নামাজ ও শুক্রবারের দানবাক্স";
  form.querySelector("[name=person]").value = "জুমার মুসল্লিবৃন্দ";
  form.querySelector("[name=date]").value = new Date().toLocaleDateString("en-CA");
  form.querySelector("[name=amount]").focus();
}

function renderTransactionsTable() {
  const filter = $("#txTypeFilter")?.value || "";
  const rows = cacheData.transactions.filter((t) => {
    if (!filter) return true;
    if (filter === "friday") {
      const txt = `${t.sub_type || ""} ${t.category || ""}`.toLowerCase();
      return t.type === "আয়" && (txt.includes("শুক্রবার") || txt.includes("জুমা"));
    }
    return t.type === filter;
  });
  $("#transactionRows").innerHTML = rows.map((t) => `
    <tr>
      <td>${formatDateBn(t.date || t.created_at)}</td>
      <td><span class="badge ${t.type === "আয়" ? "Paid" : "Unpaid"}">${esc(t.type)}</span></td>
      <td>${esc(t.sub_type || "-")}</td>
      <td>${esc(t.category)}</td>
      <td>${esc(t.person)}</td>
      <td><b>${money(t.paid_amount || t.amount)}</b></td>
      <td><span class="inv-no-pill">${esc(t.invoice_no)}</span></td>
      <td><button class="mini-btn" onclick="openInvoiceByNo('${esc(t.invoice_no)}')">ইনভয়েস</button></td>
    </tr>
  `).join("") || `<tr><td colspan="8">কোনো লেনদেন নেই।</td></tr>`;
}

async function loadTransactions() {
  try {
    const [tx, inv, dash] = await Promise.all([
      api("/transactions"),
      api("/invoices"),
      api("/dashboard").catch(() => null)
    ]);
    cacheData.transactions = tx;
    cacheData.invoices = inv;
    renderTransactionsTable();

    if (dash?.stats && $("#txCollectionStrip")) {
      const s = dash.stats;
      $("#txCollectionStrip").innerHTML = `
        <span>🕌 সর্বশেষ শুক্রবার: <b style="color:#b45309">${money(s.latestFriday?.amount || 0)}</b></span>
        <span>📅 চলতি সপ্তাহে আয়: <b style="color:#0f5c41">${money(s.thisWeekIncome || 0)}</b></span>
        <span>✅ ${esc(s.currentMonthLabel)} আদায়: <b style="color:#15803d">${money(s.currentMonthIncome || 0)}</b></span>
        <span>📆 ${esc(s.currentYearLabel || "চলতি বছর")} মোট আদায়: <b style="color:#1565c0">${money(s.currentYearIncome || 0)}</b></span>
      `;
    }
  } catch (e) {
    toast(e.message, true);
  }
}

// --- 8. Ledger ---
async function loadLedger() {
  try {
    const [tx, inv] = await Promise.all([api("/transactions"), api("/invoices")]);
    cacheData.transactions = tx;
    cacheData.invoices = inv;
    renderLedger();
  } catch (e) {
    toast(e.message, true);
  }
}

function getFilteredLedgerRows() {
  const typeF = $("#ledgerTypeFilter").value;
  const from = $("#ledgerFrom").value;
  const to = $("#ledgerTo").value;
  const q = ($("#ledgerSearch").value || "").toLowerCase();

  const chronological = [...cacheData.transactions].sort((a, b) =>
    String(a.date || a.created_at).localeCompare(String(b.date || b.created_at))
  );

  let running = 0;
  return chronological.map((t) => {
    const val = Number(t.paid_amount || t.amount) || 0;
    if (t.type === "আয়") running += val;
    else running -= val;
    return { ...t, val, running };
  }).filter((t) => {
    if (typeF && t.type !== typeF) return false;
    const d = String(t.date || t.created_at).slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    if (q) {
      const hay = `${t.category} ${t.person} ${t.invoice_no} ${t.note}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderLedger() {
  const rows = getFilteredLedgerRows();
  let totalIn = 0;
  let totalOut = 0;
  rows.forEach((r) => {
    if (r.type === "আয়") totalIn += r.val;
    else totalOut += r.val;
  });
  $("#ledgerSummary").innerHTML = `
    <span>মোট জমা: <b style="color:#15803d">${money(totalIn)}</b></span>
    <span>মোট খরচ: <b style="color:#b91c1c">${money(totalOut)}</b></span>
    <span>নিট স্থিতি: <b style="color:#0c4d3b">${money(totalIn - totalOut)}</b></span>
  `;
  $("#ledgerRows").innerHTML = [...rows].reverse().map((r) => `
    <tr>
      <td>${formatDateBn(r.date || r.created_at)}</td>
      <td><button class="mini-btn" onclick="openInvoiceByNo('${esc(r.invoice_no)}')">${esc(r.invoice_no)}</button></td>
      <td>${esc(r.category)}${r.note ? ` <small class="muted">(${esc(r.note)})</small>` : ""}</td>
      <td>${esc(r.person)}</td>
      <td style="color:#15803d;font-weight:700">${r.type === "আয়" ? money(r.val) : "-"}</td>
      <td style="color:#b91c1c;font-weight:700">${r.type === "ব্যয়" ? money(r.val) : "-"}</td>
      <td><b>${money(r.running)}</b></td>
    </tr>
  `).join("") || `<tr><td colspan="7">লেজারে কোনো এন্ট্রি নেই।</td></tr>`;
}

// --- 9. Invoices & Modal ---
async function loadInvoices() {
  try {
    const q = encodeURIComponent($("#invSearch").value || "");
    const type = encodeURIComponent($("#invTypeFilter").value || "");
    const status = encodeURIComponent($("#invStatusFilter").value || "");
    const rows = await api(`/invoices?q=${q}&type=${type}&status=${status}`);
    cacheData.invoices = rows;

    $("#invoiceRows").innerHTML = rows.map((inv) => `
      <tr>
        <td><span class="inv-no-pill">${esc(inv.invoice_no)}</span></td>
        <td>${formatDateBn(inv.date || inv.created_at)}</td>
        <td>${esc(inv.invoice_type)}</td>
        <td><b>${esc(inv.person)}</b><br><small class="muted">${esc(inv.category)}</small></td>
        <td>${money(inv.total_amount)}</td>
        <td>${money(inv.paid_amount)}</td>
        <td>${money(inv.due_amount)}</td>
        <td><span class="badge ${esc(inv.status)}">${esc(inv.status)}</span></td>
        <td class="btn-row">
          <button class="mini-btn" onclick="openInvoiceById('${esc(inv.id)}')">দেখুন / প্রিন্ট</button>
          ${Number(inv.due_amount) > 0 ? `<button class="mini-btn" onclick="payDueInvoice('${esc(inv.id)}')">পরিশোধ</button>` : ""}
        </td>
      </tr>
    `).join("") || `<tr><td colspan="9">কোনো ইনভয়েস পাওয়া যায়নি।</td></tr>`;
  } catch (e) {
    toast(e.message, true);
  }
}

window.openInvoiceById = (id) => {
  const inv = cacheData.invoices.find((i) => String(i.id) === String(id));
  if (inv) openInvoiceModal(inv);
};

window.openInvoiceByNo = async (invNo) => {
  let inv = cacheData.invoices.find((i) => i.invoice_no === invNo);
  if (!inv) {
    const list = await api(`/invoices?q=${encodeURIComponent(invNo)}`).catch(() => []);
    inv = list.find((i) => i.invoice_no === invNo);
  }
  if (inv) openInvoiceModal(inv);
  else toast("ইনভয়েসটি খুঁজে পাওয়া যায়নি।", true);
};

function renderInvoiceSheet(inv, format) {
  const area = $("#printArea");
  area.className = `invoice-sheet ${format === "80mm" ? "format-80mm" : "format-a4"}`;
  document.body.classList.toggle("print-80mm", format === "80mm");

  area.innerHTML = `
    <div class="inv-header">
      <h2>☪ ${esc(appSettings.mosque_name || "ইসলামিয়া জামে মসজিদ")}</h2>
      <p>${esc(appSettings.mosque_address || "")}</p>
      <p>ফোন: ${esc(appSettings.mosque_phone || "")}</p>
    </div>
    <div class="inv-title-bar">
      <span>${esc(inv.invoice_type || "মানি রিসিট")}</span>
      <span class="stamp ${esc(inv.status)}">${esc(inv.status)}</span>
    </div>
    <div class="inv-meta-grid">
      <div><strong>ইনভয়েস নং:</strong> ${esc(inv.invoice_no)}</div>
      <div><strong>তারিখ:</strong> ${formatDateBn(inv.date || inv.created_at)}</div>
      <div><strong>নাম / দাতা / প্রাপক:</strong> ${esc(inv.person)}</div>
      <div><strong>মোবাইল:</strong> ${esc(inv.phone || "-")}</div>
      <div><strong>পেমেন্ট মাধ্যম:</strong> ${esc(inv.payment_method || "নগদ")}</div>
      <div><strong>প্রস্তুতকারী:</strong> ${esc(inv.created_by || "Admin")}</div>
    </div>
    <table class="inv-table">
      <thead><tr><th>বিবরণ / খাত</th><th>ধরন</th><th style="text-align:right">টাকা</th></tr></thead>
      <tbody>
        <tr>
          <td>${esc(inv.category)}${inv.note ? `<br><small>${esc(inv.note)}</small>` : ""}</td>
          <td>${esc(inv.tx_type)}</td>
          <td style="text-align:right"><b>${money(inv.total_amount)}</b></td>
        </tr>
      </tbody>
    </table>
    <div class="inv-totals">
      <div class="row"><span>মোট বিল:</span><b>${money(inv.total_amount)}</b></div>
      <div class="row"><span>পরিশোধিত:</span><b style="color:#15803d">${money(inv.paid_amount)}</b></div>
      <div class="row"><span>বকেয়া:</span><b style="color:#b91c1c">${money(inv.due_amount)}</b></div>
    </div>
    <div class="inv-signs">
      <div>গ্রহীতা / দাতার স্বাক্ষর</div>
      <div>কোষাধ্যক্ষ / আদায়কারী</div>
    </div>
    <div class="inv-footer">
      ${esc(appSettings.invoice_footer || "আল্লাহ আপনার দান কবুল করুন।")}
    </div>
  `;
}

function openInvoiceModal(inv) {
  activeInvoice = inv;
  const defFormat = appSettings.default_print_format === "80mm" ? "80mm" : "A4";
  renderInvoiceSheet(inv, defFormat);
  $("#print80Btn").classList.remove("hidden");
  $("#modalPayDueBtn").classList.toggle("hidden", !(Number(inv.due_amount) > 0));
  $("#invoiceModal").classList.remove("hidden");
}

function triggerPrint(format) {
  if (activeInvoice) renderInvoiceSheet(activeInvoice, format);
  document.body.classList.add("printing-invoice");
  window.print();
  setTimeout(() => document.body.classList.remove("printing-invoice"), 400);
}

let activePayDueTarget = null; // { type: "invoice" | "previous_due", due, label, status }

function updatePayDueCalc() {
  if (!activePayDueTarget) return;
  const currentDue = Number(activePayDueTarget.due) || 0;
  const payAmt = Math.max(0, Math.min(currentDue, Number($("#payDueAmountInput").value || 0)));
  const remain = Math.max(0, Math.round((currentDue - payAmt) * 100) / 100);
  const nextStatus = remain <= 0 ? "Paid" : (payAmt > 0 ? "Partial" : "Unpaid");
  $("#payDueAutoCalc").innerHTML = `
    পরিশোধের পর বাকি থাকবে: <b style="color:${remain > 0 ? "#b91c1c" : "#15803d"}">${money(remain)}</b>
    | অবস্থা: <span class="badge ${esc(nextStatus)}">${esc(nextStatus)}</span>
  `;
}

window.payMemberPreviousDue = (memberId) => {
  const m = cacheData.members.find((x) => String(x.id) === String(memberId));
  if (!m) return;
  const due = Math.max(0, Number(m.previous_due) || 0);
  if (due <= 0) return toast("এই সদস্যের কোনো বকেয়া নেই।");

  activePayDueTarget = { type: "previous_due", due, member: m };
  $("#payDueForm").reset();
  $("#payDueInvoiceId").value = "";
  $("#payDueMemberId").value = m.id;
  $("#payDueAmountInput").value = due;
  $("#payDueAmountInput").max = due;
  $("#payDueMethodInput").value = "নগদ";
  $("#payDueDateInput").value = new Date().toLocaleDateString("en-CA");

  $("#payDueSummaryBox").innerHTML = `
    <div>সদস্য কোড: <span class="inv-no-pill">${esc(m.member_code)}</span></div>
    <div>নাম / মুসল্লি: <b>${esc(m.name)}</b> (${esc(m.phone)})</div>
    <div>বিবরণ: <b>পূর্বের মাসিক বকেয়া</b></div>
    <div>মোট বকেয়া: <b style="color:#b91c1c">${money(due)}</b></div>
  `;

  updatePayDueCalc();
  $("#payDueModal").classList.remove("hidden");
};

window.payDueInvoice = (id) => {
  const inv = cacheData.invoices.find((i) => String(i.id) === String(id)) || activeInvoice;
  if (!inv) return;
  const due = Number(inv.due_amount) || 0;
  activePayDueTarget = { type: "invoice", due, inv };

  $("#payDueForm").reset();
  $("#payDueMemberId").value = "";
  $("#payDueInvoiceId").value = inv.id;
  $("#payDueAmountInput").value = due;
  $("#payDueAmountInput").max = due;
  $("#payDueMethodInput").value = inv.payment_method || "নগদ";
  $("#payDueDateInput").value = new Date().toLocaleDateString("en-CA");

  $("#payDueSummaryBox").innerHTML = `
    <div>ইনভয়েস নং: <span class="inv-no-pill">${esc(inv.invoice_no)}</span></div>
    <div>নাম / দাতা: <b>${esc(inv.person)}</b></div>
    <div>বিবরণ: <b>${esc(inv.category)}</b></div>
    <div>মোট: <b>${money(inv.total_amount)}</b> | পূর্বে জমা: <b style="color:#15803d">${money(inv.paid_amount)}</b> | বকেয়া: <b style="color:#b91c1c">${money(inv.due_amount)}</b></div>
  `;

  updatePayDueCalc();
  $("#payDueModal").classList.remove("hidden");
};

// --- 10, 11, 12, 13, 15 Simple Modules ---
async function loadEvents() {
  try {
    const rows = await api("/events");
    cacheData.events = rows;
    $("#eventRows").innerHTML = rows.map((ev) => `
      <tr>
        <td>${formatDateBn(ev.date)} ${ev.time ? `<small>(${formatTime12(ev.time)})</small>` : ""}</td>
        <td>${esc(ev.hijri_date || "-")}</td>
        <td><b>${esc(ev.title)}</b></td>
        <td>${esc(ev.event_type)}</td>
        <td>${esc(ev.venue)}</td>
        <td><span class="badge ${esc(ev.status)}">${esc(ev.status)}</span></td>
        <td><button class="danger-btn" onclick="deleteRecord('/events','${esc(ev.id)}',loadEvents)">মুছুন</button></td>
      </tr>
    `).join("") || `<tr><td colspan="7">কোনো ইভেন্ট নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

async function loadNotices() {
  try {
    const rows = await api("/notices");
    cacheData.notices = rows;
    $("#noticeList").innerHTML = rows.map((n) => `
      <div class="notice-card ${n.priority === "জরুরি" ? "urgent" : ""}">
        <div class="panel-head" style="margin-bottom:6px">
          <strong>${esc(n.title)}</strong>
          <div class="btn-row">
            <span class="badge ${n.priority === "জরুরি" ? "জরুরি" : "সক্রিয়"}">${esc(n.priority)}</span>
            <small class="muted">${formatDateBn(n.date || n.created_at)}</small>
            <button class="danger-btn" onclick="deleteRecord('/notices','${esc(n.id)}',loadNotices)">মুছুন</button>
          </div>
        </div>
        <p style="margin:4px 0 0">${esc(n.content)}</p>
      </div>
    `).join("") || `<p class="muted">কোনো নোটিশ প্রকাশিত হয়নি।</p>`;
  } catch (e) { toast(e.message, true); }
}

async function loadMeetings() {
  try {
    const rows = await api("/meetings");
    cacheData.meetings = rows;
    $("#meetingRows").innerHTML = rows.map((m) => `
      <tr>
        <td>${formatDateBn(m.date)}</td>
        <td><b>${esc(m.title)}</b><br><small class="muted">${esc(m.agenda)}</small></td>
        <td>${esc(m.location)}</td>
        <td>${esc(m.decisions || "-")}</td>
        <td><span class="badge ${esc(m.status)}">${esc(m.status)}</span></td>
        <td><button class="danger-btn" onclick="deleteRecord('/meetings','${esc(m.id)}',loadMeetings)">মুছুন</button></td>
      </tr>
    `).join("") || `<tr><td colspan="6">কোনো মিটিং নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

async function loadAssets() {
  try {
    const rows = await api("/assets");
    cacheData.assets = rows;
    $("#assetRows").innerHTML = rows.map((a) => `
      <tr>
        <td>${esc(a.asset_code)}</td>
        <td><b>${esc(a.name)}</b></td>
        <td>${esc(a.category)}</td>
        <td>${bnNum(a.quantity)}</td>
        <td>${money((Number(a.quantity) || 0) * (Number(a.unit_value) || 0))}</td>
        <td><span class="badge ${esc(a.condition)}">${esc(a.condition)}</span></td>
        <td>${a.last_maintenance ? formatDateBn(a.last_maintenance) : "-"}</td>
        <td class="btn-row">
          <button class="mini-btn" onclick="logAssetMaintenance('${esc(a.id)}','${esc(a.name)}')">রক্ষণাবেক্ষণ</button>
          <button class="danger-btn" onclick="deleteRecord('/assets','${esc(a.id)}',loadAssets)">মুছুন</button>
        </td>
      </tr>
    `).join("") || `<tr><td colspan="8">কোনো সম্পদ নিবন্ধিত নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

window.logAssetMaintenance = async (id, name) => {
  const costStr = prompt(`"${name}"-এর রক্ষণাবেক্ষণ খরচ (৳) লিখুন (খরচ না থাকলে 0 দিন):`, "0");
  if (costStr === null) return;
  const note = prompt("মেরামত / রক্ষণাবেক্ষণের বিবরণ লিখুন:", "নিয়মিত সার্ভিসিং") || "নিয়মিত রক্ষণাবেক্ষণ";
  try {
    const res = await api(`/assets/${id}/maintenance`, {
      method: "POST",
      body: JSON.stringify({ cost: Number(costStr) || 0, note, condition: "ভালো" })
    });
    toast("রক্ষণাবেক্ষণ তথ্য সংরক্ষিত হয়েছে।");
    loadAssets();
    if (res.financial?.invoice) openInvoiceModal(res.financial.invoice);
  } catch (e) { toast(e.message, true); }
};

// --- 14. Reports ---
async function loadReports() {
  try {
    const r = await api("/reports");
    const s = r.summary;
    $("#reportSummaryGrid").innerHTML = `
      <article class="kpi-card kpi-green"><div class="kpi-icon">📈</div><div class="kpi-body"><b>${money(s.totalIncome)}</b><span>মোট আদায়কৃত আয়</span></div></article>
      <article class="kpi-card kpi-orange"><div class="kpi-icon">📉</div><div class="kpi-body"><b>${money(s.totalExpense)}</b><span>মোট ব্যয়</span></div></article>
      <article class="kpi-card kpi-blue"><div class="kpi-icon">🏦</div><div class="kpi-body"><b>${money(s.balance)}</b><span>নিট তহবিল</span></div></article>
      <article class="kpi-card kpi-purple"><div class="kpi-icon">⏳</div><div class="kpi-body"><b>${money(s.totalDue)}</b><span>মোট বকেয়া ইনভয়েস</span></div></article>
    `;
    $("#reportIncomeRows").innerHTML = Object.entries(r.incomeByCategory)
      .map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${money(v)}</b></td></tr>`).join("") || `<tr><td colspan="2">তথ্য নেই</td></tr>`;
    $("#reportExpenseRows").innerHTML = Object.entries(r.expenseByCategory)
      .map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${money(v)}</b></td></tr>`).join("") || `<tr><td colspan="2">তথ্য নেই</td></tr>`;
    $("#reportMonthlyRows").innerHTML = Object.entries(r.monthly).sort().reverse()
      .map(([m, v]) => `<tr><td>${esc(m)}</td><td>${money(v.income)}</td><td>${money(v.expense)}</td><td><b>${money(v.income - v.expense)}</b></td></tr>`).join("") || `<tr><td colspan="4">তথ্য নেই</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

// --- 15. Committee ---
async function loadCommittee() {
  try {
    const rows = await api("/committee");
    cacheData.committee = rows;
    $("#committeeRows").innerHTML = rows.map((c) => `
      <tr>
        <td><b>${esc(c.name)}</b></td>
        <td>${esc(c.designation)}</td>
        <td>${esc(c.responsibility || "-")}</td>
        <td>${esc(c.phone)}</td>
        <td>${esc(c.term_start || "-")} → ${esc(c.term_end || "-")}</td>
        <td><span class="badge ${esc(c.status)}">${esc(c.status)}</span></td>
        <td><button class="danger-btn" onclick="deleteRecord('/committee','${esc(c.id)}',loadCommittee)">মুছুন</button></td>
      </tr>
    `).join("") || `<tr><td colspan="7">কমিটির কোনো সদস্য নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

// --- 16. SMS ---
async function loadSmsLogs() {
  try {
    const rows = await api("/sms/logs");
    $("#smsLogRows").innerHTML = rows.map((l) => `
      <tr>
        <td>${formatDateBn(l.created_at)}</td>
        <td>${esc(l.group || "-")}</td>
        <td>${bnNum(l.recipient_count)} জন</td>
        <td>${esc(l.message)}</td>
        <td>${esc(l.status)}</td>
      </tr>
    `).join("") || `<tr><td colspan="5">কোনো SMS ইতিহাস নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

// --- 17. Users ---
async function loadUsers() {
  try {
    const rows = await api("/users");
    $("#userRows").innerHTML = rows.map((u) => `
      <tr>
        <td><b>${esc(u.username)}</b></td>
        <td>${esc(u.full_name)}</td>
        <td>${esc(u.role)}</td>
        <td>${esc(u.phone || "-")}</td>
        <td><span class="badge ${esc(u.status)}">${esc(u.status)}</span></td>
        <td>${u.last_login ? formatDateBn(u.last_login) : "-"}</td>
        <td><button class="danger-btn" onclick="deleteRecord('/users','${esc(u.id)}',loadUsers)">মুছুন</button></td>
      </tr>
    `).join("") || `<tr><td colspan="7">অতিরিক্ত কোনো ব্যবহারকারী তৈরি করা হয়নি।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

// --- 19. Audit Log ---
async function loadAuditLogs() {
  try {
    const rows = await api("/audit-logs");
    $("#auditRows").innerHTML = rows.map((a) => `
      <tr>
        <td>${new Date(a.created_at).toLocaleString("bn-BD")}</td>
        <td><b>${esc(a.username)}</b></td>
        <td>${esc(a.action)}</td>
        <td>${esc(a.module)}</td>
        <td>${esc(a.details)}</td>
      </tr>
    `).join("") || `<tr><td colspan="5">কোনো অডিট লগ নেই।</td></tr>`;
  } catch (e) { toast(e.message, true); }
}

window.deleteRecord = async (basePath, id, reloadFn) => {
  const ok = await customConfirm({
    title: "তথ্য মুছে ফেলা নিশ্চিত করুন",
    message: "আপনি কি নিশ্চিতভাবে এই তথ্যটি স্থায়ীভাবে মুছে ফেলতে চান? এটি আর ফিরিয়ে আনা যাবে না।",
    icon: "🗑️",
    confirmText: "হ্যাঁ, মুছে ফেলুন",
    cancelText: "না, থাক",
    danger: true
  });
  if (!ok) return;
  try {
    await api(`${basePath}/${id}`, { method: "DELETE" });
    toast("তথ্যটি মুছে ফেলা হয়েছে।");
    reloadFn();
  } catch (e) { toast(e.message, true); }
};

// --- Event Listeners ---
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#loginError").textContent = "";
  try {
    const payload = Object.fromEntries(new FormData(e.target));
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || "লগইন ব্যর্থ হয়েছে।");
    token = d.token;
    currentUser = d.user;
    localStorage.setItem("mosque_token", token);
    localStorage.setItem("mosque_user", JSON.stringify(currentUser));
    showApp();
  } catch (err) {
    $("#loginError").textContent = err.message;
  }
});

$("#logoutBtn").onclick = async () => {
  try { await api("/logout", { method: "POST" }); } catch {}
  doLogoutUI();
};

$("#menuToggle").onclick = () => {
  $("#sidebar").classList.toggle("open");
  $("#sidebarBackdrop").classList.toggle("hidden");
};
$("#sidebarBackdrop").onclick = () => {
  $("#sidebar").classList.remove("open");
  $("#sidebarBackdrop").classList.add("hidden");
};

$("#nav").addEventListener("click", (e) => {
  const b = e.target.closest("[data-page]");
  if (b) showPage(b.dataset.page);
});
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-go]");
  if (b) showPage(b.dataset.go);
});

$("#profileForm").addEventListener("submit", (e) => { e.preventDefault(); submitSettingsForm(e.target, "মসজিদ প্রোফাইল সংরক্ষিত হয়েছে।"); });
$("#prayerForm").addEventListener("submit", (e) => { e.preventDefault(); submitSettingsForm(e.target, "নামাজের সময়সূচি সংরক্ষিত হয়েছে।"); });
$("#settingsForm").addEventListener("submit", (e) => { e.preventDefault(); submitSettingsForm(e.target, "সিস্টেম সেটিংস সংরক্ষিত হয়েছে।"); });

$("#memberSubNav").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-mem-tab]");
  if (btn) switchMemberTab(btn.dataset.memTab);
});
document.querySelectorAll("#page-members [data-mem-tab]").forEach((b) => {
  if (!b.closest("#memberSubNav")) {
    b.addEventListener("click", () => switchMemberTab(b.dataset.memTab));
  }
});

$("#openAddMemberModalBtn").onclick = () => {
  $("#memberForm").reset();
  $("#addMemberModal").classList.remove("hidden");
};

$("#memberForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    await api("/members", { method: "POST", body: JSON.stringify(data) });
    e.target.reset();
    closeModal("addMemberModal");
    toast("নতুন সদস্য সংরক্ষিত হয়েছে।");
    loadMembers();
  } catch (err) { toast(err.message, true); }
});

$("#editMemberForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    await api(`/members/${data.id}`, { method: "PUT", body: JSON.stringify(data) });
    closeModal("editMemberModal");
    toast("সদস্য তথ্য হালনাগাদ হয়েছে।");
    loadMembers();
  } catch (err) { toast(err.message, true); }
});

$("#memberSearch").addEventListener("input", renderMembersTable);
$("#memberGroupFilter").addEventListener("change", renderMembersTable);
$("#memberCategoryFilter").addEventListener("change", renderMembersTable);
$("#memberStatusFilter").addEventListener("change", renderMembersTable);
$("#printMembersListBtn").onclick = printMembersList;
$("#printCategoryListBtn").onclick = printCategoryList;
$("#openBulkDueSmsFromList").onclick = openBulkDueSmsModal;
$("#openBulkDueSmsBtn").onclick = openBulkDueSmsModal;

$("#historyMemberSelect").addEventListener("change", () => {
  if ($("#historyMemberSelect").value) $("#historySearchInput").value = "";
  renderMusalliHistory();
});
$("#checkHistoryBtn").onclick = renderMusalliHistory;
$("#historySearchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { e.preventDefault(); $("#historyMemberSelect").value = ""; renderMusalliHistory(); }
});
$("#printHistoryBtn").onclick = printMusalliHistory;

$("#generateDueListBtn").onclick = renderDueList;
$("#dueMonthNameSelect").addEventListener("change", renderDueList);
$("#dueYearSelect").addEventListener("change", renderDueList);
$("#dueModeSelect").addEventListener("change", renderDueList);
$("#dueCategoryFilter").addEventListener("change", renderDueList);
$("#printDueListBtn").onclick = printDueList;

$("#collectMonthCount").addEventListener("input", () => syncCollectTotals(false));
$("#collectPaidAmount").addEventListener("input", () => syncCollectTotals(true));
$("#collectPaymentForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const memberId = data.member_id;
  const member = collectContext.member;
  if (!memberId || !member) return;

  let cashLeft = Math.max(0, Number(data.paid_amount || 0));
  const checkedDues = [...document.querySelectorAll(".collect-due-chk:checked")].map((el) => ({
    id: el.value,
    due: Number(el.dataset.due || 0)
  }));
  const monthCount = Math.max(0, Number(data.month_count || 0));
  const fee = Number(member.monthly_fee || 0);
  let lastInvoice = null;

  try {
    for (const d of checkedDues) {
      if (cashLeft <= 0) break;
      const payAmt = Math.min(d.due, cashLeft);
      if (d.id === "__PREV_DUE__") {
        const res = await api(`/members/${memberId}/pay-previous-due`, {
          method: "POST",
          body: JSON.stringify({ add_amount: payAmt, payment_method: data.payment_method, note: data.note })
        });
        lastInvoice = res.invoice;
      } else {
        lastInvoice = await api(`/invoices/${d.id}/pay`, {
          method: "POST",
          body: JSON.stringify({ add_amount: payAmt, payment_method: data.payment_method, note: data.note })
        });
      }
      cashLeft = Math.round((cashLeft - payAmt) * 100) / 100;
    }

    if (monthCount > 0) {
      const totalNew = monthCount * fee;
      const paidNew = Math.min(totalNew, cashLeft);
      const monthLabel = (data.month_label || "").trim() || `${bnNum(monthCount)} মাসের চাঁদা`;
      const res = await api(`/members/${memberId}/pay-fee`, {
        method: "POST",
        body: JSON.stringify({
          month: monthLabel,
          total_amount: totalNew > 0 ? totalNew : Math.max(1, cashLeft),
          paid_amount: paidNew > 0 ? paidNew : cashLeft,
          payment_method: data.payment_method,
          note: data.note
        })
      });
      lastInvoice = res.invoice;
    }

    closeModal("collectPaymentModal");
    toast("চাঁদা আদায় সম্পন্ন হয়েছে!");
    await loadMembers();
    if (lastInvoice) openInvoiceModal(lastInvoice);
  } catch (err) {
    toast(err.message, true);
  }
});

$("#singleSmsPhone").addEventListener("input", refreshSingleSmsLinks);
$("#singleSmsMessage").addEventListener("input", refreshSingleSmsLinks);
$("#memberSmsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    const r = await api("/sms/bulk-personalized", {
      method: "POST",
      body: JSON.stringify({ label: `একক SMS (${data.name})`, items: [data] })
    });
    if (r.sent > 0) {
      toast("SMS সফলভাবে পাঠানো হয়েছে!");
      closeModal("memberSmsModal");
    } else {
      const errMsg = r.details?.[0]?.error || "SMS গেটওয়ে কনফিগার করা নেই; WhatsApp বা ফোনের SMS ব্যবহার করুন।";
      toast(errMsg, true);
    }
  } catch (err) { toast(err.message, true); }
});

$("#bulkDueTemplate").addEventListener("input", renderBulkDueSmsPreview);
$("#sendAllDueSmsBtn").onclick = async () => {
  const prepared = renderBulkDueSmsPreview();
  if (!prepared.length) return toast("পাঠানোর মতো কোনো পাওনাদার নেই।", true);
  const ok = await customConfirm({
    title: "সকলকে পাওনা SMS পাঠান",
    message: `${bnNum(prepared.length)} জন পাওনাদারকে তাদের নিজ নিজ বকেয়া অনুযায়ী ব্যক্তিগত SMS পাঠাতে চান?`,
    icon: "📨",
    confirmText: "হ্যাঁ, পাঠান",
    cancelText: "বাতিল"
  });
  if (!ok) return;
  try {
    const r = await api("/sms/bulk-personalized", {
      method: "POST",
      body: JSON.stringify({ label: "পাওনা অনুযায়ী সকলকে SMS", items: prepared })
    });
    toast(`প্রসেস সম্পন্ন — মোট: ${bnNum(r.total)}, সফল: ${bnNum(r.sent)}, ব্যর্থ: ${bnNum(r.failed)}`);
    if (r.sent > 0) closeModal("bulkDueSmsModal");
  } catch (err) { toast(err.message, true); }
};

$("#staffForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    if (data.id) await api(`/staff/${data.id}`, { method: "PUT", body: JSON.stringify(data) });
    else await api("/staff", { method: "POST", body: JSON.stringify(data) });
    e.target.reset();
    e.target.querySelector("[name=id]").value = "";
    $("#staffCancelEdit").classList.add("hidden");
    toast("স্টাফ তথ্য সংরক্ষিত হয়েছে।");
    loadStaff();
  } catch (err) { toast(err.message, true); }
});
$("#staffCancelEdit").onclick = () => {
  $("#staffForm").reset();
  $("#staffForm [name=id]").value = "";
  $("#staffCancelEdit").classList.add("hidden");
};
$("#salaryStaffSelect").addEventListener("change", (e) => {
  const sal = e.target.selectedOptions[0]?.dataset.salary;
  if (sal !== undefined) $("#salaryForm [name=total_amount]").value = sal;
});
$("#salaryForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  if (!data.staff_id) return toast("কর্মচারী নির্বাচন করুন।", true);
  try {
    const res = await api(`/staff/${data.staff_id}/pay-salary`, { method: "POST", body: JSON.stringify(data) });
    e.target.reset();
    toast("বেতন রসিদ তৈরি হয়েছে!");
    openInvoiceModal(res.invoice);
  } catch (err) { toast(err.message, true); }
});

$("#donationForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    const res = await api("/transactions", {
      method: "POST",
      body: JSON.stringify({ ...data, type: "আয়", sub_type: "অনুদান", invoice_type: "অনুদানের ইনভয়েস" })
    });
    e.target.reset();
    toast("অনুদান ও ইনভয়েস সংরক্ষিত হয়েছে!");
    loadDonations();
    openInvoiceModal(res.invoice);
  } catch (err) { toast(err.message, true); }
});

$("#transactionForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    const res = await api("/transactions", { method: "POST", body: JSON.stringify(data) });
    e.target.reset();
    toast("লেনদেন ও ইনভয়েস সংরক্ষিত হয়েছে!");
    loadTransactions();
    openInvoiceModal(res.invoice);
  } catch (err) { toast(err.message, true); }
});

["ledgerTypeFilter", "ledgerFrom", "ledgerTo", "ledgerSearch"].forEach((id) => {
  $("#" + id).addEventListener("input", renderLedger);
});
$("#ledgerExportCsv").onclick = () => {
  const rows = getFilteredLedgerRows();
  const header = ["Date", "Invoice No", "Type", "Category", "Person", "Amount", "Running Balance", "Note"];
  const csv = [header.join(",")].concat(rows.map((r) => [
    r.date || r.created_at, r.invoice_no, r.type, r.category, r.person, r.val, r.running, r.note
  ].map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(","))).join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `mosque-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
};

["invSearch", "invTypeFilter", "invStatusFilter"].forEach((id) => {
  $("#" + id).addEventListener("input", loadInvoices);
});

function bindSimpleForm(formId, apiPath, successMsg, reloadFn) {
  $(formId).addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    try {
      if (data.id) await api(`${apiPath}/${data.id}`, { method: "PUT", body: JSON.stringify(data) });
      else await api(apiPath, { method: "POST", body: JSON.stringify(data) });
      e.target.reset();
      toast(successMsg);
      reloadFn();
    } catch (err) { toast(err.message, true); }
  });
}

bindSimpleForm("#eventForm", "/events", "ইভেন্ট সংরক্ষিত হয়েছে।", loadEvents);
bindSimpleForm("#noticeForm", "/notices", "নোটিশ প্রকাশিত হয়েছে।", loadNotices);
bindSimpleForm("#meetingForm", "/meetings", "মিটিং সংরক্ষিত হয়েছে।", loadMeetings);
bindSimpleForm("#assetForm", "/assets", "সম্পদ সংরক্ষিত হয়েছে।", loadAssets);
bindSimpleForm("#committeeForm", "/committee", "কমিটি সদস্য সংরক্ষিত হয়েছে।", loadCommittee);

$("#smsGroupSelect").addEventListener("change", (e) => {
  $("#smsCustomNumbersWrap").classList.toggle("hidden", e.target.value !== "কাস্টম নম্বর");
});
$("#smsTemplateSelect").addEventListener("change", (e) => {
  if (e.target.value) $("#smsMessageBox").value = e.target.value;
});
$("#smsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const ok = await customConfirm({
    title: "Bulk SMS পাঠান",
    message: "নির্বাচিত প্রাপকদের সবাইকে এই SMS বার্তাটি পাঠাতে চান?",
    icon: "✉",
    confirmText: "হ্যাঁ, SMS পাঠান",
    cancelText: "বাতিল"
  });
  if (!ok) return;
  try {
    const r = await api("/sms/bulk", { method: "POST", body: JSON.stringify(data) });
    $("#smsResult").textContent = `মোট: ${bnNum(r.total)}, সফল: ${bnNum(r.sent)}, ব্যর্থ: ${bnNum(r.failed)}`;
    toast("SMS প্রসেস সম্পন্ন হয়েছে।");
    loadSmsLogs();
  } catch (err) { toast(err.message, true); }
});

$("#userForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/users", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(e.target))) });
    e.target.reset();
    toast("নতুন ব্যবহারকারী তৈরি হয়েছে।");
    loadUsers();
  } catch (err) { toast(err.message, true); }
});

$("#downloadBackupBtn").onclick = async () => {
  try {
    const res = await fetch("/api/backup", { headers: { Authorization: "Bearer " + token } });
    if (!res.ok) throw new Error("ব্যাকআপ ডাউনলোড ব্যর্থ হয়েছে।");
    const blob = await res.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `mosque-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast("ব্যাকআপ ডাউনলোড শুরু হয়েছে।");
  } catch (err) { toast(err.message, true); }
};

$("#quickFridayBtn").onclick = () => {
  setFridayTransactionPreset();
  toast("শুক্রবারের আদায়ের তথ্য ফর্মে সেট করা হয়েছে — এখন টাকার পরিমাণ লিখে সংরক্ষণ করুন।");
};
$("#txTypeFilter").addEventListener("change", renderTransactionsTable);

$("#dashGoFridayEntryBtn").onclick = async () => {
  showPage("transactions");
  setFridayTransactionPreset();
};

$("#dashGoDueListBtn").onclick = () => {
  showPage("members");
  switchMemberTab("due");
};

$("#payDueAmountInput").addEventListener("input", updatePayDueCalc);
$("#payDueForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  try {
    let resultInvoice = null;
    if (data.member_id) {
      const res = await api(`/members/${data.member_id}/pay-previous-due`, {
        method: "POST",
        body: JSON.stringify({
          add_amount: Number(data.add_amount),
          payment_method: data.payment_method,
          date: data.date,
          note: data.note
        })
      });
      resultInvoice = res.invoice;
    } else if (data.invoice_id) {
      resultInvoice = await api(`/invoices/${data.invoice_id}/pay`, {
        method: "POST",
        body: JSON.stringify({
          add_amount: Number(data.add_amount),
          payment_method: data.payment_method,
          date: data.date,
          note: data.note
        })
      });
    }
    closeModal("payDueModal");
    toast("বকেয়া পরিশোধ সম্পন্ন হয়েছে!");
    loadInvoices();
    if (!$("#page-members").classList.contains("hidden")) await loadMembers();
    if (resultInvoice) openInvoiceModal(resultInvoice);
  } catch (err) {
    toast(err.message, true);
  }
});

$("#refreshAuditBtn").onclick = loadAuditLogs;
$("#printA4Btn").onclick = () => triggerPrint("A4");
$("#print80Btn").onclick = () => triggerPrint("80mm");
$("#modalPayDueBtn").onclick = () => { if (activeInvoice) payDueInvoice(activeInvoice.id); };
$("#closeInvoiceModal").onclick = () => {
  $("#invoiceModal").classList.add("hidden");
  document.body.classList.remove("print-80mm");
};

const closeNameModal = () => $("#mosqueNameModal").classList.add("hidden");
$("#openMosqueNameModal").onclick = () => {
  fillForm($("#quickMosqueNameForm"), {
    mosque_name: appSettings.mosque_name || "ইসলামিয়া জামে মসজিদ",
    mosque_motto: appSettings.mosque_motto || "সত্যের পথে, শান্তির বার্তা"
  });
  $("#mosqueNameModal").classList.remove("hidden");
};
$("#closeMosqueNameModal").onclick = closeNameModal;
$("#cancelMosqueNameModal").onclick = closeNameModal;
$("#quickMosqueNameForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  await submitSettingsForm(e.target, "মসজিদের নাম পরিবর্তন ও সংরক্ষণ হয়েছে।");
  closeNameModal();
});

if (token) showApp();
