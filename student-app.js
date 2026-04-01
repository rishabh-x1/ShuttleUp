import { auth, db } from "./firebase.js";
import {
  doc,
  setDoc,
  getDoc,
  addDoc,
  updateDoc,
  writeBatch,
  collection,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { studentWalletUpiId } from "./firebase-config.js";

const STOPS = ["P Block","M Block","Q Block","L Block","K Block","Mech Building","Electronics Tower","DMB","Chem Labs","Research Park","Comp Labs","Library"];
const STOP_ICONS = {"Mech Building":"🏢","Electronics Tower":"🔬","Comp Labs":"🏛️","Library":"📚","P Block":"🅿️","M Block":"🏗️","Q Block":"🔷","L Block":"🔵","K Block":"🟠","DMB":"🏫","Chem Labs":"🧪","Research Park":"🏘️"};
const VALID_CODE = /^S\d{1,3}$/i;

let uid = null;
let rideUnsub = null;
let state = { pickup: "P Block", drop: null, sheetMode: null, lastRideId: null, rides: [] };

function el(id) { return document.getElementById(id); }
function showToast(msg) {
  const t = el("toast");
  if (!t) return;
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}

function setScreen(id) {
  document.querySelectorAll("#layout-student .screen").forEach((s) => s.classList.remove("active"));
  const target = el(id);
  if (target) target.classList.add("active");
}
function switchTab(tab) {
  if (tab === "book") setScreen("screen-book");
  else if (tab === "wallet") { renderWallet(); setScreen("screen-wallet"); }
  else if (tab === "profile") { renderProfile(); setScreen("screen-profile"); }
}

function openSheet(mode) {
  state.sheetMode = mode;
  el("sheet-title").textContent = mode === "pickup" ? "Select Pickup Point" : "Select Destination";
  const list = el("stop-list");
  list.innerHTML = "";
  STOPS.forEach((s) => {
    const cur = mode === "pickup" ? state.pickup : state.drop;
    const div = document.createElement("div");
    div.className = "stop-opt" + (s === cur ? " selected" : "");
    div.innerHTML = `<span>${STOP_ICONS[s] || "📍"} ${s}</span>${s === cur ? '<span class="stop-check">✓</span>' : ""}`;
    div.onclick = () => selectStop(s);
    list.appendChild(div);
  });
  el("sheet").classList.add("show");
}
function selectStop(v) {
  if (state.sheetMode === "pickup") {
    state.pickup = v;
    el("pickup-label").textContent = v;
  } else {
    state.drop = v;
    el("drop-label").textContent = v;
    document.querySelectorAll(".quick-chip").forEach((c) => c.classList.toggle("active", c.querySelector(".quick-chip-label").textContent === v));
  }
  closeSheet();
  if (state.drop && state.pickup !== state.drop) saveWaitingDemand().catch(() => {});
}
function closeSheet(e) {
  const panel = document.querySelector("#sheet .sheet");
  if (!e || !panel || !panel.contains(e.target)) el("sheet").classList.remove("show");
}
function quickSelect(btn, val) {
  document.querySelectorAll(".quick-chip").forEach((c) => c.classList.remove("active"));
  btn.classList.add("active");
  state.drop = val;
  el("drop-label").textContent = val;
  if (state.drop && state.pickup !== state.drop) saveWaitingDemand().catch(() => {});
}
function goToCodeScreen() {
  if (!state.drop) return showToast("Please select a destination first");
  if (state.pickup === state.drop) return showToast("Pickup and drop cannot be the same");
  el("summary-pickup").textContent = state.pickup;
  el("summary-drop").textContent = state.drop;
  el("shuttle-code").value = "";
  setScreen("screen-code");
}
function goBack() { setScreen("screen-book"); }

function profileInput() {
  return {
    name: el("prof-name").value.trim(),
    roll: el("prof-roll").value.trim(),
    block: el("prof-block").value.trim()
  };
}

async function saveWaitingDemand() {
  if (!uid) return;
  await setDoc(doc(db, "demands", uid), {
    studentUid: uid,
    pickup: state.pickup,
    drop: state.drop,
    shuttleId: null,
    boarded: false,
    status: "waiting",
    updatedAt: serverTimestamp()
  }, { merge: true });
}

async function confirmCode() {
  const shuttleId = el("shuttle-code").value.trim().toUpperCase();
  if (!shuttleId) return showToast("Please enter a shuttle code");
  if (!VALID_CODE.test(shuttleId)) return showToast("Invalid shuttle code");
  if (!uid) return showToast("Please wait, connecting...");

  const p = profileInput();
  await setDoc(doc(db, "users", uid), { role: "student", profile: p, updatedAt: serverTimestamp() }, { merge: true });
  await setDoc(doc(db, "demands", uid), {
    studentUid: uid,
    pickup: state.pickup,
    drop: state.drop,
    shuttleId,
    boarded: true,
    status: "onboard",
    updatedAt: serverTimestamp()
  }, { merge: true });

  const ref = await addDoc(collection(db, "rides"), {
    studentUid: uid,
    studentName: p.name || "Unknown",
    studentRoll: p.roll || "Unknown",
    pickup: state.pickup,
    drop: state.drop,
    shuttleId,
    fare: 20,
    paymentStatus: "unpaid",
    status: "active",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });
  state.lastRideId = ref.id;
  el("confirmed-shuttle").textContent = shuttleId;
  el("confirmed-route").textContent = `${state.pickup} → ${state.drop} · Tracking live`;
  el("conf-pickup").textContent = state.pickup;
  el("conf-drop").textContent = state.drop;
  el("conf-shuttle-id").textContent = shuttleId;
  setScreen("screen-confirmed");
}

async function cancelCurrentRide() {
  if (!uid) return;
  await setDoc(doc(db, "demands", uid), { status: "cancelled", boarded: false, updatedAt: serverTimestamp() }, { merge: true });
  if (state.lastRideId) {
    await updateDoc(doc(db, "rides", state.lastRideId), { status: "cancelled", updatedAt: serverTimestamp() });
  }
  resetAll();
  showToast("Ride cancelled");
}

function resetAll() {
  state = { ...state, pickup: "P Block", drop: null, sheetMode: null, lastRideId: null };
  el("pickup-label").textContent = "P Block";
  el("drop-label").textContent = "Select destination";
  document.querySelectorAll(".quick-chip").forEach((c) => c.classList.remove("active"));
  setScreen("screen-book");
}

function copyUPI() {
  const id = studentWalletUpiId;
  navigator.clipboard.writeText(id).catch(() => {});
  showToast(`UPI ID copied · ${id}`);
}

function isRideUnpaid(r) {
  return r.paymentStatus !== "paid" && r.status !== "cancelled";
}

async function markRidePaid(rideId) {
  if (!uid || !rideId) return;
  try {
    await updateDoc(doc(db, "rides", rideId), { paymentStatus: "paid", updatedAt: serverTimestamp() });
    showToast("Marked paid ✓");
  } catch (err) {
    console.error(err);
    showToast("Could not update — check connection or rules");
  }
}

async function markAllUnpaidRidesPaid() {
  if (!uid) return;
  const unpaid = state.rides.filter(isRideUnpaid);
  if (!unpaid.length) {
    showToast("No unpaid rides");
    return;
  }
  try {
    let batch = writeBatch(db);
    let n = 0;
    for (const r of unpaid) {
      batch.update(doc(db, "rides", r.id), { paymentStatus: "paid", paidAt: serverTimestamp(), updatedAt: serverTimestamp() });
      n++;
      if (n === 400) {
        await batch.commit();
        batch = writeBatch(db);
        n = 0;
      }
    }
    if (n > 0) await batch.commit();
    showToast("All dues marked paid ✓");
  } catch (err) {
    console.error(err);
    showToast("Could not update — check connection or rules");
  }
}

function updateProfilePreview() {
  const { name, roll } = profileInput();
  const initials = name ? name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() : "UNI";
  ["prof-avatar-big", "prof-avatar-sm", "conf-avatar"].forEach((id) => { if (el(id)) el(id).textContent = initials; });
  el("prof-name-display").textContent = name || "Your Name";
  el("prof-roll-display").textContent = roll || "Roll number not set";
}

function updateBookGreeting() {
  const first = profileInput().name.split(" ")[0] || "";
  el("book-greeting").textContent = first ? `Hey, ${first} 🚌` : "Book a Ride 🚌";
}

async function saveProfile() {
  if (!uid) return;
  const p = profileInput();
  await setDoc(doc(db, "users", uid), { role: "student", profile: p, updatedAt: serverTimestamp() }, { merge: true });
  updateProfilePreview();
  updateBookGreeting();
  showToast("Profile saved ✓");
}

function renderWallet() {
  const rides = state.rides;
  const body = el("wallet-body");
  const upi = studentWalletUpiId;
  if (!rides.length) {
    body.innerHTML = `<div class="empty-wallet"><div class="empty-wallet-icon">🎟️</div><div class="empty-wallet-title">No rides yet</div><div class="empty-wallet-sub">Your completed rides and payment history will appear here.</div></div>`;
    return;
  }
  const unpaid = rides.filter(isRideUnpaid);
  const totalDue = unpaid.reduce((sum, r) => sum + (r.fare || 20), 0);
  let html = `<div class="balance-card"><div><div class="balance-label">Amount Due</div><div class="balance-amount">₹${totalDue}</div><div class="balance-sub">${unpaid.length} unpaid ride${unpaid.length !== 1 ? "s" : ""}</div></div><div class="balance-icon">💸</div></div>`;
  const upiRef = unpaid.length
    ? `Pay ₹${totalDue} · ${unpaid.length} unpaid ride${unpaid.length !== 1 ? "s" : ""}`
    : "Default UPI for fares · no pending dues";
  html += `<div><div class="section-label">Pay via UPI</div><div class="upi-card"><div><div class="upi-label">UPI ID</div><div class="upi-id">${escapeHtml(upi)}</div><div class="upi-ref">${escapeHtml(upiRef)}</div></div><button type="button" class="upi-copy" onclick="copyUPI()">Copy ID</button></div></div>`;
  if (unpaid.length) {
    html += `<button type="button" class="confirm-btn" onclick="markAllUnpaidRidesPaid()" style="margin-top:10px">I've paid — mark all ₹${totalDue} as paid</button>`;
  }
  html += `<div><div class="section-label">Ride History · ${rides.length} ride${rides.length !== 1 ? "s" : ""}</div><div style="display:flex;flex-direction:column;gap:8px">`;
  [...rides].reverse().forEach((r) => {
    const paid = !isRideUnpaid(r);
    const d = r.createdAt?.toDate ? r.createdAt.toDate() : new Date();
    const dateStr = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) + " · " + d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
    const paidBtn = !paid
      ? `<button type="button" class="upi-copy" style="margin-top:8px;width:100%" onclick="markRidePaid('${r.id}')">Mark paid</button>`
      : "";
    html += `<div class="ride-card"><div class="ride-left"><div class="ride-route">${r.pickup} → ${r.drop}</div><div class="ride-meta">🚌 ${r.shuttleId} · ${dateStr}</div></div><div class="ride-right" style="align-items:flex-end"><div class="ride-fare">₹${r.fare || 20}</div><span class="${paid ? "badge-paid" : "badge-unpaid"}">${paid ? "Paid" : "Unpaid"}</span>${paidBtn}</div></div>`;
  });
  html += "</div></div>";
  body.innerHTML = html;
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

function renderProfile() {
  el("prof-total-rides").textContent = String(state.rides.length);
  const spent = state.rides.filter((r) => r.paymentStatus === "paid").reduce((sum, r) => sum + (r.fare || 20), 0);
  el("prof-total-spent").textContent = `₹${spent}`;
}

async function loadProfile() {
  if (!uid) return;
  const snap = await getDoc(doc(db, "users", uid));
  const p = snap.exists() ? (snap.data().profile || {}) : {};
  el("prof-name").value = p.name || "";
  el("prof-roll").value = p.roll || "";
  el("prof-block").value = p.block || "";
  updateProfilePreview();
  updateBookGreeting();
}

function expose() {
  Object.assign(window, {
    switchTab, openSheet, closeSheet, quickSelect, goToCodeScreen, goBack, confirmCode,
    cancelCurrentRide, resetAll, copyUPI, updateProfilePreview, saveProfile,
    markRidePaid, markAllUnpaidRidesPaid
  });
}

export async function initStudentSession() {
  const u = auth.currentUser;
  if (!u) return;
  uid = u.uid;
  expose();
  await loadProfile();
  const q = query(collection(db, "rides"), where("studentUid", "==", uid), orderBy("createdAt", "asc"));
  if (rideUnsub) rideUnsub();
  rideUnsub = onSnapshot(q, (snap) => {
    state.rides = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderProfile();
    if (el("screen-wallet")?.classList.contains("active")) renderWallet();
  });
  if (state.pickup && state.drop) saveWaitingDemand().catch(() => {});
}

export function teardownStudentSession() {
  if (rideUnsub) { rideUnsub(); rideUnsub = null; }
  uid = null;
  state = { pickup: "P Block", drop: null, sheetMode: null, lastRideId: null, rides: [] };
}
