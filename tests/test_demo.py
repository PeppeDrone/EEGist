#!/usr/bin/env python3
"""Browser integration checks for the static demonstration.

Install Playwright separately for testing. No test dependency is required by the site.
--offline-assets fulfils requests from disk, without navigating to a network site.
"""
from __future__ import annotations
import argparse
import functools
import hashlib
import http.server
import json
import mimetypes
import shutil
import struct
import threading
import zlib
from pathlib import Path
from urllib.parse import unquote, urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs'

def set_png_dpi(path, dpi):
    data = path.read_bytes()
    assert data.startswith(b'\x89PNG\r\n\x1a\n')
    pixels_per_metre = round(dpi / 0.0254)
    payload = struct.pack('>IIB', pixels_per_metre, pixels_per_metre, 1)
    kind = b'pHYs'
    chunk = struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload))
    result = bytearray(data[:8])
    offset = 8
    while offset < len(data):
        length = struct.unpack_from('>I', data, offset)[0]
        end = offset + length + 12
        chunk_type = data[offset + 4:offset + 8]
        if chunk_type != kind:
            result.extend(data[offset:end])
        if chunk_type == b'IHDR':
            result.extend(chunk)
        offset = end
    path.write_bytes(result)

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--offline-assets', action='store_true')
    parser.add_argument('--pages-prefix', action='store_true', help='Serve docs under /EEGist/ using local HTTP')
    parser.add_argument('--browser-executable', default=shutil.which('chromium'))
    parser.add_argument('--output-dir', type=Path, default=ROOT / 'test-output')
    parser.add_argument('--screenshots', action='store_true', help='Save additional screenshots')
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    checks, errors, requests = [], [], []
    server = None
    if not args.offline_assets:
        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, *_args):
                pass
            def translate_path(self, path):
                if args.pages_prefix:
                    if not path.startswith('/EEGist/'):
                        return str(DOCS / '__not_found__')
                    path=path[len('/EEGist'):]
                return super().translate_path(path)
        handler = functools.partial(QuietHandler, directory=str(DOCS))
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{server.server_port}/' + ('EEGist/' if args.pages_prefix else '')
    else:
        base = 'https://eegist.test/EEGist/'

    def check(name, condition=True):
        if not condition:
            raise AssertionError(name)
        checks.append(name)
        print(f'PASS {name}', flush=True)

    def mount(page, name='demo/'):
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: requests.append({'method': request.method, 'url': request.url}))
        if args.offline_assets:
            def fulfill(route):
                relative = unquote(urlparse(route.request.url).path).removeprefix('/EEGist/')
                target = (DOCS / relative).resolve()
                if target.is_dir():
                    target = target / 'index.html'
                if not target.is_relative_to(DOCS) or not target.is_file():
                    route.fulfill(status=404, body='Missing local fixture', headers={'Access-Control-Allow-Origin': '*'})
                    return
                mime = 'text/javascript' if target.suffix == '.js' else mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
                route.fulfill(status=200, body=target.read_bytes(), content_type=mime, headers={'Access-Control-Allow-Origin': '*'})
            page.route('https://eegist.test/**', fulfill)
            target = DOCS / name
            if target.is_dir():
                target = target / 'index.html'
            page_base = base + (name if name.endswith('/') else '')
            html = target.read_text().replace('<head>', f'<head><base href="{page_base}">', 1)
            page.set_content(html, wait_until='networkidle')
        else:
            page.goto(base + name, wait_until='networkidle')

    def wait_ready(page):
        page.wait_for_selector('#results:not([hidden])', timeout=15000)
        page.wait_for_function("document.querySelector('#trace-canvas').dataset.preset === '111'")
        page.wait_for_timeout(220)

    def preset(page, value):
        for selector, bit in zip(['#filter-hp', '#filter-lp', '#filter-notch'], value):
            page.locator(selector).set_checked(bit == '1')
        page.wait_for_function('(value) => document.querySelector("#trace-canvas").dataset.preset === value', arg=value)

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.browser_executable, headless=True, args=['--no-sandbox'])
        page = browser.new_page(viewport={'width': 1440, 'height': 1040}, device_scale_factor=1, reduced_motion='reduce')
        mount(page)
        check('Results hidden until a preview is requested', not page.locator('#results').is_visible())
        check('No reference or waveform assets fetched on entry', not any('/resources/' in r['url'] for r in requests))
        if args.screenshots:
            page.screenshot(path=str(args.output_dir / 'desktop-start.png'), full_page=True)
        check('Initial preview banner is hidden', page.locator('.preview-notice').is_hidden())

        check('EEG upload is disabled with a publication placeholder', page.locator('#dropzone button').is_disabled() and 'Planned for publication' in page.locator('#dropzone').inner_text() and page.locator('#eeg-file').count()==0)
        check('Synthetic example control is absent', page.locator('#load-synthetic').count()==0)
        check('Demo uses study navigation with Demo on the right', page.locator('nav a').all_text_contents() == ['EEGIST', 'How it works', 'Results', 'External data', 'Scope', 'Citation', 'Demo'])
        page.locator('#examples-about-open').click()
        check('About the examples opens a concise dialog without leaving the demo', page.locator('#examples-dialog').is_visible() and page.url.endswith('/demo/') and 'Figure 8 of the manuscript' in page.locator('#examples-dialog').inner_text())
        page.keyboard.press('Escape')
        check('About the examples can be closed with Escape', not page.locator('#examples-dialog').is_visible())
        page.locator('#examples-about-open').click()
        page.mouse.click(1, 1)
        check('About the examples closes when clicking outside', not page.locator('#examples-dialog').is_visible())
        before=len(requests)
        prevented=page.evaluate("""() => { const transfer=new DataTransfer(); transfer.items.add(new File(['private'],'not-uploaded.edf')); const event=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}); return !document.querySelector('#dropzone').dispatchEvent(event); }""")
        check('File drop is blocked without opening an example or making a request', prevented and not page.locator('#results').is_visible() and len(requests)==before)
        page.locator('[data-example="testeeg01"]').click()
        page.locator('#load-sample').click()
        page.wait_for_selector('#results:not([hidden])', timeout=15000)
        page.wait_for_function("document.querySelector('#trace-canvas').dataset.preset === '111'")
        check('Authorised example shows saved outcomes and selected models', page.locator('#probability-rows .all-model-row').count() == 8 and page.locator('#probability-rows .is-best').count() == 8 and page.locator('#probability-rows .observed-value').count() == 8)
        page.locator('#prediction-view').click()
        check('Authorised example table marks eight validation-selected scores', page.locator('#comparison-table td.is-best').count() == 8)
        kde=json.loads((DOCS/'resources/features/training-kde.json').read_text())
        unavailable={f['id'] for f in kde['features'] if not f['available']}
        visible_count=sum(f['available'] for f in kde['features'])
        check('Training violins are rendered for supported features', page.locator('#feature-grid .feature-card').count() == visible_count and page.locator('#feature-grid .feature-chart').count() == sum(f['available'] for f in kde['features']))
        check('Zero-variance features are hidden while microstate LZC remains', all(name not in page.locator('#feature-grid .feature-card').evaluate_all('(cards)=>cards.map(card=>card.dataset.feature)') for name in unavailable) and page.locator('[data-feature*="microstates.normalized_lempel_ziv_complexity"]').count() == 2 and any('complexity.lziv_complexity' in name for name in unavailable))
        metadata=json.loads((DOCS/'resources/examples/testeeg01/metadata.json').read_text())
        first_percentile=metadata['features']['percentiles'][0]
        check('Example percentile is displayed from the empirical reference', first_percentile is not None and f'{first_percentile:.1f}' in page.locator('#feature-grid .feature-card').first.inner_text())
        page.locator('#feature-query').fill('central')
        check('Feature search filters only visible cards', 0 < page.locator('#feature-grid .feature-card:visible').count() < 646 and page.locator('#comparison-table td.is-best').count() == 8)
        page.locator('#feature-query').fill('')
        page.locator('#real-roi-all').uncheck()
        page.locator('#real-roi-buttons [data-roi=central]').click()
        check('Real region filter uses native feature metadata', 0 < page.locator('#feature-grid .feature-card:visible').count() < 646 and all('__central__' in item for item in page.locator('#feature-grid .feature-card:visible').evaluate_all('(cards)=>cards.map(card=>card.dataset.feature)')))
        page.locator('#real-filter-reset').click()
        check('Real feature filters reset without changing predictions', page.locator('#feature-grid .feature-card:visible').count() == visible_count and page.locator('#comparison-table td.is-best').count() == 8)
        check('Table states both decision classes once per finding', page.locator('#comparison-table tbody .decision-column').count() == 8 and all('< 50%:' in t and '≥ 50%:' in t for t in page.locator('#comparison-table tbody .decision-column').all_text_contents()))
        check('Example report has eight checked predictions and eight ROI diagrams', page.locator('#decision-items [role=checkbox][aria-checked=true]').count() == 8 and page.locator('#decision-items h4').all_text_contents() == ['Background', 'Abnormal findings'] and page.locator('#real-roi-buttons .roi-head').count() == 8 and page.locator('#meta-reference').locator('..').is_hidden())
        expected=[]
        for finding in metadata['findings']:
            score=finding['scores'][finding['best_model']]
            expected.append(round(100*(score if score>=0.5 else 1-score)))
        actual=page.locator('#decision-items .decision-probability').all_text_contents()
        check('Decision probability uses selected model and complements negative predictions', all(f'{value}%' in text for value,text in zip(expected,actual)))
        check('Feature plots contain five quantile lines and a scrollable viewport', page.locator('#feature-grid .feature-chart').first.locator('line').count() == 6 and page.locator('#feature-grid').evaluate('(el)=>el.scrollHeight>el.clientHeight'))
        check('Microstate names preserve class and measure', page.locator('[data-feature*="microstates.coverage.C"] h3').first.inner_text() == 'C coverage')
        check('Authorised example displays a 30-second segment', '30 s' in page.locator('#meta-duration').inner_text() and page.locator('#filter-toolbar').is_visible() and page.locator('#trace-position').get_attribute('max') == '20')
        check('Overview is labelled as the displayed segment', page.locator('.overview-label span').first.inner_text() == 'DISPLAYED SEGMENT')
        for duration in (5,10,20):
            page.locator('#trace-window').select_option(str(duration))
            check(f'Window {duration} s updates scroll bounds', float(page.locator('#trace-position').get_attribute('max')) == 30-duration)
        page.locator('#trace-window').select_option('10')
        page.locator('#trace-scale').select_option('200')
        page.locator('#trace-polarity').select_option('down')
        check('Amplitude and polarity controls retain selections', page.locator('#trace-scale').input_value()=='200' and page.locator('#trace-polarity').input_value()=='down')
        page.locator('#trace-canvas').focus()
        page.keyboard.press('End')
        page.wait_for_function("document.querySelector('#trace-canvas').dataset.start === '20.000'")
        check('Keyboard navigation reaches the end of the excerpt', page.locator('#trace-position').input_value()=='20')
        page.locator('#trace-reset').click()
        page.locator('#trace-play').click()
        page.wait_for_timeout(350)
        check('Playback starts', page.locator('#trace-play').get_attribute('aria-pressed')=='true')
        page.locator('#trace-play').click()
        check('Playback pauses', page.locator('#trace-play').get_attribute('aria-pressed')=='false')
        page.locator('#trace-reset').click()
        page.wait_for_function("document.querySelector('#trace-canvas').dataset.start === '0.000'")
        check('Viewer reset restores polarity and scale', page.locator('#trace-scale').input_value()=='100' and page.locator('#trace-polarity').input_value()=='up')
        page.evaluate("""() => { window.__exports=[]; const create=URL.createObjectURL.bind(URL); URL.createObjectURL=(blob)=>{window.__exports.push(blob);return create(blob);}; }""")
        page.locator('#download-report').click()
        example_report=json.loads(page.evaluate('async()=>await window.__exports[window.__exports.length-1].text()'))
        check('Example report includes all features and outcomes without signal samples', len(example_report['features'])==646 and len(example_report['findings'])==8 and example_report['case_id']=='testeeg01' and 'rows' not in example_report and example_report['recording']['displayed_segment_seconds']==30)
        def keys(value):
            if isinstance(value,dict):
                return set(value).union(*(keys(v) for v in value.values()))
            if isinstance(value,list):
                return set().union(*(keys(v) for v in value))
            return set()
        check('Export excludes full-record duration and source identifiers', not keys(example_report).intersection({'duration_seconds','recording_duration_seconds','recordingDurationSeconds','id_export','patient_id','source_filename','start_seconds','end_seconds'}))
        check('Export includes the release licence and project attribution', example_report['license']['name']=='EEGist Research and Education License 1.0' and example_report['license']['terms'].endswith('/EEGist/terms/') and example_report['attribution_project']=='EEGist')
        page.locator('#attribution-enabled').check()
        check('Authorised example activates its available DDC attribution', page.locator('#trace-canvas').get_attribute('data-attribution').startswith('ddc:'))
        scores_before=page.locator('#comparison-table tbody td').all_text_contents()
        for value in ['000','001','010','011','100','101','110','111']:
            preset(page,value)
        check('Real display presets do not change model scores or attribution selection',page.locator('#comparison-table tbody td').all_text_contents()==scores_before and page.locator('#trace-canvas').get_attribute('data-attribution').startswith('ddc:'))
        page.locator('#attribution-model').select_option('sgc')
        check('Real SGC attribution can be selected', page.locator('#trace-canvas').get_attribute('data-attribution').startswith('sgc:'))
        check('Real attribution selector lists only available model families', page.locator('#attribution-model option').evaluate_all('(options)=>options.map(option=>option.value)') == ['ddc', 'sgc'])
        page.locator('#attribution-enabled').uncheck()
        check('Available attribution can be re-enabled', page.locator('#attribution-enabled').is_enabled() and not page.locator('#attribution-enabled').is_checked())
        page.locator('#attribution-enabled').check()
        page.locator('#attribution-finding').select_option('focal_slowing')
        check('Real IG legend follows the outcome and example name', 'no focal slowing' in page.locator('#ig-negative').inner_text() and 'focal slowing' in page.locator('#ig-positive').inner_text() and page.locator('#trace-source').inner_text() == 'testeeg01')
        outcomes=[option['value'] for option in page.locator('#attribution-finding option').evaluate_all('(options)=>options.map(o=>({value:o.value}))')]
        for model in ('ddc','sgc'):
            page.locator('#attribution-model').select_option(model)
            for outcome in outcomes:
                page.locator('#attribution-finding').select_option(outcome)
                assert page.locator('#trace-canvas').get_attribute('data-attribution')==f'{model}:{outcome}'
        check('All 16 DDC and SGC outcome overlays can be selected')
        for start in (10,20):
            page.locator('#trace-position').evaluate('(el,value)=>{el.value=String(value);el.dispatchEvent(new Event("input",{bubbles:true}));}',start)
            page.wait_for_function('(value)=>document.querySelector("#trace-canvas").dataset.start===value.toFixed(3)',arg=start)
            assert page.locator('#trace-canvas').get_attribute('data-attribution')=='sgc:abnormal'
        check('Attribution remains aligned across 10- and 20-second boundaries')
        for index in range(2,6):
            page.locator('#new-recording').dispatch_event('click')
            page.locator(f'[data-example="testeeg0{index}"]').click()
            page.locator('#load-sample').click()
            page.wait_for_selector('#results:not([hidden])', timeout=15000)
            page.wait_for_function("document.querySelector('#trace-canvas').dataset.preset === '111'")
            check(f'Test EEG 0{index} opens with real outputs and features', f'Test EEG 0{index}' in page.locator('#results-heading').inner_text() and page.locator('#probability-rows .is-best').count()==8 and page.locator('#feature-grid .feature-card').count()==visible_count)
        page.locator('#new-recording').dispatch_event('click')
        pattern='**/testeeg01/deep-ig.f32'
        page.route(pattern,lambda route:route.fulfill(status=404,body='Missing attribution'))
        page.locator('[data-example="testeeg01"]').click()
        page.locator('#load-sample').click()
        wait_ready(page)
        check('Missing IG preserves scores and trace without a stale overlay', page.locator('#attribution-enabled').is_disabled() and 'unavailable' in page.locator('#attribution-status').inner_text().lower() and page.locator('#trace-canvas').get_attribute('data-attribution')=='off' and page.locator('#probability-rows .is-best').count()==8)
        page.unroute(pattern)
        page.locator('#new-recording').dispatch_event('click')
        page.locator('#load-sample').click()
        wait_ready(page)
        check('Attribution recovers on a fresh example load', page.locator('#attribution-enabled').is_enabled())
        page.locator('#features').scroll_into_view_if_needed()
        if args.screenshots:
            page.screenshot(path=str(args.output_dir / 'example-features.png'))
        for width in [390, 320, 780]:
            mobile = browser.new_page(viewport={'width': width, 'height': 844}, device_scale_factor=1, is_mobile=True, has_touch=True, reduced_motion='reduce')
            mount(mobile)
            check(f'Mobile entry has no page overflow at {width}px', mobile.evaluate('document.documentElement.scrollWidth <= innerWidth'))
            if width == 390 and args.screenshots:
                mobile.screenshot(path=str(args.output_dir / 'mobile-start.png'), full_page=True)
            if width in (390, 780):
                mobile.locator('[data-example="testeeg02"]').click()
            mobile.locator('#load-sample').click()
            wait_ready(mobile)
            mobile.locator('#prediction-view').click()
            check(f'Mobile results and comparison have no page overflow at {width}px', mobile.evaluate('document.documentElement.scrollWidth <= innerWidth'))
            mobile.locator('#prediction-view').click()
            if width in (390, 780):
                mobile.locator('#attribution-enabled').check()
                check(f'Mobile screenshot at {width}px includes the IG overlay', mobile.locator('#trace-canvas').get_attribute('data-attribution').startswith('ddc:'))
                mobile.evaluate("document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, 0)")
                screenshot = args.output_dir / ('mobile-results.png' if width == 390 else 'mobile-results-double-width.png')
                mobile.screenshot(path=str(screenshot), full_page=True)
                set_png_dpi(screenshot, 300)
            mobile.close()

        home = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
        mount(home, 'index.html')
        check('Homepage links to demo and removes on-request CTA', home.locator('a[href="demo/"]').count() == 3 and 'Code (on request)' not in home.content())
        check('Homepage navigation fits mobile', home.evaluate('document.querySelector("nav").scrollWidth <= innerWidth'))
        check('Homepage puts Demo last and has no heading overlines', home.locator('nav a').last.inner_text() == 'Demo' and home.locator('h2 small').count() == 0)
        if not args.offline_assets:
            for relative in ('demo/','examples/','terms/','terms/LICENSE.txt'):
                response=page.request.get(base+relative)
                check(f'Local release link {relative} resolves', response.ok)
            assert page.request.get(base+'terms/LICENSE.txt').body()==(ROOT/'LICENSE').read_bytes()
            check('Served licence matches repository licence')
        check('No JavaScript errors during integration checks', not errors)
        check('No POST, PUT, upload or external-service requests', all(r['method'] == 'GET' and r['url'].startswith(base) for r in requests))
        browser.close()
    if server:
        server.shutdown()
    report = {'status': 'passed', 'check_count': len(checks), 'checks': checks, 'javascript_errors': errors, 'non_get_requests': [r for r in requests if r['method'] != 'GET'], 'test_mode': 'Offline local-asset fulfilment in Chromium' if args.offline_assets else 'Local HTTP in Chromium', 'download_test': 'Generated Blob contents validated; OS save dialog not exercised', 'browser_execution': 'No backend, remote repository, clinical file or live inference involved'}
    (args.output_dir / 'test-report.json').write_text(json.dumps(report, indent=2) + '\n')
    print(f'Passed {len(checks)} checks. Report: {args.output_dir / "test-report.json"}')

if __name__ == '__main__':
    main()
