import { applyLearningPatch, learningDiff } from "../../shared/learning-patch.mjs";

const fields = ["drafts", "answers", "notes", "highlights", "progress"];
let lockDatabase;

// Both lock implementations serialize the localStorage read/modify/write across tabs.
async function withStorageLock(key, write) {
  if (navigator.locks) return navigator.locks.request(key, write);
  if (!lockDatabase) {
    lockDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open("bigbungi-practice-writes", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("locks");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch(error => { lockDatabase = null; throw error; });
  }
  const db = await lockDatabase;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("locks", "readwrite");
    tx.objectStore("locks").get(key).onsuccess = () => {
      try { write(); }
      catch (error) { reject(error); tx.abort(); }
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

export function mergePracticeEdit(stored, previous, next) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return next;
  const before = {}, after = {};
  for (const field of fields) {
    if (previous[field] !== next[field]) {
      before[field] = previous[field];
      after[field] = next[field];
    }
  }
  const changes = learningDiff(before, after);
  const moved = previous.selected !== next.selected;
  if (!changes.length && !moved) return stored;
  const merged = applyLearningPatch(stored, changes);
  if (moved) merged.selected = next.selected;
  return merged;
}

export function createPracticeWriter(key, initial, fromServer) {
  let previous = initial, first = true, pending = 0, failed = false;
  return {
    get pending() { return pending > 0; },
    get failed() { return failed; },
    async save(next, signal) {
      pending++;
      try {
        await withStorageLock(key, () => {
          if (signal.aborted) return;
          let stored;
          try { stored = JSON.parse(localStorage.getItem(key)); }
          catch (error) { if (!(error instanceof SyntaxError)) throw error; }
          const merged = first && fromServer ? next : mergePracticeEdit(stored, previous, next);
          if (merged !== stored) localStorage.setItem(key, JSON.stringify(merged));
          // After a failed write, retry all changes since the last successful one.
          previous = next;
          first = false;
        });
        if (!signal.aborted) failed = false;
      } catch (error) {
        if (!signal.aborted) failed = true;
        throw error;
      } finally {
        pending--;
      }
    },
  };
}
