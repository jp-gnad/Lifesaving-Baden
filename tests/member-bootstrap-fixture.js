// Test-only transport: the unmodified production entrypoints still initialize
// auth, roles, profile forms and each feature. No real Firebase SDK is loaded.
(function () {
  "use strict";
  const launchOptions = new URLSearchParams(window.parent.location.search);
  if (launchOptions.get("launch") === "1") document.documentElement.classList.add("app-launching");
  const uid = "bootstrap-admin", records = new Map(), listeners = new Set();
  const stamp = (value = new Date()) => ({ toDate: () => new Date(value), toMillis: () => +new Date(value) });
  const now = stamp(), year = new Date().getFullYear();
  const profile = { firstName: "Anna", lastName: "Baden", displayName: "Anna Baden", email: "anna@example.test", role: "admin", dlrgBranch: "Baden", birthDate: "2001-02-03", gender: "weiblich" };
  if (["standard", "athlete", "trainer", "organizer", "admin"].includes(launchOptions.get("role"))) profile.role = launchOptions.get("role");
  if (launchOptions.get("fresh") === "1") window.sessionStorage.removeItem(`lifesaving-baden:member-view:${uid}`);
  if (launchOptions.get("preview") === "1") {
    window.sessionStorage.setItem(`lifesaving-baden:member-view:${uid}`, JSON.stringify({ version: 1, uid, checkedAt: Date.now(),
      role: "admin", profile: { ...profile, displayName: "Anna Baden" } }));
  }
  if (launchOptions.get("cached") === "1") {
    // Seed only this fixture's account, to exercise pre-network menu counts.
    window.sessionStorage.setItem(`lifesaving-baden:user-doc:${uid}`, JSON.stringify({ uid, cachedAt: Date.now(),
      data: { ...profile, birthDate: "", gender: "" } }));
  } else {
    window.sessionStorage.removeItem(`lifesaving-baden:user-doc:${uid}`);
  }
  records.set(`users/${uid}`, profile);
  const profileReads = [];
  if (launchOptions.has("results")) {
    const athleteId = "A" + "a".repeat(32);
    const latest = "W" + "a".repeat(32), earlier = "W" + "b".repeat(32);
    profile.archiveAthleteId = athleteId;
    records.set(`statsCompetitions/${earlier}`, { name: "Sprint-Cup", date: "2025-09-01", phaseCount: 1 });
    records.set(`statsCompetitions/${latest}`, { name: "Herbstmeisterschaft", date: "2026-11-14", phaseCount: 2 });
    records.set("statsDisciplines/D002", { name: "50m Retten", sortOrder: 2 });
    const result = (id, data) => records.set(`statsResults/${id}`, { athleteId, ageGroup: "25", lsc: 987.654, ...data });
    result("preliminary", { competitionId: latest, round: 1, classification: "3Kampf", place: 5, overallPoints: 2500,
      disciplines: { D002: { place: 3, timeMs: 34860, points: 843, status: "OK" } } });
    result("final", { competitionId: latest, round: 2, classification: "3Kampf", place: 2, overallPoints: 2750,
      disciplines: { D002: { rankingStatus: "AK", timeMs: 34660, points: 0, status: "DQ", faultCode: "R17" } } });
    result("single", { competitionId: earlier, round: 1, classification: "Einzelkampf", place: 1, overallPoints: 650,
      disciplines: { D002: { place: 1, timeMs: 35000, points: 650, status: "OK" } } });
    result("other", { athleteId: "A" + "b".repeat(32), competitionId: latest, round: 1, ageGroup: "Standard" });
    window.fixtureProfileReads = profileReads;
    window.fixtureUnlinkArchive = () => { delete records.get(`users/${uid}`).archiveAthleteId; };
  }
  if (launchOptions.get("registrations") === "1") {
    records.set("users/new-account", { firstName: "Neu", lastName: "Baden", role: "standard", adminReviewPending: true });
    records.set("users/new-with-request", { firstName: "Neu", lastName: "Antrag", role: "standard", adminReviewPending: true,
      personLinkStatus: "requested", personLinkRequest: { status: "requested" } });
  }
  records.set(`clubProfiles/${uid}`, { role: "admin", name: "Anna Baden", personId: "", birthYear: 2001, gender: "w", organization: "Baden" });
  records.set("clubs/testclub", { name: "DLRG Testclub", status: "active", responsibilityVersion: 2, needsResponsible: false, managerIds: [uid], createdAt: now, updatedAt: now });
  records.set(`clubs/testclub/people/account_${uid}`, { accountUid: uid, personId: "", name: "Anna Baden", birthYear: 2001, gender: "w", organization: "Baden", activeYears: [year, year + 1], createdAt: now, updatedAt: now,
    swimSilver: null, swimGold: null, rescueBronze: null, rescueSilver: null, rescueGold: null, combinedExercise: null, healthDeclaration: null });
  records.set(`clubAccounts/${uid}`, { clubIds: ["testclub"] });
  records.set(`users/${uid}/worktimeSettings/preferences`, { organizations: ["Baden", "Testclub", ""] });
  records.set("clubDirectory/testclub", { name: "DLRG Testclub" });
  const publish = () => queueMicrotask(() => listeners.forEach((listener) => listener()));
  const valueOf = (value) => value?.toMillis ? value.toMillis() : value;
  const snapshot = (path) => ({ id: path.split("/").pop(), exists: records.has(path), data: () => records.get(path), ref: doc(path), metadata: { fromCache: false } });
  function listen(read, options, receive) {
    const callback = typeof options === "function" ? options : receive;
    const listener = () => callback(read());
    listeners.add(listener); queueMicrotask(listener);
    return () => listeners.delete(listener);
  }
  function save(path, data, merge) {
    const next = merge ? { ...records.get(path) } : {};
    for (const [key, value] of Object.entries(data)) {
      if (value === deletion) delete next[key]; else next[key] = value;
    }
    records.set(path, next);
  }
  function doc(path) { return {
    path, id: path.split("/").pop(), collection: (name) => collection(`${path}/${name}`),
    get: async () => {
      if (path.startsWith("stats")) profileReads.push({ path });
      if (path === `users/${uid}`) {
        await new Promise((resolve) => setTimeout(resolve, Number(launchOptions.get("delay")) || 0));
        if (launchOptions.get("fail") === "1") throw Object.assign(new Error("Lokaler Testfehler"), { code: "permission-denied" });
      }
      return snapshot(path);
    },
    set: async (data, options) => { save(path, data, options?.merge); publish(); },
    onSnapshot: (options, receive) => listen(() => snapshot(path), options, receive),
  }; }
  function collection(path, filters = [], limit = Infinity, cursor = null, sort = "__name__", direction = "asc") {
    const compare = (left, right) => {
      const a = valueOf(sort === "__name__" ? left.id : left.data()[sort]), b = valueOf(sort === "__name__" ? right.id : right.data()[sort]);
      return (a < b ? -1 : a > b ? 1 : left.id.localeCompare(right.id)) * (direction === "desc" ? -1 : 1);
    };
    const read = () => ({ metadata: { fromCache: false }, get size() { return this.docs.length; }, docs: [...records.keys()]
      .filter((key) => key.startsWith(`${path}/`) && key.split("/").length === path.split("/").length + 1)
      .filter((key) => filters.every(([field, op, value]) => {
        const actual = field === "__name__" ? key.split("/").pop() : records.get(key)[field], a = valueOf(actual), b = valueOf(value);
        return op === "array-contains" ? actual.includes(value) : op === "in" ? value.includes(actual)
          : op === ">=" ? a >= b : op === ">" ? a > b : op === "<" ? a < b : op === "<=" ? a <= b : a === b;
      })).map(snapshot).sort(compare).filter((entry) => !cursor || compare(entry, cursor) > 0).slice(0, limit) });
    return { doc: (id = `new-${Date.now()}`) => doc(`${path}/${id}`),
      get: async () => {
        if (path.startsWith("stats")) profileReads.push({ path, filters, limit });
        return read();
      }, onSnapshot: (options, receive) => listen(read, options, receive),
      where: (field, op, value) => collection(path, [...filters, [field, op, value]], limit, cursor, sort, direction),
      limit: (size) => collection(path, filters, size, cursor, sort, direction),
      orderBy: (field, order = "asc") => collection(path, filters, limit, cursor, field, order),
      startAfter: (value) => collection(path, filters, limit, value, sort, direction),
    };
  }
  const db = { collection, async runTransaction(action) {
    const writes = [];
    const result = await action({ get: async (ref) => snapshot(ref.path),
      set: (ref, data, options) => writes.push(() => save(ref.path, data, options?.merge)),
      update: (ref, data) => writes.push(() => save(ref.path, data, true)), delete: (ref) => writes.push(() => records.delete(ref.path)),
    });
    writes.forEach((write) => write()); publish(); return result;
  } };
  const user = { uid, email: profile.email, displayName: profile.displayName, emailVerified: true, providerData: [{ providerId: "password" }],
    reload: async () => {}, getIdTokenResult: async () => ({ claims: {} }), getIdToken: async () => "local-test-token",
    updateProfile: async (data) => Object.assign(user, data),
  };
  const auth = { currentUser: user, setPersistence: async () => {}, onAuthStateChanged(receive) { queueMicrotask(() => receive(user)); return () => {}; } };
  const firebaseAuth = () => auth;
  firebaseAuth.Auth = { Persistence: { LOCAL: "local" } };
  const deletion = Symbol("delete");
  const firestore = () => db;
  firestore.FieldValue = { serverTimestamp: () => stamp(), delete: () => deletion };
  firestore.Timestamp = { fromDate: stamp };
  firestore.FieldPath = { documentId: () => "__name__" };
  window.firebase = { apps: [{}], auth: firebaseAuth, firestore };
  window.firebaseConfig = { projectId: "demo-member-bootstrap" };
  window.isFirebaseConfigured = true;
  // srcdoc has an inherited origin but cannot replace its URL with an HTTP
  // path. Preserve the application's hash routing inside this test document.
  for (const method of ["replaceState", "pushState"]) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (state, title, url) => original(state, title,
      url == null ? undefined : `${window.location.href.split("#")[0]}${new URL(url, document.baseURI).hash}`);
  }
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(input, document.baseURI);
    if (url.origin === window.parent.location.origin) return originalFetch(input, options);
    if (url.hostname === "firestore.googleapis.com" && url.pathname.endsWith(":runAggregationQuery")) {
      const where = JSON.parse(options.body).structuredAggregationQuery.structuredQuery.where;
      const matches = (data, filter) => {
        if (!filter) return true;
        if (filter.compositeFilter) return filter.compositeFilter.filters.some((part) => matches(data, part));
        const { field, value } = filter.fieldFilter;
        return field.fieldPath.split(".").reduce((entry, key) => entry?.[key], data) === (value.booleanValue ?? value.stringValue);
      };
      const count = [...records].filter(([path, data]) => /^users\/[^/]+$/.test(path) && matches(data, where)).length;
      return Promise.resolve(new Response(JSON.stringify([{ result: { aggregateFields: { total: { integerValue: String(count) } } } }]), { status: 200, headers: { "Content-Type": "application/json" } }));
    }
    return Promise.reject(new Error("Externe Zugriffe sind in dieser lokalen Fixture gesperrt."));
  };
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || link.getAttribute("href").startsWith("#")) return;
    event.preventDefault();
  }, true);
})();
