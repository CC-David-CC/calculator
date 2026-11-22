import test from 'node:test';
import assert from 'node:assert/strict';
import { createFiles, parseLegacyNote, readSessionFile } from '../src/files.mjs';

const encode = (text) => new TextEncoder().encode(text);
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

function fixture({workspace=false}={}) {
  let revision = 0;
  let state = { format: 'calculator', version: 1, expression: '2 + 2' };
  let current = true;
  let finished = 0;
  const reports = [];
  const applied = [];
  const writes = [];
  const documents = [];
  const memory = new Map();
  const controller = new AbortController();
  const context = {
    valid: () => current,
    path: (path) => path,
    name: (name) => name,
    files: {
      async stat(path) {
        if (!memory.has(path)) throw new Error('File not found.');
        return { version: memory.get(path).version, status: 'clean' };
      },
      async write(path, content, version) {
        writes.push({ path, content, version });
        const old = memory.get(path);
        if ((old?.version ?? null) !== version) throw new Error('File version changed.');
        memory.set(path, { content, version: (old?.version ?? 0) + 1 });
        return { status: 'pending' };
      },
      async readBounded(path, limit) {
        const data = encode(memory.get(path).content);
        if (data.byteLength > limit) throw new Error('This file exceeds the allowed size.');
        return { data, status: 'clean' };
      },
    },
  };
  const host = {
    w: {},
    signal: controller.signal,
    documentOperations: {
      begin: () => ({
        claimDocument: () => true,
        enterLocalWrite: () => true,
        current: () => current,
        setDocument: (name) => { documents.push(name); return true; },
        finish: () => { finished++; },
      }),
      bindControl: () => () => {},
    },
    ui: { confirm: async () => true },
    storage: {
      mirrorFileContext: async () => context,
      pickFile: async () => '/session.calc.json',
      pickFolder: async () => '/work',
    },
  };
  if (workspace) {
    context.owner = 'guest';
    context.storage = 'temporary';
    context.files.temporary = true;
    host.storage.workspaceMirrorContext = async () => context;
    host.storage.mirrorFileContext = () => assert.fail('Guest must use workspace storage');
  }
  const validate = (data) => {
    if (data?.format !== 'calculator' || data?.version !== 1) throw new Error('Unsupported session.');
    return data;
  };
  const files = createFiles({
    host,
    element: { isConnected: true },
    isCurrent: () => current,
    getRevision: () => revision,
    snapshot: () => structuredClone(state),
    validate,
    apply: (session, metadata) => { applied.push({ session, metadata }); state = session; revision++; },
    report: (message, kind) => reports.push({ message, kind }),
  });
  return {
    files, host, context, memory, reports, applied, writes, documents, controller, validate,
    edit: (expression) => { state.expression = expression; revision++; },
    invalidate: () => { current = false; },
    get finished() { return finished; },
  };
}

test('legacy notes restore original Ans without evaluating the expression', () => {
  const note = 'Expression: Ans + 2\nAngle unit: degrees\nAns used: 3\nResult: 5\n';
  assert.deepEqual(parseLegacyNote(note), {
    expression: 'Ans + 2', unit: 'deg', ansUsed: 3, recordedResult: 5, missingAns: false,
  });
  assert.equal(readSessionFile(note, () => { throw new Error('must not validate legacy as JSON'); }).legacy, true);
  const old = parseLegacyNote('Expression: Ans + 2\r\nAngle unit: radians\r\nResult: 5\r\n');
  assert.equal(old.ansUsed, 5);
  assert.equal(old.missingAns, true);
  assert.throws(() => parseLegacyNote('Expression: 1e999\nAngle unit: radians\nResult: 1e999\n'), /invalid result/);
});

test('native sessions validate and bounded content is rejected before parsing', () => {
  const f = fixture();
  const session = { format: 'calculator', version: 1, expression: 'sin(x)' };
  assert.deepEqual(readSessionFile(JSON.stringify(session), f.validate), { session, legacy: false });
  assert.throws(() => readSessionFile('{"format":"calculator","version":99}', f.validate), /Unsupported/);
  assert.throws(() => readSessionFile('x'.repeat(256 * 1024 + 1), f.validate), /too large/);
  assert.throws(() => readSessionFile('{broken', f.validate), /not a valid/);
});

test('overwrite retains the pre-confirmation version and preserves a concurrent edit', async () => {
  const f = fixture();
  f.memory.set('/session.calc.json', { content: 'original', version: 1 });
  const started = deferred();
  const confirmation = deferred();
  f.host.ui.confirm = () => { started.resolve(); return confirmation.promise; };
  const saving = f.files.save('/session.calc.json');
  await started.promise;
  assert.equal(f.files.busy, true);
  assert.equal(f.host.w.calculator.saving, true);
  f.memory.set('/session.calc.json', { content: 'external change', version: 2 });
  confirmation.resolve(true);
  assert.equal(await saving, null);
  assert.equal(f.writes[0].version, 1);
  assert.equal(f.memory.get('/session.calc.json').content, 'external change');
  assert.match(f.reports.at(-1).message, /version changed/);
  assert.equal(f.finished, 1);
  assert.equal(f.files.busy, false);
  assert.equal(f.host.w.calculator.saving, false);
});

test('save writes the captured session and reports subsequent authored edits', async () => {
  const f = fixture();
  f.memory.set('/session.calc.json', { content: 'original', version: 1 });
  const started = deferred();
  const confirmation = deferred();
  f.host.ui.confirm = () => { started.resolve(); return confirmation.promise; };
  const saving = f.files.save('/session.calc.json');
  await started.promise;
  f.edit('100 + 200');
  confirmation.resolve(true);
  const saved = await saving;
  assert.equal(saved.path, '/session.calc.json');
  assert.equal(JSON.parse(f.memory.get(saved.path).content).expression, '2 + 2');
  assert.match(f.reports.at(-1).message, /earlier session/);
  assert.deepEqual(f.documents, ['mirror:/session.calc.json']);
});

test('open rejects edits made while the file picker is outstanding', async () => {
  const f = fixture();
  const started = deferred();
  const picker = deferred();
  f.host.storage.pickFile = () => { started.resolve(); return picker.promise; };
  const opening = f.files.open();
  await started.promise;
  f.edit('new work');
  picker.resolve('/session.calc.json');
  assert.equal(await opening, null);
  assert.equal(f.applied.length, 0);
  assert.match(f.reports.at(-1).message, /changed while choosing/);
  assert.equal(f.finished, 1);
});

test('open rejects authored edits made while the file read is outstanding', async () => {
  const f = fixture();
  const started = deferred();
  const reading = deferred();
  f.context.files.readBounded = () => { started.resolve(); return reading.promise; };
  const opening = f.files.open();
  await started.promise;
  f.edit('new work');
  reading.resolve({ data: encode('{"format":"calculator","version":1,"expression":"old work"}'), status: 'clean' });
  assert.equal(await opening, null);
  assert.equal(f.applied.length, 0);
  assert.match(f.reports.at(-1).message, /changed while opening/);
});

test('an account change discards a completed read and releases the operation', async () => {
  const f = fixture();
  const started = deferred();
  const reading = deferred();
  f.context.files.readBounded = () => { started.resolve(); return reading.promise; };
  const opening = f.files.open();
  await started.promise;
  f.invalidate();
  reading.resolve({ data: encode('{"format":"calculator","version":1}'), status: 'clean' });
  assert.equal(await opening, null);
  assert.equal(f.applied.length, 0);
  assert.equal(f.reports.length, 0);
  assert.equal(f.finished, 1);
});

test('legacy open passes a typed note and its source to the application', async () => {
  const f = fixture();
  f.host.storage.pickFile = async () => '/Calculation.txt';
  f.memory.set('/Calculation.txt', {
    content: 'Expression: Ans + 2\nAngle unit: radians\nAns used: 3\nResult: 5\n', version: 1,
  });
  await f.files.open();
  assert.equal(f.applied.length, 1);
  assert.deepEqual(f.applied[0].metadata, { source: '/Calculation.txt', legacy: true });
  assert.equal(f.applied[0].session.ansUsed, 3);
  assert.match(f.reports.at(-1).message, /not been recalculated/);
});

test('disposal releases bindings once and discards a late folder choice', async () => {
  const f = fixture();
  let unbound = 0;
  f.host.documentOperations.bindControl = () => () => { unbound++; };
  const unbind = f.files.bind({});
  const picker = deferred();
  f.host.storage.pickFolder = () => picker.promise;
  const choosing = f.files.chooseFolder('/session.calc.json');
  f.files.dispose();
  f.files.dispose();
  unbind();
  picker.resolve('/different');
  assert.equal(await choosing, null);
  assert.equal(unbound, 1);
  assert.equal(f.finished, 1);
});

test('only one file operation can be outstanding per calculator', async () => {
  const f = fixture();
  const picker = deferred();
  f.host.storage.pickFolder = () => picker.promise;
  const choosing = f.files.chooseFolder('/session.calc.json');
  assert.equal(await f.files.open(), null);
  assert.equal(await f.files.save('/other.json'), null);
  picker.resolve('/different');
  assert.equal(await choosing, '/different/session.calc.json');
  assert.equal(f.finished, 1);
});

test('guest Files launch checks the selected snapshot and workspace before replacing a graph', async () => {
  const f = fixture({workspace:true});
  const path = '/chosen.calc.json';
  const sha256 = 'c'.repeat(64);
  const launch = {path,owner:'guest',storage:'temporary',sha256};
  const project = {format:'calculator',version:1,expression:'6 * 7'};
  f.context.files.readBounded = async () => ({data:encode(JSON.stringify(project)),status:'synced',sha256});
  f.host.ui.confirm = () => assert.fail('Files already selected a revision');
  f.host.storage.pickFile = () => assert.fail('Do not ask for a second selection');
  await assert.rejects(f.files.open({...launch,owner:'other'}), /different workspace/);
  await assert.rejects(f.files.open({...launch,sha256:'a'.repeat(64)}), /selected file changed/);
  assert.equal(f.applied.length,0);
  await f.files.open(launch);
  assert.deepEqual(f.applied[0].session,project);
  assert.equal(f.documents.at(-1),'temporary:'+path);
});
