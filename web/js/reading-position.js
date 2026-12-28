// 服务端始终保存章内坐标。页面可将它映射到全书光标，也可以保留章节视图。
window.ReadingPosition = {
    // 章内坐标换算为全书位置。没有章节长度时不展示推测的百分比。
    percent(book, saved) {
        const counts = book?.chapter_sentences || [];
        const total = counts.reduce((sum, n) => sum + n, 0);
        if (!total) return null;
        if (!saved) return 0;
        const chapter = saved.chapter_idx;
        const prior = counts.slice(0, chapter).reduce((sum, n) => sum + n, 0);
        const current = prior + Math.min((Number(saved.sentence_idx) || 0) + 1, counts[chapter] || 0);
        return this.ratio(current, total);
    },
    ratio(current, total) {
        if (!total || current <= 0) return 0;
        return current >= total ? 100 : Math.min(99, Math.round(current * 100 / total));
    },
    offset(saved, chapter, length) {
        if (saved?.chapter_idx !== chapter || !Number.isInteger(saved.sentence_idx)) return 0;
        return Math.max(0, Math.min(saved.sentence_idx, length - 1));
    },
    local() {
        return JSON.parse(localStorage.getItem('shadowPositions') || '{}');
    },
    remember(id, value) {
        if (id && value) localStorage.setItem('shadowPositions', JSON.stringify({...this.local(), [id]:value}));
    },
    forget(id) {
        const map = this.local();
        delete map[id];
        localStorage.setItem('shadowPositions', JSON.stringify(map));
    },
    save(position) {
        return learningFetch('/api/progress', {
            method:'POST', keepalive:true, headers:{'Content-Type':'application/json'},
            body:JSON.stringify(position),
        }).catch(() => {});
    }
};
