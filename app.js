import { auth, db } from "./firebase.js";
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { initStudentSession, teardownStudentSession } from "./student-app.js";

const layoutAuth = () => document.getElementById("layout-auth");
const layoutStudent = () => document.getElementById("layout-student");
const layoutDriver = () => document.getElementById("layout-driver");
const driverFrame = () => document.getElementById("driver-frame");
const authError = () => document.getElementById("auth-error");

function showAuth() {
  layoutAuth().style.display = "flex";
  layoutStudent().style.display = "none";
  layoutDriver().style.display = "none";
  if (driverFrame()) driverFrame().src = "about:blank";
}

function showStudent() {
  layoutAuth().style.display = "none";
  layoutStudent().style.display = "flex";
  layoutDriver().style.display = "none";
  if (driverFrame()) driverFrame().src = "about:blank";
}

function showDriver() {
  layoutAuth().style.display = "none";
  layoutStudent().style.display = "none";
  layoutDriver().style.display = "flex";
  const f = driverFrame();
  if (f && (f.src === "about:blank" || !String(f.src).includes("driver-mobile.html"))) {
    f.src = "driver-mobile.html";
  }
}

function setAuthError(msg) {
  const el = authError();
  if (el) { el.textContent = msg || ""; el.style.display = msg ? "block" : "none"; }
}

function getRole() {
  const r = document.querySelector('input[name="auth-role"]:checked');
  return r ? r.value : "student";
}

/** Returns normalized shuttle id or null if invalid / empty. */
function parseSignUpShuttleId(raw) {
  const t = String(raw || "").trim().toUpperCase();
  if (!t) return null;
  return /^S\d{1,3}$/.test(t) ? t : null;
}

async function handleSignUp(e) {
  e.preventDefault();
  setAuthError("");
  const email = document.getElementById("auth-email-up").value.trim();
  const password = document.getElementById("auth-password-up").value;
  const confirm = document.getElementById("auth-confirm").value;
  const role = getRole();
  const shuttleRaw = document.getElementById("auth-shuttle")?.value || "";
  if (!email || !password) return setAuthError("Enter email and password.");
  if (password.length < 6) return setAuthError("Password must be at least 6 characters.");
  if (password !== confirm) return setAuthError("Passwords do not match.");
  let driverShuttleId = null;
  if (role === "driver") {
    driverShuttleId = parseSignUpShuttleId(shuttleRaw);
    if (!driverShuttleId) {
      return setAuthError("Drivers must enter a shuttle code (e.g. S2, S7, S12). Use a unique code for each vehicle.");
    }
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await setDoc(doc(db, "users", cred.user.uid), {
      role,
      email,
      shuttleId: driverShuttleId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  } catch (err) {
    setAuthError(err.message || "Sign up failed.");
  }
}

async function handleSignIn(e) {
  e.preventDefault();
  setAuthError("");
  const email = document.getElementById("auth-email-in").value.trim();
  const password = document.getElementById("auth-password-in").value;
  if (!email || !password) return setAuthError("Enter email and password.");
  try {
    await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    setAuthError(err.message || "Sign in failed.");
  }
}

async function handleSignOut() {
  teardownStudentSession();
  try {
    await signOut(auth);
  } catch (_) {}
  showAuth();
}

function toggleAuthMode() {
  const signInForm = document.getElementById("form-signin");
  const signUpForm = document.getElementById("form-signup");
  const toggle = document.getElementById("auth-mode-toggle");
  const isSignUpHidden = signUpForm.classList.contains("hidden");
  if (isSignUpHidden) {
    signUpForm.classList.remove("hidden");
    signInForm.classList.add("hidden");
    toggle.textContent = "Already have an account? Log in";
  } else {
    signUpForm.classList.add("hidden");
    signInForm.classList.remove("hidden");
    toggle.textContent = "Need an account? Sign up";
  }
  const wrap = document.getElementById("auth-shuttle-wrap");
  if (wrap) wrap.style.display = !signUpForm.classList.contains("hidden") && getRole() === "driver" ? "block" : "none";
  setAuthError("");
}

function onRoleChange() {
  const wrap = document.getElementById("auth-shuttle-wrap");
  const signUpVisible = !document.getElementById("form-signup").classList.contains("hidden");
  if (wrap) wrap.style.display = signUpVisible && getRole() === "driver" ? "block" : "none";
}

let lastUid = null;
let lastRole = null;

onAuthStateChanged(auth, async (user) => {
  setAuthError("");
  if (!user) {
    teardownStudentSession();
    lastUid = null;
    lastRole = null;
    showAuth();
    return;
  }

  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists()) {
    setAuthError("Profile missing. Complete sign up or contact admin.");
    await signOut(auth);
    return;
  }

  const data = snap.data();
  const role = data.role === "driver" ? "driver" : "student";

  if (lastUid === user.uid && lastRole === role) {
    if (role === "student") showStudent();
    else showDriver();
    return;
  }

  lastUid = user.uid;
  lastRole = role;

  if (role === "student") {
    teardownStudentSession();
    showStudent();
    await initStudentSession();
  } else {
    teardownStudentSession();
    showDriver();
  }
});

document.getElementById("form-signin")?.addEventListener("submit", handleSignIn);
document.getElementById("form-signup")?.addEventListener("submit", handleSignUp);
document.getElementById("auth-mode-toggle")?.addEventListener("click", (e) => { e.preventDefault(); toggleAuthMode(); });
document.querySelectorAll('input[name="auth-role"]').forEach((r) => r.addEventListener("change", onRoleChange));

window.signOutApp = handleSignOut;
window.toggleAuthMode = toggleAuthMode;

showAuth();
