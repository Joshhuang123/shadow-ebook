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
