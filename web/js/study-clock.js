// 只计可见且近期操作过的学习页。定期结算，休眠、切后台和书架停留不计入。
(() => {
    const active = '#reader-page.active, #practice-view:not(.hidden), #vocab-review-view:not(.hidden), #practice-modal.show';
    let lastInput = 0;
    let sample = Date.now();
    let accrued = 0;

    function remind() {
        const limit = JSON.parse(localStorage.getItem('shadowDailyLimit') || 'null');
        if (!limit?.enabled || !(limit.minutes > 0)) return;
        const day = learningDay();
        if (localStorage.getItem('shadowReminded') === day) return;
        const stats = JSON.parse(localStorage.getItem('shadowStats') || '{}');
        if (!(stats.dailyStudyTime?.[day] >= limit.minutes * 60)) return;
        localStorage.setItem('shadowReminded', day);
        const note = document.createElement('aside');
        note.className = 'study-break';
        note.setAttribute('role', 'status');
        note.textContent = '今天已学习 ' + limit.minutes + ' 分钟，休息一下吧。';
        const close = document.createElement('button');
        close.className = 'btn btn-secondary';
        close.textContent = '知道了';
        close.onclick = () => note.remove();
        note.appendChild(close);
        document.body.appendChild(note);
    }

    function tick(flush = false) {
        const now = Date.now();
        const elapsed = now - sample;
        if (elapsed > 0 && elapsed <= 10000 && now - lastInput <= 90000 &&
                document.querySelector(active) && (flush || !document.hidden)) {
            accrued += elapsed;
        }
        sample = now;
        if (accrued >= 30000 || (flush && accrued >= 1000)) {
            updateStats({studyTime: Math.floor(accrued / 1000)});
            accrued %= 1000;
            if (!document.hidden) remind();
        }
    }
    for (const event of ['pointerdown', 'keydown', 'wheel', 'touchmove']) {
        addEventListener(event, () => {
            if (Date.now() - lastInput > 90000) sample = Date.now();
            lastInput = Date.now();
        }, {passive:true, capture:true});
    }
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) tick(true);
        else sample = Date.now();
    });
    addEventListener('pagehide', () => { if (!document.hidden) tick(true); });
    setInterval(tick, 5000);
})();
