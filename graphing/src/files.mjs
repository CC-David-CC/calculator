const MAX_SESSION_BYTES = 256 * 1024;
const encoder = new TextEncoder();

function checkSize(text) {
  if (typeof text !== 'string') throw new Error('The calculation file is not text.');
  if (text.length > MAX_SESSION_BYTES || encoder.encode(text).byteLength > MAX_SESSION_BYTES) {
    throw new Error('This calculator session is too large (maximum 256 KiB).');
  }
}

/** Read a note produced by the original WebOS Calculator without evaluating it. */
export function parseLegacyNote(content) {
  checkSize(content);
  const match = /^Expression: ([^\r\n]{1,512})\r?\nAngle unit: (degrees|radians)\r?\n(?:Ans used: ([+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?)\r?\n)?Result: ([+-]?(?:(?:\d+\.?\d*)|(?:\.\d+))(?:e[+-]?\d+)?)\r?\n?$/i.exec(content);
  if (!match) throw new Error('This is not a supported calculation note.');
  const recordedResult = Number(match[4]);
  const missingAns = match[3] === undefined;
  const ansUsed = missingAns ? recordedResult : Number(match[3]);
  if (!Number.isFinite(recordedResult) || !Number.isFinite(ansUsed)) {
    throw new Error('This calculation note contains an invalid result.');
  }
  return {
    expression: match[1],
    unit: match[2].toLowerCase() === 'degrees' ? 'deg' : 'rad',
    recordedResult,
    ansUsed,
    missingAns,
  };
}

/** Decode only. Validation and applying a session remain application concerns. */
export function readSessionFile(text, validate) {
  checkSize(text);
  if (/^Expression: /i.test(text)) {
    return { session: parseLegacyNote(text), legacy: true };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('This is not a valid calculator session or calculation note.');
  }
  return { session: validate(parsed), legacy: false };
}

/**
 * File operations use the existing WebOS document coordinator. The caller owns
 * the session model and must increment its revision for each authored change.
 */
export function createFiles({
  host,
  element,
  isCurrent,
  getRevision,
  snapshot,
  validate,
  apply,
  report,
}) {
  const operations = host?.documentOperations;
  const storage = host?.storage;
  const workspaceContext = storage?.workspaceMirrorContext ?? storage?.mirrorFileContext;
  const available = Boolean(
    typeof operations?.begin === 'function' &&
    typeof operations?.bindControl === 'function' &&
    typeof workspaceContext === 'function' &&
    typeof storage?.pickFile === 'function' &&
    typeof storage?.pickFolder === 'function' &&
    typeof host?.ui?.confirm === 'function',
  );
  let disposed = false;
  let pending = false;
  const cleanups = new Set();
  // Retain the window flag used by the original Calculator integration.
  const saveState = host?.w ? (host.w.calculator ??= {}) : null;
  if (saveState) saveState.saving = false;

  function current() {
    return !disposed && !host?.signal?.aborted && element?.isConnected !== false && isCurrent();
  }

  function setBusy(value) {
    pending = value;
    if (saveState) saveState.saving = value;
  }

  function begin(kind) {
    if (!current()) return null;
    if (!available) {
      report('Open this calculator in WebOS to use My files.', 'info');
      return null;
    }
    if (pending) {
      report('A calculator file operation is already in progress.', 'info');
      return null;
    }
    const operation = operations.begin(kind);
    if (!operation) {
      report('Another file operation is in progress.', 'info');
      return null;
    }
    setBusy(true);
    return operation;
  }

  function finish(operation) {
    setBusy(false);
    operation.finish();
  }

  function checkRevision(revision, stage) {
    if (getRevision() !== revision) {
      throw new Error(`The calculator session changed while ${stage}. Try again.`);
    }
  }

  async function save(path) {
    const operation = begin('save');
    if (!operation) return null;
    try {
      // Serialize immediately: later edits never change an already-started save.
      const revision = getRevision();
      const captured = snapshot();
      const serialized = JSON.stringify(captured, null, 2);
      if (serialized === undefined) throw new Error('There is no calculator session to save.');
      const content = serialized + '\n';
      checkSize(content);
      if (typeof path !== 'string' || !path.trim()) throw new Error('Enter a file path.');
      const context = await workspaceContext();
      if (!current() || !context.valid()) return null;
      const target = path.startsWith('/') ? path : '/' + path;
      const filename = target.split('/').at(-1);
      const destination = context.path(filename && !filename.includes('.') ? target + '.calc.json' : target);
      if (!/\.json$/i.test(destination)) throw new Error('Use a .calc.json or .json file name.');
      if (!operation.claimDocument((context.storage ?? 'mirror') + ':' + destination)) {
        throw new Error('This file is busy in another window.');
      }

      let version = null;
      let existing = null;
      try {
        existing = await context.files.stat(destination);
      } catch (error) {
        if (error.message !== 'File not found.') throw error;
      }
      if (!current() || !context.valid()) return null;
      if (existing) {
        if (existing.status === 'conflict') {
          throw new Error('Resolve the existing file conflict in Files first.');
        }
        // Keep the pre-confirmation version so concurrent changes are detected.
        version = existing.version;
        const replace = await host.ui.confirm('Replace ' + destination + '?', {
          title: 'Replace calculator session',
          confirmLabel: 'Replace',
          cancelLabel: 'Cancel',
          danger: true,
          signal: host.signal,
        });
        if (!replace) {
          if (current()) report('Save cancelled.', 'info');
          return null;
        }
      }
      if (!current() || !context.valid()) return null;
      if (!operation.current()) throw new Error('The file operation was cancelled.');
      if (!operation.enterLocalWrite()) {
        throw new DOMException('The calculator window closed before saving.', 'AbortError');
      }
      const saved = await context.files.write(destination, content, version);
      if (!current() || !context.valid() || !operation.current()) return null;
      if (!operation.setDocument((context.storage ?? 'mirror') + ':' + destination)) {
        throw new Error('The file operation was cancelled.');
      }
      if (saved.status === 'conflict') {
        report('Saved on this device, but the server has a conflicting copy. Resolve it in Files: ' + destination, 'warning');
      } else if (getRevision() !== revision) {
        report('Saved the earlier session to ' + destination + '; the current session has changed.', 'info');
      } else if (context.files.temporary) {
        report('Saved to temporary Files: ' + destination, 'success');
      } else {
        report('Saved on this device; syncing with server: ' + destination, 'success');
      }
      return { path: destination, status: saved.status };
    } catch (error) {
      if (current()) report('Could not save calculator session: ' + error.message, 'error');
      return null;
    } finally {
      finish(operation);
    }
  }

  async function open(selectedFile = null) {
    const operation = begin('load');
    if (!operation) return null;
    const revision = getRevision();
    try {
      let selected = selectedFile?.path;
      if (!selected) {
        const replace = await host.ui.confirm('Replace the current calculator session with a saved file?', {
          title: 'Open calculator session', confirmLabel: 'Choose file', cancelLabel: 'Keep session', signal: host.signal,
        });
        if (!replace || !current()) return null;
        checkRevision(revision, 'confirming');
        selected = await storage.pickFile({ extensions: ['.json', '.txt'], signal: host.signal });
      }
      if (!selected || !current()) return null;
      checkRevision(revision, 'choosing a file');
      const context = await workspaceContext();
      if (!current() || !context.valid()) return null;
      checkRevision(revision, 'opening');
      const source = context.path(selected);
      if (selectedFile && (selectedFile.owner !== context.owner || selectedFile.storage !== (context.storage ?? 'mirror'))) {
        throw new Error('The selected file belongs to a different workspace.');
      }
      if (!operation.claimDocument((context.storage ?? 'mirror') + ':' + source)) {
        throw new Error('This file is busy in another window.');
      }
      if (typeof context.files.readBounded !== 'function') {
        throw new Error('Reload the desktop before opening calculator sessions.');
      }
      let file;
      try {
        file = await context.files.readBounded(source, MAX_SESSION_BYTES);
      } catch (error) {
        if (error.message === 'This file exceeds the allowed size.') {
          throw new Error('This calculator session is too large (maximum 256 KiB).');
        }
        throw error;
      }
      if (!current() || !context.valid()) return null;
      checkRevision(revision, 'opening');
      if (file.status === 'conflict') throw new Error('Resolve the file conflict in Files first.');
      if (selectedFile && file.sha256 !== selectedFile.sha256) throw new Error('The selected file changed. Refresh Files and open it again.');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(file.data);
      const loaded = readSessionFile(text, validate);
      if (!current() || !context.valid()) return null;
      checkRevision(revision, 'opening');
      if (!operation.current() || !operation.setDocument((context.storage ?? 'mirror') + ':' + source)) {
        throw new Error('The file operation was cancelled.');
      }
      apply(loaded.session, { source, legacy: loaded.legacy });
      if (loaded.legacy) {
        report(loaded.session.missingAns
          ? 'Opened an older calculation note. Its original Ans is unavailable; Ans is the recorded result. Calculate to verify it.'
          : 'Opened a calculation note. The recorded result has not been recalculated; Ans is restored to the value used.', 'info');
      } else {
        report('Opened calculator session from My files: ' + source, 'success');
      }
      return { path: source, ...loaded };
    } catch (error) {
      if (current()) report('Could not open calculator session: ' + error.message, 'error');
      if (selectedFile) throw error;
      return null;
    } finally {
      finish(operation);
    }
  }

  async function chooseFolder(path) {
    const operation = begin('save');
    if (!operation) return null;
    try {
      const originalPath = typeof path === 'string' && path ? path : '/Calculator.calc.json';
      const folder = await storage.pickFolder({ signal: host.signal });
      if (folder === null || !current()) return null;
      const context = await workspaceContext();
      if (!current() || !context.valid() || !operation.current()) return null;
      const name = context.name(originalPath.split('/').pop());
      // The UI applies this only if its path field still equals originalPath.
      return context.path((folder === '/' ? '' : folder) + '/' + name);
    } catch (error) {
      if (current()) report('Could not choose folder: ' + error.message, 'error');
      return null;
    } finally {
      finish(operation);
    }
  }

  function bind(button) {
    if (!available || disposed) return () => {};
    const unbind = operations.bindControl(button);
    let bound = true;
    const cleanup = () => {
      if (!bound) return;
      bound = false;
      cleanups.delete(cleanup);
      unbind();
    };
    cleanups.add(cleanup);
    return cleanup;
  }

  return {
    available,
    get busy() { return pending; },
    bind,
    save,
    open,
    chooseFolder,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cleanup of [...cleanups]) cleanup();
      // An already-dispatched write remains owned by its operation until it
      // settles; disposal cannot cancel or undo that storage write.
    },
  };
}
