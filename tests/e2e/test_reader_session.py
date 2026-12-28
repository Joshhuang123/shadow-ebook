"""真实按钮，临时书库，模拟麦克风。"""
import json
import threading
import pytest
from werkzeug.serving import make_server


@pytest.fixture
def reader(browser, tmp_db, clear_api_rate):
    from app import app
    from extensions import db, parent_data
    with db.write_txn() as conn:
        book = {'book': 'Demo', 'chapters': [
            {'name': f'Chapter {i}', 'sentences': [f'Garden {i} number {n}.' for n in range(16)]}
            for i in range(2)]}
        conn.execute("INSERT INTO books VALUES ('demo',?,1,1)", (json.dumps(book),))
    parent_data._save_book_progress('demo', 1, 8)
    server = make_server('127.0.0.1', 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    ctx = browser.new_context(service_workers='block')
    try:
        p = ctx.new_page()
        p.set_default_timeout(5000)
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


def test_page_turn_during_recording(reader):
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
    reader.route('**/api/recording/feedback', lambda r: r.fulfill(
        json={'success': True, 'transcript': 'old', 'similarity': 0.85}))
    origin = reader.evaluate('sentences[currentSentenceIndex]')
    reader.click('#btn-record')
    reader.wait_for_function('isRecording')
    reader.click('[data-action="nextPage"]')
    with reader.expect_request('**/api/recording/feedback') as req:
        reader.click('#btn-record')
    assert origin.encode() in req.value.post_data_buffer
    reader.wait_for_load_state('networkidle')
    assert reader.locator('#score-value').text_content() != '85'
