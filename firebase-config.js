import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAnalytics, isSupported } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-analytics.js";
import {
  getAuth, GoogleAuthProvider, RecaptchaVerifier, signInWithPhoneNumber, signInWithPopup,
  onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, increment, Timestamp, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCV6hMm8FoCIx-qzEButxPrGikDqLOPx1Q",
  authDomain: "myjoli.firebaseapp.com",
  projectId: "myjoli",
  storageBucket: "myjoli.firebasestorage.app",
  messagingSenderId: "388969216372",
  appId: "1:388969216372:web:033f057f6e8965f0d91421",
  measurementId: "G-XHVP9S9N34"
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

isSupported().then(ok => { if (ok) getAnalytics(app); }).catch(() => {});

export {
  RecaptchaVerifier, signInWithPhoneNumber, signInWithPopup, onAuthStateChanged, signOut,
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  query, where, onSnapshot, increment, Timestamp, serverTimestamp
};
