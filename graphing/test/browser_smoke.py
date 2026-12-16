"""Exercise the built app with Python Playwright and Chromium."""
from contextlib import contextmanager
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import os
from pathlib import Path
import re
from shutil import copyfile
import struct
from tempfile import TemporaryDirectory
from threading import Thread

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def calculate(page, expression, result):
    page.get_by_role("tab", name="Calculate", exact=True).click()
    field = page.get_by_label("Calculation expression", exact=True)
    field.fill(expression)
    field.press("Enter")
    expect(page.locator(".gc-result")).to_have_text(result)
    return field


def plot(page, expression):
    page.get_by_role("tab", name="Calculate", exact=True).click()
    page.get_by_label("Calculation expression", exact=True).fill(expression)
    page.get_by_role("button", name="Plot", exact=True).click()


def standalone(browser, directory):
    # The only asset in this directory is the HTML document.
    portable = directory / "index.html"
    copyfile(ROOT / "index.html", portable)
    context = browser.new_context(offline=True, viewport={"width": 1240, "height": 800})
    page = context.new_page()
    requests, errors = [], []
    page.on("request", lambda req: requests.append(req.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(portable.as_uri())
    expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(2)
    expect(page.locator(".gc-value-table tbody tr")).to_have_count(9)
    print("Offline HTML opened and plotted two curves with a populated value table.")

    page.get_by_role("tab", name=re.compile("^Graphs")).click()
    for index in (1, 2):
        page.get_by_label(f"Show curve {index}").uncheck()
    expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(0)
    for index in (1, 2):
        page.get_by_label(f"Show curve {index}").check()
    expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(2)

    field = calculate(page, "2+3", "5")
    field.press("*")
    expect(field).to_have_value("Ans*")
    field.press("4")
    field.press("Enter")
    expect(page.locator(".gc-result")).to_have_text("20")
    for key in ["7", "8", "="]:
        page.get_by_role("button", name=key, exact=True).click()
    expect(page.locator(".gc-result")).to_have_text("78")
    field.fill("sin(")
    field.press("Enter")
    expect(page.locator(".gc-result-error .gc-result")).to_have_text("—")
    expect(page.locator(".gc-result-status")).not_to_be_empty()
    calculate(page, "Ans+1", "79")
    expect(page.locator(".gc-result-error")).to_have_count(0)
    calculate(page, "det([1,2;3,4])", "-2")
    page.get_by_role("button", name="DEG", exact=True).click()
    calculate(page, "sin(30)", "0.5")
    page.get_by_role("button", name="RAD", exact=True).click()
    print("Physical-key chaining, fresh keypad entry, matrix evaluation and degree mode passed.")

    plot(page, "x")
    plot(page, "y = x^2 - 2")
    plot(page, "x^2 - 2")
    expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(4)
    expect(page.locator(".gc-graph-card")).to_have_count(4)
    page.get_by_role("tab", name="Analyze", exact=True).click()
    end = page.get_by_label("Interval end", exact=True)
    end.fill("2")
    evaluate = page.locator(".gc-analysis-form").get_by_role("button", name="Evaluate")
    result = page.locator(".gc-analysis-output")
    evaluate.click()
    expect(result).to_contain_text("x ≈")
    assert math.isclose(float(result.inner_text().split("≈")[1]), math.sqrt(2), rel_tol=1e-8)
    mode = page.get_by_label("Analysis operation")
    mode.select_option("intersection")
    page.get_by_label("Second curve", exact=True).select_option(label="x")
    page.get_by_label("Interval start", exact=True).fill("1")
    end.fill("3")
    evaluate.click()
    expect(result).to_have_text("(x, y) ≈ (2, 2)")
    mode.select_option("integral")
    page.get_by_label("Interval start", exact=True).fill("0")
    end.fill("3")
    evaluate.click()
    expect(result).to_have_text("∫ f(x) dx ≈ 3")
    end.fill("0")
    expect(result).to_be_empty()
    print("Direct plotting, duplicate detection, zero, intersection, integral and edit invalidation passed.")

    page.get_by_label("Examples", exact=True).click()
    page.get_by_role("button", name=re.compile("^Waves")).click()
    slider = page.get_by_label("Slider for a")
    slider.focus()
    slider.press("End")
    expect(page.get_by_label("Value of a")).to_have_value("3")
    page.get_by_role("tab", name="Trace", exact=True).click()
    page.get_by_label("Trace x coordinate").fill("0")
    page.locator(".gc-trace-controls").get_by_role("button", name="Evaluate").click()
    expect(page.locator(".gc-trace-values strong").last).to_have_text("3")
    page.get_by_role("button", name="Zoom in", exact=True).click()
    page.wait_for_function("document.querySelector('.gc-plot').layout.xaxis.range[0] === -7.5")
    surface = page.locator(".gc-plot .nsewdrag").bounding_box()
    x, y = surface["x"] + surface["width"] / 2, surface["y"] + surface["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    # Let a real resize and any background samples land during an active pan.
    page.mouse.move(x + 8, y, steps=2)
    page.evaluate("""async () => {
        window.dispatchEvent(new Event('resize'));
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    }""")
    page.mouse.move(x + 65, y, steps=7)
    page.mouse.up()
    page.wait_for_function("document.querySelector('.gc-plot').layout.xaxis.range[0] < -7.5")
    page.get_by_role("button", name="Reset graph view").click()
    page.wait_for_function("document.querySelector('.gc-plot').layout.xaxis.range[0] === -10")
    with page.expect_download() as png_download:
        page.get_by_role("button", name="Download graph as PNG").click()
    png = png_download.value.path().read_bytes()
    assert png[:8] == bytes.fromhex("89504e470d0a1a0a")
    width, height = struct.unpack(">II", png[16:24])
    assert width == 1600 and height >= 500 and len(png) > 8000
    colors = page.evaluate("""async encoded => {
      const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
      const canvas = document.createElement('canvas');
      canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
      const {data} = ctx.getImageData(canvas.width*.15, canvas.height*.25, canvas.width*.7, canvas.height*.5);
      const counts = [0, 0];
      for (let i=0; i<data.length; i+=4) {
        if (data[i] === 18 && data[i+1] === 117 && data[i+2] === 99) counts[0]++;
        if (data[i] === 179 && data[i+1] === 86 && data[i+2] === 46) counts[1]++;
      }
      return counts;
    }""", base64.b64encode(png).decode())
    assert min(colors) > 100, colors
    print(f"Parameter slider, traced slope, pan, zoom, reset and {width} × {height} PNG export passed.")

    calculate(page, "sqrt(-1)", "i")
    page.get_by_label("Files", exact=True).click()
    with page.expect_download() as session_download:
        page.get_by_role("button", name="Download session").click()
    session = directory / "saved.calc.json"
    session_download.value.save_as(session)
    saved = json.loads(session.read_text())
    assert saved["ans"] == {"mathjs": "Complex", "re": 0, "im": 1}
    assert saved["parameters"][0]["value"] == 3
    page.reload()
    page.get_by_label("Files", exact=True).click()
    with page.expect_file_chooser() as chooser:
        page.get_by_role("button", name="Import session").click()
    chooser.value.set_files(session)
    expect(page.locator(".gc-result")).to_have_text("i")
    calculate(page, "Ans^2", "-1")
    page.get_by_role("tab", name="History", exact=True).click()
    expect(page.get_by_role("button", name="Recall sqrt(-1)", exact=True)).to_be_visible()
    for name in ("Parametric curves", "Polar rose"):
        page.get_by_label("Examples", exact=True).click()
        page.get_by_role("button", name=re.compile("^" + name)).click()
        expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(1)
        page.wait_for_function("Math.abs(document.querySelector('.gc-plot').data[0].x[0] - 3) < 1e-12")
        expected_name = "r(t) =" if name == "Polar rose" else "(3*cos"
        page.wait_for_function("s => document.querySelector('.gc-plot').data[0].name.startsWith(s)", arg=expected_name)
    assert not errors, errors
    assert not [url for url in requests if url.startswith(("http:", "https:"))], requests
    print("Downloaded and reopened a typed session with parameters and history, fully offline.")
    context.close()

    phone = browser.new_context(offline=True, viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    mobile = phone.new_page()
    mobile.goto(portable.as_uri())
    calculate(mobile, "9^2", "81")
    plot(mobile, "x^2 - 4")
    mobile.get_by_role("tab", name="Analyze", exact=True).tap()
    mobile.locator(".gc-analysis-form").get_by_role("button", name="Evaluate").tap()
    expect(mobile.locator(".gc-analysis-output")).to_have_text("x ≈ 2")
    assert mobile.evaluate("document.documentElement.scrollWidth <= innerWidth && document.querySelector('.gc-workspace').scrollWidth <= innerWidth")
    print("Narrow, touch-emulated layout calculated, plotted and found a zero.")
    phone.close()


HOST = """<!doctype html><meta charset="utf-8"><title>WebOS host fixture</title>
<style>body{display:flex;margin:0}article{width:50vw;height:100vh}</style>
<script type="module">
import {mount} from './app.mjs';
const records = new Map();
const store = {
  async stat(path) {
    if (!records.has(path)) throw Error('File not found.');
    return {version: records.get(path).version, status:'clean'};
  },
  async write(path, content, version) {
    if ((records.get(path)?.version ?? null) !== version) throw Error('File version changed.');
    records.set(path, {content, version: (version ?? 0) + 1});
    return {status:'clean'};
  },
  async readBounded(path, limit) {
    const data = new TextEncoder().encode(records.get(path).content);
    if (data.length > limit) throw Error('This file exceeds the allowed size.');
    return {data, status:'clean'};
  }
};
window.windows = Array.from({length:2}, () => {
  const commands = new Map();
  const host = {w:{}, commands:{register(schema, action) {commands.set(schema.id,action); return () => commands.delete(schema.id);}},
    ui:{confirm:async()=>true},
    storage:{signedInSubject:()=> 'test', pickFolder:async()=> '/', pickFile:async()=> '/Calculator.calc.json',
      mirrorFileContext:async()=>({valid:()=>true, path:p=>p, name:n=>n, files:store})},
    documentOperations:{bindControl:()=>()=>{}, begin:()=>({
      claimDocument:()=>true, current:()=>true, enterLocalWrite:()=>true, setDocument:()=>true, finish(){}
    })}};
  const app=mount(host);
  if (!(app.element instanceof HTMLElement) || typeof app.dispose !== 'function') throw Error('Mount must be synchronous.');
  const frame=document.createElement('article'); frame.append(app.element); document.body.append(frame);
  return {app, commands, host};
});
</script>"""


@contextmanager
def host_server():
    class Handler(SimpleHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/host-fixture":
                return super().do_GET()
            contents = HOST.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(contents)))
            self.end_headers()
            self.wfile.write(contents)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(ROOT)))
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/host-fixture"
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def webos(browser):
    with host_server() as url:
        page = browser.new_page(viewport={"width": 1440, "height": 860})
        page.goto(url)
        expect(page.locator(".gc-app")).to_have_count(2)
        expect(page.locator(".gc-plot .scatterlayer .trace")).to_have_count(4)
        first, second = page.locator(".gc-app").first, page.locator(".gc-app").last
        assert page.evaluate("windows[0].commands.get('calculate')({expression:'6*7'}).then(r=>r.result)") == 42
        page.evaluate("document.body.append(Object.assign(document.createElement('textarea'), {id:'chat-draft'}))")
        draft = page.locator('#chat-draft')
        draft.fill('Keep editing here')
        original = page.evaluate('windows[0].host.w.graphingCalculator.graphs')
        assert page.evaluate("windows[0].commands.get('plot')({expression:'sin(x)'})") == {
            "status": "plotted", "expression": "sin(x)"}
        expect(first.locator(".gc-plot .scatterlayer .trace")).to_have_count(3)
        expect(first.locator(".gc-plot .scatterlayer .trace").last.locator("path.js-line")).to_be_visible()
        assert page.evaluate("windows[0].commands.get('plot')({expression:'bad('}).then(()=>false,()=>true)")
        assert page.evaluate("windows[0].commands.get('plot')({expression:'sin(x)'}).then(r=>r.status)") == "plotted"
        expect(draft).to_be_focused()
        expect(draft).to_have_value('Keep editing here')
        current = page.evaluate('windows[0].host.w.graphingCalculator.graphs')
        assert len(current) == 3 and current[:2] == original and current[-1]["expression"] == "sin(x)"
        expect(second.locator(".gc-result")).to_have_text("0")
        first.get_by_label("Files", exact=True).click()
        first.get_by_role("button", name="Save session").click()
        expect(first.locator(".gc-status-text")).to_contain_text("Saved")
        second.get_by_label("Files", exact=True).click()
        second.get_by_role("button", name="Open session").click()
        expect(second.locator(".gc-result")).to_have_text("42")
        page.evaluate("windows[0].app.dispose(); windows[0].app.dispose(); windows[0].app.element.remove()")
        assert page.evaluate("windows[0].commands.size") == 0
        assert page.evaluate("windows[1].commands.get('calculate')({expression:'Ans+1'}).then(r=>r.result)") == 43
        page.close()
        print("WebOS module mounted synchronously twice, isolated state, exchanged a host-backed session and disposed cleanly.")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp, sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("CALCULATOR_CHROMIUM") or None)
        print("Chromium", browser.version, flush=True)
        standalone(browser, Path(tmp))
        webos(browser)
        browser.close()
