import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

const edge = process.env.STACKYARD_BROWSER ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const root = resolve("apps/desktop/dist");
const output = resolve(process.env.STACKYARD_SCREENSHOT_DIR ?? ".artifacts/desktop-usability");
await mkdir(output, { recursive: true });
const base = await realpath(tmpdir());
const profile = await mkdtemp(join(base, "stackyard-create-ui-"));
const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const file = resolve(root, "." + (url.pathname === "/" ? "/index.html" : url.pathname));
    if (file !== join(root, "index.html") && dirname(file) !== join(root, "assets")) {
        res.writeHead(404).end();
        return;
    }
    try {
        const content = await readFile(file);
        const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2" };
        res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" }).end(
            extname(file) === ".html" ? content.toString().replace("<head>", "<head><script>(" + mock + ")()</script>") : content,
        );
    } catch {
        res.writeHead(404).end();
    }
});

function mock() {
    const status = { pid: 7354, dataDir: "C:\\Fixture\\Stackyard", apiVersion: 1, schemaVersion: 12, lastEvent: null };
    const scope = { id: "app", directory: ".", runtime: "python", manager: "pip", managerDetail: "pip from requirements.txt", selections: [] };
    const php = { ...scope, id: "php-api", runtime: "php", manager: "composer" };
    const nodePath = "C:\\Users\\developer\\AppData\\Local\\Stackyard\\profiles\\product-development\\packages\\node\\24.22.2";
    const packages = [
        { id: "managed-node", name: "node", kind: "runtime", source: "managed", target: "windows-x64", version: "24.22.2",
            path: nodePath, launch: nodePath + "\\node-v24.22.2-win-x64\\bin\\node.exe", removable: true },
        { id: "existing-python", name: "python", kind: "runtime", source: "existing", target: "windows-x64", version: "3.12.16", path: "C:\\Tools\\Python", launch: "C:\\Tools\\Python\\python.exe" },
        { id: "managed-php", name: "php", kind: "runtime", source: "managed", target: "windows-x64", version: "8.4.20",
            path: "C:\\Fixture\\PHP", launch: "C:\\Fixture\\PHP\\php.exe", removable: true },
    ];
    const catalog = [{ id: "catalog-pnpm", name: "pnpm", kind: "tool", target: "windows-x64", version: "10.34.0" }];
    const uses = [{ projectId: "default", scopeId: null, role: "php", packageId: "managed-php" }];
    const projects = JSON.parse(sessionStorage.getItem("projects") || "{}");
    const tasks = [];
    const siteState = {};
    let plan;
    let pendingGeneration = null;
    const calls = [];
    const settings = { display_name: "", editor_command: "code", background_mode: "off" };
    const databaseInstances = [];
    const databaseBindings = [];
    let completeDatabaseCreate;
    let failDatabaseStart = false;
    function databaseView(message = "") {
        return structuredClone({ instances: databaseInstances, bindings: databaseBindings, sqlite: [], message });
    }
    const webReviews = new Map();
    const front = { state: "stopped", sites: [], httpPort: 8090, httpsPort: 8443 };
    let cancelledHostsPick = false;
    let failSetting = false;
    window.__fixture = {
        calls, projects, tasks, siteState,
        releaseGeneration: () => { const finish = pendingGeneration; pendingGeneration = null; finish?.(); },
        failNextSetting: () => { failSetting = true; },
        finishDatabaseCreate: () => completeDatabaseCreate?.(),
        failNextDatabaseStart: () => { failDatabaseStart = true; },
        addStoppedInstances: () => {
            databaseInstances.push(
                { id: "mysql-3309", engine: "mysql", packageId: "existing-mysql", port: 3309,
                    dataDir: "C:\\Fixture\\Stackyard\\databases\\mysql-3309", state: "stopped", pid: null },
                { id: "postgres-5432", engine: "postgres", packageId: "unavailable-postgres", port: 5432,
                    dataDir: "C:\\Fixture\\Stackyard\\databases\\postgres-5432", state: "stopped", pid: null },
            );
        },
        addReferencedPostgres: () => {
            const path = "C:\\Users\\developer\\AppData\\Local\\Stackyard\\profiles\\project-development\\packages\\postgres\\18.6";
            packages.push({ id: "managed-postgres", name: "postgres", kind: "server", source: "managed", target: "windows-x64",
                version: "18.6", path, launch: path + "\\pgsql\\bin\\postgres.exe", removable: true });
            uses.push(
                { projectId: "default", scopeId: null, role: "postgres", packageId: "managed-postgres" },
                { projectId: "postgres-15432", scopeId: null, role: "database instance", packageId: "managed-postgres" },
            );
        },
    };
    function task(label, message, ownership) {
        const value = { id: "task-" + (tasks.length + 1), label, message, state: "running", ...ownership };
        tasks.unshift(value);
        return value;
    }
    function service(id, overrides = {}) {
        return { id, runtime:"python", state:"stopped", pid:null, port:null, detail:"", scopeId:"app",
            readinessState:"stopped", readiness:null, httpStatus:null, endpoint:null, ...overrides };
    }
    window.__TAURI_INTERNALS__ = { invoke: async (name, args = {}) => {
        calls.push([name, args]);
        switch (name) {
            case "engine_status": case "probe_engine": return status;
            case "list_activity": return { operations: [], tasks: tasks.map((item) => ({ ...item })) };
            case "list_projects": return structuredClone(Object.values(projects));
            case "project_status": {
                if (!projects[args.projectId]) throw "project " + args.projectId + " was not found";
                return structuredClone(projects[args.projectId]);
            }
            case "forget_project":
                delete projects[args.projectId];
                sessionStorage.setItem("projects", JSON.stringify(projects));
                return null;
            case "list_packages": return structuredClone(packages);
            case "remove_package": {
                const index = packages.findIndex((item) => item.id === args.packageId);
                if (index < 0 || !packages[index].removable || uses.some((use) => use.packageId === args.packageId)) {
                    throw "Package cannot be removed";
                }
                packages.splice(index, 1);
                return null;
            }
            case "select_scope_package": {
                const project = projects[args.projectId];
                project.scopes = project.scopes.map((item) => item.id === args.scopeId
                    ? { ...item, selections: [{ role: "python", packageId: args.packageId, version: "3.12.16", source: "existing", origin: "scope" }] }
                    : item);
                sessionStorage.setItem("projects", JSON.stringify(projects));
                return structuredClone(project);
            }
            case "select_package": {
                const item = packages.find((entry) => entry.id === args.packageId);
                if (!item || args.projectId !== "default") throw "Invalid global selection";
                uses.push({ projectId: args.projectId, scopeId: null, role: item.name, packageId: item.id });
                return null;
            }
            case "list_catalog": return catalog;
            case "list_package_uses": return uses;
            case "list_updates": case "list_database_mappings": return [];
            case "caches_status": return { managedAvailable:false, instances:[] };
            case "front_status": return { ...front };
            case "pick_hosts_file":
                if (!cancelledHostsPick) { cancelledHostsPick = true; return null; }
                return "C:\\Fixture\\hosts-copy";
            case "pick_certificate_directory": return "C:\\Fixture\\certificate-test";
            case "preview_web_change": {
                const { change } = args;
                const revision = "review-" + (webReviews.size + 1);
                webReviews.set(revision, structuredClone(change));
                if (change.kind === "ports") return { revision, detail: { ...change, currentHttpPort: front.httpPort,
                    currentHttpsPort: front.httpsPort, siteCount: 0, reload: false } };
                if (change.kind === "hosts") return { revision, detail: { kind: change.kind, path: change.path ?? "C:\\Fixture\\system-hosts",
                    system: !change.path, added: change.remove ? [] : ["127.0.0.1 demo.test"], removed: change.remove ? ["127.0.0.1 demo.test"] : [],
                    conflicts: [] } };
                return { revision, detail: { ...change, caPath: "C:\\Fixture\\ca.pem", sha256: "ab".repeat(32),
                    thumbprint: "CD".repeat(20), changedFiles: change.directory ? ["stackyard-ca.pem"] : [] } };
            }
            case "apply_web_change": {
                const { change, revision } = args;
                if (JSON.stringify(webReviews.get(revision)) !== JSON.stringify(change)) throw "Apply must use the reviewed action";
                if (change.kind === "hosts" && !change.path || change.kind === "certificate" && !change.directory) {
                    throw "System changes use manual instructions";
                }
                if (change.kind === "ports") Object.assign(front, { httpPort: change.httpPort, httpsPort: change.httpsPort });
                return { ...front };
            }
            case "inspect_project_site": return siteState[args.projectId] ?? { revision:"1", defaultHost:"demo.localhost", site:null, services:[] };
            case "databases_status": return databaseView();
            case "validate_component": return "8.4.10";
            case "use_existing":
                packages.push({ id: "existing-mysql", name: args.role, kind: "server", source: "existing", target: "windows-x64",
                    version: "8.4.10", path: "C:\\Fixture\\MySQL", launch: args.path, removable: false });
                return "8.4.10";
            case "database_plan_create": {
                if (args.port === 3306) throw "Port 3306 is already in use.";
                const port = args.port || 3307;
                return { packageId: args.packageId, engine: "mysql", version: "8.4.10", target: "windows-x64", port,
                    dataDir: "C:\\Fixture\\Stackyard\\databases\\mysql-" + port, requiresDownload: false };
            }
            case "database_create": {
                const approved = args.plan;
                await new Promise((resolve) => { completeDatabaseCreate = resolve; });
                const id = approved.engine + "-" + approved.port;
                databaseInstances.push({ id, engine: approved.engine, packageId: approved.packageId, port: approved.port,
                    dataDir: approved.dataDir, state: "running", pid: 4356 });
                databaseBindings.push({ projectId: "fixture-a", connectionId: "demo", instanceId: id, engine: "mysql", host: "127.0.0.1",
                    port: approved.port, databaseName: "demo", userName: "demo", external: false });
                return databaseView("Created " + id);
            }
            case "database_start": case "database_stop": {
                const instance = databaseInstances.find((item) => item.id === args.instanceId);
                if (name === "database_start" && failDatabaseStart) {
                    failDatabaseStart = false;
                    instance.state = "failed";
                    throw "The fixture server could not start.";
                }
                instance.state = name === "database_start" ? "running" : "stopped";
                instance.pid = name === "database_start" ? 4356 : null;
                return databaseView((name === "database_start" ? "Started " : "Stopped ") + instance.id);
            }
            case "engine_setting": return settings[args.key] ?? null;
            case "put_setting":
                if (args.key === "editor_command" && failSetting) { failSetting = false; throw "Could not save editor"; }
                settings[args.key] = args.value;
                return null;
            case "list_recipes": return [{ id: "flask-app", version: 1, title: "Flask", runtime: "python", managers: ["pip"] }];
            case "plan_create": {
                const target = args.request.parent + "\\" + args.request.name;
                const id = Object.keys(projects).length ? "fixture-b" : "fixture-a";
                plan = { request: args.request, project_id: id, target, fingerprint: id,
                    files: ["stackyard.toml", "requirements.txt", "app.py"], downloads: [],
                    install_command: ["python", "-m", "pip", "install", "-r", "requirements.txt"],
                    launch_command: ["python", "-m", "flask", "run"], virtual_environment: ".venv", notes: [] };
                return plan;
            }
            case "apply_create": {
                const reviewed = args.plan ?? plan;
                const item = task("create project " + reviewed.request.name, "Generating source", { projectId: reviewed.project_id, taskKind: "create" });
                pendingGeneration = () => {
                    projects[reviewed.project_id] = { id: reviewed.project_id, name: reviewed.request.name, root: reviewed.target, manager: "pip",
                        scopes: [scope, php], managerDetail: "pip", selections: [],
                        services: [service("worker"), service("web", { state:"failed" })] };
                    sessionStorage.setItem("projects", JSON.stringify(projects));
                    Object.assign(item, { state: "succeeded", message: "Created" });
                };
                return { ...item };
            }
            case "dependency_overview":
                return { manager: args.scopeId === "php-api" ? "composer" : "pip", directory: projects[args.projectId]?.root,
                    inputs: ["requirements.txt"], recovery_lockfile: null,
                    packages: [{ name: "flask", requirement: "==3.1.3", group: "requirements.txt" }, { name: "pytest", requirement: "==8.3", group: "requirements.txt" }],
                    note: "Direct declarations only" };
            case "start_dependency_scoped": {
                const item = task("deps " + args.action + " " + args.projectId + "/" + args.scopeId, "Running manager",
                    { projectId: args.projectId, scopeId: args.scopeId, taskKind: "dependency" });
                const result = args.action === "update"
                    ? { state: "succeeded", message: "Fixture package updated" }
                    : { state: "failed", message: "Fixture installer failed" };
                setTimeout(() => Object.assign(item, result), 750);
                return { ...item };
            }
            case "task_status": {
                const item = tasks.find((task) => task.id === args.operationId);
                if (!item) throw "task " + args.operationId + " was not found";
                return { ...item };
            }
            case "follow_logs": return { offset: 0, nextOffset: 12, generation: "fixture", reset: false, text: "Web service output" };
            default: return [];
        }
    } };
}

await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = "http://127.0.0.1:" + server.address().port;
const edgeProcess = spawn(edge, ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-background-networking",
    "--remote-debugging-port=0", "--user-data-dir=" + profile, url], { windowsHide: true, stdio: "ignore" });
const delay = (ms) => new Promise((ok) => setTimeout(ok, ms));
let socket, cdp;
try {
    let debugPort;
    for (let i = 0; i < 80 && !debugPort; i++) {
        try { debugPort = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]); } catch {}
        if (!debugPort) await delay(100);
    }
    assert.ok(debugPort, "browser debugging did not open");
    const pages = await (await fetch("http://127.0.0.1:" + debugPort + "/json/list")).json();
    const page = pages.find((item) => item.type === "page" && item.url.startsWith(url));
    assert.ok(page, "Stackyard fixture tab was not found");
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", reject, { once: true });
    });
    let next = 0;
    const pending = new Map(), exceptions = [];
    socket.addEventListener("message", ({ data }) => {
        const response = JSON.parse(data);
        if (response.method === "Runtime.exceptionThrown") exceptions.push(response.params.exceptionDetails.text);
        const callback = pending.get(response.id);
        if (!callback) return;
        pending.delete(response.id);
        callback(response);
    });
    cdp = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++next;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error("CDP timeout: " + method)); }, 5000);
        pending.set(id, (response) => {
            clearTimeout(timer);
            if (response.error) reject(new Error(response.error.message));
            else resolve(response.result);
        });
        socket.send(JSON.stringify({ id, method, params }));
    });
    async function evaluate(expression) {
        const reply = await cdp("Runtime.evaluate", { expression, returnByValue: true });
        if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
        return reply.result.value;
    }
    async function until(label, probe) {
        for (let i = 0; i < 80; i++) {
            const result = await probe();
            if (result) return result;
            await delay(100);
        }
        throw new Error(label + ": " + (await evaluate("document.body.innerText")).slice(0, 900));
    }
    const visible = (text) => evaluate("(document.body?.innerText ?? '').includes(" + JSON.stringify(text) + ")");
    async function activate(text) {
        const probe = "() => {const node=[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&!x.disabled&&x.textContent.trim()==="
          + JSON.stringify(text) + "); if(!node) return false; node.focus(); node.click(); return true}";
        await until(text, () => evaluate("(" + probe + ")()"));
    }
    const set = (id, value, type = "input") => evaluate("(() => { const field=document.getElementById(" + JSON.stringify(id)
        + "); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field," + JSON.stringify(value)
        + "); field.dispatchEvent(new Event(" + JSON.stringify(type) + ",{bubbles:true}));})()");
    const size = (width, height) => cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    const capture = async (label) => {
        const { data } = await cdp("Page.captureScreenshot", { format: "png" });
        await writeFile(join(output, label + ".png"), Buffer.from(data, "base64"));
    };

    async function goTab(label) {
        await until(label, () => evaluate(`(() => {
            const button = [...document.querySelectorAll('[role=tab]')].find(x => x.offsetWidth && x.textContent.trim() === ${JSON.stringify(label)});
            if (!button) return false;
            button.click();
            return true;
        })()`));
    }
    const value = (id) => evaluate(`document.getElementById(${JSON.stringify(id)})?.value ?? null`);
    const focus = () => evaluate("document.activeElement?.id");
    const count = (name) => evaluate(`window.__fixture.calls.filter(([name]) => name === ${JSON.stringify(name)}).length`);
    const clickMatch = (text) => evaluate(`[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&x.textContent.trim().startsWith(${JSON.stringify(text)}))?.click()`);

    const statusAlignment = () => evaluate(`(() => {
        const row = document.querySelector(".packages-task > .row");
        const label = row.querySelector("[role=status]");
        const action = [...row.querySelectorAll("button")].find(button => button.textContent === "View activity");
        const textBottom = (element) => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return range.getBoundingClientRect().bottom;
        };
        return Math.abs(textBottom(label) - textBottom(action));
    })()`);

    async function checkSummaryHover(selector) {
        const expression = `document.querySelector(${JSON.stringify(selector)})`;
        const point = await evaluate(`(() => {
            const summary = ${expression};
            summary.scrollIntoView({ block: "nearest" });
            const rect = summary.getBoundingClientRect();
            return { x: rect.left + 20, y: rect.top + rect.height / 2 };
        })()`);
        assert.equal(await evaluate(`getComputedStyle(${expression}).cursor`), "pointer");
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        await until(selector + " hover feedback", () => evaluate(`getComputedStyle(${expression}).textDecorationLine === "underline"`));
    }

    await cdp("Runtime.enable");
    await size(1024, 700);
    await until("empty directory", () => visible("No projects yet"));
    await activate("Import project");
    await set("import-root", "C:\\Fixture\\Import draft");
    await activate("Back to Projects");
    await activate("New project");
    await set("create-name", "Project A");
    await set("create-parent", "C:\\Fixture");
    await activate("Review project");
    await until("review contents", () => visible("requirements.txt"));
    await capture("creation-review-1024");
    await evaluate("[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&x.textContent.trim()==='Back').focus()");
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    }
    await until("focus on project setup", async () => await focus() === "project-setup");
    assert.equal(await value("create-name"), "Project A");
    await activate("Review project");
    await activate("Create project");
    await until("creation progress", () => visible("Cancel creation"));
    assert.equal(await count("apply_create"), 1);
    await activate("Back to Projects");
    await until("resume from directory", () => visible("Resume setup for Project A"));
    await activate("New project");
    assert.equal(await value("create-name"), "");
    assert.equal(await value("create-parent"), "C:\\Fixture");
    await evaluate("window.__fixture.releaseGeneration()");
    await until("background result", () => visible("Project created · Project A"));
    assert.ok(await visible("Project setup"));
    await activate("Open project");
    await until("project overview", () => visible("Manage packages"));
    const bounds = () => evaluate(`(() => {
        const button = [...document.querySelectorAll("button")].find(el => el.offsetWidth && el.textContent.trim() === "Start");
        const {x, y, width, height} = button.getBoundingClientRect();
        return [x, y, width, height];
    })()`);
    const closedBounds = await bounds();
    await evaluate("document.querySelector('.project-action-menu summary').click()");
    await until("project menu", () => visible("Remove from Stackyard…"));
    assert.deepEqual(await bounds(), closedBounds, "More should not move Start");
    assert.equal(await evaluate("document.querySelector('.project-action-popup .btn')"), null);
    await capture("project-actions-1024");
    await evaluate("document.querySelector('.project-action-menu summary').focus()");
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    }
    await until("project menu dismissed", () => evaluate("!document.querySelector('.project-action-menu').open"));
    await evaluate("document.querySelector('.project-action-menu summary').click()");
    await activate("Remove from Stackyard…");
    await until("separate removal dialog", () => evaluate("document.querySelector('.project-removal-dialog').open && !document.querySelector('.project-action-menu').open"));
    assert.equal(await evaluate("document.activeElement.textContent.trim()"), "Cancel");
    await capture("project-removal-dialog-1024");
    await activate("Cancel");
    await until("removal returns focus", () => evaluate("document.activeElement === document.querySelector('.project-action-menu summary')"));
    assert.equal(await count("forget_project"), 0);
    assert.equal(await count("dependency_overview"), 0, "project overview should not request packages");
    assert.ok(!(await visible("pytest")));
    assert.equal(await evaluate("[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&x.textContent.trim()==='Start').disabled"), true);
    assert.equal(await count("start_project"), 0);
    await activate("Manage packages");
    await until("package table", () => visible("pytest"));
    await until("package panel focus", async () => await focus() === "project-packages-heading");
    assert.equal(await value("scope-choice"), "app");
    assert.ok(!(await visible("List installed")));
    assert.equal(await evaluate("document.querySelector('.packages-table tbody').rows.length"), 2);
    await set("select:app:python", "existing-python", "change");
    await until("Update requires a selection", () => evaluate("[...document.querySelectorAll('.packages-toolbar button')].find(button => button.textContent === 'Update').disabled"));
    await evaluate("document.querySelector('.packages-options').open = false");
    await capture("packages-1024");
    await activate("Add package…");
    await until("add package focus", () => evaluate("document.activeElement === document.querySelector('#add-project-package input')"));
    assert.ok(await evaluate(`(() => {
        const form = document.getElementById("add-project-package");
        const input = form.querySelector("input").getBoundingClientRect();
        const button = form.querySelector("button[type=submit]").getBoundingClientRect();
        return Math.abs(input.bottom - button.bottom) <= 1;
    })()`), "add button and field must align");
    await capture("packages-add-1024");
    await activate("Cancel");
    await activate("Install dependencies");
    await until("failed install", () => visible("Retry dependency install"));
    assert.ok(await statusAlignment() <= 1, "failed package operation and View activity should align");
    await capture("recoverable-failure-1024");
    await evaluate("window.__fixture.tasks.push({id:'other-operation',label:'Other project install',message:'Unrelated job',state:'running',projectId:'other',taskKind:'dependency'})");
    await activate("View activity");
    await until("operation output", () => visible("Fixture installer failed"));
    assert.ok(!(await visible("Unrelated job")));
    await clickMatch("Back to Project A");
    await evaluate("document.querySelectorAll('.packages-table input[type=radio]')[1].click()");
    await capture("packages-selection-1024");
    await activate("Update");
    await until("update targets second package", () => evaluate("window.__fixture.calls.some(([name, args]) => name === 'start_dependency_scoped' && args.action === 'update' && args.package === 'pytest' && args.scopeId === 'app')"));
    await until("successful package update", () => visible("Package operation · succeeded"));
    assert.ok(await statusAlignment() <= 1, "successful package operation and View activity should align");
    await evaluate("document.querySelector('.packages-task').scrollIntoView({block:'center'})");
    await capture("packages-status-aligned-1024");
    await clickMatch("Back to Project A · Overview");
    await until("packages return focus", async () => await focus() === "manage-project-packages");
    await goTab("Stack");
    await activate("Choose runtime");
    assert.equal(await value("scope-choice"), "php-api");
    await clickMatch("Back to Project A");
    await goTab("Overview");
    await evaluate("[...document.querySelectorAll('button')].filter(x=>x.offsetWidth&&x.textContent.trim()==='View logs').at(-1).click()");
    await until("web log target", async () => await value("log-service") === "web");
    await clickMatch("Back to Project A");

    await goTab("Site");
    await set("site-handler", "static", "change");
    await set("site-host", "draft.localhost");
    await goTab("Overview");
    await goTab("Site");
    assert.equal(await value("site-host"), "draft.localhost");
    await goTab("Overview");
    await evaluate("window.__fixture.siteState['fixture-a'] = { revision:'2', defaultHost:'demo.localhost', site:{host:'external.localhost', handler:'static', root:'public',service:''}, services:[] }");
    await goTab("Site");
    await until("external route conflict", () => visible("The saved route changed"));
    assert.equal(await value("site-host"), "draft.localhost");
    assert.equal(await count("save_project_site"), 0);

    await goTab("Project databases");
    await capture("project-databases-1024");
    await checkSummaryHover(".project-database-transfers > summary");
    await capture("disclosure-hover-1024");
    await activate("Use SQLite");
    await set("project-sqlite-path", "    ");
    assert.equal(await evaluate("[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&x.textContent.trim()==='Use SQLite file').disabled"), true);
    await activate("Manage instances");
    await until("empty instances landing", () => visible("No managed instances"));
    assert.ok(!(await visible("Record an existing server")));
    await capture("database-instances-empty-1024");
    await activate("New instance");
    await until("database setup focus", async () => await focus() === "database-setup-heading");
    await activate("Record an existing server");
    await until("registration opens on server role", async () => await value("existing-role") === "mysql");
    await capture("registration-1024");
    const componentTab = () => evaluate("document.querySelector('[aria-label=\"Components sections\"] [aria-selected=true]').textContent");
    assert.equal(await componentTab(), "Inventory");
    assert.equal(await count("caches_status"), 0, "Inventory should leave cache polling paused");
    await evaluate("document.getElementById('components-tab-Inventory').focus()");
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    }
    await until("Updates active from keyboard", async () => await componentTab() === "Updates");
    assert.equal(await focus(), "components-tab-Updates");
    assert.equal(await evaluate("document.getElementById('components-panel-Inventory').hidden"), true);
    await activate("Check updates");
    await until("updates result", () => visible("No updates in the bundled catalog."));
    await capture("components-updates-1024");
    await evaluate("document.getElementById('components-tab-Updates').focus()");
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: "End", code: "End", windowsVirtualKeyCode: 35 });
    }
    await until("Memcached active from keyboard", async () => await componentTab() === "Memcached");
    assert.equal(await focus(), "components-tab-Memcached");
    await until("cache tab loads status", async () => await count("caches_status") > 0);
    await until("cache endpoint controls", () => visible("Check an endpoint"));
    await capture("components-memcached-1024");
    await clickMatch("Back to Database instances");
    await until("database registration opener restored", async () => await focus() === "record-database-server");
    await activate("Record an existing server");
    await until("registration shortcut opens Inventory", async () => await componentTab() === "Inventory");
    await until("registration focus after tab switch", async () => await focus() === "existing-role");
    assert.equal(await value("existing-role"), "mysql");
    await set("existing-path", "C:\\Fixture\\MySQL\\bin\\mysqld.exe");
    await activate("Validate");
    await activate("Record existing");
    await clickMatch("Back to Database instances");
    await clickMatch("Back to Project A");
    await until("return focus", async () => await focus() === "manage-instances");

    await activate("Use a managed instance");
    await activate("Set up an instance");
    await until("project opens instance setup", async () => await focus() === "database-setup-heading");
    await until("recorded MySQL is available", () => evaluate("document.querySelector('#database-package option[value=existing-mysql]')?.value"));
    await set("database-package", "existing-mysql", "change");
    await set("database-port", "44");
    assert.ok(await visible("Enter a port from 1024 to 65534."));
    assert.equal(await evaluate("document.querySelector('.database-setup button[type=submit]').disabled"), true);
    assert.equal(await count("database_plan_create"), 0);
    await set("database-port", "3306");
    await activate("Review instance");
    await until("occupied database port", () => visible("Port 3306 is already in use."));
    await set("database-port", "3307");
    assert.ok(!(await visible("Port 3306 is already in use.")));
    await capture("database-instance-setup-1024");
    await activate("Review instance");
    await until("database review focus", async () => await focus() === "database-review-heading");
    assert.ok(await visible("Use the installed package"));
    assert.ok(!(await visible("Server package")));
    await capture("database-instance-review-1024");
    await activate("Back");
    await until("review returns to setup", async () => await focus() === "database-setup-heading");
    assert.equal(await value("database-package"), "existing-mysql");
    assert.equal(await value("database-port"), "3307");
    await activate("Review instance");
    await until("second review has the create action", () => visible("Create and start"));
    await evaluate(`(() => {
        const button = document.querySelector(".database-setup-actions .primary");
        button.click();
        button.click();
    })()`);
    await until("one reviewed database create pending", async () => await count("database_create") === 1);
    assert.ok(await visible("Creating instance…"));
    await evaluate("window.__fixture.finishDatabaseCreate()");
    await until("new instance selected in project", async () => await value("project-database-instance") === "mysql-3307");
    await until("focus returns to selected project instance", async () => await focus() === "project-database-instance");
    assert.equal(await count("database_create"), 1);

    await evaluate("window.__fixture.addStoppedInstances()");
    await activate("Manage instances");
    await until("database fleet has all three rows", () => evaluate("document.querySelectorAll('.database-table tbody th[scope=row]').length === 3"));
    for (const [width, height] of [[1024, 700], [1120, 760], [1440, 900]]) {
        await size(width, height);
        await capture("database-instances-" + width);
        assert.ok(await evaluate(`(() => {
            const frame = document.querySelector(".database-table-frame");
            const heading = document.getElementById("database-instances").getBoundingClientRect();
            const create = document.getElementById("new-database-instance").getBoundingClientRect();
            const [details, lifecycle] = [...frame.querySelectorAll(".database-row-actions button")].slice(0, 2).map(button => button.getBoundingClientRect());
            return frame.scrollWidth === frame.clientWidth && details.top === lifecycle.top && details.right <= lifecycle.left
                && Math.abs(heading.top + heading.bottom - create.top - create.bottom) <= 2;
        })()`), "fleet table and actions fit at " + width);
    }
    await size(1024, 700);
    assert.ok(await visible("Package missing"));
    assert.equal(await evaluate(`document.querySelector('[aria-label="Start postgres-5432"]').disabled`), true);
    await evaluate(`document.querySelector('[aria-label="Start postgres-5432"]').click()`);
    assert.equal(await count("database_start"), 0);
    await evaluate("window.__fixture.failNextDatabaseStart()");
    await activate("Start");
    await until("targeted start error", () => visible("The fixture server could not start."));
    await activate("Retry start");
    await until("second instance now running", () => evaluate(`document.querySelector('[aria-label="Stop mysql-3309"]')?.disabled === false`));
    assert.deepEqual(await evaluate("window.__fixture.calls.filter(([name]) => name === 'database_start')"),
        [["database_start", { instanceId: "mysql-3309" }], ["database_start", { instanceId: "mysql-3309" }]]);

    await evaluate(`document.querySelector('[aria-label="Stop mysql-3307"]').click()`);
    await until("stop confirmation is separate", () => evaluate("document.querySelector('.database-stop-dialog').open"));
    assert.equal(await evaluate("document.activeElement.textContent.trim()"), "Cancel");
    assert.ok(await visible("disconnects Project A"));
    await capture("database-stop-confirmation-1024");
    await activate("Cancel");
    await until("cancelled stop restores focus", () => evaluate(`document.activeElement.getAttribute("aria-label") === "Stop mysql-3307"`));
    assert.equal(await count("database_stop"), 0);
    await activate("Stop");
    await activate("Stop instance");
    await until("only the chosen database stops", () => evaluate(`!!document.querySelector('[aria-label="Start mysql-3307"]') && !!document.querySelector('[aria-label="Stop mysql-3309"]')`));
    assert.deepEqual(await evaluate("window.__fixture.calls.filter(([name]) => name === 'database_stop')"),
        [["database_stop", { instanceId: "mysql-3307" }]]);
    await evaluate(`document.querySelector('[aria-label="Details for mysql-3309"]').click()`);
    await activate("Use this instance");
    await until("selecting a running instance returns to Connections", async () => await value("project-database-instance") === "mysql-3309");

    await activate("All projects");
    await capture("populated-projects-1024");
    assert.ok(!(await visible("Choose a folder. Stackyard inspects")));
    await activate("Import project");
    assert.equal(await value("import-root"), "C:\\Fixture\\Import draft");
    await activate("Back to Projects");
    await activate("New project");
    assert.equal(await value("create-name"), "");
    await set("create-name", "Project B");
    await size(1120, 760);
    await activate("Review project");
    await capture("creation-review-1120");
    await activate("Create project");
    await until("second generation dispatched", async () => await count("apply_create") === 2);
    await evaluate("window.__fixture.releaseGeneration()");
    await until("second workspace", async () => await visible("Project B") && await visible("Manage packages"));
    await goTab("Site");
    await until("second project site loaded", async () => await value("site-handler") === "");
    assert.equal(await value("site-host"), null);
    await size(1440, 900);
    await activate("Settings");
    await until("settings loaded", () => evaluate("!document.getElementById('editor-command').disabled"));
    assert.equal(await count("put_setting"), 0);
    await set("display-name", "Dev machine");
    await set("editor-command", "editor");
    await evaluate("window.__fixture.failNextSetting()");
    await activate("Save");
    await until("settings partial error", () => visible("Could not save all settings"));
    assert.equal(await value("display-name"), "Dev machine");
    await activate("Save");
    await until("settings saved", () => visible("Saved"));
    assert.equal(await count("put_setting"), 3);
    await set("display-name", "New draft");
    assert.ok(!(await visible("Saved")));
    await goTab("Web");
    await until("active Apache ports shown", async () => await value("front-port-http") === "8090");
    assert.equal(await evaluate("document.querySelectorAll('.web-file select').length"), 0);
    for (const [width, height] of [[1440, 900], [1120, 760], [1024, 700]]) {
        await size(width, height);
        assert.ok(await evaluate(`[...document.querySelectorAll(".web-file")].every(panel => {
            const actions = [...panel.querySelectorAll(".web-file-actions button")].map(button => button.getBoundingClientRect());
            const boundary = panel.getBoundingClientRect();
            return actions.length === 2 && actions[0].top === actions[1].top && actions[1].right <= boundary.right;
        })`), "web actions share a visible row at " + width);
        assert.ok(await evaluate(`(() => {
            const [hosts, certificate] = [...document.querySelectorAll(".web-file")].map(panel => panel.getBoundingClientRect());
            const [sync, trust] = [...document.querySelectorAll(".web-file-actions")].map(row => row.getBoundingClientRect());
            return hosts.top !== certificate.top || Math.abs(sync.top - trust.top) <= 1;
        })()`), "adjacent settings action rows align at " + width);
        await capture("settings-web-actions-" + width);
    }

    await activate("Preview sync");
    await until("manual hosts sync", () => visible("Apply the lines above in an editor"));
    await until("hosts review focused", () => evaluate("document.activeElement.textContent === 'Hosts entries to sync'"));
    assert.ok(!(await visible("Apply to hosts copy")));
    await activate("Close preview");
    await until("hosts review trigger restored", () => evaluate("document.activeElement.textContent === 'Preview sync'"));
    await activate("Preview removal");
    await until("manual hosts removal", () => visible("Hosts entries to remove"));
    assert.ok(!(await visible("Apply to hosts copy")));

    await evaluate(`document.querySelector('input[name="hosts-destination"]').focus()`);
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    }
    await until("changing destination invalidates prior review", async () => await visible("Choose file…") && !(await visible("Hosts entries to remove")));
    assert.ok(await evaluate(`[...document.querySelectorAll('[aria-labelledby="web-hosts-heading"] .web-file-actions button')].every(button => button.disabled)`));
    await activate("Choose file…");
    await until("cancelled file picker returned", () => evaluate(`[...document.querySelectorAll("button")].some(button => button.textContent === "Choose file…" && !button.disabled)`));
    assert.equal(await count("preview_web_change"), 2);
    await activate("Choose file…");
    await until("hosts copy selected", () => visible("Change file…"));
    await activate("Preview sync");
    await until("hosts copy review available", () => visible("Apply to hosts copy"));
    await activate("Preview removal");
    await until("hosts removal replaced sync preview", () => visible("Hosts entries to remove"));
    await until("entire hosts review in minimum viewport", () => evaluate(`(() => {
        const review = document.querySelector("[aria-label='Hosts entries to remove']").getBoundingClientRect();
        return review.top >= 0 && review.bottom <= innerHeight;
    })()`));
    await capture("settings-hosts-copy-review-1024");
    await activate("Apply to hosts copy");
    await until("hosts copy update confirmed", () => visible("Hosts file updated."));

    await activate("Review trust setup");
    await until("certificate manual trust setup", () => visible("Set up certificate trust"));
    assert.ok(!(await visible("Copy certificate")));
    await activate("Review trust removal");
    await until("certificate manual trust removal", () => visible("Remove certificate trust"));
    assert.ok(!(await visible("Remove certificate copy")));
    assert.equal(await count("apply_web_change"), 1);
    await evaluate(`document.querySelectorAll('input[name="certificate-destination"]')[1].click()`);
    assert.ok(!(await visible("Remove certificate trust")));
    await activate("Choose folder…");
    await until("certificate folder selected", () => visible("Change folder…"));
    await activate("Preview copy");
    await until("certificate copy review", () => visible("Copy certificate"));
    await activate("Copy certificate");
    await until("certificate copy added", () => visible("Certificate copied."));
    await activate("Preview copy removal");
    await until("certificate copy removal review", () => visible("Remove certificate copy"));
    await activate("Remove certificate copy");
    await until("certificate copy removed", () => visible("Certificate copy removed."));

    await set("front-port-http", "8091");
    await activate("Preview port change");
    await until("port review stays available", () => visible("Apply port change"));
    await activate("Apply port change");
    await until("port change applied", () => visible("Ports updated."));
    assert.deepEqual(await evaluate(`window.__fixture.calls.filter(([name]) => name === "preview_web_change").map(([, args]) => args.change)`), [
        { kind: "hosts", path: null, remove: false },
        { kind: "hosts", path: null, remove: true },
        { kind: "hosts", path: "C:\\Fixture\\hosts-copy", remove: false },
        { kind: "hosts", path: "C:\\Fixture\\hosts-copy", remove: true },
        { kind: "certificate", directory: null, remove: false },
        { kind: "certificate", directory: null, remove: true },
        { kind: "certificate", directory: "C:\\Fixture\\certificate-test", remove: false },
        { kind: "certificate", directory: "C:\\Fixture\\certificate-test", remove: true },
        { kind: "ports", httpPort: 8091, httpsPort: 8443 },
    ]);
    assert.deepEqual(await evaluate(`window.__fixture.calls.filter(([name]) => name === "apply_web_change").map(([, args]) => args.revision)`),
        ["review-4", "review-7", "review-8", "review-9"]);
    await size(1440, 900);

    await activate("Projects");
    await activate("All projects");
    await capture("populated-projects-1440");
    await evaluate(`(() => {
        const profile = "C:\\\\Fixture\\\\Stackyard";
        const project = window.__fixture.projects["fixture-a"];
        localStorage.removeItem("stackyard.create-attempts-v2." + profile);
        localStorage.setItem("stackyard.create-attempt-v1." + profile, JSON.stringify({
            kind: "install", id: "missing-installer", plan: {
                request: { name: project.name, manager: "pip" }, project_id: project.id,
                target: project.root, fingerprint: "legacy-review",
            },
        }));
        localStorage.setItem("stackyard.project", project.id);
        localStorage.setItem("stackyard.project-tab." + project.id, "Dependencies");
    })()`);
    await cdp("Page.reload");
    await activate("Manage packages");
    await until("legacy missing install recovery", () => visible("Project saved. Installation status unknown."));
    assert.ok(!(await visible("Review the installer output")));
    assert.equal(await count("start_dependency_scoped"), 0);
    await capture("legacy-install-unknown-1440");
    await clickMatch("Back to Project A · Overview");
    await until("project actions reachable", () => evaluate("document.querySelector('.project-action-menu summary')?.getClientRects().length > 0"));
    await evaluate("document.querySelector('.project-action-menu summary').click()");
    await activate("Remove from Stackyard…");
    await activate("Remove project");
    await until("removal returns to directory", () => visible("All projects"));
    assert.deepEqual(await evaluate("window.__fixture.calls.filter(([name]) => name === 'forget_project')"),
        [["forget_project", { projectId: "fixture-a" }]]);
    assert.ok(await visible("Project B"));
    assert.ok(!(await visible("Project A")));
    await activate("Components");
    await goTab("Inventory");
    await until("components inventory visible", () => visible("Component inventory"));
    if (await evaluate("!document.getElementById('existing-registration').hidden")) {
        await activate("Add existing component");
    }
    assert.ok(await evaluate(`(() => {
        const panel = document.getElementById("components-panel-Inventory");
        return panel.getBoundingClientRect().width === panel.parentElement.getBoundingClientRect().width;
    })()`), "Inventory must occupy the full Components width");
    assert.ok(!(await visible("Component updates")));
    assert.ok(await evaluate(`(() => {
        const panel = document.getElementById("components-panel-Inventory");
        const heading = panel.querySelector("h2").getBoundingClientRect();
        const button = panel.querySelector("button").getBoundingClientRect();
        return Math.abs((heading.top + heading.bottom) - (button.top + button.bottom)) <= 2;
    })()`), "inventory heading and actions must align");
    await until("populated component table", () => visible("Global default"));
    assert.deepEqual(await evaluate(`[...document.querySelectorAll(".inventory-table thead th")].map(cell => cell.textContent || cell.ariaLabel)`),
        ["Component", "Version", "Source", "Usage", "Actions"]);
    assert.equal(await evaluate("document.querySelectorAll('.inventory-table th[scope=row]').length"), 4);
    assert.ok(!(await visible("Set as global default")));
    assert.ok(!(await visible("node.exe")));
    await capture("components-inventory-1440");

    const nodeToggle = "inventory-detail-managed-node-toggle";
    await evaluate(`document.getElementById(${JSON.stringify(nodeToggle)}).focus()`);
    for (const type of ["keyDown", "keyUp"]) {
        await cdp("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    }
    await until("Node details opened by keyboard", () => visible("node.exe"));
    assert.equal(await focus(), nodeToggle);
    assert.equal(await evaluate(`document.getElementById(${JSON.stringify(nodeToggle)}).getAttribute("aria-expanded")`), "true");
    await capture("components-details-1440");

    for (const [width, height] of [[1120, 760], [1024, 700]]) {
        await size(width, height);
        assert.ok(await evaluate(`(() => {
            const frame = document.querySelector(".inventory-table-frame");
            const detail = document.getElementById("inventory-detail-managed-node");
            const defaultButton = detail.querySelector("[id$='-default']").getBoundingClientRect();
            const removeButton = detail.querySelector("[id$='-remove']").getBoundingClientRect();
            const path = detail.querySelector("dd:last-child");
            return frame.scrollWidth === frame.clientWidth && path.scrollWidth === path.clientWidth
                && defaultButton.top === removeButton.top && defaultButton.right <= removeButton.left
                && removeButton.bottom <= innerHeight;
        })()`), "expanded paths and aligned management actions fit at " + width);
        await capture("components-details-" + width);
    }

    await activate("Remove");
    await until("component removal focuses Cancel", () => evaluate("document.activeElement.textContent.trim() === 'Cancel'"));
    await capture("components-removal-1024");
    await activate("Cancel");
    await until("component removal restores focus", async () => await focus() === "inventory-detail-managed-node-remove");
    assert.equal(await count("remove_package"), 0);
    await evaluate("document.getElementById('inventory-detail-managed-php-toggle').click()");
    assert.ok(await evaluate("document.getElementById('inventory-detail-managed-node').hidden"));
    assert.ok(await visible("Change the selections or instances using this version"));
    assert.ok(!(await visible("Set as global default")));
    assert.ok(!(await visible("Confirm removal")));
    await evaluate("document.getElementById('inventory-detail-managed-node-toggle').click()");
    await activate("Remove");
    await activate("Confirm removal");
    await until("removed component disappears", () => evaluate("!document.getElementById('inventory-detail-managed-node-toggle')"));
    await until("confirmed removal restores focus", async () => await focus() === "component-inventory");
    assert.deepEqual(await evaluate("window.__fixture.calls.filter(([name]) => name === 'remove_package')"),
        [["remove_package", { packageId: "managed-node" }]]);
    await evaluate("document.getElementById('inventory-detail-existing-python-toggle').click()");
    await activate("Set as global default");
    await evaluate("window.__fixture.addReferencedPostgres()");
    await activate("Confirm default");
    await until("global default shown on selected row", () => evaluate(`
        document.getElementById("inventory-detail-existing-python-toggle").closest("tr").cells[3].textContent === "Global default"
    `));
    assert.deepEqual(await evaluate("window.__fixture.calls.filter(([name]) => name === 'select_package')"),
        [["select_package", { projectId: "default", packageId: "existing-python" }]]);
    await until("referenced PostgreSQL is in inventory", () => visible("PostgreSQL"));
    await evaluate(`(() => {
        const toggle = document.getElementById("inventory-detail-managed-postgres-toggle");
        toggle.focus();
        toggle.click();
    })()`);
    assert.ok(await visible("Global default · 1 reference"));
    assert.deepEqual(await evaluate(`[...document.querySelectorAll("#inventory-detail-managed-postgres h3")].map(heading => heading.textContent)`),
        ["Installation", "Used by", "Management"]);
    assert.deepEqual(await evaluate(`[...document.querySelectorAll("#inventory-detail-managed-postgres li")].map(reference => reference.textContent)`),
        ["Global default · PostgreSQL", "Database instance postgres-15432"]);
    assert.ok(!(await visible("Set as global default")));
    assert.ok(await visible("Change the selections or instances using this version"));
    for (const [width, height] of [[1440, 900], [1120, 760], [1024, 700]]) {
        await size(width, height);
        assert.ok(await evaluate(`(() => {
            const detail = document.getElementById("inventory-detail-managed-postgres");
            detail.scrollIntoView({ block: "nearest" });
            const sections = [...detail.querySelectorAll(".inventory-detail-section")];
            const path = detail.querySelector("dd:last-child");
            const executable = document.createRange();
            executable.selectNodeContents(path.lastChild);
            return sections.slice(1).every(section => getComputedStyle(section).borderTopWidth === "1px")
                && Number(getComputedStyle(detail.querySelector("h3")).fontWeight) > Number(getComputedStyle(path).fontWeight)
                && path.lastChild.textContent === "postgres.exe" && executable.getClientRects().length === 1
                && path.scrollWidth === path.clientWidth && sections.at(-1).getBoundingClientRect().bottom <= innerHeight;
        })()`), "PostgreSQL details have visible sections and intact paths at " + width);
        await capture("components-postgres-details-" + width);
    }
    assert.deepEqual(exceptions, []);
    console.log("PASS Settings web actions, database instances, project handoffs, Components, creation, packages, project menu, scoped operations and Site drafts");

} finally {
    if (socket?.readyState === WebSocket.OPEN && cdp) {
        await cdp("Browser.close").catch(() => {});
        socket.close();
    }
    if (edgeProcess.exitCode === null && edgeProcess.signalCode === null) {
        await Promise.race([once(edgeProcess, "exit"), delay(1000)]);
        if (edgeProcess.exitCode === null) edgeProcess.kill();
    }
    server.close();
    const resolved = await realpath(profile);
    assert.equal(dirname(resolved), base);
    assert.ok(basename(resolved).startsWith("stackyard-create-ui-"));
    await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
