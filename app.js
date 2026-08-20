// app.js — Folio, a cloud-syncable expense ledger.
// Storage: localStorage by default; mirrors to Firestore when cloud sync
// is connected (see cloud.js). All rendering is plain DOM, no framework.

import * as Cloud from "./cloud.js";

/* ---------------------------------------------------------------
   State
   --------------------------------------------------------------- */
const LS = {
  expenses: "folio_expenses",
  categories: "folio_categories",
  budgets: "folio_budgets",
  currency: "folio_currency",
};

const DEFAULT_CATEGORIES = [
  "Food", "Transport", "Housing", "Utilities",
  "Shopping", "Health", "Entertainment", "Other",
];

let state = {
  expenses: loadJSON(LS.expenses, []),
  categories: loadJSON(LS.categories, DEFAULT_CATEGORIES),
  budgets: loadJSON(LS.budgets, {}),
  currency: localStorage.getItem(LS.currency) || "₹",
  editingId: null,
  cloudOn: false,
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function persist(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}
function uid() {
  return "e_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

/* ---------------------------------------------------------------
   DOM refs
   --------------------------------------------------------------- */
const $ = (sel) => document.querySelector(sel);

const form = $("#expenseForm");
const fAmount = $("#fAmount");
const fDate = $("#fDate");
const fCategory = $("#fCategory");
const fPayment = $("#fPayment");
const fDesc = $("#fDesc");
const submitBtn = $("#submitBtn");
const cancelEditBtn = $("#cancelEdit");

const ledgerBody = $("#ledgerBody");
const ledgerEmptyHint = $("#ledgerEmptyHint");
const searchBox = $("#searchBox");
const filterMonth = $("#filterMonth");
const filterCategory = $("#filterCategory");
const filteredTotalEl = $("#filteredTotal");

const statMonth = $("#statMonth");
const statMonthName = $("#statMonthName");
const statWeek = $("#statWeek");
const statDailyAvg = $("#statDailyAvg");
const statTopCat = $("#statTopCat");
const statTopCatAmt = $("#statTopCatAmt");
const statCount = $("#statCount");

const budgetList = $("#budgetList");
const currencyPrefix = $("#currencyPrefix");

const settingsModal = $("#settingsModal");
const openSettingsBtn = $("#openSettings");
const connectCloudBtn = $("#connectCloud");
const disconnectCloudBtn = $("#disconnectCloud");
const firebaseConfigInput = $("#firebaseConfigInput");
const cloudConnectedView = $("#cloudConnectedView");
const cloudFormView = $("#cloudFormView");
const currencySelect = $("#currencySelect");
const categoryManageList = $("#categoryManageList");
const newCategoryInput = $("#newCategoryInput");
const addCategoryBtn = $("#addCategoryBtn");

const syncDot = $("#syncDot");
const syncLabel = $("#syncLabel");

/* ---------------------------------------------------------------
   Formatting helpers
   --------------------------------------------------------------- */
function money(n) {
  const v = Number(n) || 0;
  return state.currency + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function moneyShort(n) {
  const v = Number(n) || 0;
  return state.currency + Math.round(v).toLocaleString();
}
function fmtDate(iso) {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
}
function monthKey(iso) {
  return iso.slice(0, 7); // YYYY-MM
}

/* ---------------------------------------------------------------
   Rendering: form category options
   --------------------------------------------------------------- */
function renderCategoryOptions() {
  fCategory.innerHTML = state.categories
    .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
    .join("");
  filterCategory.innerHTML =
    `<option value="">All categories</option>` +
    state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
}

function renderCategoryManageList() {
  categoryManageList.innerHTML = state.categories
    .map(
      (c) => `
    <div class="category-manage-row" data-cat="${escapeHtml(c)}">
      <span>${escapeHtml(c)}</span>
      <button type="button" class="btn--danger-text" data-remove-cat="${escapeHtml(c)}">Remove</button>
    </div>`
    )
    .join("");
}

/* ---------------------------------------------------------------
   Rendering: month filter options (derived from data)
   --------------------------------------------------------------- */
function renderMonthOptions() {
  const months = Array.from(new Set(state.expenses.map((e) => monthKey(e.date)))).sort().reverse();
  const current = filterMonth.value;
  filterMonth.innerHTML =
    `<option value="">All months</option>` +
    months
      .map((m) => {
        const label = new Date(m + "-02").toLocaleDateString(undefined, { month: "long", year: "numeric" });
        return `<option value="${m}">${label}</option>`;
      })
      .join("");
  if (months.includes(current)) filterMonth.value = current;
}

/* ---------------------------------------------------------------
   Escaping
   --------------------------------------------------------------- */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/* ---------------------------------------------------------------
   Ledger table + filtering
   --------------------------------------------------------------- */
function getFilteredExpenses() {
  const q = searchBox.value.trim().toLowerCase();
  const m = filterMonth.value;
  const c = filterCategory.value;
  return state.expenses
    .filter((e) => (q ? e.desc.toLowerCase().includes(q) : true))
    .filter((e) => (m ? monthKey(e.date) === m : true))
    .filter((e) => (c ? e.category === c : true))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt));
}

function folioNumber(expense) {
  const ordered = [...state.expenses].sort((a, b) => a.createdAt - b.createdAt);
  const idx = ordered.findIndex((e) => e.id === expense.id);
  return String(idx + 1).padStart(5, "0");
}

function renderLedger() {
  const rows = getFilteredExpenses();
  ledgerEmptyHint.hidden = rows.length > 0;
  ledgerBody.innerHTML = rows
    .map((e) => `
      <tr data-id="${e.id}">
        <td class="cell-date">${fmtDate(e.date)}</td>
        <td class="cell-desc">
          <strong>${escapeHtml(e.desc)}</strong>
          <div class="row-actions">
            <button type="button" class="edit" data-edit="${e.id}">Edit</button>
            <button type="button" class="del" data-del="${e.id}">Delete</button>
          </div>
        </td>
        <td><span class="tag">${escapeHtml(e.category)}</span></td>
        <td>${escapeHtml(e.payment || "—")}</td>
        <td class="cell-amount">${money(e.amount)}</td>
        <td class="cell-folio">No. ${folioNumber(e)}</td>
      </tr>
    `)
    .join("");

  const total = rows.reduce((s, e) => s + Number(e.amount), 0);
  filteredTotalEl.textContent = money(total);
}

/* ---------------------------------------------------------------
   Summary stats
   --------------------------------------------------------------- */
function renderStats() {
  const now = new Date();
  const thisMonthKey = now.toISOString().slice(0, 7);
  const monthTotal = state.expenses
    .filter((e) => monthKey(e.date) === thisMonthKey)
    .reduce((s, e) => s + Number(e.amount), 0);

  statMonth.textContent = moneyShort(monthTotal);
  statMonthName.textContent = now.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  const weekAgo = new Date(now);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekTotal = state.expenses
    .filter((e) => new Date(e.date + "T00:00:00") >= weekAgo)
    .reduce((s, e) => s + Number(e.amount), 0);
  statWeek.textContent = moneyShort(weekTotal);
  statDailyAvg.textContent = Math.round(weekTotal / 7).toLocaleString();

  const byCat = {};
  state.expenses.forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount); });
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
  statTopCat.textContent = top ? top[0] : "—";
  statTopCatAmt.textContent = top ? moneyShort(top[1]) + " total" : "No entries yet";

  statCount.textContent = state.expenses.length;
}

/* ---------------------------------------------------------------
   Budgets
   --------------------------------------------------------------- */
function renderBudgets() {
  const now = new Date();
  const thisMonthKey = now.toISOString().slice(0, 7);
  const spentByCat = {};
  state.expenses
    .filter((e) => monthKey(e.date) === thisMonthKey)
    .forEach((e) => { spentByCat[e.category] = (spentByCat[e.category] || 0) + Number(e.amount); });

  budgetList.innerHTML = state.categories
    .map((cat) => {
      const spent = spentByCat[cat] || 0;
      const budget = Number(state.budgets[cat]) || 0;
      const pct = budget > 0 ? Math.min(100, (spent / budget) * 100) : spent > 0 ? 100 : 0;
      const over = budget > 0 && spent > budget;
      return `
        <div class="budget-item" data-cat="${escapeHtml(cat)}">
          <div class="budget-item__top">
            <span class="budget-item__name">${escapeHtml(cat)}</span>
            <span class="budget-item__amt">${moneyShort(spent)}${budget ? " / " + moneyShort(budget) : ""}</span>
          </div>
          <div class="budget-item__bar"><div class="budget-item__fill${over ? " over" : ""}" style="width:${pct}%"></div></div>
          <div class="budget-item__set">
            <label for="budget-${cssId(cat)}">Monthly limit</label>
            <input type="number" min="0" step="1" id="budget-${cssId(cat)}" value="${budget || ""}" placeholder="none" data-budget-input="${escapeHtml(cat)}">
          </div>
        </div>`;
    })
    .join("");
}
function cssId(s) { return String(s).replace(/[^a-z0-9]/gi, "_"); }

/* ---------------------------------------------------------------
   Charts
   --------------------------------------------------------------- */
let categoryChartInst = null;
let trendChartInst = null;

const PALETTE = ["#2F6F5E", "#B08D57", "#A13D2B", "#5C7A8A", "#8C6D9E", "#C8974B", "#4B5A50", "#6E8E4E"];

function renderCategoryChart() {
  const byCat = {};
  state.expenses.forEach((e) => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount); });
  const labels = Object.keys(byCat);
  const data = Object.values(byCat);

  $("#chartEmptyHint").hidden = labels.length > 0;
  $("#categoryChart").style.display = labels.length > 0 ? "block" : "none";
  if (!labels.length) return;

  if (categoryChartInst) categoryChartInst.destroy();
  categoryChartInst = new Chart($("#categoryChart"), {
    type: "doughnut",
    data: {
      labels,
      datasets: [{ data, backgroundColor: labels.map((_, i) => PALETTE[i % PALETTE.length]), borderWidth: 2, borderColor: "#FFFFFF" }],
    },
    options: {
      plugins: {
        legend: { position: "bottom", labels: { boxWidth: 10, font: { family: "Inter", size: 11 }, color: "#4B5A50" } },
        tooltip: { callbacks: { label: (ctx) => ` ${ctx.label}: ${money(ctx.raw)}` } },
      },
      cutout: "62%",
    },
  });
}

function renderTrendChart() {
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push(d.toISOString().slice(0, 7));
  }
  const totals = months.map((m) =>
    state.expenses.filter((e) => monthKey(e.date) === m).reduce((s, e) => s + Number(e.amount), 0)
  );
  const labels = months.map((m) => new Date(m + "-02").toLocaleDateString(undefined, { month: "short" }));

  if (trendChartInst) trendChartInst.destroy();
  trendChartInst = new Chart($("#trendChart"), {
    type: "bar",
    data: {
      labels,
      datasets: [{ data: totals, backgroundColor: "#2F6F5E", borderRadius: 4, maxBarThickness: 36 }],
    },
    options: {
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (ctx) => ` ${money(ctx.raw)}` } } },
      scales: {
        y: { beginAtZero: true, grid: { color: "#E5E9DF" }, ticks: { color: "#8A968C", font: { size: 10 } } },
        x: { grid: { display: false }, ticks: { color: "#4B5A50", font: { family: "Inter", size: 11 } } },
      },
    },
  });
}

/* ---------------------------------------------------------------
   Full re-render
   --------------------------------------------------------------- */
function renderAll() {
  renderMonthOptions();
  renderLedger();
  renderStats();
  renderBudgets();
  renderCategoryChart();
  renderTrendChart();
}

/* ---------------------------------------------------------------
   CRUD
   --------------------------------------------------------------- */
function addOrUpdateExpense(payload) {
  if (state.editingId) {
    const idx = state.expenses.findIndex((e) => e.id === state.editingId);
    if (idx > -1) {
      state.expenses[idx] = { ...state.expenses[idx], ...payload };
      syncOut(state.expenses[idx]);
    }
    state.editingId = null;
    submitBtn.textContent = "Add to ledger";
    cancelEditBtn.hidden = true;
  } else {
    const expense = { id: uid(), createdAt: Date.now(), ...payload };
    state.expenses.push(expense);
    syncOut(expense);
  }
  persist(LS.expenses, state.expenses);
  renderAll();
}

function deleteExpense(id) {
  state.expenses = state.expenses.filter((e) => e.id !== id);
  persist(LS.expenses, state.expenses);
  if (state.cloudOn) Cloud.removeExpense(id);
  renderAll();
}

function syncOut(expense) {
  if (state.cloudOn) Cloud.pushExpense(expense);
}

/* ---------------------------------------------------------------
   Form handling
   --------------------------------------------------------------- */
form.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const payload = {
    amount: parseFloat(fAmount.value),
    date: fDate.value,
    category: fCategory.value,
    payment: fPayment.value,
    desc: fDesc.value.trim(),
  };
  if (!payload.desc || !(payload.amount > 0)) return;
  addOrUpdateExpense(payload);
  form.reset();
  fDate.value = todayIso();
  fAmount.focus();
});

cancelEditBtn.addEventListener("click", () => {
  state.editingId = null;
  form.reset();
  fDate.value = todayIso();
  submitBtn.textContent = "Add to ledger";
  cancelEditBtn.hidden = true;
});

ledgerBody.addEventListener("click", (ev) => {
  const delId = ev.target.getAttribute("data-del");
  const editId = ev.target.getAttribute("data-edit");
  if (delId) {
    if (confirm("Delete this entry from the ledger?")) deleteExpense(delId);
  } else if (editId) {
    const e = state.expenses.find((x) => x.id === editId);
    if (!e) return;
    fAmount.value = e.amount;
    fDate.value = e.date;
    fCategory.value = e.category;
    fPayment.value = e.payment || "Card";
    fDesc.value = e.desc;
    state.editingId = editId;
    submitBtn.textContent = "Save changes";
    cancelEditBtn.hidden = false;
    fAmount.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
});

[searchBox, filterMonth, filterCategory].forEach((el) =>
  el.addEventListener("input", renderLedger)
);

budgetList.addEventListener("change", (ev) => {
  const cat = ev.target.getAttribute("data-budget-input");
  if (!cat) return;
  const val = parseFloat(ev.target.value);
  if (val > 0) state.budgets[cat] = val;
  else delete state.budgets[cat];
  persist(LS.budgets, state.budgets);
  renderBudgets();
});

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

/* ---------------------------------------------------------------
   CSV export
   --------------------------------------------------------------- */
$("#exportBtn").addEventListener("click", () => {
  const rows = getFilteredExpenses();
  const header = ["Date", "Description", "Category", "Payment", "Amount"];
  const lines = [header.join(",")].concat(
    rows.map((e) =>
      [e.date, csvEscape(e.desc), csvEscape(e.category), csvEscape(e.payment || ""), e.amount].join(",")
    )
  );
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `folio-ledger-${todayIso()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});
function csvEscape(s) {
  const str = String(s ?? "");
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

/* ---------------------------------------------------------------
   Settings modal: cloud sync, currency, categories
   --------------------------------------------------------------- */
openSettingsBtn.addEventListener("click", () => {
  currencySelect.value = state.currency;
  renderCategoryManageList();
  settingsModal.showModal();
});

connectCloudBtn.addEventListener("click", async () => {
  let cfg;
  try {
    cfg = JSON.parse(firebaseConfigInput.value);
  } catch {
    alert("That doesn't look like valid JSON. Paste the Firebase config object as-is.");
    return;
  }
  connectCloudBtn.textContent = "Connecting…";
  connectCloudBtn.disabled = true;
  try {
    await Cloud.connect(cfg);
    onCloudConnected();
  } catch (e) {
    console.error(e);
    alert("Couldn't connect. Check the config values and that Firestore + Anonymous auth are enabled in your Firebase project.");
  } finally {
    connectCloudBtn.textContent = "Connect";
    connectCloudBtn.disabled = false;
  }
});

disconnectCloudBtn.addEventListener("click", () => {
  Cloud.disconnect();
  state.cloudOn = false;
  cloudConnectedView.hidden = true;
  cloudFormView.hidden = false;
  setSyncBadge(false);
});

function onCloudConnected() {
  state.cloudOn = true;
  cloudConnectedView.hidden = false;
  cloudFormView.hidden = true;
  setSyncBadge(true);

  // Push anything currently local, then subscribe for live merges.
  state.expenses.forEach((e) => Cloud.pushExpense(e));
  Cloud.watchExpenses((cloudItems) => {
    state.expenses = cloudItems;
    persist(LS.expenses, state.expenses);
    renderAll();
  });
}

function setSyncBadge(on) {
  syncDot.className = "dot " + (on ? "dot--cloud" : "dot--local");
  syncLabel.textContent = on ? "Synced to cloud" : "Working locally";
}

currencySelect.addEventListener("change", () => {
  state.currency = currencySelect.value;
  localStorage.setItem(LS.currency, state.currency);
  currencyPrefix.textContent = state.currency;
  renderAll();
});

addCategoryBtn.addEventListener("click", () => {
  const name = newCategoryInput.value.trim();
  if (!name || state.categories.includes(name)) return;
  state.categories.push(name);
  persist(LS.categories, state.categories);
  newCategoryInput.value = "";
  renderCategoryOptions();
  renderCategoryManageList();
  renderBudgets();
});

categoryManageList.addEventListener("click", (ev) => {
  const cat = ev.target.getAttribute("data-remove-cat");
  if (!cat) return;
  if (state.expenses.some((e) => e.category === cat)) {
    if (!confirm(`"${cat}" is used by existing entries. Remove it from the category list anyway?`)) return;
  }
  state.categories = state.categories.filter((c) => c !== cat);
  delete state.budgets[cat];
  persist(LS.categories, state.categories);
  persist(LS.budgets, state.budgets);
  renderCategoryOptions();
  renderCategoryManageList();
  renderBudgets();
});

/* ---------------------------------------------------------------
   Boot
   --------------------------------------------------------------- */
async function boot() {
  fDate.value = todayIso();
  currencyPrefix.textContent = state.currency;
  renderCategoryOptions();
  renderAll();

  const reconnected = await Cloud.tryAutoConnect();
  if (reconnected) onCloudConnected();
}
boot();
