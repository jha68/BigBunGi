export function downloadText(filename, contents, type) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([contents], { type }));
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    // Leave the URL valid until the browser has started the download.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function downloadJson(filename, data) {
  downloadText(filename, JSON.stringify(data, null, 2), "application/json");
}
