import {calculate} from '../apps/system/calculator/math.mjs';
import './style.css';

/** Independent calculator view; arithmetic never depends on account-file services. */
export function mount({instanceId, sessionId, authorize, authority, signal}) {
  if (!instanceId || !sessionId || typeof authorize !== 'function') throw TypeError('Explicit instance, session and authority check required.');
  const element = document.createElement('form'); element.className = 'webos-calculator';
  const label = document.createElement('label'); label.textContent = 'Expression';
  const input = document.createElement('input'); input.name = 'expression'; input.setAttribute('aria-label', 'Expression'); input.maxLength = 512; input.autocomplete = 'off';
  const output = document.createElement('output'); output.setAttribute('aria-label', 'Result'); output.setAttribute('aria-live', 'polite'); output.textContent = '0';
  const mode = document.createElement('select'); mode.setAttribute('aria-label', 'Angle unit');
  for (const [value, text] of [['rad', 'Radians'], ['deg', 'Degrees']]) { const option = document.createElement('option'); option.value = value; option.textContent = text; mode.append(option); }
  const keys = document.createElement('div'); keys.className = 'webos-calculator-keys';
  const events = new AbortController(); let disposed = false, answer = 0, calculations = 0, revision = 0;
  const inspect = () => Object.freeze({instanceId, sessionId, resource: null, expression: input.value, result: output.textContent, answer, calculations, disposed});
  async function execute(request, candidate) {
    if (disposed || signal?.aborted) throw new DOMException('Calculator closed.', 'AbortError');
    if (request?.instanceId !== instanceId || request.sessionId !== sessionId || request.operation !== 'calculate' || request.resource !== null) throw Error('Explicit calculator instance, session and resource required.');
    const args = request.args;
    if (!args || typeof args.expression !== 'string' || args.expression.length > 512 || !['rad', 'deg'].includes(args.unit) || Object.keys(args).some(key => !['expression', 'unit'].includes(key))) throw TypeError('Expression and angle unit required.');
    const captured = {expression: args.expression, unit: args.unit}, ticket = revision;
    if (await authorize(candidate, {instanceId, sessionId, resource: null, operation: 'calculate'}) !== true) throw Error('Calculator operation denied.');
    if (disposed || signal?.aborted) throw new DOMException('Calculator closed.', 'AbortError');
    if (ticket !== revision) throw Error('Expression changed while authorization was pending.');
    const result = calculate(captured.expression, {degrees: captured.unit === 'deg', ans: answer});
    input.value = captured.expression; mode.value = captured.unit; answer = result; calculations++; revision++; output.textContent = String(result); output.classList.remove('error');
    return {status: 'calculated', instanceId, sessionId, result};
  }
  function run() { execute({instanceId, sessionId, resource: null, operation: 'calculate', args: {expression: input.value, unit: mode.value}}, authority).catch(error => { if (!disposed && error.name !== 'AbortError') { output.textContent = error.message; output.classList.add('error'); } }); }
  function insert(value) { const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start; if (input.value.length - (end - start) + value.length > 512) return; input.setRangeText(value, start, end, 'end'); revision++; input.focus(); }
  for (const value of ['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', '(', ')', 'sin(', 'cos(', 'sqrt(', '^', 'pi', 'ans', '%', '+']) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = value; button.addEventListener('click', () => insert(value), {signal: events.signal}); keys.append(button);
  }
  const submit = document.createElement('button'); submit.type = 'submit'; submit.textContent = 'Calculate';
  const clear = document.createElement('button'); clear.type = 'button'; clear.textContent = 'Clear'; clear.addEventListener('click', () => { revision++; input.value = ''; output.textContent = '0'; output.classList.remove('error'); input.focus(); }, {signal: events.signal});
  input.addEventListener('input', () => revision++, {signal: events.signal}); mode.addEventListener('change', () => revision++, {signal: events.signal});
  element.addEventListener('submit', event => { event.preventDefault(); run(); }, {signal: events.signal});
  label.append(input); element.append(label, mode, output, keys, clear, submit);
  function dispose() { if (disposed) return; disposed = true; revision++; events.abort(); signal?.removeEventListener('abort', dispose); element.remove(); }
  signal?.addEventListener('abort', dispose, {once: true}); if (signal?.aborted) dispose();
  return Object.freeze({element, dispose, inspect, execute, ready: Promise.resolve()});
}
