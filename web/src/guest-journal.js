import { box, equal, learningEntries, pathKey } from "../../shared/learning-patch.mjs";
import { accountStorage, readStored } from "./saas-client.js";
import { mockRecords } from "./mock-records.js";

export function guestSnapshot() {
  const keys = accountStorage();
  return { ...readStored(keys.practice), mockExam: mockRecords(readStored(keys.mock)) };
}
export function initializeJournal(snapshot) {
  return { entries: Object.fromEntries(learningEntries(snapshot).map(entry => [pathKey(entry.path), {
    ...entry, before: entry.after, legacy: true, version: crypto.randomUUID(),
  }])), pending: null };
}
export function recordGuestChanges(journal, changes) {
  for (const change of changes) {
    const key = pathKey(change.path), previous = journal.entries[key];
    if (previous && equal(previous.after, change.after)) continue;
    journal.entries[key] = { ...change, before: previous?.before || change.before || box(undefined),
      legacy: previous?.legacy || false, version: crypto.randomUUID() };
    if (change.path[0] === "mockExam" && change.path[1] === "completed") {
      for (const [retryKey, entry] of Object.entries(journal.entries))
        if (entry.path[0] === "mockExam" && entry.path[1] === "retries" && entry.path[2] === change.path[2] &&
            entry.path[3] !== change.after.value?.id) delete journal.entries[retryKey];
    }
  }
  return journal;
}
export const guestCandidates = journal => {
  const entries = Object.values(journal.entries).filter(entry => entry.legacy || !equal(entry.before, entry.after));
  // A new retry may target an account without its original submitted attempt.
  // Offer that attempt explicitly, unchecked, even if it was imported before.
  for (const entry of [...entries]) {
    if (entry.path[0] !== "mockExam" || entry.path[1] !== "retries") continue;
    const base = journal.entries[pathKey(["mockExam", "completed", entry.path[2]])];
    if (base?.after.value?.id === entry.path[3] && !entries.includes(base)) entries.push(base);
  }
  return entries;
};
export const GUEST_REVIEW_STORAGE = "bigbungi.saas.guest-reviewed";
export const guestReviewKey = (journal, userId) => JSON.stringify({ userId,
  entries: guestCandidates(journal).map(entry => [pathKey(entry.path), entry.version]).sort(), pending: journal.pending?.id || null });
export function acknowledgeGuest(journal, batch) {
  if (journal.pending?.id !== batch.id) return journal;
  for (const applied of batch.entries) {
    const key = pathKey(applied.path), current = journal.entries[key];
    if (!current) continue;
    // Rebase edits made during upload, including undo back to the old value.
    current.before = applied.after;
    current.legacy = false;
  }
  if (journal.pending?.id === batch.id) journal.pending = null;
  return journal;
}
export function forgetDeletedAccount(journal, userId) {
  // The deleted account can no longer acknowledge its import. Leave all guest edits intact.
  if (userId && journal.pending?.userId === userId) journal.pending = null;
  return journal;
}

// IndexedDB read/write transactions serialize edits and acknowledgements across tabs.
let connection, pending = Promise.resolve();
function database() {
  return connection ||= new Promise((resolve, reject) => {
    const request = indexedDB.open("bigbungi-guest-changes", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("journal");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { connection = null; reject(request.error); };
  });
}
function transact(change) {
  const operation = (async () => {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("journal", "readwrite"), store = tx.objectStore("journal");
      const read = store.get("current");
      let result;
      read.onsuccess = () => {
        try {
          const journal = read.result || initializeJournal(guestSnapshot());
          result = change(journal);
          store.put(journal, "current");
        } catch (error) { reject(error); tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error("비회원 변경 기록을 보관하지 못했습니다."));
    });
  })();
  pending = Promise.allSettled([pending, operation]).then(() => undefined);
  return operation;
}
export const guestJournal = {
  read: () => transact(journal => structuredClone(journal)),
  record: changes => transact(journal => recordGuestChanges(journal, changes)),
  flush: () => pending,
  prepare: (userId, revision, entries) => transact(journal => {
    if (journal.pending) {
      if (journal.pending.userId !== userId) throw new Error("이전 계정으로 가져오던 기록이 있습니다. 그 계정으로 로그인해 결과를 먼저 확인해 주세요.");
      return structuredClone(journal.pending);
    }
    const batch = { id: crypto.randomUUID(), userId, revision, entries };
    journal.pending = batch;
    return structuredClone(batch);
  }),
  acknowledge: batch => transact(journal => acknowledgeGuest(journal, batch)),
  forgetAccount: userId => transact(journal => forgetDeletedAccount(journal, userId)),
  releaseConflict: id => transact(journal => { if (journal.pending?.id === id) journal.pending = null; }),
};
