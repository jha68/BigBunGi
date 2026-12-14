export const BASE = import.meta.env.BASE_URL;

export async function jsonFile(path) {
  const r = await fetch(BASE + path);
  if (!r.ok) throw new Error(`자료를 불러오지 못했습니다 (${r.status}). 새로고침해 주세요.`);
  return r.json();
}
const studyMockFiles = new Map();
export function studyMockFile(path) {
  if (!studyMockFiles.has(path))
    studyMockFiles.set(
      path,
      jsonFile(path).catch((error) => {
        studyMockFiles.delete(path);
        throw error;
      }),
    );
  return studyMockFiles.get(path);
}
