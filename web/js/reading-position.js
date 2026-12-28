// 服务端始终保存章内坐标。页面可将它映射到全书光标，也可以保留章节视图。
window.ReadingPosition = {
    offset(saved, chapter, length) {
        if (saved?.chapter_idx !== chapter || !Number.isInteger(saved.sentence_idx)) return 0;
        return Math.max(0, Math.min(saved.sentence_idx, length - 1));
    },
    save(position) {
        return learningFetch('/api/progress', {
            method:'POST', keepalive:true, headers:{'Content-Type':'application/json'},
            body:JSON.stringify(position),
        }).catch(() => {});
    }
};
