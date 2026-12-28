"""单档案、多设备、重置后旧页面的回归。"""
import pytest
from extensions import db, parent_data


@pytest.fixture
def client(tmp_db, clear_api_rate):
    from app import app
    return app.test_client()


def reset(client):
    with client.session_transaction() as session:
        session['parent_auth'] = True
    return client.post('/api/parent/reset').get_json()


def test_two_devices_do_not_replace_each_other(client):
    for words in (['garden', 'flower'], ['bread'], ['Garden']):
        payload = {'vocabulary': {'newWords': [{'word': w} for w in words]},
                   'stats': {'wordsLearned': len(words)}}
        assert client.post('/api/parent/data', json=payload).status_code == 200
    data = parent_data._load_parent_data()
    assert {w['word'].lower() for w in data['vocabulary']['newWords']} == {'garden', 'flower', 'bread'}
    assert data['stats']['wordsLearned'] == 3


def test_reset_preserves_profile_but_clears_practice(client):
    parent_data.save_child_profile({'lexile': 450, 'age': 9})
    client.post('/api/kg/mastery', json={'key': 'ket-modals', 'correct': 8, 'total': 8})
    conn = db.get_db()
    assert conn.execute('SELECT count(*) FROM kg_mastery').fetchone()[0]
    assert reset(client)['success']
    assert parent_data.load_child_profile()['lexile'] == 450
    assert not conn.execute('SELECT 1 FROM kg_mastery').fetchone()


def test_reset_fences_all_previous_writers(client):
    reset(client)
    for path, body in [
        ('parent/data', {'stats': {'wordsLearned': 2}}),
        ('progress', {'bookId': 'a', 'sentenceIdx': 3}),
        ('sentence/mastery', {'bookId': 'a', 'mastery': 'slow'}),
        ('vocab/lookup', {'word': 'garden'}),
        ('vocab/review', {'word': 'garden', 'correct': True}),
        ('kg/mastery', {'key': 'ket-modals', 'correct': 8, 'total': 8}),
    ]:
        for headers in ({}, {'X-Learning-Epoch': '0'}):
            r = client.post('/api/' + path, json=body, headers=headers)
            assert r.status_code == 409, path
    state = client.get('/api/learning/state').get_json()
    assert state['epoch'] == 1
    assert client.post('/api/progress', json={'bookId': 'new', 'sentenceIdx': 2},
                       headers={'X-Learning-Epoch': '1'}).get_json()['success']


def test_retry_counts_event_once_and_reset_rejects_late_attempt(client):
    body = {'activity': {'day': '2026-12-28', 'studyTime': 30, 'sentencesPracticed': 1}}
    def send(key):
        return client.post('/api/parent/data', json=body, headers={'X-Learning-Op': key})
    for key in ('device-a', 'device-a', 'device-b'):
        assert send(key).status_code == 200
    stats = parent_data._load_parent_data()['stats']
    assert stats['totalStudyTime'] == 60
    assert stats['dailyStudyTime'] == {'2026-12-28': 60}
    assert stats['sentencesPracticed'] == 2
    reset(client)
    assert send('device-a').status_code == 409
    assert not parent_data._load_parent_data()['stats']


def test_stale_snapshot_cannot_decrease_counts_or_edit_profile(client):
    parent_data.save_child_profile({'lexile': 450})
    for count in [4, 1]:
        client.post('/api/parent/data', json={'stats': {'sentencesPracticed': count},
                                              'settings': {'child': {'lexile': 250}}})
    assert parent_data.load_child_profile()['lexile'] == 450
    assert parent_data._load_parent_data()['stats']['sentencesPracticed'] == 4


def test_shared_review_queue_respects_replays_and_legacy_dates(client):
    data = {'vocabulary': {'newWords': [{'word': 'Garden', 'meaning': '花园'},
                                        {'word': 'old', 'level': 2, 'nextReview': '2099-01-01'}]}}
    client.post('/api/parent/data', json=data)
    queue = client.get('/api/vocab/review-queue').json['queue']
    assert [(x['word'], x['meaning']) for x in queue] == [('garden', '花园')]
    review = {'word': 'garden', 'correct': True, 'reviewCount': 0}
    for _ in range(2):
        assert client.post('/api/vocab/review', json=review, headers={'X-Learning-Op':'one'}).json['success']
    assert client.post('/api/vocab/review', json=review).status_code == 409
    client.post('/api/parent/data', json=data)
    assert not client.get('/api/vocab/review-queue').json['queue']
    assert parent_data._load_parent_data()['vocabReviews']['garden']['review_count'] == 1
    assert client.get('/api/vocab/stats').json['familiar'] == 1


def test_break_reminder_is_parent_only_and_survives_reset(client):
    limit = dict(enabled=True, minutes=15)
    path = '/api/parent/limit'
    assert client.post(path, json=limit).status_code in (401, 403)
    with client.session_transaction() as session:
        session['parent_auth'] = True
    for minutes in (-1, 0, 181, True, 'five', 2.5):
        assert client.post(path, json=dict(enabled=True, minutes=minutes)).status_code == 400
    assert client.post(path, json=limit).json['success']
    parent_data.save_child_profile({'name': 'Demo'})
    client.post('/api/parent/data', json={'settings': {'dailyLimit': {}}})
    reset(client)
    state = client.get('/api/learning/state').json
    assert state['dailyLimit'] == limit
    assert 'Demo' not in str(state)


def test_legacy_word_map_and_daily_snapshot_cannot_erase_newer_data(client):
    day = '2026-12-28'
    client.post('/api/parent/data', json={'activity': {'day': day, 'studyTime': 60},
                                          'vocabulary': {'newWords': [{'word': 'garden'}]}})
    client.post('/api/parent/data', json={'stats': {'dailyStudyTime': {day: 5}},
                                          'vocabulary': {'newWords': {'flower': True}}})
    assert parent_data._load_section('stats')['dailyStudyTime'][day] == 60
    queue = client.get('/api/vocab/review-queue').json['queue']
    assert {r['word'] for r in queue} == {'garden', 'flower'}
