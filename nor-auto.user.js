// ==UserScript==
// @name         Norvane Idle 自动打 Boss
// @namespace    https://github.com/rzj0506/nor-auto
// @version      1.1.1
// @description  勾选后尝试打一轮全部可挑战的 Boss，此后每 30 分钟尝试一次。
// @match        https://ro-idle.pages.dev/*
// @run-at       document-idle
// @grant        none
// @noframes
// @homepageURL  https://github.com/rzj0506/nor-auto
// @updateURL    https://raw.githubusercontent.com/rzj0506/nor-auto/main/nor-auto.user.js
// @downloadURL  https://raw.githubusercontent.com/rzj0506/nor-auto/main/nor-auto.user.js
// ==/UserScript==

(() => {
    'use strict';

    const INTERVAL = 30 * 60 * 1000;
    const RETRY_DELAY = 10 * 1000;
    const SCHEDULE_KEY = 'nor-auto.next-boss-hunt-at';
    const POSITION_KEY = 'nor-auto.boss-panel-position';
    const QUEUE = '.fila-janela .fila-de-chefes';
    const SUMMARY = '.resumo-da-fila';
    const REST_SCREEN = '.tela-de-descanso';
    const ENTRY = '[data-guia="abas-da-cidade"] button, button.room-action';
    const ENTRY_LABEL = /^(?:fila(?: de chefes)?|(?:boss )?queue)$/i;
    const HUNT_ALL = /^(?:caçar todos|hunt all)\s*\(\s*(\d+)\s*\/\s*(\d+)\s*\)$/i;
    const PANEL_ID = 'nor-auto-boss-control';

    if (document.getElementById(PANEL_ID)) return;

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.translate = false;
    const controls = panel.attachShadow({ mode: 'open' });
    controls.innerHTML = `
        <style>
            :host {
                position: fixed;
                z-index: 2147483640;
                left: 12px;
                bottom: max(12px, env(safe-area-inset-bottom));
                box-sizing: border-box;
                width: max-content;
                max-width: calc(100vw - 24px);
                padding: 7px 11px;
                border: 1px solid #74809a;
                border-radius: 9px;
                background: #172238;
                color: #f4f7ff;
                font: 13px/1.4 system-ui, sans-serif;
                box-shadow: 0 2px 9px #0004;
            }
            .control-row { display: flex; align-items: center; gap: 8px; }
            .drag-handle {
                display: grid;
                place-items: center;
                width: 22px;
                height: 24px;
                border-radius: 4px;
                background: #ffffff16;
                color: #c8d5ee;
                cursor: grab;
                touch-action: none;
                user-select: none;
            }
            .drag-handle:active { cursor: grabbing; }
            label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
            input { margin: 0; width: 16px; height: 16px; accent-color: #a7c5ff; }
            output { display: block; margin-top: 2px; color: #c8d5ee; font-size: 12px; }
        </style>
        <div class="control-row">
            <span class="drag-handle" title="拖动悬浮框" aria-hidden="true">⠿</span>
            <label><input type="checkbox">自动打 Boss</label>
        </div>
        <output></output>
    `;
    document.body.append(panel);

    const toggle = controls.querySelector('input');
    const status = controls.querySelector('output');
    const dragHandle = controls.querySelector('.drag-handle');
    let savedPosition = localStorage.getItem(POSITION_KEY)?.split(',').map(Number);
    let drag = null;
    let working = false;
    let retryAt = 0;
    let waiting = '';

    function nextHunt() {
        return Number(localStorage.getItem(SCHEDULE_KEY)) || 0;
    }

    function placePanel(x, y) {
        const { clientWidth, clientHeight } = document.documentElement;
        const { width, height } = panel.getBoundingClientRect();
        const left = Math.max(0, Math.min(x, clientWidth - width));
        const top = Math.max(0, Math.min(y, clientHeight - height));
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.bottom = 'auto';
        return [left, top];
    }

    function restorePanelPosition() {
        if (!drag && savedPosition?.length === 2 && savedPosition.every(Number.isFinite)) {
            placePanel(...savedPosition);
        }
    }

    dragHandle.addEventListener('pointerdown', event => {
        if (drag || event.button !== 0) return;
        const { left, top } = panel.getBoundingClientRect();
        dragHandle.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, offsetX: event.clientX - left, offsetY: event.clientY - top };
        event.preventDefault();
    });
    dragHandle.addEventListener('pointermove', event => {
        if (drag?.id === event.pointerId) {
            drag.position = placePanel(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
        }
    });

    function finishDrag(event) {
        if (drag?.id !== event.pointerId) return;
        const { position } = drag;
        drag = null;
        if (position) {
            savedPosition = position;
            localStorage.setItem(POSITION_KEY, position.join(','));
        }
        restorePanelPosition();
    }

    dragHandle.addEventListener('pointerup', finishDrag);
    dragHandle.addEventListener('pointercancel', finishDrag);
    dragHandle.addEventListener('lostpointercapture', finishDrag);
    window.addEventListener('resize', restorePanelPosition);

    function render() {
        const next = nextHunt();
        toggle.checked = next > 0;
        const remaining = Math.ceil((next - Date.now()) / 60_000);
        const message = !next ? '已关闭' : remaining > 0 ? `下次约 ${remaining} 分钟后`
            : waiting || '正在检查 Boss 队列';
        if (status.value !== message) {
            status.value = message;
            restorePanelPosition();
        }
    }

    function visible(element) {
        return element?.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
    }

    function clickable(button) {
        return visible(button) && !button.matches(':disabled, [aria-disabled="true"], .trancado');
    }

    function label(button) {
        return button.textContent.trim().replace(/\s+/g, ' ');
    }

    function visibleElements(selector) {
        return Array.from(document.querySelectorAll(selector)).filter(visible);
    }

    function dismissBossSummary(summary = visibleElements(SUMMARY)[0]) {
        const close = summary?.querySelector('.caixa-acoes > button.primary-button');
        if (clickable(close)) close.click();
    }

    const summaryObserver = new MutationObserver(records => {
        const summaryAdded = records.some(record => Array.from(record.addedNodes).some(node =>
            node.nodeType === Node.ELEMENT_NODE && (node.matches(SUMMARY) || node.querySelector(SUMMARY))));
        if (summaryAdded && nextHunt()) dismissBossSummary();
    });

    function syncSummaryObserver() {
        if (nextHunt()) summaryObserver.observe(document.body, { childList: true, subtree: true });
        else summaryObserver.disconnect();
    }

    async function waitFor(find) {
        const deadline = Date.now() + 2500;
        do {
            const result = find();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 80));
        } while (Date.now() < deadline);
        return find();
    }

    async function attempt(scheduledAt) {
        const stillDue = () => nextHunt() === scheduledAt;
        const restScreen = visibleElements(REST_SCREEN)[0];
        if (restScreen) {
            // The game resets its inactivity timer on pointerdown and exits rest on click.
            restScreen.dispatchEvent(new PointerEvent('pointerdown', {
                bubbles: true, pointerType: 'mouse', isPrimary: true
            }));
            restScreen.click();
            if (!await waitFor(() => visibleElements(REST_SCREEN).length === 0)) return '等待游戏退出挂机界面';
            if (!stillDue()) return '';
        }

        let queue = visibleElements(QUEUE)[0];
        const backdrops = visibleElements('.modal-backdrop');
        const summary = visibleElements(SUMMARY)[0];
        let openedQueue = false;

        if (visibleElements('button.room-action.velocidade').length) return '等待当前 Boss 或塔层战斗结束';
        if (backdrops.some(item => !item.contains(queue ?? summary ?? null))) return '等待游戏窗口关闭';

        try {
            if (!queue) {
                const entry = visibleElements(ENTRY).find(button => clickable(button) && ENTRY_LABEL.test(label(button)));
                if (!entry) return '等待 Boss 队列入口可用';
                if (summary) {
                    dismissBossSummary(summary);
                    if (!await waitFor(() => !visible(summary))) return '等待 Boss 战报关闭';
                }
                if (!stillDue() || !clickable(entry)) return '等待 Boss 队列入口可用';
                openedQueue = true;
                entry.click();
                queue = await waitFor(() => visibleElements(QUEUE)[0]);
                if (!queue) return '等待游戏打开 Boss 队列';
            }

            const filters = queue.querySelector('.fila-coluna + .fila-coluna .room-details-section');
            if (!filters) return '等待当前 Boss 队列结束';
            const buttons = Array.from(filters.querySelectorAll('button'));
            const all = buttons.find(button => /^(?:todos|all)$/i.test(label(button)));
            if (!clickable(all)) return '等待全部 Boss 筛选可用';

            // The game's hunt-all button uses the current filters and Repeat checkbox.
            const limitingFilters = buttons.filter(button =>
                /^(?:só prontos|ready only|falta no bestiário|missing in bestiary)$/i.test(label(button)));
            const repeat = queue.querySelector('.fila-repetir input[type="checkbox"]');
            if (!repeat) return '等待 Boss 队列设置加载';
            if (!stillDue()) return '';
            if (!all.classList.contains('ativo')) all.click();
            for (const button of limitingFilters) {
                if (clickable(button) && button.classList.contains('ativo')) button.click();
            }
            if (repeat.checked) repeat.click();

            const filtersReady = await waitFor(() => all.classList.contains('ativo') && !repeat.checked
                && limitingFilters.every(button => !button.classList.contains('ativo')));
            if (!stillDue() || !visible(queue)) return '';
            if (visibleElements('.modal-backdrop').some(item => !item.contains(queue))) return '等待游戏窗口关闭';
            if (!filtersReady) return '等待全部 Boss 筛选更新';

            const hunt = Array.from(queue.querySelectorAll('.fila-botoes button'))
                .find(button => HUNT_ALL.test(label(button)));
            const count = hunt && HUNT_ALL.exec(label(hunt));
            if (!count) return '等待 hunt all 按钮可用';
            const ready = Number(count[1]) > 0;
            if (ready && !clickable(hunt)) return '等待 hunt all 按钮可用';

            // Claim the next time before dispatching the game's click.
            const next = Date.now() + INTERVAL;
            localStorage.setItem(SCHEDULE_KEY, String(next));
            if (!ready) return '';
            hunt.click();
            if (await waitFor(() => !visible(queue))) return '';
            if (nextHunt() === next) localStorage.setItem(SCHEDULE_KEY, String(scheduledAt));
            return '等待游戏确认 Boss 队列已启动';
        } finally {
            // The game closes the queue on launch. Dismiss only a queue we opened.
            if (openedQueue && visible(queue)
                && !visibleElements('.modal-backdrop').some(item => !item.contains(queue))) {
                const close = queue.closest('.fila-janela')?.querySelector(':scope > .janela-topo > .modal-close');
                if (clickable(close)) close.click();
            }
        }
    }

    async function tick() {
        render();
        const next = nextHunt();
        if (!next) return;
        if (working || Date.now() < Math.max(next, retryAt)) {
            dismissBossSummary();
            return;
        }
        working = true;
        try {
            const run = async () => {
                if (nextHunt() === next) waiting = await attempt(next);
            };
            if (navigator.locks) {
                await navigator.locks.request(SCHEDULE_KEY, { ifAvailable: true }, lock => lock && run());
            } else {
                await run();
            }
        } catch (error) {
            console.warn('[Norvane Idle 自动打 Boss]', error);
            waiting = '操作失败，稍后重试';
        } finally {
            working = false;
            retryAt = Date.now() + RETRY_DELAY;
            render();
        }
    }

    function scheduleChanged() {
        retryAt = 0;
        waiting = '';
        syncSummaryObserver();
        void tick();
    }

    toggle.addEventListener('change', () => {
        if (toggle.checked) localStorage.setItem(SCHEDULE_KEY, String(Date.now()));
        else localStorage.removeItem(SCHEDULE_KEY);
        scheduleChanged();
    });
    window.addEventListener('storage', event => {
        if (event.key === SCHEDULE_KEY || event.key === null) scheduleChanged();
    });
    window.addEventListener('pageshow', tick);
    document.addEventListener('visibilitychange', tick);
    setInterval(tick, 5000);
    syncSummaryObserver();
    void tick();
})();
