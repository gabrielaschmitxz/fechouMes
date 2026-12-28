/* Fechou Mês: comportamento das telas.
   Navega sem recarregar a página: mostra na hora a cópia já carregada e confere com o servidor em seguida. */
(function () {
    "use strict";
    const root = document.documentElement;
    const $ = window.jQuery;

    /* ---------- Dinheiro ---------- */
    function formatDigits(digits) {
        return (Number(digits || "0") / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function parseMoneyToDot(value) {
        const cleaned = String(value || "").replace(/[^\d,.-]/g, "");
        return cleaned.includes(",") ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
    }

    function initMoneyInput(input) {
        const format = function () {
            const digits = input.value.replace(/\D/g, "");
            input.value = digits ? formatDigits(digits) : "";
        };
        input.addEventListener("input", format);
        input.addEventListener("blur", format);
        if (/^\d+(\.\d+)?$/.test(input.value)) input.value = formatDigits(Math.round(Number(input.value) * 100));
    }

    /* ---------- Preferências ---------- */
    function initPreferences() {
        const themeBtn = document.getElementById("themeBtn");
        const hideBtn = document.getElementById("hideBtn");
        const sync = function () {
            themeBtn.setAttribute("aria-pressed", String(root.dataset.theme === "dark"));
            hideBtn.setAttribute("aria-pressed", String(root.classList.contains("hide-values")));
        };
        themeBtn.addEventListener("click", function () {
            window.fmSetTheme(root.dataset.theme === "dark" ? "light" : "dark");
            sync();
            document.dispatchEvent(new Event("fm:prefs"));
        });
        hideBtn.addEventListener("click", function () {
            const hidden = root.classList.toggle("hide-values");
            try { localStorage.setItem("fm_hide", hidden ? "1" : "0"); } catch (err) { /* sem armazenamento */ }
            sync();
            document.dispatchEvent(new Event("fm:prefs"));
        });
        sync();
    }

    /* ---------- Busca nas listas ---------- */
    function initFilter(box) {
        const input = box.querySelector("[data-filter-text]");
        const chip = box.querySelector("[data-filter-pending]");
        const empty = box.querySelector("[data-filter-empty]");
        const normalize = function (text) {
            return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        };
        const apply = function () {
            const term = normalize(input ? input.value.trim() : "");
            const pending = chip && chip.getAttribute("aria-pressed") === "true";
            let visible = 0;
            box.querySelectorAll("[data-search]").forEach(function (item) {
                const show = normalize(item.dataset.search).includes(term) && (!pending || item.dataset.pending === "1");
                item.hidden = !show;
                if (show) visible += 1;
            });
            if (empty) empty.hidden = visible > 0;
        };
        if (input) input.addEventListener("input", apply);
        if (chip) chip.addEventListener("click", function () {
            chip.setAttribute("aria-pressed", String(chip.getAttribute("aria-pressed") !== "true"));
            apply();
        });
    }

    function centerActive() {
        document.querySelectorAll(".main-nav, .nav-tabs").forEach(function (nav) {
            const active = nav.querySelector(".active");
            if (active) nav.scrollLeft = active.offsetLeft - nav.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
        });
    }

    function initPage() {
        document.querySelectorAll("input.money-input").forEach(initMoneyInput);
        document.querySelectorAll("[data-filter]").forEach(initFilter);
        centerActive();
    }

    /* ---------- Avisos ---------- */
    let toastTimer = 0;
    function toast(html, kind) {
        let box = document.getElementById("toast");
        if (!box) {
            box = document.createElement("div");
            box.id = "toast";
            box.setAttribute("role", "status");
            document.body.appendChild(box);
        }
        if (kind) {
            const item = document.createElement("div");
            item.className = "flash flash-" + kind;
            item.textContent = html;
            box.replaceChildren(item);
        } else {
            box.replaceChildren(...html);
        }
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { box.replaceChildren(); }, 4500);
    }

    /* ---------- Páginas ---------- */
    const PARTS = [".main-content", "#page-modals", "#page-scripts"];
    const FRESH_MS = 60000;
    const cache = new Map();     // url -> { page, at }
    const inflight = new Map();  // url -> Promise
    let epoch = 0;               // muda a cada gravação: respostas antigas não voltam para o cache
    let visit = 0;               // muda a cada navegação: só a última pode desenhar
    let current = null;          // conteúdo original da tela atual
    let currentUrl = keyOf(location.href);

    function keyOf(url) {
        const u = new URL(url, location.href);
        return u.pathname + u.search;
    }

    function parsePage(doc) {
        // Avisos aparecem uma única vez: ficam fora do conteúdo guardado.
        const box = doc === document ? null : doc.querySelector(".flash-messages");
        const flashes = box ? Array.from(box.children) : [];
        if (box) box.remove();
        return {
            flashes: flashes,
            title: doc.title,
            nav: doc.querySelector(".main-nav").innerHTML,
            parts: PARTS.map(function (sel) { return doc.querySelector(sel).innerHTML; })
        };
    }

    async function readPage(response) {
        if (new URL(response.url).pathname === "/login") {
            location.href = "/login";
            return new Promise(function () {});
        }
        if (!response.ok || response.status === 204) throw new Error("HTTP " + response.status);
        return parsePage(new DOMParser().parseFromString(await response.text(), "text/html"));
    }

    function load(url, prefetch) {
        const key = keyOf(url);
        if (inflight.has(key)) return inflight.get(key);
        const startedAt = epoch;
        const request = fetch(key, { headers: prefetch ? { "X-Prefetch": "1" } : {} })
            .then(readPage)
            .then(function (page) {
                if (startedAt === epoch) cache.set(key, { page: page, at: Date.now() });
                return page;
            })
            .finally(function () { if (inflight.get(key) === request) inflight.delete(key); });
        inflight.set(key, request);
        return request;
    }

    const scripts = new Map();   // arquivos externos: carregados uma vez só
    function loadScript(src) {
        if (!scripts.has(src)) {
            scripts.set(src, new Promise(function (resolve, reject) {
                const script = document.createElement("script");
                script.src = src;
                script.onload = resolve;
                script.onerror = function (err) { scripts.delete(src); reject(err); };
                document.head.appendChild(script);
            }));
        }
        return scripts.get(src);
    }

    async function runScripts(holder) {
        for (const old of Array.from(holder.querySelectorAll("script"))) {
            if (old.src) await loadScript(old.src);
            else if (holder.contains(old)) {
                const script = document.createElement("script");
                script.textContent = old.textContent;
                old.replaceWith(script);
            }
        }
    }

    function closeModals() {
        document.querySelectorAll(".modal.show").forEach(function (el) { $(el).modal("hide"); });
        document.querySelectorAll(".modal-backdrop").forEach(function (el) { el.remove(); });
        document.body.classList.remove("modal-open");
        document.body.style.paddingRight = "";
    }

    function samePage(a, b) {
        return a && b && a.parts.every(function (part, i) { return part === b.parts[i]; });
    }

    function readFilters() {
        const input = document.querySelector("[data-filter-text]");
        const chip = document.querySelector("[data-filter-pending]");
        return { text: input ? input.value : "", pending: !!chip && chip.getAttribute("aria-pressed") === "true" };
    }

    function restoreFilters(saved) {
        const input = document.querySelector("[data-filter-text]");
        const chip = document.querySelector("[data-filter-pending]");
        if (input && saved.text) {
            input.value = saved.text;
            input.dispatchEvent(new Event("input"));
        }
        if (chip && saved.pending) chip.click();
    }

    /* keep: mantém rolagem e filtros. refresh: mesmo endereço com dados novos, mantém também a aba interna */
    function render(page, keep, refresh) {
        const y = window.scrollY;
        const tabs = refresh ? Array.from(document.querySelectorAll('.nav-tabs .nav-link.active[href^="#"]')).map(function (a) { return a.getAttribute("href"); }) : [];
        const filters = keep ? readFilters() : null;
        closeModals();
        document.title = page.title;
        document.querySelector(".main-nav").innerHTML = page.nav;
        PARTS.forEach(function (sel, i) { document.querySelector(sel).innerHTML = page.parts[i]; });
        current = page;
        tabs.forEach(function (href) {
            const link = document.querySelector('.nav-tabs .nav-link[href="' + href + '"]');
            if (link && !link.classList.contains("active")) $(link).tab("show");
        });
        initPage();
        if (filters) restoreFilters(filters);
        if (page.flashes.length) toast(page.flashes.splice(0));
        window.scrollTo(0, keep ? y : 0);
        runScripts(document.querySelector("#page-scripts")).catch(function () { /* gráfico indisponível */ });
        schedulePrefetch();
    }

    // Não troca o conteúdo embaixo de quem está digitando ou com algo aberto.
    function userIsBusy() {
        const el = document.activeElement;
        return pendingPosts > 0
            || !!document.querySelector(".modal.show, .main-content .collapse.show, .month-pick[open], [data-filter-pending][aria-pressed='true']")
            || (el && el.matches("input, select, textarea") && !!el.closest(".main-content"))
            || Array.from(document.querySelectorAll("[data-filter-text]")).some(function (i) { return i.value; });
    }

    function markActive(url) {
        const path = new URL(url, location.href).pathname;
        document.querySelectorAll(".main-nav a").forEach(function (a) { a.classList.toggle("active", a.pathname === path); });
    }

    async function navigate(url, options) {
        const opts = options || {};
        const target = new URL(url, location.href);
        const key = keyOf(target);
        const mine = ++visit;
        const samePath = target.pathname === new URL(currentUrl, location.href).pathname;
        history.replaceState({ y: window.scrollY }, "");
        if (!opts.pop) history.pushState({ y: 0 }, "", key);
        currentUrl = key;

        const show = function (page, keep) {
            render(page, keep);
            if (opts.pop && !keep) window.scrollTo(0, opts.y || 0);
            if (target.hash) openModal(target.hash.slice(1));
        };
        const saved = pendingPosts ? null : cache.get(key);
        if (saved) show(saved.page, samePath && !opts.pop);
        else {
            markActive(key);
            root.classList.add("loading");
        }
        try {
            await postChain;                 // o que foi gravado precisa aparecer na próxima tela
            // Se a carga antecipada em andamento falhar, tenta de novo do jeito normal.
            const page = await load(key).catch(function () { return load(key); });
            if (mine !== visit) return;
            if (!saved) show(page, samePath && !opts.pop);
            else if (!samePage(page, current) && !userIsBusy()) render(page, true, true);
        } catch (err) {
            if (mine === visit && !saved) location.href = target.href;
        } finally {
            if (mine === visit) root.classList.remove("loading");
        }
    }

    /* ---------- Carregamento antecipado: um por vez, só com a tela parada ---------- */
    let prefetchTimer = 0;
    function isInternal(a) {
        return a.origin === location.origin && !a.target && !a.hasAttribute("download")
            && a.pathname !== "/logout" && a.pathname !== "/login" && !a.pathname.startsWith("/static/")
            && !(a.getAttribute("href") || "").startsWith("#");
    }

    function isFresh(key) {
        const saved = cache.get(key);
        return saved && Date.now() - saved.at < FRESH_MS;
    }

    function schedulePrefetch() {
        clearTimeout(prefetchTimer);
        if (navigator.connection && navigator.connection.saveData) return;
        prefetchTimer = setTimeout(async function () {
            const mine = visit;
            const startedAt = epoch;
            const links = [".main-nav a", ".month-arrow", ".nav-tabs a"].flatMap(function (sel) {
                return Array.from(document.querySelectorAll(sel)).filter(isInternal);
            });
            const keys = Array.from(new Set(links.map(function (a) { return keyOf(a.href); }))).slice(0, 18);
            for (const key of keys) {
                if (mine !== visit || startedAt !== epoch || pendingPosts || document.hidden) return;
                if (key === currentUrl || isFresh(key)) continue;
                try { await load(key, true); } catch (err) { /* carrega no clique */ }
            }
        }, 300);
    }

    let hoverTimer = 0;
    function prefetchFromEvent(event) {
        clearTimeout(hoverTimer);
        const a = event.target.closest && event.target.closest("a[href]");
        if (!a || !isInternal(a) || pendingPosts) return;
        const key = keyOf(a.href);
        if (key === currentUrl || isFresh(key)) return;
        hoverTimer = setTimeout(function () {
            load(key, true).catch(function () { /* carrega no clique */ });
        }, event.type === "touchstart" ? 0 : 60);
    }

    /* ---------- Gravações ---------- */
    let postChain = Promise.resolve();
    let pendingPosts = 0;

    // Mostra o resultado na hora; a resposta do servidor confirma e atualiza os totais.
    function applyOptimistic(form) {
        const item = form.closest(".item");
        if (!item) return;
        if (form.dataset.optimistic === "status") item.classList.toggle("done");
        item.querySelectorAll("[data-alt-class]").forEach(function (el) { el.className = el.dataset.altClass; });
        item.querySelectorAll("[data-alt-text]").forEach(function (el) { el.textContent = el.dataset.altText; });
        item.querySelectorAll("form[data-optimistic] button").forEach(function (b) { b.disabled = true; });
    }

    function submitPost(form, submitter) {
        const data = new FormData(form, submitter || undefined);
        form.querySelectorAll("input.money-input").forEach(function (input) {
            if (input.name && !input.disabled) data.set(input.name, parseMoneyToDot(input.value));
        });
        const optimistic = "optimistic" in form.dataset;
        const button = submitter || form.querySelector('button[type="submit"]');
        if (optimistic) applyOptimistic(form);
        if (button) button.disabled = true;
        if (!optimistic) root.classList.add("loading");

        const mine = visit;
        const action = form.getAttribute("action") || currentUrl;
        epoch += 1;
        cache.clear();
        inflight.clear();
        pendingPosts += 1;

        postChain = postChain.then(async function () {
            let page = null;
            let finalUrl = "";
            try {
                const response = await fetch(action, { method: "POST", body: new URLSearchParams(data), keepalive: true });
                finalUrl = response.url;
                page = await readPage(response);
            } catch (err) { /* tratado abaixo */ }
            pendingPosts -= 1;
            root.classList.remove("loading");
            epoch += 1;
            cache.clear();

            if (!page) {
                toast("Não foi possível confirmar. Verifique se foi salvo antes de tentar de novo.", "warning");
                if (button) button.disabled = false;
                if (optimistic && mine === visit) {
                    // desfaz a prévia mostrando o que está de fato no servidor
                    load(currentUrl).then(function (p) { if (mine === visit) render(p, true, true); }).catch(function () { location.reload(); });
                }
                return;
            }
            // Com outra gravação na fila ou já em outra tela, espera a última resposta.
            if (pendingPosts || mine !== visit) return;
            currentUrl = keyOf(finalUrl);
            history.replaceState({ y: window.scrollY }, "", currentUrl);
            cache.set(currentUrl, { page: page, at: Date.now() });
            render(page, true);
        });
    }

    /* ---------- Janelas ---------- */
    function openModal(id) {
        const el = id && document.getElementById(id);
        if (el && el.classList.contains("modal")) $(el).modal("show");
    }

    /* ---------- Eventos ---------- */
    function bindEvents() {
        document.addEventListener("click", function (event) {
            document.querySelectorAll(".month-pick[open]").forEach(function (pick) {
                if (!pick.contains(event.target)) pick.open = false;
            });
            const a = event.target.closest("a[href]");
            if (!a || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            if (a.dataset.openModal && document.getElementById(a.dataset.openModal)) {
                event.preventDefault();
                closeModals();
                openModal(a.dataset.openModal);
            } else if (isInternal(a)) {
                event.preventDefault();
                closeModals();
                navigate(a.href);
            }
        });

        document.addEventListener("change", function (event) {
            if (event.target.matches("select[data-nav]")) navigate(event.target.value);
        });

        document.addEventListener("submit", function (event) {
            const form = event.target;
            if (event.defaultPrevented) return;
            event.preventDefault();
            if (form.method !== "post") {
                navigate(form.action.split("?")[0] + "?" + new URLSearchParams(new FormData(form)));
                return;
            }
            const action = form.querySelector('input[name="action"]');
            if (action && action.value.startsWith("excluir_")
                && !window.confirm(form.dataset.confirm || "Tem certeza que deseja excluir este item?")) return;
            submitPost(form, event.submitter);
        });

        document.addEventListener("pointerover", prefetchFromEvent, { passive: true });
        document.addEventListener("touchstart", prefetchFromEvent, { passive: true });

        window.addEventListener("popstate", function (event) {
            navigate(location.href, { pop: true, y: event.state && event.state.y });
        });
        document.addEventListener("visibilitychange", function () { if (!document.hidden) schedulePrefetch(); });
    }

    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    document.querySelectorAll("#page-scripts script[src]").forEach(function (s) { scripts.set(s.src, Promise.resolve()); });
    current = parsePage(document);
    initPreferences();
    initPage();
    bindEvents();
    const wanted = location.hash.slice(1);
    if (wanted) {
        history.replaceState(null, "", currentUrl);
        openModal(wanted);
    }
    schedulePrefetch();
})();
