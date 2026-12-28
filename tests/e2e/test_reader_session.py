"""真实按钮，临时书库，模拟麦克风。"""
import json
import threading
import time
import pytest
from werkzeug.serving import make_server


@pytest.fixture
def reader(browser, tmp_db, clear_api_rate, request):
    from app import app
    from extensions import db, parent_data
    with db.write_txn() as conn:
        book = {'book': 'Demo', 'chapters': [
            {'name': f'Chapter {i}', 'sentences': [f'Garden lesson {i} number {n}.' for n in range(16)]}
            for i in range(2)]}
        conn.execute("INSERT INTO books VALUES ('demo',?,1,1)", (json.dumps(book),))
    parent_data._save_book_progress('demo', 1, 8)
    server = make_server('127.0.0.1', 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    mode = getattr(request, 'param', 'block')
    ctx = browser.new_context(service_workers='allow' if mode == 'allow' else 'block')
    try:
        p = ctx.new_page()
        p.set_default_timeout(5000)
        if mode == 'clock':
            p.clock.install()
        p.route('**/api/tts**', lambda r: r.fulfill(json={'success': False}))
        p.route('**/api/translate**', lambda r: r.fulfill(json={'success': False}))
        p.goto(f'http://127.0.0.1:{server.server_port}/')
        p.click('#continue-btn')
        p.wait_for_selector('#reader-page.active')
        yield p
    finally:
        ctx.close()
        server.shutdown()
        server.server_close()
        thread.join()


def test_resume_without_rewriting(reader):
    reader.wait_for_timeout(1100)  # 超过原 800ms 的写回延时
    assert reader.evaluate('currentSentenceIndex') == 24
    assert reader.request.get(reader.url + 'api/progress/demo').json()['progress']['sentence_idx'] == 8


def mock_microphone(reader):
    reader.evaluate("""() => {
        navigator.mediaDevices.getUserMedia = async () => new MediaStream();
        window.MediaRecorder = class {
            start() { this.state='recording' }
            stop() {
                this.ondataavailable({data:new Blob(['fake'])});
                this.onstop();
            }
        };
    }""")


def test_page_turn_during_recording(reader):
    mock_microphone(reader)
    reader.route('**/api/recording/feedback', lambda r: r.fulfill(
        json={'success': True, 'transcript': 'old', 'similarity': 0.85}))
    origin = reader.evaluate('sentences[currentSentenceIndex]')
    reader.click('#btn-record')
    reader.wait_for_selector('#btn-record.recording')
    reader.click('[data-action="nextPage"]')
    with reader.expect_request('**/api/recording/feedback') as req:
        reader.click('#btn-record')
    assert origin.encode() in req.value.post_data_buffer
    reader.wait_for_load_state('networkidle')
    assert reader.locator('#score-value').text_content() != '85'


def test_chapter_practice_checks_real_evidence_and_empty_state(reader):
    reader.click('#btn-comp')
    item = reader.evaluate('compQuestions[0]')
    assert item['evidence'].startswith('Garden lesson 1')
    reader.locator('.comp-option').nth(item['a']).click()
    assert item['evidence'] in reader.inner_text('#comp-evidence')
    assert reader.evaluate('compCorrect') == 1
    reader.click('#comp-next')
    assert reader.evaluate('chapterQuestions({sentences:["Hi"]})') == []


def test_word_added_in_reader_is_due_in_tutor(reader):
    reader.route('**/api/dict/*', lambda r: r.fulfill(
        json={'success': True, 'meanings': [{'cn':'花园'}]}))
    reader.locator('.word-inline').filter(has_text='Garden').first.click()
    reader.wait_for_selector('.word-meaning-cn')
    with reader.expect_response(lambda r: r.url.endswith('/api/parent/data')):
        reader.click('#btn-add-vocab')
    reader.goto(reader.url + 'tutor')
    reader.evaluate('showVocabReview()')
    assert reader.locator('.vocab-card-word').inner_text() == 'garden'
    reader.locator('[data-action="answerVocab"][data-arg="true"]').click()
    reader.wait_for_selector('#vocab-review-view h2:text-is("复习完成！")')
    assert reader.request.get(reader.url.replace('/tutor', '/api/vocab/stats')).json()['practicing'] == 1


@pytest.mark.parametrize('reader', ['allow'], indirect=True)
def test_offline_book_survives_reload_then_progress_syncs(reader):
    deadline = time.monotonic() + 12
    while not reader.evaluate('!!navigator.serviceWorker.controller'):
        assert time.monotonic() < deadline
        reader.wait_for_timeout(50)
    reader.click('#offline-book')
    reader.wait_for_selector('#offline-book[aria-pressed="true"]')
    reader.context.set_offline(True)
    try:
        reader.reload()
        reader.wait_for_selector('#offline-shelf')
        reader.click('#continue-btn')
        reader.wait_for_selector('#reader-page.active')
        assert reader.evaluate('currentSentenceIndex') == 24
        reader.evaluate('nextSentence(); flushProgress()')
        assert reader.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shadowPending:'))")
    finally:
        reader.context.set_offline(False)
    # Service Worker 控制的页面启用 CSP，不需要开放 eval。
    deadline = time.monotonic() + 5
    while reader.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shadowPending:'))"):
        assert time.monotonic() < deadline
        reader.wait_for_timeout(50)
    assert reader.request.get(reader.url + 'api/progress/demo').json()['progress']['sentence_idx'] == 9
    reader.once('dialog', lambda dialog: dialog.accept())
    reader.click('#offline-book')
    reader.wait_for_selector('#offline-book[aria-pressed="false"]')
    assert reader.evaluate('OfflineBooks.list()') == []


def test_offline_queue_cannot_restore_reset_data(reader):
    from app import app
    from extensions import parent_data
    reader.context.set_offline(True)
    reader.evaluate("shadowReport({vocabulary:{newWords:[{word:'garden'}]}})")
    assert reader.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shadowPending:'))")
    client = app.test_client()
    with client.session_transaction() as session:
        session['parent_auth'] = True
    assert client.post('/api/parent/reset').json['success']
    with reader.expect_navigation(wait_until='domcontentloaded'):
        reader.context.set_offline(False)
    assert reader.evaluate("localStorage.shadowEpoch") == '1'
    reader.wait_for_selector('#book-grid [data-action="loadBook"]')
    assert not reader.evaluate("Object.keys(localStorage).some(k=>k.startsWith('shadowPending:'))")
    assert not parent_data._load_parent_data()['vocabulary']


@pytest.mark.parametrize('reader', ['clock'], indirect=True)
def test_parent_chart_and_active_minutes(reader):
    reader.set_viewport_size({'width': 390, 'height': 844})
    assert reader.evaluate('document.documentElement.scrollWidth <= innerWidth')
    reader.evaluate("""() => {
        localStorage.shadowDailyLimit = JSON.stringify({enabled:true,minutes:1});
        document.dispatchEvent(new Event('pointerdown', {bubbles:true}));
    }""")
    for _ in range(13):
        reader.clock.fast_forward(5000)
    reader.wait_for_selector('.study-break')
    for _ in range(19):
        reader.clock.fast_forward(5000)
    assert 60 <= reader.evaluate('JSON.parse(localStorage.shadowStats).totalStudyTime') <= 90
    reader.click('.study-break button')
    for _ in range(7):
        reader.clock.fast_forward(5000)
    assert reader.locator('.study-break').count() == 0
    reader.goto(reader.url + 'parent')
    reader.evaluate("""renderDashboard({stats:{totalStudyTime:600}}, {bookProgress:{progress:{demo:{}}}})""")
    assert reader.text_content('#totalMinutes') == '10'
    assert reader.text_content('#totalBooks') == '1'


def test_old_recording_returning_last_does_not_replace_new_feedback(reader):
    mock_microphone(reader)
    held = []
    reader.route('**/api/recording/feedback', lambda route: held.append(route))
    for _ in range(2):
        reader.click('#btn-record')
        reader.wait_for_selector('#btn-record.recording')
        with reader.expect_request('**/api/recording/feedback'):
            reader.click('#btn-record')
    held[1].fulfill(json={'success': True, 'transcript': 'new', 'similarity': 0.93})
    reader.wait_for_selector('#score-value:text-is("93")')
    held[0].fulfill(json={'success': True, 'transcript': 'old', 'similarity': 0.41})
    reader.wait_for_load_state('networkidle')
    assert reader.text_content('#score-value') == '93'
    assert reader.text_content('#transcription-text') == 'new'
    assert reader.evaluate('JSON.parse(localStorage.shadowStats).sentencesPracticed') == 1


def test_book_shelf_and_reading_controls_fit_small_screens(reader):
    for width in (320, 390, 561, 621, 768, 841, 900, 1000, 1024, 1180, 1280):
        reader.set_viewport_size({'width': width, 'height': 820})
        reader.evaluate("document.querySelector('.reader-foot').getAnimations().forEach(a => a.finish())")
        assert reader.evaluate("""() => {
            const buttons = [...document.querySelectorAll('.reader-foot button')].map(b => b.getBoundingClientRect());
            return buttons.every((b,i) => b.left >= 0 && b.right <= innerWidth &&
                buttons.slice(i+1).every(a => a.left >= b.right || a.right <= b.left ||
                    a.top >= b.bottom || a.bottom <= b.top));
        }"""), width
    books = [{'id': k, 'title': 'The Long Road Home ' + k, 'chapters': 2,
              'chapter_sentences': [16, 16]} for k in ('demo', 'second', 'third')]
    reader.route('**/api/books', lambda r: r.fulfill(json={'success': True, 'books': books}))
    reader.click('.reader-back')
    reader.wait_for_selector('.shelf-open')
    for width in (320, 390, 414, 640, 768, 961, 1024):
        reader.set_viewport_size({'width': width, 'height': 820})
        assert reader.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
        assert reader.locator('#continue-btn').bounding_box()['width'] >= 100
        assert reader.locator('#continue-title').bounding_box()['width'] > 120
        assert reader.locator('.shelf-open').first.bounding_box()['width'] > 115
    assert reader.locator('.shelf-card-del').count() == 0
    assert reader.locator('.shelf-open').first.get_attribute('aria-label').startswith('阅读《')


def test_phone_navigation_chart_and_parent_pin(reader):
    base = reader.url
    reader.set_viewport_size({'width': 320, 'height': 780})
    for page in ('tutor', 'grammar', 'stats'):
        reader.goto(base + page)
        active = reader.locator('nav a[aria-current="page"]')
        assert active.get_attribute('href') == '/' + page
        assert active.locator('.ico').is_visible()
        assert active.bounding_box()['width'] >= 44
    assert reader.locator('#time-chart.is-empty').is_visible()
    reader.evaluate("""() => {
        const d = new Date();
        const dailyStudyTime = {[learningDay(d)]: 1200};
        d.setDate(d.getDate() - 1);
        dailyStudyTime[learningDay(d)] = 300;
        renderBarChart({dailyStudyTime});
        allBooks = [{id:'demo', title:'The Garden', lexile:500, chapters:1, sentences:3}];
        renderBookRecs();
    }""")
    bars = reader.locator('#time-chart .bar')
    assert bars.count() == 7
    assert bars.last.bounding_box()['height'] > bars.nth(5).bounding_box()['height'] > 0
    reader.goto(base + 'parent')
    assert reader.locator('#logout-btn').is_hidden()
    pin = reader.locator('.pwd-digit')
    assert len({x.bounding_box()['y'] for x in pin.all()}) == 1
    assert all(x.get_attribute('inputmode') == 'numeric' for x in pin.all())


def test_quiet_reading_keeps_cursor_and_reaches_100(reader):
    for width in (1024, 320):
        reader.set_viewport_size({'width': width, 'height': 820})
        reader.click('#quiet-toggle')
        assert reader.locator('#quiet-toggle').get_attribute('aria-pressed') == 'true'
        assert reader.locator('#sidebar').is_hidden()
        assert reader.evaluate('currentSentenceIndex') == 24
        assert reader.evaluate("document.querySelector('.reader-foot').scrollWidth <= innerWidth")
        reader.keyboard.press('Escape')
        assert reader.locator('#quiet-toggle').get_attribute('aria-pressed') == 'false'
    reader.evaluate('currentSentenceIndex = sentences.length - 1; updateDisplay()')
    assert reader.locator('#reader-progress').get_attribute('aria-valuenow') == '100'
    reader.click('.reader-back')
    reader.wait_for_selector('#continue-pos:has-text("100%")')


def test_parent_panels_reminder_and_week(reader):
    reader.set_viewport_size({'width': 390, 'height': 844})
    base = reader.url
    reader.evaluate('updateStats({studyTime: 95})')
    reader.wait_for_load_state('networkidle')
    assert reader.context.request.post(base + 'api/parent/login', data={'pin':'0000'}).json()['success']
    reader.goto(base + 'parent')
    reader.wait_for_selector('#bookProgressList progress')
    assert reader.locator('#bookProgressList progress').get_attribute('value') == '78'
    assert '1 分 35 秒' in reader.inner_text('#weeklyChart')
    reader.locator('#weeklyChart .week-day').first.click()
    assert '没有时长记录' in reader.inner_text('#weeklyChart .week-detail')
    reader.click('#tab-skills')
    reader.keyboard.press('ArrowRight')
    assert reader.locator('#childName').is_visible()
    reader.fill('#timeLimit', '12')
    reader.click('label.toggle')
    reader.click('#save-limit')
    reader.wait_for_selector('#limit-status:has-text("已保存")')
    reader.click('#tab-system')
    assert reader.locator('#btnBackupNow').is_hidden()
    reader.get_by_text('备份、导出与重置', exact=True).click()
    assert reader.locator('#btnBackupNow').is_visible()
    reader.click('#tab-child')
    assert reader.input_value('#timeLimit') == '12'
    reader.click('#logout-btn')
    reader.wait_for_selector('#dashboardSection', state='hidden')
