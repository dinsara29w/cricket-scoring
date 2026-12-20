// Firebase connection — same project/database as the original app (cricket-6f153).
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getFirestore, collection, doc, setDoc, getDoc, getDocs, deleteDoc,
  onSnapshot, query, orderBy, writeBatch,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyBbEnnqWqUjyFDi6mA3xPIvr6Sb9i8v4r4",
  authDomain: "cricket-6f153.firebaseapp.com",
  projectId: "cricket-6f153",
  storageBucket: "cricket-6f153.firebasestorage.app",
  messagingSenderId: "640804300631",
  appId: "1:640804300631:web:c67343383b634a4135c012",
  measurementId: "G-YDL86SZ185",
};

const db = getFirestore(initializeApp(firebaseConfig));

// ---- liveMatches/{matchId} ----
export const saveLive = (m) => setDoc(doc(db, "liveMatches", String(m.matchId)), m);
export const deleteLive = (id) => deleteDoc(doc(db, "liveMatches", String(id)));
export const watchLive = (id, cb) =>
  onSnapshot(doc(db, "liveMatches", String(id)), (s) => cb(s.exists() ? s.data() : null));
export const watchLiveList = (cb) =>
  onSnapshot(collection(db, "liveMatches"), (s) =>
    cb(s.docs.map((d) => d.data()).sort((a, b) => b.lastUpdated - a.lastUpdated)));

// ---- matches/{autoId} ----
export async function listMatches() {
  const s = await getDocs(query(collection(db, "matches"), orderBy("timestamp", "desc")));
  return s.docs.map((d) => ({ _id: d.id, ...d.data() }));
}
export async function getMatch(id) {
  const s = await getDoc(doc(db, "matches", id));
  return s.exists() ? { _id: s.id, ...s.data() } : null;
}

// ---- innings/{autoId} ----
export async function listInnings() {
  const s = await getDocs(collection(db, "innings"));
  return s.docs.map((d) => d.data());
}

// Finishing a match: write matches + one innings doc per batting life, then drop the live doc.
export async function archiveMatch(m, matchDoc, lives) {
  const batch = writeBatch(db);
  const ref = doc(collection(db, "matches"));
  batch.set(ref, matchDoc);
  for (const l of lives) batch.set(doc(collection(db, "innings")), l);
  batch.delete(doc(db, "liveMatches", String(m.matchId)));
  await batch.commit();
  return ref.id;
}
