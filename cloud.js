// cloud.js
// Optional cloud sync via the user's own Firebase project (Firestore).
// Nothing here runs unless the user pastes in a Firebase config and clicks
// "Connect" — until then Folio runs entirely on localStorage (see app.js).

const CONFIG_KEY = "folio_firebase_config";
const SDK_VERSION = "10.14.1";

let firebaseApp = null;
let db = null;
let auth = null;
let currentUid = null;
let unsubscribe = null;

async function loadSdk() {
  const [{ initializeApp }, firestore, authMod] = await Promise.all([
    import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-app.js`),
    import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-firestore.js`),
    import(`https://www.gstatic.com/firebasejs/${SDK_VERSION}/firebase-auth.js`),
  ]);
  return { initializeApp, firestore, authMod };
}

export function getSavedConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function isConnected() {
  return !!db && !!currentUid;
}

export async function connect(configObj) {
  const { initializeApp, firestore, authMod } = await loadSdk();
  const {
    getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot,
  } = firestore;
  const { getAuth, signInAnonymously, onAuthStateChanged } = authMod;

  firebaseApp = initializeApp(configObj, "folio-" + Date.now());
  db = getFirestore(firebaseApp);
  auth = getAuth(firebaseApp);

  await new Promise((resolve, reject) => {
    signInAnonymously(auth).catch(reject);
    onAuthStateChanged(auth, (user) => {
      if (user) {
        currentUid = user.uid;
        resolve();
      }
    });
  });

  localStorage.setItem(CONFIG_KEY, JSON.stringify(configObj));

  // Stash the modular fns for later calls without re-importing.
  cloud._fns = { collection, doc, setDoc, deleteDoc, onSnapshot };
  return true;
}

const cloud = { _fns: null };

function expensesCollection() {
  const { collection } = cloud._fns;
  return collection(db, "folio_users", currentUid, "expenses");
}

export function watchExpenses(callback) {
  if (!isConnected()) return () => {};
  const { onSnapshot } = cloud._fns;
  if (unsubscribe) unsubscribe();
  unsubscribe = onSnapshot(expensesCollection(), (snap) => {
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
    callback(items);
  });
  return unsubscribe;
}

export async function pushExpense(expense) {
  if (!isConnected()) return;
  const { doc, setDoc } = cloud._fns;
  const ref = doc(expensesCollection(), expense.id);
  await setDoc(ref, expense);
}

export async function removeExpense(id) {
  if (!isConnected()) return;
  const { doc, deleteDoc } = cloud._fns;
  await deleteDoc(doc(expensesCollection(), id));
}

export function disconnect() {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  firebaseApp = null;
  db = null;
  auth = null;
  currentUid = null;
  localStorage.removeItem(CONFIG_KEY);
}

export async function tryAutoConnect() {
  const saved = getSavedConfig();
  if (!saved) return false;
  try {
    await connect(saved);
    return true;
  } catch (e) {
    console.warn("Folio: auto cloud-connect failed", e);
    return false;
  }
}
