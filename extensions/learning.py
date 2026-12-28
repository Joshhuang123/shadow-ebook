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
        with write_txn():
            if not current():
                return stale()
            return fn(*args, **kwargs)
    return wrapper
