// Speaker Faces: puts a portrait next to "**Name**:" speaker lines, and nothing else.
//
// The cast (names, aliases, portraits) is stored inside the character card at
// data.extensions.speaker_faces, so it only ever applies to that card and travels with it.
// Portraits are uploaded to SillyTavern's own image storage; the card keeps their paths.

const KEY = 'speaker_faces';
const SETTINGS_KEY = 'speakerFaces';
const PROMPT_KEY = 'speaker_faces_format';
const DEFAULT_FORMAT_PROMPT =
    'Formatting: whenever a character speaks, start that line with their name in bold and a colon, '
    + 'e.g. **Leaf**: "Dialogue." Use the name exactly as the lorebook gives it.';

const defaults = {
    enabled: true,
    size: 'medium',
    formatPromptEnabled: true,
    formatPrompt: DEFAULT_FORMAT_PROMPT,
};

const ctx = () => SillyTavern.getContext();

function settings() {
    const all = ctx().extensionSettings;
    all[SETTINGS_KEY] = Object.assign({}, defaults, all[SETTINGS_KEY] || {});
    return all[SETTINGS_KEY];
}

/* ─── Cast storage (inside the card) ───────────────────────────────────── */

function castOf(character) {
    const cast = character?.data?.extensions?.[KEY]?.cast;
    return Array.isArray(cast) ? cast : [];
}

function currentCharacterIds() {
    const c = ctx();
    if (c.groupId) {
        const group = (c.groups || []).find(g => g.id === c.groupId);
        return (group?.members || [])
            .map(avatar => c.characters.findIndex(ch => ch.avatar === avatar))
            .filter(i => i >= 0);
    }
    return c.characterId !== undefined && c.characterId !== null && c.characters[c.characterId]
        ? [Number(c.characterId)] : [];
}

/** name/alias (lower case) -> cast entry, for every card in the open chat. */
function activeLookup() {
    const map = new Map();
    for (const id of currentCharacterIds()) {
        for (const entry of castOf(ctx().characters[id])) {
            for (const n of [entry.name, ...(entry.aliases || [])]) {
                const k = String(n || '').trim().toLowerCase();
                if (k && !map.has(k)) map.set(k, entry);
            }
        }
    }
    return map;
}

async function saveCast(characterId, cast) {
    await ctx().writeExtensionField(characterId, KEY, { version: 1, cast });
}

/* ─── Rendering ────────────────────────────────────────────────────────── */

const LABEL = /^\s*(?:=>\s*)?["“]?([^:\n"“”]{1,48}?)["”]?\s*:/;

function cleanName(text) {
    return String(text || '').replace(/^\s*=>\s*/, '').replace(/[*_"“”]/g, '').replace(/:\s*$/, '').trim();
}

/** Is this node the first thing on its line (start of block, or right after a <br>)? */
function atLineStart(node) {
    let prev = node.previousSibling;
    while (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent.trim()) prev = prev.previousSibling;
    if (!prev) {
        const parent = node.parentElement;
        if (!parent || parent.classList.contains('mes_text')) return true;
        if (/^(P|DIV|LI|BLOCKQUOTE|TD)$/.test(parent.tagName)) return true;
        if (/^(STRONG|B|EM|I|SPAN)$/.test(parent.tagName)) return atLineStart(parent);
        return false;
    }
    if (prev.nodeType === Node.ELEMENT_NODE && prev.tagName === 'BR') return true;
    if (prev.nodeType === Node.TEXT_NODE && /=>\s*$/.test(prev.textContent) && atLineStart(prev)) return true;
    return false;
}

function makeFace(entry) {
    const img = document.createElement('img');
    img.className = `sf-face sf-${settings().size}`;
    img.src = entry.image;
    img.alt = entry.name;
    img.title = entry.name;
    img.loading = 'lazy';
    img.addEventListener('click', (e) => { e.stopPropagation(); img.closest('.sf-line')?.classList.toggle('sf-zoom'); });
    return img;
}

const INLINE = /^(STRONG|B|EM|I|SPAN|U|FONT)$/;
const isBr = (n) => n?.nodeType === Node.ELEMENT_NODE && n.tagName === 'BR';
const isBlank = (n) => n?.nodeType === Node.TEXT_NODE && !n.textContent.trim();

/** Climb out of inline wrappers whose first content is this node. */
function lineStartNode(node) {
    while (node.parentElement && INLINE.test(node.parentElement.tagName) && !node.parentElement.classList.contains('mes_text')) {
        let prev = node.previousSibling;
        while (isBlank(prev)) prev = prev.previousSibling;
        if (prev) break;
        node = node.parentElement;
    }
    return node;
}

/**
 * Turn one speaker line into a row: [face] [name / dialogue].
 * The line runs from `start` up to the next <br> (or the end of its block).
 */
function buildRow(start, entry, label) {
    const block = start.parentNode;
    const row = document.createElement('span');
    row.className = 'sf-line';
    const body = document.createElement('span');
    body.className = 'sf-body';
    const name = document.createElement('span');
    name.className = 'sf-name';
    name.textContent = label;
    const say = document.createElement('span');
    say.className = 'sf-say';

    // Drop the <br> that ended the previous line: the row is a block of its own.
    let prev = start.previousSibling;
    while (isBlank(prev)) prev = prev.previousSibling;
    if (isBr(prev)) prev.remove();

    block.insertBefore(row, start);
    let n = start;
    while (n && !isBr(n)) { const next = n.nextSibling; say.appendChild(n); n = next; }
    if (isBr(n)) n.remove();
    // Trim leading whitespace left behind by the removed label.
    const first = say.firstChild;
    if (first?.nodeType === Node.TEXT_NODE) first.textContent = first.textContent.replace(/^\s+/, '');

    body.append(name, say);
    row.append(makeFace(entry), body);
}

/** Undo our changes, if the message still holds exactly what we produced. */
function restore(mesText) {
    if (mesText._sfDecorated !== undefined && mesText.innerHTML === mesText._sfDecorated) {
        mesText.innerHTML = mesText._sfOriginal;
    }
    delete mesText._sfDecorated;
    delete mesText._sfOriginal;
    mesText.classList.remove('sf-has-faces');
}

function decorate(mesText, lookup) {
    if (!mesText) return;
    restore(mesText);
    const original = mesText.innerHTML;
    const jobs = [];

    // 1. Bold labels: <strong>Leaf</strong>: or <strong>Leaf:</strong>
    for (const el of mesText.querySelectorAll('strong, b')) {
        if (el.closest('q, code, pre, .sf-line')) continue;
        const inner = el.textContent;
        const after = el.nextSibling?.nodeType === Node.TEXT_NODE ? el.nextSibling : null;
        if (!/:\s*$/.test(inner) && !/^\s*:/.test(after?.textContent || '')) continue;
        const label = cleanName(inner);
        const entry = lookup.get(label.toLowerCase());
        if (!entry || !atLineStart(el)) continue;
        jobs.push(() => {
            const before = el.previousSibling;
            if (before?.nodeType === Node.TEXT_NODE) before.textContent = before.textContent.replace(/=>\s*$/, '');
            const start = lineStartNode(el);
            const anchor = document.createTextNode('');
            el.parentNode.insertBefore(anchor, el);
            if (after) after.textContent = after.textContent.replace(/^\s*:\s*/, '');
            el.remove();
            buildRow(start === el ? anchor : start, entry, label);
        });
    }

    // 2. Plain labels at a line start: Leaf: "..."  or  =>Leaf:
    const walker = document.createTreeWalker(mesText, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const t of texts) {
        if (t.parentElement?.closest('q, code, pre, strong, b')) continue;
        const m = LABEL.exec(t.textContent);
        if (!m || !atLineStart(t)) continue;
        const label = cleanName(m[1]);
        const entry = lookup.get(label.toLowerCase());
        if (!entry) continue;
        jobs.push(() => {
            t.textContent = t.textContent.slice(m[0].length);
            buildRow(lineStartNode(t), entry, label);
        });
    }

    if (!jobs.length) return;
    jobs.forEach(job => job());
    mesText.classList.add('sf-has-faces');
    mesText._sfOriginal = original;
    mesText._sfDecorated = mesText.innerHTML;
}

function render(messageId) {
    if (!settings().enabled) return;
    const lookup = activeLookup();
    if (!lookup.size) return;
    const selector = messageId === undefined ? '#chat .mes' : `#chat .mes[mesid="${messageId}"]`;
    for (const mes of document.querySelectorAll(selector)) {
        if (mes.getAttribute('is_user') === 'true') continue;
        decorate(mes.querySelector('.mes_text'), lookup);
    }
}

function clearAll() {
    document.querySelectorAll('#chat .mes_text').forEach(restore);
}

function rerender() { clearAll(); render(); }

/* ─── Formatting instruction (only for cards with a cast) ──────────────── */

function updatePrompt() {
    const s = settings();
    const on = s.enabled && s.formatPromptEnabled && activeLookup().size > 0;
    // IN_CHAT (1) at depth 1, system role (0). Cleared for every other chat.
    ctx().setExtensionPrompt(PROMPT_KEY, on ? (s.formatPrompt || DEFAULT_FORMAT_PROMPT) : '', 1, 1, false, 0);
}

/* ─── Import / export ──────────────────────────────────────────────────── */

function safeFile(name) {
    return String(name).replace(/[^\p{L}\p{N} _-]/gu, '_').slice(0, 60) || 'face';
}

async function uploadDataUri(dataUri, folder, fileName) {
    const m = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(dataUri);
    if (!m) throw new Error('Not an image');
    const format = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    const res = await fetch('/api/images/upload', {
        method: 'POST',
        headers: ctx().getRequestHeaders(),
        body: JSON.stringify({ image: m[2], format, ch_name: folder, filename: fileName }),
    });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    const { path } = await res.json();
    return path.startsWith('/') ? path : '/' + path;
}

/** Accepts a Speaker Faces file, or a SillyNPC character file. */
function readCastFile(data) {
    if (data?.format === 'speaker-faces' && Array.isArray(data.cast)) {
        return data.cast.map(c => ({ name: c.name, aliases: c.aliases || [], image: c.image || '' }));
    }
    if (data?.format === 'sillynpc-characters' && Array.isArray(data.characters)) {
        return data.characters.map(c => ({
            name: c.name,
            aliases: (c.aliases || []).filter(a => a && !a.isRegex).map(a => a.pattern || a).filter(Boolean),
            image: (c.images || [])[Number(c.portrait) || 0] || '',
        }));
    }
    throw new Error('Not a Speaker Faces or SillyNPC character file.');
}

async function importCast(file) {
    const id = currentCharacterIds()[0];
    if (id === undefined || ctx().groupId) {
        toastr.warning('Open a chat with the character this cast belongs to first (not a group chat).', 'Speaker Faces');
        return;
    }
    const character = ctx().characters[id];
    const incoming = readCastFile(JSON.parse(await file.text()));
    const cast = castOf(character).slice();
    const byName = new Map(cast.map((c, i) => [c.name.toLowerCase(), i]));
    const toast = toastr.info(`Importing ${incoming.length} faces…`, 'Speaker Faces', { timeOut: 0 });
    let added = 0, failed = 0;

    for (const c of incoming) {
        if (!c.name) continue;
        let image = c.image;
        if (image.startsWith('data:')) {
            try { image = await uploadDataUri(image, `SpeakerFaces - ${safeFile(character.name)}`, safeFile(c.name)); }
            catch (err) { console.warn('[Speaker Faces]', c.name, err); failed++; image = ''; }
        }
        const entry = { name: c.name, aliases: c.aliases, image };
        if (byName.has(c.name.toLowerCase())) cast[byName.get(c.name.toLowerCase())] = entry;
        else { byName.set(c.name.toLowerCase(), cast.length); cast.push(entry); }
        added++;
    }

    await saveCast(id, cast);
    toastr.clear(toast);
    toastr.success(`${added} characters imported into "${character.name}"`
        + (failed ? `, ${failed} pictures failed` : '') + '.', 'Speaker Faces');
    refreshPanel(); updatePrompt(); rerender();
}

async function exportCast() {
    const id = currentCharacterIds()[0];
    const character = ctx().characters[id];
    const cast = castOf(character);
    if (!cast.length) return toastr.info('This character has no cast.', 'Speaker Faces');
    const out = [];
    for (const c of cast) {
        let image = c.image;
        if (image && !image.startsWith('data:')) {
            try {
                const blob = await (await fetch(image)).blob();
                image = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
            } catch { image = ''; }
        }
        out.push({ name: c.name, aliases: c.aliases || [], image });
    }
    const blob = new Blob([JSON.stringify({ format: 'speaker-faces', version: 1, cast: out })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${safeFile(character.name)} - faces.json`;
    a.click();
    URL.revokeObjectURL(a.href);
}

/* ─── Settings panel ───────────────────────────────────────────────────── */

let panel;

function pickFile(accept) {
    return new Promise(resolve => {
        const input = document.createElement('input');
        input.type = 'file'; input.accept = accept;
        input.addEventListener('change', () => resolve(input.files?.[0] || null));
        input.click();
    });
}

function refreshPanel() {
    if (!panel) return;
    const s = settings();
    panel.querySelector('#sf_enabled').checked = s.enabled;
    panel.querySelector('#sf_size').value = s.size;
    panel.querySelector('#sf_prompt_enabled').checked = s.formatPromptEnabled;
    panel.querySelector('#sf_prompt').value = s.formatPrompt;

    const id = currentCharacterIds()[0];
    const character = id !== undefined && !ctx().groupId ? ctx().characters[id] : null;
    const cast = character ? castOf(character) : [];
    panel.querySelector('#sf_who').textContent = character
        ? `${character.name}: ${cast.length} face${cast.length === 1 ? '' : 's'}`
        : 'Open a character chat to see or import its cast.';

    const list = panel.querySelector('#sf_list');
    list.replaceChildren();
    cast.forEach((c, i) => {
        const row = document.createElement('div');
        row.className = 'sf-row';
        const img = document.createElement('img');
        img.src = c.image || ''; img.className = 'sf-thumb';
        const name = document.createElement('span');
        name.textContent = c.name + (c.aliases?.length ? `  (${c.aliases.join(', ')})` : '');
        const pic = document.createElement('div');
        pic.className = 'menu_button fa-solid fa-image'; pic.title = 'Change picture';
        pic.addEventListener('click', async () => {
            const f = await pickFile('image/*'); if (!f) return;
            const dataUri = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
            const updated = castOf(ctx().characters[id]).slice();
            updated[i] = { ...updated[i], image: await uploadDataUri(dataUri, `SpeakerFaces - ${safeFile(character.name)}`, safeFile(c.name) + '_' + Date.now()) };
            await saveCast(id, updated); refreshPanel(); rerender();
        });
        const del = document.createElement('div');
        del.className = 'menu_button fa-solid fa-trash'; del.title = 'Remove';
        del.addEventListener('click', async () => {
            const updated = castOf(ctx().characters[id]).filter((_, j) => j !== i);
            await saveCast(id, updated); refreshPanel(); updatePrompt(); rerender();
        });
        row.append(img, name, pic, del);
        list.append(row);
    });
}

function buildPanel() {
    const html = `
    <div class="speaker-faces-settings">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>Speaker Faces</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <label class="checkbox_label"><input type="checkbox" id="sf_enabled"> Show faces</label>
          <label>Size
            <select id="sf_size" class="text_pole">
              <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
            </select>
          </label>
          <hr>
          <div id="sf_who" class="sf-who"></div>
          <div class="sf-buttons">
            <div id="sf_import" class="menu_button"><i class="fa-solid fa-file-import"></i> Import cast</div>
            <div id="sf_add" class="menu_button"><i class="fa-solid fa-plus"></i> Add face</div>
            <div id="sf_export" class="menu_button"><i class="fa-solid fa-file-export"></i> Export</div>
          </div>
          <small>The cast is saved inside the open character's card, so it only applies to that character.
          Import takes a Speaker Faces file or a SillyNPC character file.</small>
          <div id="sf_list" class="sf-list"></div>
          <hr>
          <label class="checkbox_label"><input type="checkbox" id="sf_prompt_enabled"> Remind the model to label speakers</label>
          <small>Only sent in chats whose card has a cast.</small>
          <textarea id="sf_prompt" class="text_pole" rows="3"></textarea>
        </div>
      </div>
    </div>`;
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    host.insertAdjacentHTML('beforeend', html);
    panel = host.querySelector('.speaker-faces-settings');

    const s = settings();
    const save = () => ctx().saveSettingsDebounced();
    panel.querySelector('#sf_enabled').addEventListener('change', e => { s.enabled = e.target.checked; save(); updatePrompt(); s.enabled ? rerender() : clearAll(); });
    panel.querySelector('#sf_size').addEventListener('change', e => { s.size = e.target.value; save(); rerender(); });
    panel.querySelector('#sf_prompt_enabled').addEventListener('change', e => { s.formatPromptEnabled = e.target.checked; save(); updatePrompt(); });
    panel.querySelector('#sf_prompt').addEventListener('input', e => { s.formatPrompt = e.target.value; save(); updatePrompt(); });
    panel.querySelector('#sf_import').addEventListener('click', async () => {
        const f = await pickFile('application/json,.json'); if (!f) return;
        try { await importCast(f); } catch (err) { toastr.error(String(err.message || err), 'Speaker Faces'); }
    });
    panel.querySelector('#sf_export').addEventListener('click', () => exportCast());
    panel.querySelector('#sf_add').addEventListener('click', async () => {
        const id = currentCharacterIds()[0];
        if (id === undefined || ctx().groupId) return toastr.warning('Open a character chat first.', 'Speaker Faces');
        const name = (await ctx().callGenericPopup('Name as it appears before the colon:', ctx().POPUP_TYPE.INPUT, ''))?.trim();
        if (!name) return;
        const f = await pickFile('image/*'); if (!f) return;
        const dataUri = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
        const character = ctx().characters[id];
        const image = await uploadDataUri(dataUri, `SpeakerFaces - ${safeFile(character.name)}`, safeFile(name) + '_' + Date.now());
        const cast = castOf(character).filter(c => c.name.toLowerCase() !== name.toLowerCase());
        cast.push({ name, aliases: [], image });
        await saveCast(id, cast); refreshPanel(); updatePrompt(); rerender();
    });
    refreshPanel();
}

/* ─── Wiring ───────────────────────────────────────────────────────────── */

(function init() {
    const { eventSource, eventTypes: E } = ctx();
    buildPanel();
    const onMessage = (id) => render(id);
    eventSource.on(E.CHARACTER_MESSAGE_RENDERED, onMessage);
    eventSource.on(E.MESSAGE_UPDATED, onMessage);
    eventSource.on(E.MESSAGE_SWIPED, onMessage);
    if (E.MESSAGE_EDITED) eventSource.on(E.MESSAGE_EDITED, onMessage);
    if (E.MORE_MESSAGES_LOADED) eventSource.on(E.MORE_MESSAGES_LOADED, () => render());
    eventSource.on(E.CHAT_CHANGED, () => { refreshPanel(); updatePrompt(); setTimeout(rerender, 50); });
    if (E.CHARACTER_EDITED) eventSource.on(E.CHARACTER_EDITED, () => { refreshPanel(); updatePrompt(); });
    if (E.GENERATION_STARTED) eventSource.on(E.GENERATION_STARTED, updatePrompt);
    updatePrompt();
    render();
})();
