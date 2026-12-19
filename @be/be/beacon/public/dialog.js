/* BEacon's own popup, used instead of the browser's confirm/alert/prompt so buttons can say what they do
   ("Keep" / "Remove"). BEaconDialog.ask({ title, text, ok, cancel, danger, check, input, input2 }) resolves
   null when dismissed (Escape, backdrop, the cancel button) or { checked, value, value2 } when confirmed.
   While any popup or full page is open the page behind it doesn't scroll (BEaconDialog.lock). */
(function () {
    'use strict';
    var count = 0;
    function el(tag, css, text) {
        var n = document.createElement(tag); if (css) { n.className = css; }
        if (text !== undefined && text !== null) { n.textContent = String(text); } return n;
    }
    function lock() {
        document.documentElement.classList.toggle('has-dialog', !!document.querySelector('.modal:not([hidden]), .theme-details:not([hidden]), .full-page:not([hidden])'));
    }
    function ask(options) {
        return new Promise(function (resolve) {
            var id = 'beacon-dialog-' + (++count), previous = document.activeElement;
            var root = el('div', 'modal beacon-dialog'), box = root.appendChild(el('div', 'modal-box'));
            root.setAttribute('role', options.cancel === null ? 'alertdialog' : 'dialog'); root.setAttribute('aria-modal', 'true');
            root.setAttribute('aria-labelledby', id + '-title');
            box.appendChild(el('h3', null, options.title)).id = id + '-title';
            if (options.text) { box.appendChild(el('p', 'hint', options.text)).id = id + '-text'; root.setAttribute('aria-describedby', id + '-text'); }
            var inputs = [options.input, options.input2].filter(Boolean).map(function (spec) {
                var input = box.appendChild(el('input')); input.type = 'text'; input.autocomplete = 'off';
                input.placeholder = spec.placeholder || ''; input.value = spec.value || ''; input.setAttribute('aria-label', spec.label || options.title);
                return input;
            });
            var check = null;
            if (options.check) {
                var label = box.appendChild(el('label', 'dialog-check'));
                check = label.appendChild(el('input')); check.type = 'checkbox';
                label.appendChild(document.createTextNode(options.check));
            }
            var actions = box.appendChild(el('div', 'modal-actions')), cancel = null;
            if (options.cancel !== null) { cancel = actions.appendChild(el('button', 'btn btn-flat', options.cancel || 'Cancel')); cancel.type = 'button'; }
            var ok = actions.appendChild(el('button', options.danger ? 'btn btn-danger' : 'btn btn-primary', options.ok || 'OK')); ok.type = 'button';
            function close(result) {
                if (root.parentNode) { root.parentNode.removeChild(root); }
                lock();
                if (previous && previous.focus && document.body.contains(previous)) { previous.focus(); }
                resolve(result);
            }
            function submit() {
                // As with the browser's prompt, a text field must be filled in.
                if (inputs.length && !inputs[0].value.trim()) { inputs[0].focus(); return; }
                close({ checked: !!(check && check.checked), value: inputs[0] ? inputs[0].value.trim() : undefined, value2: inputs[1] ? inputs[1].value.trim() : undefined });
            }
            function dismiss() { if (cancel) { close(null); } else { submit(); } }
            ok.onclick = submit;
            if (cancel) { cancel.onclick = dismiss; }
            root.addEventListener('click', function (event) { if (event.target === root) { dismiss(); } });
            root.addEventListener('keydown', function (event) {
                event.stopPropagation();   // a popup over a full page: Escape closes only the popup
                if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
                else if (event.key === 'Enter' && event.target.tagName === 'INPUT' && event.target.type === 'text') { event.preventDefault(); submit(); }
                else if (event.key === 'Tab') {
                    var focusable = box.querySelectorAll('input, button'), first = focusable[0], last = focusable[focusable.length - 1];
                    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
                    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
                }
            });
            document.body.appendChild(root); lock();
            // Start on the text field, else on the safe choice for anything destructive.
            var start = inputs[0] || (options.danger && cancel) || ok;
            start.focus(); if (inputs[0]) { inputs[0].select(); }
        });
    }
    // Popups opened elsewhere (Store details, Skill settings, ...) toggle [hidden]; keep the lock in step with them.
    if (window.MutationObserver) {
        new MutationObserver(lock).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    }
    window.BEaconDialog = { ask: ask, lock: lock };
}());
