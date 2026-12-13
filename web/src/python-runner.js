// Only the current worker and run may update the UI or release its deadline.
export function createPythonRunner({ base, createWorker, onRuntime, onRunning, onResult, notify, fetchFile = fetch }) {
  let worker = null, active = null, timer = null, sequence = 0;
  let ready = false, failed = false;
  const cache = new Map();

  function clearDeadline() {
    clearTimeout(timer);
    timer = null;
  }
  function deadline(ms, expire) {
    clearDeadline();
    const handle = setTimeout(() => {
      if (timer === handle) expire();
    }, ms);
    timer = handle;
  }
  function finish(result) {
    const meta = active;
    clearDeadline();
    active = null;
    meta.controller.abort();
    onRunning(null);
    onResult(meta, { ...result, code: meta.code });
  }
  function failure(message) {
    return { stdout: "", stderr: "", error: message, duration: 0, answers: {} };
  }
  function dispose() {
    clearDeadline();
    active?.controller.abort();
    active = null;
    const previous = worker;
    worker = null;
    previous?.terminate();
    ready = false;
  }
  function fail(message) {
    if (active) finish(failure(message));
    dispose();
    failed = true;
    onRuntime({ ready: false, error: true, message });
  }
  function start() {
    dispose();
    failed = false;
    onRunning(null);
    onRuntime({ ready: false, message: "Python 실행 환경 준비 중…" });
    try {
      const current = createWorker();
      worker = current;
      current.onerror = event => {
        if (worker === current) fail("실행 환경 오류: " + event.message);
      };
      current.onmessage = ({ data }) => {
        if (worker !== current) return;
        switch (data.type) {
          case "status":
            if (!ready) onRuntime({ ready: false, message: data.message });
            return;
          case "ready":
            if (ready) return;
            clearDeadline();
            ready = true;
            onRuntime({ ready: true, message: `Python ${data.version} · 준비됨` });
            return;
          case "fatal":
            fail(data.message);
            return;
        }
        if (!active || data.id !== active.token) return;
        switch (data.type) {
          case "packages":
            onRunning({ id: active.id, stage: "라이브러리 준비 중…" });
            break;
          case "executing":
            onRunning({ id: active.id, stage: "코드 실행 중…" });
            deadline(60000, () => stop("실행 시간이 60초를 초과했습니다. 반복문 또는 모델 크기를 확인하세요."));
            break;
          case "result":
            finish({ ...data.result, duration: data.duration });
            break;
        }
      };
      deadline(120000, () => fail("실행 환경 준비 시간이 초과됐습니다. 인터넷 연결을 확인하고 다시 시작하세요."));
      current.postMessage({ type: "init" });
    } catch (error) {
      fail("실행 환경 오류: " + error.message);
    }
  }
  function stop(message = "실행을 중지했습니다. 코드는 보존됩니다.") {
    if (!active) return;
    finish(failure(message));
    start();
  }
  async function run({ id, code, files, dataId = id, submissionName, context }) {
    if (active) return;
    if (!ready) {
      notify(failed ? "실행 환경을 다시 시작한 뒤 코드를 실행해 주세요."
        : "Python 실행 환경을 준비 중입니다. 준비가 끝나면 다시 실행해 주세요.");
      return;
    }
    // Retain caller context locally for the result callback, outside the worker message.
    const meta = { id, code, submissionName, context, token: ++sequence, controller: new AbortController() };
    active = meta;
    onRunning({ id, stage: "데이터 준비 중…" });
    deadline(120000, () => stop("데이터 또는 라이브러리를 준비하지 못했습니다. 네트워크 상태를 확인하세요."));
    try {
      const directory = submissionName ? "content/mock-exams/data" : "content/data";
      const entries = await Promise.all(files.map(async ({ name }) => {
        const url = `${base}${directory}/${dataId}/${name}`;
        let content = cache.get(url);
        if (content === undefined) {
          const response = await fetchFile(url, { signal: meta.controller.signal });
          if (!response.ok) throw new Error(`${name} 다운로드 실패`);
          content = await response.text();
          if (meta === active) cache.set(url, content);
        }
        return [name, content];
      }));
      if (meta !== active) return;
      worker.postMessage({ type: "run", id: meta.token, code, files: Object.fromEntries(entries), submissionName });
    } catch (error) {
      if (meta === active) finish(failure(error.message));
    }
  }
  return { start, stop, run, dispose, get started() { return !!worker; }, get busy() { return !!active; } };
}
