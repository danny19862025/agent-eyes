/** Record console output, exceptions, dialogs, and failed requests while the page runs. */
export async function collectEvents(cdp) {
  const { frameTree } = await cdp.send("Page.getFrameTree");
  const events = {
    mainStatus: null,
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    networkFailures: [],
    dialogs: [],
  };
  watchConsole(cdp, events);
  watchNetwork(cdp, events, frameTree.frame.id);

  cdp.on("Page.javascriptDialogOpening", ({ type, message }) => {
    events.dialogs.push({ type, message });
    // An open dialog freezes the page. Only prompts that ask a question are declined.
    const accept = type === "alert" || type === "beforeunload";
    cdp.send("Page.handleJavaScriptDialog", { accept }).catch((err) => {
      events.consoleWarnings.push({ type: "agent-eyes", text: `Could not close dialog: ${err.message}` });
    });
  });
  return events;
}

function watchConsole(cdp, events) {
  const record = (level, type, text) => {
    if (level === "error") events.consoleErrors.push({ type, text });
    else if (level === "warning") events.consoleWarnings.push({ type, text });
  };

  cdp.on("Runtime.consoleAPICalled", ({ type, args = [] }) => {
    const text = args.map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type));
    record(type, type, text.join(" "));
  });

  // Messages from the browser itself, such as CSP and CORS violations.
  cdp.on("Log.entryAdded", ({ entry }) => {
    if (entry.source !== "network") record(entry.level, entry.source, entry.text);
  });

  cdp.on("Runtime.exceptionThrown", ({ exceptionDetails: ex }) => {
    const frame = ex.stackTrace?.callFrames[0];
    // CDP positions count from 0; editors and browsers show them from 1.
    events.pageErrors.push({
      message: ex.exception?.description || ex.text,
      url: ex.url || frame?.url || "",
      line: ex.lineNumber + 1,
      column: ex.columnNumber + 1,
    });
  });
}

function watchNetwork(cdp, events, mainFrameId) {
  const requests = new Map();
  let mainRequestId = null;

  cdp.on("Network.requestWillBeSent", ({ requestId, request, type, frameId }) => {
    requests.set(requestId, { url: request.url, method: request.method });
    if (type === "Document" && frameId === mainFrameId) mainRequestId = requestId;
  });

  cdp.on("Network.responseReceived", ({ requestId, response, type }) => {
    if (requestId === mainRequestId) events.mainStatus = response.status;
    if (response.status >= 400) {
      events.networkFailures.push({
        url: response.url,
        method: requests.get(requestId)?.method ?? "GET",
        status: response.status,
        statusText: response.statusText,
        resourceType: type,
      });
    }
  });

  cdp.on("Network.loadingFailed", ({ requestId, canceled, errorText, blockedReason, type }) => {
    if (canceled) return;
    const { url = "", method = "GET" } = requests.get(requestId) ?? {};
    const reason = blockedReason ? `blocked: ${blockedReason}` : errorText || "Network error";
    events.networkFailures.push({ url, method, status: 0, errorText: reason, resourceType: type });
  });
}
