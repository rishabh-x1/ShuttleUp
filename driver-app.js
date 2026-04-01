import { auth, db } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  collection,
  onSnapshot,
  query,
  where,
  doc,
  setDoc,
  getDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { campusMap } from "./firebase-config.js";

const STOP_NAMES = ["P Block","M Block","Q Block","L Block","K Block","Mech Building","Electronics Tower","DMB","Chem Labs","Research Park","Comp Labs","Library"];
const STOP_OFFSETS = {};
STOP_NAMES.forEach((name, i) => {
  const a = (i / Math.max(STOP_NAMES.length, 1)) * Math.PI * 2;
  const r = 0.0028;
  STOP_OFFSETS[name] = [Math.cos(a) * r, Math.sin(a) * r];
});

function stopLatLng(name) {
  const o = STOP_OFFSETS[name] || [0, 0];
  return [campusMap.lat + o[0], campusMap.lng + o[1]];
}

let driverShuttleId = "S4";
let unsubWaiting = null;
let unsubOnboard = null;

let editMode = false;
let isOnline = true;
let breakDuration = 10 * 60;
let breakInterval = null;
let onBreak = false;
let shiftSeconds = 3 * 3600 + 24 * 60;

let leafletMap = null;
let googleMapInstance = null;
let mapReady = false;

function el(id) { return document.getElementById(id); }
function goToScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  el(id).classList.add("active");
  if (leafletMap && id === "screen-dashboard") {
    setTimeout(() => { try { leafletMap.invalidateSize(); } catch (_) {} }, 200);
  }
}
function goToNav() { goToScreen("screen-nav"); }
function goToDashboard() { goToScreen("screen-dashboard"); }

function toggleEditMode() {
  editMode = !editMode;
  const btn = el("edit-btn");
  const saveWrap = el("save-btn-wrap");
  const fields = [["profile-name-display", "profile-name-input"], ["email-display", "email-input"], ["route-display", "route-input"]];
  if (editMode) {
    btn.innerHTML = '<span class="material-symbols-outlined text-[15px]">close</span> Cancel';
    btn.classList.replace("bg-[#9b3f00]", "bg-[#5c5b5b]");
    fields.forEach(([d, i]) => { el(d).classList.add("hidden"); el(i).classList.remove("hidden"); });
    saveWrap.classList.remove("hidden");
  } else {
    btn.innerHTML = '<span class="material-symbols-outlined text-[15px]">edit</span> Edit';
    btn.classList.replace("bg-[#5c5b5b]", "bg-[#9b3f00]");
    fields.forEach(([d, i]) => { el(d).classList.remove("hidden"); el(i).classList.add("hidden"); });
    saveWrap.classList.add("hidden");
  }
}

async function saveProfile() {
  el("dash-route-label").textContent = `Route: ${el("route-input").value || "—"}`;
  const nm = el("profile-name-input").value;
  el("profile-name-display").innerHTML = `<h2 class="font-['Plus_Jakarta_Sans'] font-extrabold text-xl text-white leading-tight">${nm}</h2>`;
  el("email-display").textContent = el("email-input").value;
  el("route-display").textContent = el("route-input").value;
  const user = auth.currentUser;
  if (user) {
    await setDoc(doc(db, "users", user.uid), {
      role: "driver",
      shuttleId: driverShuttleId,
      profile: { name: el("profile-name-input").value, email: el("email-input").value, route: el("route-input").value },
      updatedAt: serverTimestamp()
    }, { merge: true });
  }
  toggleEditMode();
}

function setOnlineState(online) {
  isOnline = online;
  const icon = el("status-icon"), iconSymbol = el("status-icon-symbol"), label = el("status-label"), activeStatus = el("active-status");
  const mrIcon = el("myride-status-icon"), mrIconSymbol = el("myride-status-icon-symbol"), mrLabel = el("myride-status-label");
  if (online) {
    icon.style.backgroundColor = "#ff7a2c"; iconSymbol.textContent = "toggle_on"; label.textContent = "Online"; label.style.color = "#2f2e2e";
    activeStatus.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-[#004be2] animate-pulse"></span> Active - In Route'; activeStatus.style.color = "#004be2";
    mrIcon.style.backgroundColor = "#ff7a2c"; mrIconSymbol.textContent = "toggle_on"; mrLabel.textContent = "Online"; mrLabel.style.color = "#2f2e2e";
  } else {
    icon.style.backgroundColor = "#5c5b5b"; iconSymbol.textContent = "toggle_off"; label.textContent = "Offline"; label.style.color = "#5c5b5b";
    activeStatus.innerHTML = '<span class="w-1.5 h-1.5 rounded-full bg-[#5c5b5b]"></span> Offline'; activeStatus.style.color = "#5c5b5b";
    mrIcon.style.backgroundColor = "#5c5b5b"; mrIconSymbol.textContent = "toggle_off"; mrLabel.textContent = "Offline"; mrLabel.style.color = "#5c5b5b";
  }
}
function toggleStatus() { setOnlineState(!isOnline); }

function selectBreak(btn, mins) {
  document.querySelectorAll("#break-picker button").forEach((b) => {
    b.classList.remove("border-[#ff7a2c]", "bg-[#ff7a2c]/5", "text-[#9b3f00]");
    b.classList.add("border-[#eae7e7]", "text-[#5c5b5b]");
  });
  btn.classList.add("border-[#ff7a2c]", "bg-[#ff7a2c]/5", "text-[#9b3f00]");
  btn.classList.remove("border-[#eae7e7]", "text-[#5c5b5b]");
  breakDuration = mins * 60;
  if (!onBreak) el("break-countdown").textContent = `${String(mins).padStart(2, "0")}:00`;
}
function endBreak() {
  onBreak = false;
  setOnlineState(true);
  el("break-countdown").classList.add("hidden");
  el("break-btn").innerHTML = '<span class="material-symbols-outlined text-base" style="font-variation-settings:\'FILL\' 1;">pause_circle</span> Start Break';
  el("break-btn").classList.replace("bg-[#5c5b5b]", "bg-[#9b3f00]");
}
function toggleBreak() {
  const btn = el("break-btn"), cd = el("break-countdown"), banner = el("break-banner");
  if (!onBreak) {
    onBreak = true;
    setOnlineState(false);
    let remaining = breakDuration;
    cd.classList.remove("hidden");
    btn.innerHTML = '<span class="material-symbols-outlined text-base" style="font-variation-settings:\'FILL\' 1;">play_circle</span> End Break';
    btn.classList.replace("bg-[#9b3f00]", "bg-[#5c5b5b]");
    banner.classList.add("hidden");
    breakInterval = setInterval(() => {
      remaining -= 1;
      cd.textContent = `${String(Math.floor(remaining / 60)).padStart(2, "0")}:${String(remaining % 60).padStart(2, "0")}`;
      if (remaining <= 0) { clearInterval(breakInterval); endBreak(); }
    }, 1000);
  } else { clearInterval(breakInterval); endBreak(); }
}

function pinHtml(count, color) {
  const border = color === "green" ? "#1ea853" : "#d93025";
  const fill = border;
  return `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);">
    <div style="min-width:22px;text-align:center;background:#fff;border:2px solid ${border};border-radius:999px;padding:2px 8px;font-weight:900;font-size:12px;color:#222;box-shadow:0 2px 8px rgba(0,0,0,.2);line-height:1.2;margin-bottom:3px">${count}</div>
    <div style="width:16px;height:16px;border-radius:50%;background:${fill};border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.25)"></div>
  </div>`;
}

function loadGoogleMapsScript(key) {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.maps) return resolve();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}`;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Google Maps failed to load"));
    document.head.appendChild(s);
  });
}

async function ensureMap() {
  if (mapReady) return;
  const host = el("map-canvas");
  if (!host) return;

  const key = (campusMap.googleMapsApiKey || "").trim();
  const center = { lat: campusMap.lat, lng: campusMap.lng };
  const z = campusMap.zoom || 16;

  if (key) {
    try {
      await loadGoogleMapsScript(key);
      googleMapInstance = new google.maps.Map(host, {
        center,
        zoom: z,
        disableDefaultUI: true,
        gestureHandling: "greedy",
        mapTypeControl: false
      });
      mapReady = true;
      return;
    } catch (e) {
      console.warn(e);
      host.innerHTML = "";
    }
  }

  const L = window.L;
  if (!L) {
    host.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;background:#e8e4e0;color:#666;font-size:12px;padding:12px;text-align:center">Map library missing</div>';
    return;
  }
  leafletMap = L.map(host, { zoomControl: false, attributionControl: true }).setView([campusMap.lat, campusMap.lng], z);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(leafletMap);
  mapReady = true;
  setTimeout(() => { try { leafletMap.invalidateSize(); } catch (_) {} }, 300);
}

function clearMapMarkers() {
  if (leafletMap && leafletMap._shuttleMarkers) {
    leafletMap._shuttleMarkers.forEach((m) => { try { leafletMap.removeLayer(m); } catch (_) {} });
    leafletMap._shuttleMarkers = [];
  }
  if (googleMapInstance && googleMapInstance._shuttleMarkers) {
    googleMapInstance._shuttleMarkers.forEach((m) => { try { m.setMap(null); } catch (_) {} });
    googleMapInstance._shuttleMarkers = [];
  }
}

function renderMapMarkers(greenCounts, redCounts) {
  if (!mapReady) return;
  clearMapMarkers();

  if (leafletMap && window.L) {
    if (!leafletMap._shuttleMarkers) leafletMap._shuttleMarkers = [];
    const L = window.L;
    const add = (stop, count, kind) => {
      if (!count) return;
      const [lat, lng] = stopLatLng(stop);
      const icon = L.divIcon({
        className: "shuttle-demand-pin",
        html: pinHtml(count, kind === "pickup" ? "green" : "red"),
        iconSize: [44, 52],
        iconAnchor: [22, 52]
      });
      const m = L.marker([lat, lng], { icon }).addTo(leafletMap);
      m.bindTooltip(`${kind === "pickup" ? "Pickup" : "Drop"} · ${stop}`, { direction: "top", offset: [0, -40] });
      leafletMap._shuttleMarkers.push(m);
    };
    Object.entries(greenCounts).forEach(([s, c]) => add(s, c, "pickup"));
    Object.entries(redCounts).forEach(([s, c]) => add(s, c, "drop"));
    return;
  }

  if (googleMapInstance && window.google) {
    if (!googleMapInstance._shuttleMarkers) googleMapInstance._shuttleMarkers = [];
    const addG = (stop, count, kind) => {
      if (!count) return;
      const [plat, plng] = stopLatLng(stop);
      const marker = new google.maps.Marker({
        position: { lat: plat, lng: plng },
        map: googleMapInstance,
        label: { text: String(count), color: "#111111", fontSize: "11px", fontWeight: "bold" },
        icon: {
          path: google.maps.SymbolPath.CIRCLE,
          scale: 9,
          fillColor: kind === "pickup" ? "#1ea853" : "#d93025",
          fillOpacity: 1,
          strokeColor: "#ffffff",
          strokeWeight: 2
        },
        title: `${kind === "pickup" ? "Waiting pickup" : "Drop-off"} ${stop} · ${count}`
      });
      googleMapInstance._shuttleMarkers.push(marker);
    };
    Object.entries(greenCounts).forEach(([s, c]) => addG(s, c, "pickup"));
    Object.entries(redCounts).forEach(([s, c]) => addG(s, c, "drop"));
  }
}

function sortEntries(countsObj) {
  return Object.entries(countsObj)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function initialLetter(s) {
  const t = (s || "?").trim();
  return t ? t[0].toUpperCase() : "?";
}

function renderPendingList(rows) {
  const wrap = el("dash-pending-list");
  if (!wrap) return;
  if (!rows.length) {
    wrap.innerHTML = `<div class="text-center text-[#5c5b5b] text-xs py-8 px-4 bg-white rounded-xl border border-[#eae7e7]">No students waiting at pickups right now.</div>`;
    return;
  }
  wrap.innerHTML = rows.map(([stop, count], idx) => {
    const hi = idx === 0;
    return `<div class="bg-white p-4 rounded-xl border-l-4 ${hi ? "border-[#9b3f00] shadow-sm" : "border-[#afacac] shadow-sm"} flex items-center justify-between">
      <div class="flex items-center gap-3">
        <div class="w-11 h-11 rounded-xl ${hi ? "bg-[#ff7a2c]/10" : "bg-[#eae7e7]"} flex items-center justify-center">
          <span class="font-bold text-lg ${hi ? "text-[#9b3f00]" : "text-[#5c5b5b]"}">${initialLetter(stop)}</span>
        </div>
        <div>
          <p class="font-bold text-sm text-[#2f2e2e]">${stop}</p>
          <p class="text-[11px] text-[#5c5b5b]">Waiting for any shuttle · pickup</p>
        </div>
      </div>
      <div class="text-right">
        <div class="flex items-center gap-1 ${hi ? "bg-[#9b3f00]/5 px-2.5 py-1 rounded-full border border-[#9b3f00]/10" : "bg-[#eae7e7] px-2.5 py-1 rounded-full"}">
          <span class="material-symbols-outlined text-[14px] ${hi ? "text-[#9b3f00]" : "text-[#5c5b5b]"}" style="font-variation-settings:'FILL' 1;">person</span>
          <span class="text-sm font-extrabold ${hi ? "text-[#9b3f00]" : "text-[#5c5b5b]"}">${count}</span>
        </div>
        <p class="text-[9px] mt-1 font-bold ${hi ? "text-[#004be2]" : "text-[#5c5b5b] opacity-60"} uppercase tracking-tighter">${hi ? "Busiest" : "Queue"}</p>
      </div>
    </div>`;
  }).join("");
}

function renderOnboardList(rows) {
  const wrap = el("dash-onboard-list");
  if (!wrap) return;
  if (!rows.length) {
    wrap.innerHTML = `<div class="p-4 text-center text-[#5c5b5b] text-xs bg-white rounded-lg">Nobody on board for <strong>${driverShuttleId}</strong> yet. Students appear here after they enter your shuttle code.</div>`;
    return;
  }
  wrap.innerHTML = rows.map(([stop, count], i) => `<div class="flex items-center justify-between p-3.5 ${i % 2 === 0 ? "bg-white" : "bg-[#eae7e7]"} rounded-lg">
    <div class="flex items-center gap-2.5">
      <span class="material-symbols-outlined ${i % 2 === 0 ? "text-[#004be2]" : "text-[#5c5b5b]"} text-lg">location_on</span>
      <span class="font-semibold text-sm">${stop}</span>
    </div>
    <div class="flex items-center gap-3">
      <span class="font-bold text-sm ${i % 2 === 0 ? "text-[#004be2]" : "text-[#5c5b5b]"}">${count} ${count === 1 ? "student" : "students"}</span>
    </div>
  </div>`).join("");
}

function updateDashboard(waitingDocs, onboardDocs) {
  const green = {};
  waitingDocs.forEach((d) => {
    const p = d.pickup;
    if (p) green[p] = (green[p] || 0) + 1;
  });
  const red = {};
  onboardDocs.forEach((d) => {
    const drop = d.drop;
    if (drop) red[drop] = (red[drop] || 0) + 1;
  });

  renderMapMarkers(green, red);

  const sortedPickups = sortEntries(green);
  const totalWaiting = waitingDocs.length;
  const pendingEl = el("dash-pending-total");
  if (pendingEl) pendingEl.textContent = `${totalWaiting} student${totalWaiting !== 1 ? "s" : ""} waiting at pickups`;

  const nextTitle = el("dash-next-pickup-title");
  const nextSub = el("dash-next-pickup-sub");
  const bar = el("dash-next-pickup-bar");
  const pctEl = el("dash-next-pickup-pct");
  if (sortedPickups.length) {
    const [topStop, topN] = sortedPickups[0];
    if (nextTitle) nextTitle.textContent = topStop;
    if (nextSub) nextSub.textContent = `${topN} waiting here · highest demand`;
    const maxOther = sortedPickups.length > 1 ? sortedPickups[1][1] : 0;
    const denom = Math.max(topN + maxOther, topN, 1);
    const pct = Math.round((topN / denom) * 100);
    if (bar) bar.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
  } else {
    if (nextTitle) nextTitle.textContent = "—";
    if (nextSub) nextSub.textContent = "No pickup demand yet";
    if (bar) bar.style.width = "0%";
    if (pctEl) pctEl.textContent = "0%";
  }

  renderPendingList(sortedPickups);

  const sortedDrops = sortEntries(red);
  const onboardN = onboardDocs.length;
  const sumEl = el("dash-onboard-summary");
  if (sumEl) sumEl.textContent = `${onboardN} on ${driverShuttleId} · grouped by drop-off`;
  renderOnboardList(sortedDrops);

  const fare = onboardN * 20;
  const fareAmount = el("fare-amount");
  if (fareAmount) fareAmount.textContent = fare.toLocaleString("en-IN");
  const meta = el("dash-fare-meta");
  if (meta) meta.textContent = `Live · ${onboardN} boarded × ₹20`;
}

function teardownListeners() {
  if (unsubWaiting) { unsubWaiting(); unsubWaiting = null; }
  if (unsubOnboard) { unsubOnboard(); unsubOnboard = null; }
}

function wireRealtimeDemand() {
  teardownListeners();
  const waitingQ = query(collection(db, "demands"), where("status", "==", "waiting"));
  const onboardQ = query(collection(db, "demands"), where("status", "==", "onboard"), where("shuttleId", "==", driverShuttleId));
  let waitingDocs = [];
  let onboardDocs = [];
  const redraw = () => {
    updateDashboard(waitingDocs, onboardDocs);
  };
  unsubWaiting = onSnapshot(waitingQ, (snap) => { waitingDocs = snap.docs.map((d) => d.data()); redraw(); });
  unsubOnboard = onSnapshot(onboardQ, (snap) => { onboardDocs = snap.docs.map((d) => d.data()); redraw(); });
}

function boot() {
  Object.assign(window, { toggleEditMode, saveProfile, toggleStatus, goToScreen, goToNav, goToDashboard, selectBreak, toggleBreak });
  setInterval(() => {
    shiftSeconds += 1;
    const h = Math.floor(shiftSeconds / 3600);
    const m = Math.floor((shiftSeconds % 3600) / 60);
    const timer = el("shift-timer");
    if (timer) timer.textContent = `${h}h ${String(m).padStart(2, "0")}m`;
  }, 1000);

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      teardownListeners();
      document.body.innerHTML = '<div style="font-family:system-ui;padding:24px;text-align:center;max-width:360px;margin:40px auto;"><p style="color:#555;">Open <strong>index.html</strong> and log in as a driver first.</p></div>';
      return;
    }
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().role !== "driver") {
      document.body.innerHTML = '<div style="font-family:system-ui;padding:24px;text-align:center;"><p>This account is not a driver.</p><p style="margin-top:8px;font-size:14px;color:#666;">Use the main app with a driver account.</p></div>';
      return;
    }
    const sid = snap.data().shuttleId || "S4";
    driverShuttleId = typeof sid === "string" ? sid.toUpperCase() : "S4";
    const dashLabel = el("dash-shuttle-label");
    if (dashLabel) dashLabel.textContent = `Shuttle ${driverShuttleId}`;
    const prof = snap.data().profile || {};
    const route = prof.route || "Campus loop";
    const routeEl = el("dash-route-label");
    if (routeEl) routeEl.textContent = `Route: ${route}`;
    const rd = el("route-display"), ri = el("route-input");
    if (rd) rd.textContent = route;
    if (ri) ri.value = route;
    const pni = el("profile-name-input"), pnd = el("profile-name-display");
    if (prof.name && pni) pni.value = prof.name;
    if (prof.name && pnd) pnd.innerHTML = `<h2 class="font-['Plus_Jakarta_Sans'] font-extrabold text-xl text-white leading-tight">${prof.name}</h2>`;
    const ed = el("email-display"), ei = el("email-input");
    if (prof.email && ed) ed.textContent = prof.email;
    if (prof.email && ei) ei.value = prof.email;

    await ensureMap();
    wireRealtimeDemand();
  });
}

boot();
