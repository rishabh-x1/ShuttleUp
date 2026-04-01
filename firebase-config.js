// Replace with your Firebase project's web config.
// You can copy from Firebase console > Project settings > General > Your apps
export const firebaseConfig = {
  apiKey: "AIzaSyC_DHq2wbdnRkJLOAJuvpLGXWmb21K4q18",
  authDomain: "shuttleupp.firebaseapp.com",
  projectId: "shuttleupp",
  storageBucket: "shuttleupp.firebasestorage.app",
  messagingSenderId: "983169647611",
  appId: "1:983169647611:web:1d508bc2ebdda84a15415e"
};

/** Real map: set lat/lng to your campus. Leave googleMapsApiKey empty to use OpenStreetMap (free). Add a Maps JavaScript API key to use Google Maps instead. */
export const campusMap = {
  lat: 12.9712,
  lng: 79.1681,
  zoom: 16,
  googleMapsApiKey: ""
};

/** Shown in student wallet for UPI payments (change to your real campus VPA when ready). */
export const studentWalletUpiId = "defaultupiid";
