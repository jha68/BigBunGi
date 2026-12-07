// Only this document owns the Worker. The application transfers a fresh port
// on every start and checks the target origin when it transfers it.
window.addEventListener("message", function connect(event) {
  if (event.source !== parent || event.origin !== document.documentElement.dataset.appOrigin ||
      event.data?.type !== "connect" || !/^[0-9a-f]{12}$/.test(event.data.version) ||
      event.ports.length !== 1) return;
  window.removeEventListener("message", connect);
  const [port] = event.ports;
  const channel = new MessageChannel();
  const runtime = channel.port1;
  let worker, ready = false, active = null, executing = false;
  function dispose() {
    worker?.terminate();
    runtime.close();
    port.close();
  }
  function fail(message) {
    port.postMessage({ type: "fatal", message });
    dispose();
  }
  window.addEventListener("pagehide", dispose, { once: true });
  try {
    worker = new Worker("/python-worker.js?v=" + event.data.version);
  } catch {
    fail("독립된 Python 실행 환경을 열지 못했습니다.");
    return;
  }
  worker.onerror = () => fail("Python 실행 환경에서 오류가 발생했습니다.");
  runtime.onmessageerror = () => fail("Python 실행 결과를 읽지 못했습니다.");
  runtime.onmessage = ({ data }) => {
    if (!data) return;
    if (!ready) {
      if (data.type === "status" && typeof data.message === "string")
        port.postMessage({ type: "status", message: data.message });
      if (data.type === "fatal") fail(String(data.message));
      if (data.type === "ready" && typeof data.version === "string") {
        ready = true;
        port.postMessage({ type: "ready", version: data.version });
      }
      return;
    }
    if (active === null || data.id !== active) return;
    if (data.type === "packages" && !executing) port.postMessage({ type: "packages", id: active });
    if (data.type === "executing" && !executing) {
      executing = true;
      port.postMessage({ type: "executing", id: active });
    }
    if (data.type === "result") {
      const id = active;
      active = null;
      try {
        const result = readResult(data.result);
        port.postMessage({ type: "result", id, result, duration: Number.isFinite(data.duration) ? data.duration : 0 });
      } catch {
        port.postMessage({ type: "result", id, result: { error: "Python 실행 결과의 형식을 읽지 못했습니다.", answers: {} }, duration: 0 });
      }
    }
  };
  port.onmessage = ({ data }) => {
    if (data?.type === "dispose") return dispose();
    if (data?.type !== "run" || !ready || active !== null || !Number.isSafeInteger(data.id)) return;
    active = data.id;
    executing = false;
    runtime.postMessage({ type: "run", id: active, code: data.code, files: data.files, submissionName: data.submissionName });
  };
  worker.postMessage({ type: "init" }, [channel.port2]);
});

// Project worker output onto the data types rendered by the editor and grader.
// Nested table cells and answers can be produced by ordinary pandas objects.
function readResult({ stdout, stderr, error, answers, display, submission, submissionText, plots }) {
  function cell(value) {
    if (value == null || ["string", "number", "boolean"].includes(typeof value)) return value;
    return JSON.stringify(value);
  }
  function record(value) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cell(item)]));
  }
  const result = {
    stdout: typeof stdout === "string" ? stdout : "", stderr: typeof stderr === "string" ? stderr : "",
    error: typeof error === "string" ? error : null, answers: record(answers || {}),
    plots: (plots || []).slice(0, 4).filter(p => typeof p === "string"),
  };
  if (display?.kind === "text" && typeof display.text === "string")
    result.display = { kind: "text", text: display.text };
  if (display?.kind === "table")
    result.display = { kind: "table", columns: display.columns.map(cell), rows: display.rows.slice(0, 20).map(row => row.map(cell)), total: Number(display.total) || 0 };
  if (submission) result.submission = { columns: submission.columns.map(cell), rows: submission.rows.map(record) };
  if (typeof submissionText === "string") result.submissionText = submissionText;
  return result;
}
