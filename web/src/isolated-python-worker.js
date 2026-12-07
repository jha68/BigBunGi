// The app gives this port to one specific frame at the configured origin.
// The runtime never receives a window handle or a port for account operations.
export function runnerOrigin(value, appOrigin) {
  const app = new URL(appOrigin);
  const runner = new URL(value);
  const loopback = host => ["localhost", "127.0.0.1", "[::1]"].includes(host);
  const local = loopback(app.hostname) && loopback(runner.hostname);
  const publicHost = /^bigbungi-python-(production|staging)\.[a-z0-9-]+\.workers\.dev$/.test(runner.hostname);
  if (runner.origin !== value || runner.hostname === app.hostname ||
      !(local ? ["http:", "https:"].includes(runner.protocol)
        : runner.protocol === "https:" && !runner.port && publicHost)) {
    throw new Error("독립된 Python 실행 주소를 확인하지 못했습니다.");
  }
  return runner.origin;
}

export function createIsolatedPythonWorker(base, version) {
  const lifetime = new AbortController();
  let frame, port;
  async function connect() {
    try {
      const response = await fetch(base + "python-runner.json", {
        credentials: "omit", redirect: "error", signal: lifetime.signal,
      });
      if (!response.ok) throw new Error("Python 실행 주소를 불러오지 못했습니다.");
      const origin = runnerOrigin((await response.json()).origin, location.origin);
      if (lifetime.signal.aborted) return;
      frame = document.createElement("iframe");
      frame.hidden = true;
      frame.title = "Python 실행 환경";
      frame.referrerPolicy = "no-referrer";
      frame.sandbox.add("allow-scripts", "allow-same-origin");
      frame.addEventListener("load", () => {
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = event => transport.onmessage(event);
        port.onmessageerror = () => transport.onerror({ message: "Python 실행 결과를 읽지 못했습니다." });
        frame.contentWindow.postMessage({ type: "connect", version }, origin, [channel.port2]);
      }, { once: true, signal: lifetime.signal });
      frame.src = origin + "/frame";
      document.body.append(frame);
    } catch (error) {
      if (!lifetime.signal.aborted) transport.onerror(error);
    }
  }
  const transport = {
    postMessage(message) {
      if (message.type === "init") void connect();
      else port.postMessage(message);
    },
    terminate() {
      lifetime.abort();
      port?.postMessage({ type: "dispose" });
      port?.close();
      frame?.remove();
    },
  };
  return transport;
}
