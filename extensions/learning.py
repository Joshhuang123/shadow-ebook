"""同一家庭的学习记录版本。检查和写入共用一把 SQLite 写锁。"""
from contextlib import nullcontext
from functools import wraps

from flask import jsonify, request

from .db import get_db, write_txn


def epoch():
    return get_db().execute('SELECT epoch FROM learning_state WHERE id=1').fetchone()[0]


def current():
    # 兼容还未经历过重置的旧端。重置后无版本的旧请求一律不能写。
    return request.headers.get('X-Learning-Epoch', '0') == str(epoch())


def stale():
    return jsonify(success=False, error='学习记录已重置，请刷新', epoch=epoch()), 409


def transaction():
    conn = get_db()
    return nullcontext(conn) if conn.in_transaction else write_txn()


def guarded(fn):
    """只包短写操作。录音推理只在写音素时检查，不持锁等待模型。"""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if request.method != 'POST':
            return fn(*args, **kwargs)
        with write_txn() as conn:
            if not current():
                return stale()
            operation = request.headers.get('X-Learning-Op')
            if not operation:
                return fn(*args, **kwargs)
            if len(operation) > 96:
                return jsonify(success=False, error='无效操作标识'), 400
            key = (request.endpoint, operation)
            if conn.execute('SELECT 1 FROM learning_receipt WHERE endpoint=? AND operation=?', key).fetchone():
                return jsonify(success=True, duplicate=True)
            from flask import make_response
            response = make_response(fn(*args, **kwargs))
            if response.status_code == 200 and response.get_json().get('success'):
                conn.execute('INSERT INTO learning_receipt VALUES (?,?)', key)
            return response
    return wrapper


COUNTERS = ('sentencesPracticed', 'wordsMastered', 'chapterRead', 'wordsLearned', 'totalStudyTime')


def apply_activity(stats, event):
    """一次增量。按设备本地日归档，离线补交不会把最后学习日倒退。"""
    from datetime import date, timedelta
    day = event.get('day')
    if not isinstance(day, str):
        return False
    try:
        when = date.fromisoformat(day)
    except ValueError:
        return False
    if day != when.isoformat():
        return False
    for key in ('sentencesPracticed', 'chapterRead', 'studyTime'):
        value = event.get(key, 0)
        if type(value) is not int or not 0 <= value <= (3600 if key == 'studyTime' else 1):
            return False
        if not value:
            continue
        field = 'totalStudyTime' if key == 'studyTime' else key
        stats[field] = stats.get(field, 0) + value
    daily = stats.setdefault('dailyStudyTime', {})
    daily[day] = daily.get(day, 0) + event.get('studyTime', 0)
    last = stats.get('lastStudyDate') or ''
    if day > last:
        consecutive = (when - timedelta(days=1)).isoformat() == last if when > date.min else False
        stats['streakDays'] = (stats.get('streakDays', 0) if consecutive else 0) + 1
        stats['lastStudyDate'] = day
    return True
