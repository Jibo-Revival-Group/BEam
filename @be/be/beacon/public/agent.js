(function () {
    'use strict';
    var form = document.getElementById('agent-settings');
    if (!form) return;
    function field(name) { return document.getElementById('agent-' + name); }
    var saved = null, revision = 0, freeModel = null, freeLoading = false;
    function local() { return ['ollama', 'openclaw', 'hermes', 'custom'].indexOf(field('provider').value) !== -1; }
    function same() { return saved && saved.provider === field('provider').value && saved.endpoint === field('endpoint').value.trim(); }
    function render() {
        var free = field('provider').value === 'free', hermes = field('provider').value === 'hermes';
        field('endpoint-row').hidden = !local(); field('endpoint-hint').hidden = !local();
        field('endpoint').required = local();
        field('key-row').hidden = free; field('key-status').hidden = free;
        field('free-hint').hidden = !free;
        field('free-hint').textContent = 'Free mode uses AI through 5x1 with a fair limit. You don’t need your own account or key. The model shown is the one Free uses right now, and 5x1 may change it.';
        field('key-label').textContent = hermes ? 'API server key' : local() ? 'API key (optional)' : 'API key';
        field('key').required = !free && (hermes || !local()) && !(same() && saved.hasApiKey) && !field('clear-key').checked;
        field('model-label').textContent = field('provider').value === 'openclaw' || hermes ? 'Model / agent' : 'Model';
        field('model').readOnly = free; field('load-models').hidden = free;
        if (free) {
            // Free's model is BEefy's choice, so it is shown, not chosen.
            field('model').value = freeModel || 'Loading…';
            if (!freeModel && !freeLoading) {
                freeLoading = true;
                api('POST', 'models', { provider: 'free' }).then(function (data) { freeModel = data && data.models && data.models[0] ? data.models[0].id : 'Unavailable right now'; }, function () { freeModel = 'Unavailable right now'; })
                    .then(function () { freeLoading = false; render(); });
            }
        }
        field('endpoint').placeholder = hermes ? 'http://hermes-server:8642/v1' : 'http://server:11434';
        field('endpoint-hint').textContent = hermes ? 'Use your Hermes Agent API server URL, such as http://hermes-server:8642/v1, and its API_SERVER_KEY. The default model is hermes-agent; load models to select a profile. Hermes can use its configured tools and retain server-side history. Localhost here means Jibo.' : 'The web address of your AI service. Most end in /v1. For Ollama, leave off /api at the end. For OpenClaw, turn on its chat feature first and pick an agent such as openclaw/default.';
        field('key-status').textContent = same() && saved.hasApiKey ? 'A key is saved on Jibo. Leave blank to keep it.' : 'No saved key for this service.';
    }
    function body() { var free = field('provider').value === 'free'; return { provider: field('provider').value, endpoint: local() ? field('endpoint').value.trim() : '', model: free ? 'free' : field('model').value.trim(), memory: field('memory').checked, nickname: field('nickname').value.trim(), apiKey: free ? '' : field('key').value, clearApiKey: free || field('clear-key').checked }; }
    function api(method, route, data) {
        return fetch('/api/agent/' + route, { method: method, headers: { 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined }).then(function (response) {
            return response.json().then(function (value) { if (!response.ok) throw new Error(value.error && value.error.message || value.error || 'Agent settings request failed.'); return value; });
        });
    }
    function apply(data) {
        saved = data; field('provider').value = data.provider; field('endpoint').value = data.endpoint || ''; field('model').value = data.model || '';
        field('key').value = ''; field('clear-key').checked = false; render();
        field('memory').checked = !!data.memory; field('nickname').value = data.nickname || '';
    }
    // What Jibo remembers: each note with a Delete button, and Clear all.
    function showMemory(data) {
        var list = field('memory-list'); list.textContent = '';
        var entries = data && data.entries || [];
        entries.forEach(function (entry) {
            var item = document.createElement('li'), text = document.createElement('span'), remove = document.createElement('button');
            text.textContent = entry.text; remove.type = 'button'; remove.className = 'btn'; remove.textContent = 'Delete';
            remove.setAttribute('aria-label', 'Delete: ' + entry.text);
            remove.onclick = function () { api('DELETE', 'memory?id=' + encodeURIComponent(entry.id)).then(showMemory, failed); };
            item.appendChild(text); item.appendChild(remove); list.appendChild(item);
        });
        field('memory-empty').hidden = entries.length > 0; field('memory-clear').hidden = !entries.length;
    }
    function failed(error) { field('status').textContent = error.message; }
    field('memory-clear').onclick = function () {
        window.BEaconDialog.ask({ title: 'Clear everything Jibo remembers?', cancel: 'Keep', ok: 'Clear', danger: true }).then(function (ok) {
            if (ok) api('DELETE', 'memory/all').then(showMemory, failed);
        });
    };
    function busy(value) { Array.prototype.forEach.call(form.querySelectorAll('button'), function (button) { button.disabled = value; }); }
    form.addEventListener('input', function () { ++revision; render(); });
    field('provider').addEventListener('change', function () {
        field('endpoint').value = ''; field('key').value = ''; field('model').value = ''; field('models').textContent = ''; field('clear-key').checked = false; render();
        if (field('provider').value === 'hermes') field('model').value = 'hermes-agent';
    });
    field('load-models').onclick = function () {
        var version = revision;
        busy(true); field('status').textContent = 'Loading models…';
        api('POST', 'models', body()).then(function (data) {
            if (version !== revision) return;
            field('models').textContent = '';
            data.models.forEach(function (model) { var option = document.createElement('option'); option.value = model.id; option.label = model.name; field('models').appendChild(option); });
            field('status').textContent = data.models.length ? 'Choose a model or enter its ID.' : 'No models listed. Enter a model ID.';
        }).catch(function (error) { field('status').textContent = error.message + ' You can enter a model ID manually.'; }).then(function () { busy(false); });
    };
    form.onsubmit = function (event) {
        event.preventDefault(); busy(true);
        var version = revision;
        api('POST', 'settings', body()).then(function (data) {
            if (version === revision) apply(data);
            field('status').textContent = 'Saved. Changes apply to the next conversation.';
        }).catch(function (error) { field('status').textContent = error.message; }).then(function () { busy(false); });
    };
    window.BEaconAgent = { load: function () {
        var version = revision;
        api('GET', 'memory').then(showMemory, failed);
        return api('GET', 'settings').then(function (data) { if (version === revision) apply(data); }).catch(function (error) { field('status').textContent = error.message; });
    } };
    render();
}());
