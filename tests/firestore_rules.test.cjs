const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const host = process.env.FIRESTORE_EMULATOR_HOST;
if (host && !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) {
  throw new Error("Rules tests require a local emulator.");
}
const enabled = Boolean(host);
let env;
let sdk;
let initializeTestEnvironment;
let assertSucceeds;
let assertFails;
before(async () => {
  if (!enabled) return;
  ({ initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing"));
  sdk = require("firebase/firestore");
  sdk.setLogLevel("silent");
  env = await initializeTestEnvironment({
    projectId: "demo-lifesaving-baden",
    firestore: { rules: fs.readFileSync(path.join(__dirname, "../firestore.rules"), "utf8") },
  });
});
after(async () => { await env?.cleanup(); });

const timestampFields = () => ({ createdAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp() });
const participant = () => ({ name: "Testperson", birthYear: 5, ageGroup: "Offen", gender: "male", organization: "Baden", ...timestampFields() });
const result = () => ({
  discipline: "normal", participantId: "p", participantIds: ["p"],
  participant: { id: "p", name: "Testperson", birthYear: 5, ageGroup: "Offen", gender: "male", organization: "Baden" },
  teamMembers: [], segments: [100], frequencies: [0], lapGroups: [{ laps: [100] }],
  totalCentiseconds: 100, officialCentiseconds: null, submissionKey: null, note: "", ...timestampFields(),
});
const event = (level) => ({
  name: "Testevent", location: "Baden", poolLength: "25", enabledDisciplines: ["normal"], resultUrl: "",
  participantIndexVersion: 1,
  timerAccess: level, resultsAccess: level, participantViewAccess: level, participantEditAccess: level, resultEditAccess: level,
  ...timestampFields(),
});
const dbFor = (uid, claims = {}) => uid
  ? env.authenticatedContext(uid, { email_verified: true, ...claims }).firestore()
  : env.unauthenticatedContext().firestore();

test("statistics archive imports resume, repeat and update only confirmed rows", { skip: !enabled }, async () => {
  const { initializeApp, deleteApp } = await import("firebase-admin/app");
  const { getFirestore } = await import("firebase-admin/firestore");
  const { compareStatistics, applyStatistics } = await import("../tools/lib/statistics-store.mjs");
  const app = initializeApp({ projectId: "demo-lifesaving-baden" }, "statistics-test");
  try {
    const db = getFirestore(app);
    const doc = (collection, id, data) => ({ collection, id, data, row: 3 });
    const org = doc("statsOrganizations", "C" + "1".repeat(32), { name: "Alt", parentId: null, type: "OG" });
    const result = doc("statsResults", "R" + "1".repeat(32), { disciplines: { D001: { points: 0 } } });
    const other = doc("statsResults", "R" + "2".repeat(32), { round: 2 });
    const all = [org, result, other];
    const plan = await compareStatistics(db, all);
    assert.ok(plan.every(item => item.action === "neu"));
    assert.equal((await plan[0].ref.get()).exists, false);
    const noop = async () => {};
    await assert.rejects(applyStatistics(db, plan, () => { throw Error("Unterbrechung"); }, 1));
    const resumed = await compareStatistics(db, all);
    assert.equal(await applyStatistics(db, resumed, noop), 2);
    const orgRef = db.doc(`${org.collection}/${org.id}`);
    await orgRef.update({ active: false, successorId: "Nachfolger" });
    assert.equal(await applyStatistics(db, await compareStatistics(db, all), noop), 0);
    assert.equal((await orgRef.get()).data().successorId, "Nachfolger");
    result.data.disciplines.D001.points = 12;
    const stale = await compareStatistics(db, [result]);
    await stale[0].ref.update({ note: "parallel" });
    await assert.rejects(applyStatistics(db, stale, noop));
    assert.equal(await applyStatistics(db, await compareStatistics(db, [result]), noop), 1);
    assert.deepEqual((await stale[0].ref.get()).data(), { ...result.data, note: "parallel" });
    assert.equal((await db.doc(`${other.collection}/${other.id}`).get()).data().round, 2);
    await assert.rejects(compareStatistics(db, [doc("clubs", org.id, org.data)]));
  } finally {
    await deleteApp(app);
  }
});

test("statistics archive supports admin-only imports and bounded overviews without deletion", { skip: !enabled }, async () => {
  const store = require("../assets/js/statistics-import-store.js");
  const oldFederationId = "C" + "8".repeat(32);
  const federationId = "C" + "9".repeat(32);
  const directGroupId = "C" + "7".repeat(32);
  await seed({ "users/stats-admin": { role: "admin" },
    "users/stats-deleting": { role: "admin", accountDeletionStartedAt: sdk.Timestamp.now() },
    [`statsOrganizations/${oldFederationId}`]: { name: "Deutschland", type: "BV", parentId: null } });
  const athleteId = "A" + "1".repeat(32), competitionId = "W" + "1".repeat(32);
  const record = (collection, id, data) => ({ collection, id, data, row: 3 });
  const records = [
    record("statsAthletes", athleteId, { firstName: "Mia", lastName: "Muster", gender: "w", birthYear: 2001, discriminator: null }),
    record("statsOrganizations", federationId, { name: "Deutschland", type: "BV", parentId: null }),
    record("statsOrganizations", directGroupId, { name: "Direkte Ortsgruppe", type: "OG", parentId: federationId }),
    record("statsCompetitions", competitionId, { name: "Wettkampf", fullName: "", date: "2026-11-14",
      city: "", country: "Deutschland", rule: "", poolLength: 25, phaseCount: 1 }),
    record("statsDisciplines", "D018", { name: "HLW", category: "HLW", distance: null, sortOrder: 18 }),
  ];
  for (let i = 0; i < 26; i++) {
    records.push(record("statsResults", "Rf" + String(i).padStart(31, "0"), {
      athleteId, competitionId, ogId: i === 0 ? directGroupId : null, bzId: null, lvId: null,
      bvId: i === 0 ? federationId : oldFederationId,
      gender: "w", ageGroup: "Standard", startRight: "OG", round: 1, classification: "3Kampf",
      place: null, rankingStatus: "AK", overallPoints: 570, lsc: null,
      disciplines: { D018: { points: 200, status: "PASS" } },
    }));
  }
  for (const db of [dbFor(null), dbFor("stats-member"), dbFor("stats-admin", { email_verified: false }),
    dbFor("stats-deleting", { admin: true })]) {
    for (const { collection, id, data } of records.slice(0, 5)) {
      const ref = sdk.doc(db, collection, id);
      await assertFails(sdk.getDoc(ref));
      await assertFails(sdk.setDoc(ref, data));
    }
    await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, "statsCompetitions"), sdk.limit(20))));
    await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, "statsResults"),
      sdk.where("competitionId", "==", competitionId), sdk.limit(50))));
    for (const collection of ["statsAthletes", "statsOrganizations", "statsDisciplines"]) {
      await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, collection), sdk.limit(30))));
    }
  }
  const admin = dbFor("stats-admin");
  const noop = () => {};
  const plan = await store.compare(admin, records, {}, noop);
  assert.ok(plan.every(item => item.action === "new"));
  const progress = [];
  await assertSucceeds(store.apply(admin, plan, noop, (...counts) => progress.push(counts)));
  assert.deepEqual(progress, [[25, 31], [31, 31]]);
  assert.ok((await store.compare(admin, records, {}, noop)).every(item => item.action === "same"));
  const children = await assertSucceeds(sdk.getDocs(sdk.query(sdk.collection(admin, "statsOrganizations"),
    sdk.where("parentId", "==", federationId), sdk.limit(30))));
  assert.deepEqual(children.docs.map(doc => doc.id), [directGroupId]);
  const recordToChange = records.at(-1);
  const ref = sdk.doc(admin, recordToChange.collection, recordToChange.id);
  recordToChange.data.overallPoints = 600;
  recordToChange.data.bvId = federationId;
  const outdated = await store.compare(admin, [recordToChange], {}, noop);
  await assertSucceeds(sdk.updateDoc(ref, { overallPoints: 610 }));
  await assert.rejects(store.apply(admin, outdated, noop, noop), /seit der Vorschau geändert/);
  assert.equal((await sdk.getDoc(ref)).data().overallPoints, 610);
  await assertSucceeds(store.apply(admin, await store.compare(admin, [recordToChange], {}, noop), noop, noop));
  const updated = (await sdk.getDoc(ref)).data();
  assert.equal(updated.overallPoints, 600);
  assert.equal(updated.bvId, federationId);
  assert.ok((await sdk.getDoc(sdk.doc(admin, "statsOrganizations", oldFederationId))).exists());
  await assertFails(sdk.updateDoc(ref, { round: 2 }));
  await assertFails(sdk.setDoc(sdk.doc(admin, "statsResults", "invalid"), recordToChange.data));
  await assertFails(sdk.deleteDoc(ref));
  await assertFails(sdk.getDocs(sdk.collection(admin, "statsResults")));
  await assertFails(sdk.getDocs(sdk.query(sdk.collection(admin, "statsResults"), sdk.limit(51))));
  await assertFails(sdk.getDocs(sdk.collection(admin, "statsCompetitions")));
  const competitionPage = await assertSucceeds(sdk.getDocs(sdk.query(sdk.collection(admin, "statsCompetitions"),
    sdk.orderBy("date", "desc"), sdk.limit(20))));
  assert.ok(competitionPage.docs.some(doc => doc.id === competitionId));
  const match = sdk.where("competitionId", "==", competitionId);
  const results = sdk.collection(admin, "statsResults");
  const first = await assertSucceeds(sdk.getDocs(sdk.query(results, match, sdk.limit(20))));
  const next = await assertSucceeds(sdk.getDocs(sdk.query(results, match, sdk.startAfter(first.docs.at(-1)), sdk.limit(20))));
  assert.equal(first.size, 20);
  assert.equal(next.size, 6);
  assert.equal(new Set([...first.docs, ...next.docs].map(doc => doc.id)).size, 26);
  for (const [collection, order, expectedId] of [
    ["statsAthletes", "lastName", athleteId],
    ["statsOrganizations", "name", "C" + "9".repeat(32)],
    ["statsDisciplines", "sortOrder", "D018"],
  ]) {
    const ref = sdk.collection(admin, collection);
    await assertFails(sdk.getDocs(ref));
    await assertFails(sdk.getDocs(sdk.query(ref, sdk.limit(51))));
    const page = await assertSucceeds(sdk.getDocs(sdk.query(ref, sdk.orderBy(order), sdk.limit(30))));
    assert.ok(page.docs.some(doc => doc.id === expectedId));
  }
});

test("archive profile reads are bounded, restricted to the linked athlete and revoked with the link", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const athlete = `A${"a".repeat(32)}`, other = `A${"b".repeat(32)}`, competition = `W${"a".repeat(32)}`;
  const ownResult = `R${"a".repeat(32)}`, otherResult = `R${"b".repeat(32)}`;
  await seed({
    "users/profile-athlete": { role: "standard", archiveAthleteId: athlete },
    "users/deleting-athlete": { role: "standard", archiveAthleteId: other, accountDeletionStartedAt: sdk.Timestamp.now() },
    [`statsAthleteAccountLinks/${athlete}`]: { uid: "profile-athlete" },
    [`statsResults/${ownResult}`]: { athleteId: athlete, competitionId: competition },
    [`statsResults/${otherResult}`]: { athleteId: other, competitionId: competition },
    [`statsAthletes/${athlete}`]: { firstName: "Mia", lastName: "Muster" },
    [`statsCompetitions/${competition}`]: { name: "Testwettkampf", date: "2026-11-12" },
    "statsDisciplines/D001": { name: "100m Lifesaver" },
  });
  const db = dbFor("profile-athlete");
  const query = (userDb, athleteId, cap = 50) => sdk.query(sdk.collection(userDb, "statsResults"),
    sdk.where("athleteId", "==", athleteId), sdk.limit(cap));
  const own = await assertSucceeds(sdk.getDocs(query(db, athlete)));
  assert.deepEqual(own.docs.map(doc => doc.id), [ownResult]);
  await assertSucceeds(sdk.getDoc(sdk.doc(db, `statsResults/${ownResult}`)));
  await assertFails(sdk.getDoc(sdk.doc(db, `statsResults/${otherResult}`)));
  await assertFails(sdk.getDocs(query(db, other)));
  await assertFails(sdk.getDocs(query(db, athlete, 51)));
  await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, "statsResults"), sdk.limit(50))));
  await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, "statsResults"), sdk.where("athleteId", "==", athlete))));
  await assertFails(sdk.getDoc(sdk.doc(db, `statsAthletes/${athlete}`)));
  await assertFails(sdk.updateDoc(sdk.doc(db, `statsResults/${ownResult}`), { place: 1 }));
  for (const [collection, id] of [["statsCompetitions", competition], ["statsDisciplines", "D001"]]) {
    await assertSucceeds(sdk.getDoc(sdk.doc(db, collection, id)));
    await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, collection), sdk.limit(50))));
  }
  await assertFails(sdk.getDocs(query(dbFor(null), athlete)));
  await assertFails(sdk.getDocs(query(dbFor("unlinked-athlete"), athlete)));
  await assertFails(sdk.getDocs(query(dbFor("profile-athlete", { email_verified: false }), athlete)));
  await assertFails(sdk.getDocs(query(dbFor("deleting-athlete"), other)));
  await env.withSecurityRulesDisabled(async context => sdk.updateDoc(sdk.doc(context.firestore(), "users/profile-athlete"),
    { archiveAthleteId: sdk.deleteField() }));
  await assertFails(sdk.getDocs(query(db, athlete)));
});

test("archive aliases can be assigned down an equivalent hierarchy and preserve the old documents", { skip: !enabled }, async () => {
  const { saveAliases } = require("../assets/js/statistics-organization-audit.js");
  const prefix = "statsOrganizations/";
  const org = (n, name, type, parentId = null) => ({
    id: "Ce" + String(n).padStart(31, "0"), name, type, parentId, active: true, successorId: null,
  });
  const bv = org(1, "Deutschland", "BV"), oldBv = org(2, "Deutschland", "BV");
  const lv = org(3, "Baden", "LV", bv.id), oldLv = org(4, "Baden", "LV", oldBv.id);
  const bz = org(5, "Bodenseekreis", "BZ", lv.id), oldBz = org(6, "Bodenseekreis", "BZ", oldLv.id);
  const og = org(7, "Bermatingen-Markdorf", "OG", bz.id), oldOg = org(8, "Bermatingen/Markdorf", "OG", oldBz.id);
  const directOg = org(9, "Bermatingen-Markdorf", "OG", oldLv.id);
  await seed(Object.fromEntries([...Object.entries({ "users/stats-merge-admin": { role: "admin" } }),
    ...[bv, oldBv, lv, oldLv, bz, oldBz, og, oldOg, directOg].map(({ id, ...data }) => [prefix + id, data])]));
  const admin = dbFor("stats-merge-admin");
  const ref = (db, record) => sdk.doc(db, prefix + record.id);
  await assertFails(sdk.updateDoc(ref(dbFor("stats-normal-member"), oldBv), { aliasOf: bv.id }));
  await assertFails(sdk.updateDoc(ref(admin, oldOg), { aliasOf: og.id }));
  const cyclic = sdk.writeBatch(admin);
  cyclic.update(ref(admin, oldBv), { aliasOf: bv.id });
  cyclic.update(ref(admin, bv), { aliasOf: oldBv.id });
  await assertFails(cyclic.commit());
  const plan = [[oldBv, bv], [oldLv, lv], [oldBz, bz], [oldOg, og]].map(([source, target]) => ({ source, target }));
  await assertSucceeds(saveAliases(admin, plan, () => {}));
  await assertSucceeds(saveAliases(admin, plan, () => {}));
  for (const { source, target } of plan) {
    const stored = (await sdk.getDoc(ref(admin, source))).data();
    assert.equal(stored.aliasOf, target.id);
    assert.equal(stored.name, source.name);
    assert.equal(stored.parentId, source.parentId);
  }
  await assertFails(sdk.updateDoc(ref(admin, directOg), { aliasOf: og.id }));
  await assertFails(sdk.deleteDoc(ref(admin, oldOg)));
  const organizations = sdk.collection(admin, "statsOrganizations");
  const legacyParents = await assertSucceeds(sdk.getDocs(sdk.query(organizations,
    sdk.where("aliasOf", "==", lv.id), sdk.limit(30))));
  assert.deepEqual(legacyParents.docs.map(doc => doc.id), [oldLv.id]);
  const children = await assertSucceeds(sdk.getDocs(sdk.query(organizations,
    sdk.where("parentId", "in", [lv.id, oldLv.id]), sdk.limit(30))));
  assert.deepEqual(new Set(children.docs.filter(doc => !doc.data().aliasOf).map(doc => doc.id)),
    new Set([bz.id, directOg.id]));
});

test("new-account notifications are owner-created but only admins can acknowledge them", { skip: !enabled }, async () => {
  await seed({ "users/notification-admin": { role: "admin", adminReviewPending: true } });
  const owner = dbFor("notification-new"), ref = sdk.doc(owner, "users/notification-new");
  await assertSucceeds(sdk.setDoc(ref, { role: "standard", adminReviewPending: true, ...timestampFields() }));
  for (const value of [false, "true", 1]) {
    const uid = `invalid-notification-${String(value)}`;
    await assertFails(sdk.setDoc(sdk.doc(dbFor(uid), `users/${uid}`), { role: "standard", adminReviewPending: value }));
  }
  await assertFails(sdk.updateDoc(ref, { adminReviewPending: false }));
  await assertFails(sdk.updateDoc(ref, { adminReviewPending: sdk.deleteField() }));
  await assertSucceeds(sdk.updateDoc(ref, { displayName: "Eigener Name" }));
  const admin = dbFor("notification-admin");
  await assertSucceeds(sdk.updateDoc(sdk.doc(admin, "users/notification-new"), { adminReviewPending: false, updatedAt: sdk.serverTimestamp() }));
  await assertFails(sdk.updateDoc(sdk.doc(admin, "users/notification-new"), { adminReviewPending: true }));
  await assertFails(sdk.updateDoc(ref, { adminReviewPending: true }));
  await assertSucceeds(sdk.updateDoc(sdk.doc(admin, "users/notification-admin"), { adminReviewPending: false }));
  // Existing documents and legacy clients can retain the old shape.
  await assertSucceeds(sdk.setDoc(sdk.doc(dbFor("notification-legacy"), "users/notification-legacy"), { role: "standard" }));
});

test("admin count queries deduplicate new accounts with requests and remain inaccessible to members", { skip: !enabled }, async () => {
  await seed({ "users/count-admin": { role: "admin" }, "users/count-member": { role: "standard" },
    "users/count-new": { adminReviewPending: true },
    "users/count-new-request": { adminReviewPending: true, personLinkStatus: "requested", personLinkRequest: { status: "requested" } },
    "users/count-old-request": { personLinkRequest: { status: "requested" } },
    "users/count-issue": { personLinkIssue: { status: "reported" } },
    "users/count-both": { adminReviewPending: true, personLinkStatus: "requested", personLinkIssue: { status: "reported" } },
    "users/count-old": { role: "standard" } });
  const admin = dbFor("count-admin");
  const union = (db) => sdk.query(sdk.collection(db, "users"), sdk.or(sdk.where("adminReviewPending", "==", true),
    sdk.where("personLinkStatus", "==", "requested"), sdk.where("personLinkRequest.status", "==", "requested")));
  const issue = sdk.query(sdk.collection(admin, "users"), sdk.where("personLinkIssue.status", "==", "reported"));
  const [accounts, issues] = await Promise.all([sdk.getCountFromServer(union(admin)), sdk.getCountFromServer(issue)]);
  assert.equal(accounts.data().count, 4); assert.equal(issues.data().count, 2);
  await assertFails(sdk.getCountFromServer(union(dbFor("count-member"))));
});

test("named custom disciplines are linked atomically within one event and require matching individual lap counts", { skip: !enabled }, async () => {
  await seed({ "timerEvents/custom-names": event("everyone"), "timerEvents/custom-other": event("everyone"), "timerEvents/custom-private": event("locked") });
  const db = dbFor(null);
  const definitionId = "4-100m%20brust";
  const named = (laps = 4) => ({ ...result(), segments: Array(laps).fill(100), frequencies: Array(laps).fill(null),
    lapGroups: Array.from({ length: laps }, (_, index) => ({ laps: [index + 1] })), totalCentiseconds: laps * 100,
    customDisciplineId: definitionId, customDisciplineName: "100m Brust", customLapCount: laps });
  const definition = (resultId) => ({ name: "100m Brust", lapCount: 4, resultId, createdAt: sdk.serverTimestamp() });
  const catalog = sdk.doc(db, `timerEvents/custom-names/customDisciplines/${definitionId}`);
  const first = sdk.doc(db, "timerEvents/custom-names/results/first");
  await assertFails(sdk.setDoc(first, named()));
  await assertFails(sdk.setDoc(catalog, definition("first")));
  const batch = sdk.writeBatch(db); batch.set(first, named()); batch.set(catalog, definition("first"));
  await assertSucceeds(batch.commit());
  await assertSucceeds(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/reuse"), named()));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/wrong-laps"), named(2)));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/forged-laps"), { ...named(2), customLapCount: 4 }));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/custom-other/results/cross-event"), named()));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/team"), { ...named(), participantIds: ["p", "a", "b", "c"] }));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/fixed-discipline"), { ...named(), discipline: "rescue50" }));
  await assertFails(sdk.updateDoc(catalog, { name: "Andere Disziplin" }));
  await assertSucceeds(sdk.updateDoc(first, { note: "Notiz", updatedAt: sdk.serverTimestamp() }));
  await assertSucceeds(sdk.updateDoc(first, { customDisciplineId: "", customDisciplineName: "", customLapCount: 0, updatedAt: sdk.serverTimestamp() }));
  await assertSucceeds(sdk.setDoc(sdk.doc(db, "timerEvents/custom-names/results/legacy"), result()));
  const collection = sdk.collection(db, "timerEvents/custom-names/customDisciplines");
  await assertFails(sdk.getDocs(collection));
  const page = await assertSucceeds(sdk.getDocs(sdk.query(collection, sdk.where("lapCount", "==", 4), sdk.limit(50))));
  assert.equal(page.size, 1);
  await assertFails(sdk.getDocs(sdk.query(sdk.collection(db, "timerEvents/custom-private/customDisciplines"), sdk.limit(50))));
  const denied = sdk.writeBatch(db);
  denied.set(sdk.doc(db, "timerEvents/custom-private/results/first"), named());
  denied.set(sdk.doc(db, `timerEvents/custom-private/customDisciplines/${definitionId}`), definition("first"));
  await assertFails(denied.commit());
  await seed({ "users/custom-athlete": { role: "athlete" } });
  const athlete = dbFor("custom-athlete");
  const athleteResult = sdk.doc(athlete, "timerEvents/custom-other/results/athlete");
  const athleteBatch = sdk.writeBatch(athlete);
  athleteBatch.set(athleteResult, { ...named(), timekeeper: { uid: "custom-athlete", initials: "JvA" } });
  athleteBatch.set(sdk.doc(athlete, `timerEvents/custom-other/customDisciplines/${definitionId}`), definition("athlete"));
  await assertSucceeds(athleteBatch.commit());
  await assertSucceeds(sdk.updateDoc(athleteResult, { note: "Angemeldeter Sportler", updatedAt: sdk.serverTimestamp() }));
});

test("timekeeper attribution belongs to the creating account, allows unknown guests and cannot be rewritten by editors", { skip: !enabled }, async () => {
  await seed({ "timerEvents/timekeepers": event("everyone"), "users/timekeeper": { role: "athlete" }, "users/timekeeper-admin": { role: "admin" } });
  const db = dbFor("timekeeper");
  const ref = sdk.doc(db, "timerEvents/timekeepers/results/known");
  const source = { uid: "timekeeper", initials: "JPG" };
  await assertSucceeds(sdk.setDoc(ref, { ...result(), timekeeper: source }));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/timekeepers/results/forged"), { ...result(), timekeeper: { uid: "other", initials: "JG" } }));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/timekeepers/results/extra"), { ...result(), timekeeper: { ...source, email: "private@example.test" } }));
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/timekeepers/results/long"), { ...result(), timekeeper: { ...source, initials: "X".repeat(41) } }));
  const adminRef = sdk.doc(dbFor("timekeeper-admin"), "timerEvents/timekeepers/results/known");
  await assertSucceeds(sdk.updateDoc(adminRef, { note: "Korrigiert", updatedAt: sdk.serverTimestamp() }));
  await assertFails(sdk.updateDoc(adminRef, { timekeeper: { ...source, initials: "JG" }, updatedAt: sdk.serverTimestamp() }));
  await assertFails(sdk.updateDoc(adminRef, { timekeeper: sdk.deleteField(), updatedAt: sdk.serverTimestamp() }));
  const guest = dbFor(null);
  await assertSucceeds(sdk.setDoc(sdk.doc(guest, "timerEvents/timekeepers/results/guest"), { ...result(), timekeeper: { uid: "", initials: "Unbekannt" } }));
  await assertFails(sdk.setDoc(sdk.doc(guest, "timerEvents/timekeepers/results/forged-guest"), { ...result(), timekeeper: { uid: "", initials: "JG" } }));
  const legacy = sdk.doc(db, "timerEvents/timekeepers/results/legacy");
  await assertSucceeds(sdk.setDoc(legacy, result()));
  await assertFails(sdk.updateDoc(legacy, { timekeeper: source, updatedAt: sdk.serverTimestamp() }));
});

test("100 m obstacle enforces course-specific complete lap groups without changing write permissions", { skip: !enabled }, async () => {
  await seed({
    "timerEvents/obstacle-short": { ...event("everyone"), poolLength: "25", enabledDisciplines: ["obstacle100"] },
    "timerEvents/obstacle-long": { ...event("everyone"), poolLength: "50", enabledDisciplines: ["obstacle100"] },
    "timerEvents/obstacle-locked": { ...event("locked"), poolLength: "25", enabledDisciplines: ["obstacle100"] },
    "users/obstacle-admin": { role: "admin" },
  });
  const db = dbFor(null);
  const obstacle = (laps) => ({ ...result(), discipline: "obstacle100", segments: Array(laps).fill(100), frequencies: Array(laps).fill(null),
    lapGroups: Array.from({ length: laps }, (_, index) => ({ laps: [index + 1] })), totalCentiseconds: laps * 100 });
  for (const [id, laps] of [["obstacle-short", 4], ["obstacle-long", 2]]) {
    const ref = sdk.doc(db, `timerEvents/${id}/results/valid`);
    await assertSucceeds(sdk.setDoc(ref, obstacle(laps)));
    await assertFails(sdk.setDoc(sdk.doc(db, `timerEvents/${id}/results/wrong`), obstacle(laps === 2 ? 4 : 2)));
    await assertFails(sdk.setDoc(sdk.doc(db, `timerEvents/${id}/results/three`), obstacle(3)));
    const admin = dbFor("obstacle-admin");
    await assertSucceeds(sdk.updateDoc(sdk.doc(admin, `timerEvents/${id}`), { poolLength: laps === 4 ? "50" : "25", updatedAt: sdk.serverTimestamp() }));
    await assertSucceeds(sdk.updateDoc(ref, { segments: [laps * 100], frequencies: [null], lapGroups: [{ laps: Array.from({ length: laps }, (_, index) => index + 1) }], updatedAt: sdk.serverTimestamp() }));
    await assertFails(sdk.updateDoc(ref, { lapGroups: [{ laps: laps === 4 ? [1, 2] : [1, 2, 3, 4] }], updatedAt: sdk.serverTimestamp() }));
  }
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/obstacle-locked/results/denied"), obstacle(4)));
});

test("timer event and result lists require bounded queries, including admins and cursor pages", { skip: !enabled }, async () => {
  const records = { "users/paging-admin": { role: "admin" }, "timerEvents/paging": event("everyone"), "timerEvents/private-page": event("locked") };
  for (let i = 0; i < 53; i++) {
    const id = String(i).padStart(3, "0");
    records[`timerEvents/page-${id}`] = event("everyone");
    records[`timerEvents/paging/results/${id}`] = result();
  }
  await seed(records);
  for (const db of [dbFor(null), dbFor("paging-admin")]) {
    for (const name of ["timerEvents", "timerEvents/paging/results"]) {
      const collection = sdk.collection(db, name);
      await assertFails(sdk.getDocs(collection));
      await assertFails(sdk.getDocs(sdk.query(collection, sdk.limit(51))));
      const first = await assertSucceeds(sdk.getDocs(sdk.query(collection, sdk.orderBy(sdk.documentId()), sdk.limit(50))));
      assert.equal(first.size, 50);
      const second = await assertSucceeds(sdk.getDocs(sdk.query(collection, sdk.orderBy(sdk.documentId()), sdk.startAfter(first.docs.at(-1).id), sdk.limit(50))));
      assert.ok(second.size > 0);
      assert.equal(new Set([...first.docs, ...second.docs].map((doc) => doc.id)).size, first.size + second.size);
    }
    await assertSucceeds(sdk.getDoc(sdk.doc(db, "timerEvents/paging/results/000")));
  }
  await assertFails(sdk.getDocs(sdk.query(sdk.collection(dbFor(null), "timerEvents/private-page/results"), sdk.limit(50))));
});
async function seed(records) {
  await env.withSecurityRulesDisabled(async (context) => {
    for (const [name, data] of Object.entries(records)) await sdk.setDoc(sdk.doc(context.firestore(), name), data);
    for (const [name, data] of Object.entries(records)) {
      const match = name.match(/^(timerEvents\/[^/]+)\/participants\/([^/]+)$/);
      if (!match) continue;
      const ref = sdk.doc(context.firestore(), `${match[1]}/participantIdentities/${timerParticipants.identity(data)}`);
      const previous = await sdk.getDoc(ref);
      const ids = previous.exists() ? previous.data().participantIds : [];
      await sdk.setDoc(ref, { participantIds: [...new Set([...ids, match[2]])], changedParticipantId: match[2] });
    }
  });
}

const worktimeCore = require("../assets/js/worktime-core.js");
const worktimeStore = require("../assets/js/worktime-store.js");
const timerParticipants = require("../timer/participant-store.js");
function worktime(input = {}) {
  const data = worktimeCore.prepare({ date: "2099-01-01", start: "22:00", end: "01:00", title: "Training", description: "", category: "training", ...input });
  return { ...data, day: sdk.Timestamp.fromDate(data.day), endDay: sdk.Timestamp.fromDate(data.endDay), startedAt: sdk.Timestamp.fromDate(data.startedAt), endedAt: sdk.Timestamp.fromDate(data.endedAt) };
}
function compatDb(db) {
  const query = (name, filters = []) => ({
    where(field, operator, value) { return query(name, [...filters, sdk.where(field, operator, value)]); },
    get() { return sdk.getDocs(sdk.query(sdk.collection(db, name), ...filters)); },
  });
  const collection = (name) => ({ ...query(name), doc(id) {
    const ref = sdk.doc(db, `${name}/${id}`);
    return { id, native: ref, async get() { const snapshot = await sdk.getDoc(ref); return { exists: snapshot.exists(), data: () => snapshot.data() }; }, collection: (child) => collection(`${name}/${id}/${child}`) };
  } });
  return { collection, batch() {
    const native = sdk.writeBatch(db);
    return { set: (ref, value) => native.set(ref.native, value), delete: (ref) => native.delete(ref.native), commit: () => native.commit() };
  }, runTransaction: (action) => sdk.runTransaction(db, (transaction) => action({
    async get(ref) { const snapshot = await transaction.get(ref.native); return { exists: snapshot.exists(), data: () => snapshot.data() }; },
    set: (ref, data) => transaction.set(ref.native, { ...data }),
    delete: (ref) => transaction.delete(ref.native),
    update: (ref, data) => transaction.update(ref.native, { ...data }),
  })) };
}

test("unverified registrations can save their own name atomically without changing permissions", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const user = { uid: "registration", email: "anna@example.test", emailVerified: false, providerData: [{ providerId: "password" }] };
  const db = dbFor(user.uid, { email_verified: false });
  const firestore = () => compatDb(db);
  firestore.FieldValue = { serverTimestamp: sdk.serverTimestamp };
  const window = { firebase: { apps: [{}], auth: () => ({ currentUser: user }), firestore } };
  const context = vm.createContext({ window, document: { currentScript: { src: "https://example.test/club/assets/js/auth-core.js" } }, URL });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/js/auth-core.js"), "utf8"), context);
  await assertSucceeds(window.LifesavingAuth.saveAccountName(user, { firstName: "Anna Maria", lastName: "von Baden" }));
  const ref = sdk.doc(db, `users/${user.uid}`);
  let saved = (await sdk.getDoc(ref)).data();
  assert.equal(saved.role, "standard");
  assert.equal(saved.firstName, "Anna Maria");
  assert.equal(saved.lastName, "von Baden");
  assert.equal(saved.loginNameCaptured, true);
  assert.equal(saved.accountSetupRequired, false);
  await assertSucceeds(window.LifesavingAuth.saveAccountName(user, { firstName: "Anna", lastName: "Baden" }));
  saved = (await sdk.getDoc(ref)).data();
  assert.equal(saved.displayName, "Anna Baden");
  await assertFails(sdk.getDoc(sdk.doc(dbFor("other", { email_verified: false }), `users/${user.uid}`)));
  await assertFails(sdk.updateDoc(sdk.doc(dbFor("other", { email_verified: false }), `users/${user.uid}`), { firstName: "Fremd" }));
  await assertFails(sdk.updateDoc(ref, { role: "trainer" }));
  await seed({ "timerEvents/private-registration": event("authenticated"), "timerEvents/private-registration/participants/p": participant() });
  await assertFails(sdk.getDoc(sdk.doc(db, "timerEvents/private-registration/participants/p")));
});
const commitWorktime = (db, uid, id, data) => worktimeStore.commit(compatDb(db), uid, id, data, { Timestamp: sdk.Timestamp, FieldValue: { serverTimestamp: () => sdk.serverTimestamp() } });
const commitParticipant = (db, eventId, id, data, create = false) => {
  const compat = compatDb(db);
  return timerParticipants.commit(compat, compat.collection("timerEvents").doc(eventId), id, data,
    { serverTimestamp: sdk.serverTimestamp }, undefined, create);
};

test("worktime is owner-only for trainers and higher, including against other admins", { skip: !enabled }, async () => {
  await env.clearFirestore();
  for (const role of ["standard", "athlete", "trainer", "organizer", "admin"]) {
    await seed({ [`users/time-${role}`]: { role } });
    if (["trainer", "organizer", "admin"].includes(role)) await assertSucceeds(commitWorktime(dbFor(`time-${role}`), `time-${role}`, "existing", worktime()));
  }
  for (const role of ["standard", "athlete", "trainer", "organizer", "admin"]) {
    const uid = `time-${role}`;
    const db = dbFor(uid);
    const own = sdk.doc(db, `users/${uid}/worktimeEntries/existing`);
    const check = ["trainer", "organizer", "admin"].includes(role) ? assertSucceeds : assertFails;
    await check(sdk.getDoc(own));
    await check(sdk.getDocs(sdk.collection(db, `users/${uid}/worktimeEntries`)));
    await check(commitWorktime(db, uid, "new", worktime({ date: "2099-01-03" })));
    await check(commitWorktime(db, uid, "existing", worktime({ title: "Bearbeitet" })));
    for (const other of ["trainer", "organizer", "admin"].filter((other) => other !== role)) {
      const ref = sdk.doc(db, `users/time-${other}/worktimeEntries/existing`);
      await assertFails(sdk.getDoc(ref));
      await assertFails(sdk.getDocs(sdk.collection(db, `users/time-${other}/worktimeEntries`)));
      await assertFails(commitWorktime(db, `time-${other}`, "injected", worktime()));
      await assertFails(sdk.updateDoc(ref, { title: "Unzulässig", updatedAt: sdk.serverTimestamp() }));
      await assertFails(sdk.deleteDoc(ref));
      await assertFails(sdk.getDocs(sdk.collection(db, `users/time-${other}/worktimeDays`)));
      await assertFails(sdk.getDoc(sdk.doc(db, `users/time-${other}/worktimeSettings/preferences`)));
    }
    // Release reservations but keep a record for subsequent foreign-access checks.
    await check(commitWorktime(db, uid, "new", null));
  }
  const guest = dbFor(null);
  await assertFails(sdk.getDoc(sdk.doc(guest, "users/time-trainer/worktimeEntries/existing")));
  await assertFails(commitWorktime(guest, "time-trainer", "guest", worktime()));
  const unverified = dbFor("time-trainer", { email_verified: false });
  await assertFails(sdk.getDocs(sdk.collection(unverified, "users/time-trainer/worktimeEntries")));
  await assertFails(commitWorktime(unverified, "time-trainer", "unverified", worktime()));
});

test("worktime validates future intervals, organization settings and immutable creation time", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/clock-trainer": { role: "trainer" } });
  const db = dbFor("clock-trainer");
  const ref = sdk.doc(db, "users/clock-trainer/worktimeEntries/task");
  await assertSucceeds(commitWorktime(db, "clock-trainer", "task", worktime()));
  const original = (await sdk.getDoc(ref)).data();
  await assertSucceeds(commitWorktime(db, "clock-trainer", "task", worktime({ category: "education", organization: 1, organizationName: "Ettlingen" })));
  await assertSucceeds(commitWorktime(db, "clock-trainer", "task", worktime({ category: "publicRelations" })));
  assert.equal((await sdk.getDoc(ref)).data().category, "publicRelations");
  assert.equal((await sdk.getDoc(ref)).data().createdAt.toMillis(), original.createdAt.toMillis());
  for (const overrides of [
    { title: " " }, { title: "x".repeat(121) }, { description: "x".repeat(2001) }, { category: "invalid" },
    { startMinute: -1 }, { endMinute: 1440 }, { durationMinutes: 0 }, { durationMinutes: 200 },
    { startMinute: 60, endMinute: 60 }, { day: "2099-01-01" }, { startedAt: "yesterday" },
    { day: sdk.Timestamp.fromDate(new Date("2099-01-01T00:01:00Z")) }, { ownerUid: "other" },
    { organization: 3 }, { organization: 0, organizationName: " " },
  ]) await assert.rejects(commitWorktime(db, "clock-trainer", "invalid", { ...worktime({ date: "2099-01-03" }), ...overrides }));
  await assertFails(sdk.updateDoc(ref, { createdAt: sdk.Timestamp.fromMillis(0), updatedAt: sdk.serverTimestamp() }));
  await assertFails(sdk.updateDoc(ref, { updatedAt: sdk.Timestamp.fromMillis(0) }));
  await assertFails(sdk.updateDoc(ref, { title: sdk.deleteField(), updatedAt: sdk.serverTimestamp() }));
  const preferences = sdk.doc(db, "users/clock-trainer/worktimeSettings/preferences");
  await assertSucceeds(sdk.setDoc(preferences, { organizations: ["LV Baden", "Ettlingen", "Privat"] }));
  for (const organizations of [["a", "b", "c", "d"], ["a"], ["a", "b", 42], ["a".repeat(81), "", ""]]) await assertFails(sdk.setDoc(preferences, { organizations }));
  await assertSucceeds(sdk.getDocs(sdk.query(sdk.collection(db, "users/clock-trainer/worktimeEntries"), sdk.where("day", ">=", original.day), sdk.orderBy("day", "desc"))));
  await seed({ "users/clock-trainer": { role: "athlete" } });
  await assertFails(sdk.getDoc(ref));
  await assertFails(commitWorktime(db, "clock-trainer", "task", worktime()));
  await assertFails(commitWorktime(db, "clock-trainer", "task", null));
  const claimDb = dbFor("claim-clock", { role: "trainer" });
  await assertSucceeds(commitWorktime(claimDb, "claim-clock", "task", worktime()));
});

test("worktime prevents overlap across midnight and month boundaries, permits adjacency and releases edits", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/overlap": { role: "trainer" } });
  const db = dbFor("overlap");
  const save = (id, data) => commitWorktime(db, "overlap", id, data);
  const first = worktime({ date: "2099-01-31" });
  await assertSucceeds(save("first", first));
  await assert.rejects(save("conflict", worktime({ date: "2099-02-01", start: "00:30", end: "02:00" })), { code: "worktime/overlap" });
  await assert.rejects(save("conflict", worktime({ date: "2099-01-31", start: "21:00", end: "23:00" })), { code: "worktime/overlap" });
  await assertSucceeds(save("adjacent", worktime({ date: "2099-02-01", start: "01:00", end: "02:00" })));
  await assert.rejects(save("first", worktime({ date: "2099-02-01", start: "01:30", end: "03:00" })), { code: "worktime/overlap" });
  await assertSucceeds(save("first", worktime({ date: "2099-02-02", start: "10:00", end: "11:00" })));
  await assertSucceeds(save("reuse", first));
  await assertSucceeds(save("reuse", null));
  await assertSucceeds(save("replacement", first));
});

test("worktime rules reject direct writes and forged reservations even if client overlap checks are skipped", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/forgery": { role: "trainer" } });
  const db = dbFor("forgery");
  const first = worktime({ start: "10:00", end: "12:00" });
  await assertSucceeds(commitWorktime(db, "forgery", "first", first));
  const conflict = worktime({ start: "11:00", end: "13:00" });
  const ref = sdk.doc(db, "users/forgery/worktimeEntries/conflict");
  await assertFails(sdk.setDoc(ref, { ...conflict, ...timestampFields() }));
  const lockRef = sdk.doc(db, "users/forgery/worktimeSchedule/intervals");
  const existing = (await sdk.getDoc(lockRef)).data().entries;
  const interval = { id: "conflict", start: conflict.startedAt, end: conflict.endedAt };
  for (const entries of [[...existing, interval], [interval]]) {
    const batch = sdk.writeBatch(db);
    batch.set(ref, { ...conflict, ...timestampFields() });
    batch.set(lockRef, { entries, entryId: "conflict", position: entries.length - 1, updatedAt: sdk.serverTimestamp() });
    await assertFails(batch.commit());
  }
  await assertFails(sdk.deleteDoc(sdk.doc(db, "users/forgery/worktimeEntries/first")));
});

test("worktime concurrent overlapping submissions allow only one task", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/race": { role: "trainer" } });
  const db = dbFor("race");
  const outcomes = await Promise.allSettled([
    commitWorktime(db, "race", "a", worktime({ start: "10:00", end: "12:00" })),
    commitWorktime(dbFor("race"), "race", "b", worktime({ start: "11:00", end: "13:00" })),
  ]);
  assert.equal(outcomes.filter((outcome) => outcome.status === "fulfilled").length, 1);
  assert.equal((await sdk.getDocs(sdk.collection(db, "users/race/worktimeEntries"))).size, 1);
});

test("worktime detects existing V1 entries before creating an overlapping task", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const legacy = { ...worktime({ date: "2099-01-31" }), ...timestampFields() };
  delete legacy.organization;
  delete legacy.organizationName;
  await seed({ "users/legacy-time": { role: "trainer" }, "users/legacy-time/worktimeEntries/old": legacy });
  const db = dbFor("legacy-time");
  await assert.rejects(commitWorktime(db, "legacy-time", "new", worktime({ date: "2099-02-01", start: "00:30", end: "02:00" })), { code: "worktime/overlap" });
  await assertSucceeds(commitWorktime(db, "legacy-time", "old", worktime({ date: "2099-01-31", organization: 0, organizationName: "Baden" })));
});

test("worktime protects middle days of multi-day intervals and releases the full range on edit and delete", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/multiday": { role: "trainer" } });
  const db = dbFor("multiday");
  const save = (id, input) => commitWorktime(db, "multiday", id, input === null ? null : worktime(input));
  await assertSucceeds(save("long", { startDate: "2099-01-30", endDate: "2099-02-04", start: "09:00", end: "09:00" }));
  await assert.rejects(save("middle", { date: "2099-02-02", start: "10:00", end: "12:00" }), { code: "worktime/overlap" });
  await assertSucceeds(save("adjacent", { date: "2099-02-04", start: "09:00", end: "10:00" }));
  const middle = worktime({ date: "2099-02-02", start: "10:00", end: "12:00" });
  const lock = sdk.doc(db, "users/multiday/worktimeSchedule/intervals");
  const forged = sdk.writeBatch(db);
  const entries = (await sdk.getDoc(lock)).data().entries;
  entries.splice(1, 0, { id: "middle", start: middle.startedAt, end: middle.endedAt });
  forged.set(sdk.doc(db, "users/multiday/worktimeEntries/middle"), { ...middle, ...timestampFields() });
  forged.set(lock, { entries, entryId: "middle", position: 1, updatedAt: sdk.serverTimestamp() });
  await assertFails(forged.commit());
  await assertSucceeds(save("long", { startDate: "2099-01-30", endDate: "2099-01-31", start: "09:00", end: "09:00" }));
  await assertSucceeds(save("middle", { date: "2099-02-02", start: "10:00", end: "12:00" }));
  await assertSucceeds(save("long", null));
  await assertSucceeds(save("reused", { date: "2099-01-30", start: "10:00", end: "12:00" }));
});

test("worktime upgrades older entries without overwriting titles, creation dates or organization", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const old = { ...worktime({ date: "2099-01-31", title: "Bestehende Aufgabe", organization: 2, organizationName: "Privat" }), ...timestampFields() };
  delete old.endDay;
  await seed({ "users/upgrade": { role: "trainer" }, "users/upgrade/worktimeEntries/old": old });
  const db = dbFor("upgrade");
  const ref = sdk.doc(db, "users/upgrade/worktimeEntries/old");
  const createdAt = (await sdk.getDoc(ref)).data().createdAt;
  await assertSucceeds(commitWorktime(db, "upgrade", "new", worktime({ startDate: "2099-02-03", endDate: "2099-02-06", start: "09:00", end: "09:00" })));
  const upgraded = (await sdk.getDoc(ref)).data();
  assert.equal(upgraded.title, "Bestehende Aufgabe");
  assert.equal(upgraded.organizationName, "Privat");
  assert.equal(upgraded.createdAt.toMillis(), createdAt.toMillis());
  assert.equal(upgraded.endDay.toDate().toISOString(), "2099-02-01T00:00:00.000Z");
});

test("all roles and legacy roles enforce the same event thresholds for reads and writes", { skip: !enabled }, async (t) => {
  await env.clearFirestore();
  const levels = { everyone: 0, authenticated: 1, athlete: 2, kader: 2, trainer: 3, organizer: 4, locked: 5 };
  for (const level of Object.keys(levels)) {
    await seed({ [`timerEvents/${level}`]: event(level), [`timerEvents/${level}/participants/p`]: participant(), [`timerEvents/${level}/results/r`]: result() });
  }
  const cases = [
    [null, null, 0], ["standard", { role: "standard" }, 1], ["old-standard", { role: "sportler" }, 1],
    ["athlete", { role: "athlete" }, 2], ["old-athlete", { role: "kader-sportler" }, 2],
    ["old-flag", { isKaderAthlete: true }, 2], ["trainer", { role: "trainer" }, 3],
    ["claim-trainer", { role: "standard" }, 3, { role: "trainer" }],
    ["claim-athlete", { role: "standard" }, 2, { isKaderAthlete: true }],
    ["organizer", { role: "organizer" }, 4], ["alias", { role: " Organisator " }, 4], ["admin", { role: "ADMIN" }, 5],
  ];
  for (const [uid, data, rank, claims] of cases) {
    if (uid) await seed({ [`users/${uid}`]: data });
    await t.test(uid || "guest", async () => {
      const db = dbFor(uid, claims);
      for (const [level, threshold] of Object.entries(levels)) {
        const check = rank >= threshold ? assertSucceeds : assertFails;
        await check(sdk.getDoc(sdk.doc(db, `timerEvents/${level}/participants/p`)));
        await check(sdk.getDocs(sdk.query(sdk.collection(db, `timerEvents/${level}/results`), sdk.limit(50))));
        await check(commitParticipant(db, level, `new-${uid || "guest"}`, { ...participant(), name: `Neue Person ${uid || "guest"}` }, true));
        await check(sdk.setDoc(sdk.doc(db, `timerEvents/${level}/results/new-${uid || "guest"}`), result()));
        await check(commitParticipant(db, level, "p", { ...participant(), name: "Geändert" }));
        await check(sdk.updateDoc(sdk.doc(db, `timerEvents/${level}/results/r`), { note: "Geändert", updatedAt: sdk.serverTimestamp() }));
      }
    });
  }
});

test("participant identity reservations prevent concurrent imports and direct writes that bypass the transaction", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/one": { role: "organizer" }, "users/two": { role: "organizer" }, "timerEvents/import": event("organizer") });
  const row = { ...participant(), name: "Jörg Straßé" };
  const attempts = await Promise.allSettled(["one", "two"].map((uid) => commitParticipant(dbFor(uid), "import", uid, row, true)));
  assert.equal(attempts.filter((attempt) => attempt.status === "fulfilled").length, 1);
  const rejected = attempts.find((attempt) => attempt.status === "rejected").reason;
  assert.equal(rejected.status, 409, rejected.message);
  const db = dbFor("one");
  assert.equal((await sdk.getDocs(sdk.collection(db, "timerEvents/import/participants"))).size, 1);
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/import/participants/forged"), row));
  await assert.rejects(commitParticipant(db, "import", "accent-duplicate", { ...row, name: "JORG STRASSE" }, true), { status: 409 });
  const key = timerParticipants.identity(row);
  await assertFails(sdk.setDoc(sdk.doc(db, `timerEvents/import/participantIdentities/${key}`), { participantIds: [], changedParticipantId: "forged" }));
  await assertFails(sdk.deleteDoc(sdk.doc(db, `timerEvents/import/participantIdentities/${key}`)));
  await assertFails(sdk.updateDoc(sdk.doc(db, "timerEvents/import"), { participantIndexVersion: 0, updatedAt: sdk.serverTimestamp() }));
  const winner = attempts[0].status === "fulfilled" ? "one" : "two";
  await assertFails(sdk.updateDoc(sdk.doc(db, `timerEvents/import/participants/${winner}`), { name: "Anderer Name", updatedAt: sdk.serverTimestamp() }));
  await assertFails(sdk.deleteDoc(sdk.doc(db, `timerEvents/import/participants/${winner}`)));
  await assertSucceeds(commitParticipant(db, "import", winner, { ...row, name: "Anderer Name" }));
  await assertSucceeds(commitParticipant(db, "import", "replacement", row, true));
  await assert.rejects(commitParticipant(db, "import", winner, row), { status: 409 });
  await assertSucceeds(commitParticipant(db, "import", "replacement", null));
  await assertSucceeds(commitParticipant(db, "import", winner, row));
});

test("legacy index migration preserves manual participants, duplicate IDs and result references", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const legacy = event("organizer");
  delete legacy.participantIndexVersion;
  legacy.timerEnabled = true; // An older schema must also migrate without changing its settings.
  const row = { ...participant(), name: "Amélie Müller" };
  await env.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await sdk.setDoc(sdk.doc(db, "users/org"), { role: "organizer" });
    await sdk.setDoc(sdk.doc(db, "users/trainer"), { role: "trainer" });
    await sdk.setDoc(sdk.doc(db, "timerEvents/legacy"), legacy);
    for (const id of ["manual-a", "manual-b"]) await sdk.setDoc(sdk.doc(db, `timerEvents/legacy/participants/${id}`), row);
    await sdk.setDoc(sdk.doc(db, "timerEvents/legacy/results/r"), { ...result(), participantId: "manual-a" });
  });
  const db = dbFor("org");
  const compat = compatDb(db);
  const ref = compat.collection("timerEvents").doc("legacy");
  const roster = await ref.collection("participants").get();
  await assertFails(sdk.setDoc(sdk.doc(db, "timerEvents/legacy/participants/too-early"), row));
  await assertFails(sdk.updateDoc(sdk.doc(dbFor("trainer"), "timerEvents/legacy"), { participantIndexVersion: 1, updatedAt: sdk.serverTimestamp() }));
  await timerParticipants.migrate(compat, ref, roster, { serverTimestamp: sdk.serverTimestamp });
  assert.equal((await sdk.getDoc(sdk.doc(db, "timerEvents/legacy/results/r"))).data().participantId, "manual-a");
  await assert.rejects(commitParticipant(db, "legacy", "new", row, true), { status: 409 });
  await assertSucceeds(commitParticipant(db, "legacy", "manual-a", null));
  await assert.rejects(commitParticipant(db, "legacy", "new", row, true), { status: 409 });
  await assertSucceeds(commitParticipant(db, "legacy", "manual-b", null));
  await assertSucceeds(commitParticipant(db, "legacy", "new", row, true));
});

test("concurrent or resumed migrations cannot overwrite reservations after participants change", { skip: !enabled }, async () => {
  await env.clearFirestore();
  const legacy = event("organizer");
  delete legacy.participantIndexVersion;
  await env.withSecurityRulesDisabled(async (context) => {
    await sdk.setDoc(sdk.doc(context.firestore(), "users/org"), { role: "organizer" });
    await sdk.setDoc(sdk.doc(context.firestore(), "timerEvents/resume"), legacy);
    await sdk.setDoc(sdk.doc(context.firestore(), "timerEvents/resume/participants/p"), participant());
  });
  const db = dbFor("org");
  const compat = compatDb(db);
  const ref = compat.collection("timerEvents").doc("resume");
  const roster = await ref.collection("participants").get();
  const migrate = () => timerParticipants.migrate(compat, ref, roster, { serverTimestamp: sdk.serverTimestamp });
  await Promise.all([migrate(), migrate()]);
  const renamed = { ...participant(), name: "Neuer Name" };
  await commitParticipant(db, "resume", "p", renamed);
  await commitParticipant(db, "resume", "new", participant(), true);
  await migrate();
  const oldKey = timerParticipants.identity(participant());
  const ids = (await sdk.getDoc(sdk.doc(db, `timerEvents/resume/participantIdentities/${oldKey}`))).data().participantIds;
  assert.deepEqual(ids, ["new"], "a stale migration must not restore the previous participant ID");
});

test("event administration and unrestricted directory reads stay exclusive to organizers and admins", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "timerParticipantDirectory/p": { name: "Testperson" } });
  for (const role of ["standard", "athlete", "trainer", "organizer", "admin"]) {
    await seed({ [`users/${role}`]: { role }, [`timerEvents/${role}`]: event("trainer") });
    const db = dbFor(role);
    const check = ["organizer", "admin"].includes(role) ? assertSucceeds : assertFails;
    await check(sdk.setDoc(sdk.doc(db, `timerEvents/new-${role}`), event("trainer")));
    await check(sdk.updateDoc(sdk.doc(db, `timerEvents/${role}`), { timerAccess: "athlete", updatedAt: sdk.serverTimestamp() }));
    await check(sdk.deleteDoc(sdk.doc(db, `timerEvents/${role}`)));
    await check(sdk.getDocs(sdk.collection(db, "timerParticipantDirectory")));
  }
});

test("retired private start eligibility is inaccessible and directory searches require trainer access", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "timerParticipantDirectory/p": { name: "Testperson", searchName: "testperson" },
    "users/trainer/startEligibility/old": { name: "Altbestand" } });
  for (const role of ["standard", "athlete", "trainer", "organizer", "admin"]) {
    await seed({ [`users/${role}`]: { role } });
    const db = dbFor(role);
    const search = sdk.query(sdk.collection(db, "timerParticipantDirectory"), sdk.orderBy("searchName"), sdk.startAt("tes"), sdk.endAt("tes\uf8ff"), sdk.limit(10));
    const check = ["trainer", "organizer", "admin"].includes(role) ? assertSucceeds : assertFails;
    await check(sdk.getDocs(search));
    await assertFails(sdk.getDoc(sdk.doc(db, "users/trainer/startEligibility/old")));
    await assertFails(sdk.setDoc(sdk.doc(db, `users/${role}/startEligibility/manual`), { name: "Neu" }));
  }
});

test("admins can edit their own profile but nobody can demote or delete admin accounts", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/admin": { role: "admin" }, "users/other": { role: "admin" } });
  for (const marker of [{ role: "admin" }, { role: " ADMIN " }, { admin: true }, { isAdmin: true }]) {
    await seed({ "users/admin": marker });
    for (const uid of ["admin", "other"]) {
      const ref = sdk.doc(dbFor(uid), "users/admin");
      const profileCheck = uid === "admin" ? assertSucceeds : assertFails;
      await profileCheck(sdk.updateDoc(ref, { displayName: `Geändert ${uid}`, privateProfile: true, birthDate: "2000-01-01" }));
      await assertFails(sdk.updateDoc(ref, { role: "standard", admin: false, isAdmin: false }));
      await assertFails(sdk.deleteDoc(ref));
    }
  }
  await seed({ "users/claim-admin": { role: "standard" } });
  const claimAdmin = sdk.doc(dbFor("claim-admin", { admin: true }), "users/claim-admin");
  await assertSucceeds(sdk.updateDoc(claimAdmin, { displayName: "Geändert" }));
  await assertFails(sdk.updateDoc(claimAdmin, { role: "trainer" }));
  await assertFails(sdk.deleteDoc(claimAdmin));
  assert.equal((await sdk.getDoc(sdk.doc(dbFor("other"), "users/admin"))).data().isAdmin, true);
});

test("only admins can assign non-admin roles; legacy athlete flags can be removed on demotion", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/admin": { role: "admin" }, "users/user": { role: "sportler" } });
  const owner = sdk.doc(dbFor("user"), "users/user");
  await assertSucceeds(sdk.updateDoc(owner, { displayName: "Eigener Name" }));
  for (const role of ["athlete", "trainer", "organizer", "admin"]) await assertFails(sdk.updateDoc(owner, { role }));
  const target = sdk.doc(dbFor("admin"), "users/user");
  for (const role of ["trainer", "athlete", "organizer", "standard"]) await assertSucceeds(sdk.updateDoc(target, { role }));
  await assertFails(sdk.updateDoc(target, { role: "admin" }));
  await assertFails(sdk.updateDoc(target, { admin: true }));
  await assertFails(sdk.updateDoc(target, { isAdmin: true }));
  await seed({ "users/user": { role: "kader-sportler", kader: true, isKaderAthlete: true }, "timerEvents/athlete": event("athlete"), "timerEvents/athlete/participants/p": participant() });
  await assertSucceeds(sdk.updateDoc(target, { role: "standard", kader: sdk.deleteField(), isKaderAthlete: sdk.deleteField() }));
  await assertFails(sdk.getDoc(sdk.doc(dbFor("user"), "timerEvents/athlete/participants/p")));
  for (const role of ["standard", "sportler"]) await assertSucceeds(sdk.setDoc(sdk.doc(dbFor(`new-${role}`), `users/new-${role}`), { role }));
  for (const role of ["athlete", "trainer", "organizer", "admin"]) await assertFails(sdk.setDoc(sdk.doc(dbFor(`new-${role}`), `users/new-${role}`), { role }));
});

const personLinks = require("../assets/js/person-link-store.js");
const personId = "1234567890abcdef";
const secondPersonId = "abcdef1234567890";
const directoryPerson = { name: "Anna Altbestand", birthYear: 1991, gender: "w", organization: "Baden", searchName: "annaaltbestand" };
const commitLink = (db, uid, id, actor = "admin") => personLinks.commit(compatDb(db), uid, id,
  { uid: actor, email: `${actor}@example.test` }, { serverTimestamp: sdk.serverTimestamp, delete: sdk.deleteField });

async function seedLinks() {
  await env.clearFirestore();
  await seed({ "users/admin": { role: "admin" }, "users/other-admin": { role: "admin" },
    "users/one": { role: "standard", displayName: "Eigener Name" }, "users/two": { role: "trainer" },
    [`timerParticipantDirectory/${personId}`]: directoryPerson,
    [`timerParticipantDirectory/${secondPersonId}`]: { ...directoryPerson, name: "Ben Zweiter" },
  });
}

test("settings link requests use saved owner data and remain separate from admin assignment", { skip: !enabled }, async () => {
  await seedLinks();
  const profile = { role: "standard", firstName: "Anna", lastName: "Baden", gender: "weiblich", birthDate: "1991-05-20", dlrgBranch: "Baden" };
  await seed({ "users/one": profile });
  const ownerDb = dbFor("one");
  const fieldValue = { serverTimestamp: sdk.serverTimestamp };
  const submit = (db, uid, hint = "") => personLinks.request(compatDb(db), uid, { uid, email: `${uid}@example.test` }, hint, fieldValue);
  await assertSucceeds(submit(ownerDb, "one", "Früher in Heidelberg"));
  let data = (await sdk.getDoc(sdk.doc(ownerDb, "users/one"))).data();
  assert.equal(data.personLinkRequest.identityHint, "Früher in Heidelberg");
  assert.equal(data.personLinkRequest.firstName, "Anna");
  assert.equal(data.personLinkRequest.identityConfirmed, true);
  assert.equal(data.personLink, undefined);
  assert.equal(data.role, "standard");
  await assertFails(submit(dbFor("two"), "one"));
  await assertFails(sdk.updateDoc(sdk.doc(ownerDb, "users/one"), { role: "trainer" }));
  await sdk.updateDoc(sdk.doc(ownerDb, "users/one"), { gender: "" });
  await assert.rejects(submit(ownerDb, "one"), { code: "person-link/profile-incomplete" });
  await sdk.updateDoc(sdk.doc(ownerDb, "users/one"), { gender: "weiblich", lastName: "Neuer Name" });
  await assertSucceeds(submit(ownerDb, "one", "Neuer Hinweis"));
  data = (await sdk.getDoc(sdk.doc(ownerDb, "users/one"))).data();
  assert.equal(data.personLinkRequest.lastName, "Neuer Name");
  const outcomes = await Promise.allSettled([submit(ownerDb, "one", "Gleichzeitig"), commitLink(dbFor("admin"), "one", personId)]);
  assert.equal(outcomes[1].status, "fulfilled");
  data = (await sdk.getDoc(sdk.doc(ownerDb, "users/one"))).data();
  assert.equal(data.personLink.id, personId);
  assert.equal(data.personLinkStatus, "linked");
  assert.equal(data.personLinkRequest, undefined);
  assert.equal(data.role, "standard");
  await assert.rejects(submit(ownerDb, "one"), { code: "person-link/account-already-linked" });
});

test("only admins can assign existing people, including to themselves and other admins", { skip: !enabled }, async () => {
  await seedLinks();
  await env.withSecurityRulesDisabled(async (context) => {
    await sdk.updateDoc(sdk.doc(context.firestore(), "users/one"), { adminReviewPending: true });
  });
  for (const uid of ["admin", "other-admin", "one", "two"]) {
    await assertSucceeds(commitLink(dbFor("admin"), uid, personId));
    const profile = (await sdk.getDoc(sdk.doc(dbFor(uid), `users/${uid}`))).data();
    assert.equal(profile.personLink.name, directoryPerson.name);
    assert.equal(profile.role, uid.includes("admin") ? "admin" : uid === "one" ? "standard" : "trainer");
    if (uid === "one") assert.equal(profile.displayName, "Eigener Name");
    assert.equal("linkedPersonId" in profile, false);
    if (uid === "one") assert.equal(profile.adminReviewPending, false);
    await assertSucceeds(commitLink(dbFor("admin"), uid, null));
  }
  for (const [uid, role] of [["one", "standard"], ["two", "trainer"], ["organizer", "organizer"]]) {
    await seed({ [`users/${uid}`]: { role } });
    await assertFails(commitLink(dbFor(uid), uid, personId, uid));
    await assertFails(sdk.updateDoc(sdk.doc(dbFor(uid), `users/${uid}`), { personLink: { id: personId, ...directoryPerson } }));
  }
  await assert.rejects(commitLink(dbFor("admin"), "one", "0000000000000000"), { code: "person-link/person-missing" });
});

test("person reservations prevent duplicates and concurrent admins can only link one account", { skip: !enabled }, async () => {
  await seedLinks();
  const outcomes = await Promise.allSettled([
    commitLink(dbFor("admin"), "one", personId), commitLink(dbFor("other-admin"), "two", personId, "other-admin"),
  ]);
  assert.equal(outcomes.filter((result) => result.status === "fulfilled").length, 1);
  const db = dbFor("admin");
  const reservation = (await sdk.getDoc(sdk.doc(db, `personAccountLinks/${personId}`))).data();
  const other = reservation.uid === "one" ? "two" : "one";
  await assert.rejects(commitLink(db, other, personId), { code: "person-link/already-linked" });
  // Bypassing the client must not bypass uniqueness or source verification.
  const batch = sdk.writeBatch(db);
  batch.update(sdk.doc(db, `users/${other}`), { personLink: { id: personId, ...directoryPerson }, personLinkStatus: "linked" });
  batch.set(sdk.doc(db, `personAccountLinks/${personId}`), { uid: other });
  await assertFails(batch.commit());
  await assertFails(sdk.updateDoc(sdk.doc(db, `users/${other}`), { personLink: { id: secondPersonId, ...directoryPerson }, personLinkStatus: "linked" }));
});

test("archive athlete links are admin assignments with atomic reservations and independent club identity", { skip: !enabled }, async () => {
  await seedLinks();
  const a = "A" + "a".repeat(32), b = "A" + "b".repeat(32), missing = "A" + "c".repeat(32);
  const athlete = { firstName: "Anna", lastName: "Archiv", birthYear: 1991, gender: "w", discriminator: null };
  await seed({ [`statsAthletes/${a}`]: athlete, [`statsAthletes/${b}`]: { ...athlete, discriminator: 2 },
    "users/one": { role: "trainer" },
    "clubs/archive-link-club": { status: "active", responsibilityVersion: 2, managerIds: ["one"] },
    "users/stopping": { role: "standard", accountDeletionStartedAt: sdk.Timestamp.now() } });
  const admin = dbFor("admin"), owner = dbFor("one");
  const fields = { serverTimestamp: sdk.serverTimestamp, delete: sdk.deleteField };
  const link = (db, uid, id) => personLinks.commitArchive(compatDb(db), uid, id, fields);
  const user = (db, uid) => sdk.doc(db, `users/${uid}`);
  const reserve = (db, id) => sdk.doc(db, `statsAthleteAccountLinks/${id}`);
  const saved = async (db, uid) => (await sdk.getDoc(user(db, uid))).data();

  await assertSucceeds(commitLink(admin, "one", personId));
  const legacy = (await saved(owner, "one")).personLink;
  const club = (await sdk.getDoc(sdk.doc(admin, "clubProfiles/one"))).data();
  await assertFails(sdk.setDoc(user(dbFor("new-archive"), "new-archive"), { archiveAthleteId: a }));
  await assertFails(sdk.updateDoc(user(owner, "one"), { archiveAthleteId: a }));
  await assertFails(sdk.updateDoc(user(admin, "one"), { archiveAthleteId: a }));
  await assertFails(sdk.setDoc(reserve(admin, a), { uid: "one" }));
  await assertFails(link(dbFor("admin", { email_verified: false }), "one", a));
  await assertFails(sdk.getDoc(sdk.doc(owner, `statsAthletes/${a}`)));
  await assertFails(sdk.getDoc(reserve(owner, a)));
  const search = db => sdk.query(sdk.collection(db, "statsAthletes"), sdk.where("lastName", "in", ["Archiv", "archiv"]),
    sdk.orderBy("firstName"), sdk.startAt("An"), sdk.endAt("An\uf8ff"), sdk.limit(10));
  assert.equal((await assertSucceeds(sdk.getDocs(search(admin)))).size, 2);
  await assertFails(sdk.getDocs(search(owner)));
  await assert.rejects(link(admin, "stopping", a), { code: "clubs/account-deleting" });
  await assert.rejects(link(admin, "one", missing), { code: "person-link/person-missing" });
  const forged = sdk.writeBatch(admin);
  forged.update(user(admin, "one"), { archiveAthleteId: missing });
  forged.set(reserve(admin, missing), { uid: "one" });
  await assertFails(forged.commit());

  const outcomes = await Promise.allSettled([link(admin, "one", a), link(dbFor("other-admin"), "two", a)]);
  assert.equal(outcomes.filter(result => result.status === "fulfilled").length, 1);
  const winner = (await sdk.getDoc(reserve(admin, a))).data().uid;
  if (winner === "two") {
    await assert.rejects(link(admin, "one", a), { code: "person-link/already-linked" });
    await assertSucceeds(link(admin, "two", null));
    await assertSucceeds(link(admin, "one", a));
  } else {
    await assert.rejects(link(admin, "two", a), { code: "person-link/already-linked" });
  }
  assert.equal((await saved(owner, "one")).archiveAthleteId, a);
  assert.deepEqual((await saved(owner, "one")).personLink, legacy);
  assert.deepEqual((await sdk.getDoc(sdk.doc(admin, "clubProfiles/one"))).data(), club);
  assert.deepEqual((await assertSucceeds(sdk.getDoc(sdk.doc(owner, "clubs/archive-link-club")))).data().managerIds, ["one"]);
  await assertFails(sdk.deleteDoc(reserve(admin, a)));
  await assertFails(sdk.updateDoc(user(owner, "one"), { archiveAthleteId: sdk.deleteField(), updatedAt: sdk.serverTimestamp() }));
  await assertSucceeds(link(admin, "one", b));
  assert.equal((await sdk.getDoc(reserve(admin, a))).exists(), false);
  await assertSucceeds(personLinks.unlinkOwn(compatDb(owner), "one", fields, () => {}, "archive"));
  await assertSucceeds(personLinks.unlinkOwn(compatDb(owner), "one", fields, () => {}, "archive"));
  assert.equal((await sdk.getDoc(reserve(admin, b))).exists(), false);
  assert.deepEqual((await saved(owner, "one")).personLink, legacy);

  const two = dbFor("two");
  await seed({ "users/two": { role: "trainer", personLinkStatus: "requested", personLinkRequest: { status: "requested" } } });
  await assertSucceeds(link(admin, "two", a));
  const approved = await saved(two, "two");
  assert.equal(approved.archiveAthleteId, a);
  assert.equal(approved.personLinkRequest, undefined);
  assert.equal(approved.personLinkStatus, "open");
  assert.equal(approved.role, "trainer");
  await assertFails(sdk.updateDoc(user(two, "two"), { personLinkStatus: "requested" }));
  await assertFails(sdk.deleteDoc(user(two, "two")));
  await assertSucceeds(personLinks.deleteAccount(compatDb(two), "two"));
  assert.equal((await sdk.getDoc(reserve(admin, a))).exists(), false);
  await assertSucceeds(link(admin, "admin", b));
  await assertSucceeds(link(admin, "admin", null));
});

test("changing, unlinking and deleting release reservations while users can only edit their own profile", { skip: !enabled }, async () => {
  await seedLinks();
  const db = dbFor("admin");
  await assertSucceeds(commitLink(db, "one", personId));
  const owner = dbFor("one");
  const ref = sdk.doc(owner, "users/one");
  await assertSucceeds(sdk.updateDoc(ref, { displayName: "Neuer Kontoname" }));
  assert.equal((await sdk.getDoc(ref)).data().personLink.name, directoryPerson.name);
  await assertFails(sdk.updateDoc(ref, { personLink: sdk.deleteField(), personLinkStatus: "open" }));
  await assertFails(sdk.deleteDoc(sdk.doc(owner, `personAccountLinks/${personId}`)));
  await assertFails(sdk.deleteDoc(ref));
  await assertSucceeds(commitLink(db, "one", secondPersonId));
  await assertSucceeds(commitLink(db, "two", personId));
  await assertSucceeds(commitLink(db, "two", null));
  await assertSucceeds(commitLink(db, "two", personId));
  await assertSucceeds(personLinks.deleteAccount(compatDb(owner), "one"));
  await assertSucceeds(commitLink(db, "two", secondPersonId));
});

test("every role may report an issue and atomically unlink its own person without gaining link rights", { skip: !enabled }, async () => {
  for (const role of ["standard", "athlete", "trainer", "organizer", "admin"]) {
    await seedLinks();
    await seed({ "users/one": { role, displayName: "Eigener Name" } });
    const adminDb = dbFor("admin");
    await assertSucceeds(commitLink(adminDb, "one", personId));
    const owner = dbFor("one");
    const ref = sdk.doc(owner, "users/one");
    await assertSucceeds(sdk.updateDoc(ref, { personLinkIssue: {
      status: "reported", message: "Falsche Person", accountUid: "one", reportedAt: sdk.serverTimestamp(), updatedAt: sdk.serverTimestamp(),
    } }));
    // Removing only one side of the link is forbidden, even with a valid timestamp.
    await assertFails(sdk.updateDoc(ref, { personLink: sdk.deleteField(), personLinkStatus: "open", updatedAt: sdk.serverTimestamp() }));
    await assertFails(sdk.deleteDoc(sdk.doc(owner, `personAccountLinks/${personId}`)));
    const fieldValue = { serverTimestamp: sdk.serverTimestamp, delete: sdk.deleteField };
    const result = await assertSucceeds(personLinks.unlinkOwn(compatDb(owner), "one", fieldValue));
    assert.equal(result.personLink, undefined);
    const data = (await sdk.getDoc(ref)).data();
    assert.equal(data.personLinkStatus, "open");
    assert.equal(data.personLink, undefined);
    assert.equal(data.personLinkIssue, undefined);
    assert.equal(data.role, role);
    assert.equal(data.displayName, "Eigener Name");
    assert.equal((await sdk.getDoc(sdk.doc(adminDb, `personAccountLinks/${personId}`))).exists(), false);
    await assertSucceeds(commitLink(adminDb, "two", personId));
    if (role !== "admin") {
      await assertFails(personLinks.unlinkOwn(compatDb(owner), "two", fieldValue));
      await assertFails(commitLink(owner, "one", secondPersonId, "one"));
    }
  }
});

test("rules reject forged links at account creation, legacy manual IDs and altered source identities", { skip: !enabled }, async () => {
  await seedLinks();
  for (const fields of [{ linkedPersonId: personId }, { personId }, { personLinked: true },
    { personLinkStatus: "linked" }, { personLink: { id: personId } }]) {
    await assertFails(sdk.setDoc(sdk.doc(dbFor("new"), "users/new"), { role: "standard", ...fields }));
  }
  const db = dbFor("admin");
  await assertFails(sdk.updateDoc(sdk.doc(db, "users/one"), { linkedPersonId: personId, personLinked: true }));
  const batch = sdk.writeBatch(db);
  batch.update(sdk.doc(db, "users/one"), { personLink: { id: personId, name: "Gefälscht", birthYear: 1991, gender: "w", organization: "Baden" }, personLinkStatus: "linked" });
  batch.set(sdk.doc(db, `personAccountLinks/${personId}`), { uid: "one" });
  await assertFails(batch.commit());
  await seed({ "users/one": { role: "standard", linkedPersonId: "legacy", personLinked: true, personLinkStatus: "linked" } });
  await assertSucceeds(commitLink(db, "one", personId));
  await assertFails(sdk.updateDoc(sdk.doc(dbFor("admin"), "users/other-admin"), { role: "standard" }));
});

test("notification aggregations count open requests and issues without returning account documents and stay admin-only", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({
    "users/admin": { role: "admin" }, "users/trainer": { role: "trainer" },
    "users/current": { adminReviewPending: true, personLinkStatus: "requested", personLinkRequest: { status: "requested" }, personLinkIssue: { status: "reported" } },
    "users/registered": { adminReviewPending: true },
    "users/registered-request": { adminReviewPending: true, personLinkStatus: "requested" },
    "users/legacy": { personLinkRequest: { status: "requested" } },
    "users/status-only": { personLinkStatus: "requested" },
    "users/issue": { personLinkIssue: { status: "reported" } },
    "users/closed": { personLinkStatus: "linked", personLinkIssue: { status: "resolved" } },
  });
  const code = fs.readFileSync(path.join(__dirname, "../assets/js/admin-notifications.js"), "utf8");
  const countCode = code.slice(code.indexOf("  async function countAdminNotifications"), code.indexOf("  function initAdminAccountBadge"));
  const { countAdminNotifications, countAllAccounts } = new Function("window", "fetch", `${countCode}; return { countAdminNotifications, countAllAccounts };`)(
    { firebaseConfig: { projectId: "demo-lifesaving-baden" },
      LifesavingAccountNotifications: require("../assets/js/account-notifications-core.js") },
    (url, options) => fetch(url.replace("https://firestore.googleapis.com", `http://${host}`), options)
  );
  const { createMockUserToken } = require("@firebase/util");
  const user = (uid) => ({ getIdToken: async () => createMockUserToken({ sub: uid, email_verified: true }, "demo-lifesaving-baden") });
  assert.equal(await countAllAccounts(user("admin")), 9);
  assert.equal(await countAdminNotifications(user("admin")), 7);
  await sdk.updateDoc(sdk.doc(dbFor("admin"), "users/registered-request"), { adminReviewPending: false });
  assert.equal(await countAdminNotifications(user("admin")), 7, "the open request remains one notification after acknowledging the registration");
  await sdk.updateDoc(sdk.doc(dbFor("admin"), "users/registered"), { adminReviewPending: false });
  assert.equal(await countAdminNotifications(user("admin")), 6);
  await assert.rejects(countAdminNotifications(user("trainer")));
  await assert.rejects(countAllAccounts(user("trainer")));
});

test("account overview cursors query priority and legacy accounts in bounded pages", { skip: !enabled }, async () => {
  const { create } = require("../assets/js/admin-account-pages.js");
  const collectionPages = require("../assets/js/collection-pages.js");
  await env.clearFirestore();
  await seed({
    "users/admin": { role: "admin" }, "users/other-admin": { role: " ADMIN ", isAdmin: true },
    "users/a-request": { role: "standard", personLinkStatus: "requested" },
    "users/z-request": { personLinkRequest: { status: "requested" }, adminReviewPending: true },
    "users/z-organizer": { role: " Organisator " }, "users/z-trainer": { role: "trainer" },
    "users/z-athlete": { role: "kader-sportler", isKaderAthlete: true }, "users/missing-role": { displayName: "Altbestand" },
    ...Object.fromEntries(Array.from({ length: 18 }, (_, index) => [`users/standard-${String(index).padStart(2, "0")}`, { role: "standard" }])),
  });
  const db = dbFor("admin");
  function query(constraints = []) {
    const add = (constraint) => query([...constraints, constraint]);
    return { where: (...args) => add(sdk.where(...args)), orderBy: (field) => add(sdk.orderBy(field)),
      limit: (size) => add(sdk.limit(size)), startAfter: (doc) => add(sdk.startAfter(doc)),
      get: () => sdk.getDocsFromServer(sdk.query(sdk.collection(db, "users"), ...constraints)) };
  }
  const pages = create({ collection: query(), documentId: sdk.documentId(), createPages: collectionPages.create });
  let reads = 0;
  while (pages.cutoff("") < 5) {
    assert.ok(await pages.next("") <= 10);
    assert.ok(++reads < 18);
  }
  assert.deepEqual(pages.docs.map((doc) => doc.id).sort(), ["a-request", "admin", "other-admin", "z-athlete", "z-organizer", "z-request", "z-trainer"]);
  assert.equal(await pages.next(""), 10);
  assert.equal(await pages.next(""), 9);
  while (pages.hasMore("")) {
    assert.ok(await pages.next("") <= 10);
    assert.ok(++reads < 23);
  }
  assert.equal(pages.docs.length, 26);
  assert.equal(pages.docs.some((doc) => doc.id === "missing-role"), true);
  const requests = create({ collection: query(), documentId: sdk.documentId(), createPages: collectionPages.create });
  assert.equal(await requests.next("", "requested"), 1);
  assert.equal(await requests.next("", "requested"), 1);
  assert.equal(requests.hasMore("", "requested"), false);
  assert.deepEqual(requests.docs.map((doc) => doc.id).sort(), ["a-request", "z-request"]);
});

test("cached worktime preparation still sees reservations written by another browser", { skip: !enabled }, async () => {
  await env.clearFirestore();
  await seed({ "users/worktime-cache": { role: "trainer" } });
  const db = compatDb(dbFor("worktime-cache"));
  const api = { FieldValue: { serverTimestamp: sdk.serverTimestamp }, Timestamp: sdk.Timestamp };
  await assertSucceeds(worktimeStore.commit(db, "worktime-cache", "first", worktime({ start: "08:00", end: "09:00" }), api));
  const other = compatDb(dbFor("worktime-cache"));
  await assertSucceeds(worktimeStore.commit(other, "worktime-cache", "remote", worktime({ start: "10:00", end: "11:00" }), api));
  await assert.rejects(worktimeStore.commit(db, "worktime-cache", "overlap", worktime({ start: "10:30", end: "11:30" }), api), { code: "worktime/overlap" });
  await assertSucceeds(worktimeStore.commit(db, "worktime-cache", "adjacent", worktime({ start: "11:00", end: "12:00" }), api));
});
