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
    const packages = [
        { id: "existing-python", name: "python", kind: "runtime", source: "existing", target: "windows-x64", version: "3.12.16", path: "C:\\Tools\\Python", launch: "C:\\Tools\\Python\\python.exe" },
    ];
    const projects = JSON.parse(sessionStorage.getItem("projects") || "{}");
    const tasks = [];
    const siteState = {};
    let plan;
    let pendingGeneration = null;
    const calls = [];
    const settings = { display_name: "", editor_command: "code", background_mode: "off" };
    let failSetting = false;
    window.__fixture = {
        calls, projects, tasks, siteState,
        releaseGeneration: () => { const finish = pendingGeneration; pendingGeneration = null; finish?.(); },
        failNextSetting: () => { failSetting = true; },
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
            case "list_packages": return packages;
            case "select_scope_package": {
                const project = projects[args.projectId];
                project.scopes = project.scopes.map((item) => item.id === args.scopeId
                    ? { ...item, selections: [{ role: "python", packageId: args.packageId, version: "3.12.16", source: "existing", origin: "scope" }] }
                    : item);
                sessionStorage.setItem("projects", JSON.stringify(projects));
                return structuredClone(project);
            }
            case "list_catalog": case "list_package_uses": case "list_updates": case "list_database_mappings": return [];
            case "caches_status": return { managedAvailable:false, instances:[] };
            case "front_status": return { state: "stopped", sites: [], httpPort: 8090, httpsPort: 8443 };
            case "inspect_project_site": return siteState[args.projectId] ?? { revision:"1", defaultHost:"demo.localhost", site:null, services:[] };
            case "databases_status": return { instances: [], bindings: [], sqlite: [], message: "" };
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
    const visible = (text) => evaluate("document.body.innerText.includes(" + JSON.stringify(text) + ")");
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
    await activate("Use SQLite");
    await set("project-sqlite-path", "    ");
    assert.equal(await evaluate("[...document.querySelectorAll('button')].find(x=>x.offsetWidth&&x.textContent.trim()==='Use SQLite file').disabled"), true);
    await activate("Manage instances");
    await activate("Record an existing server");
    await until("registration opens on server role", async () => await value("existing-role") === "mysql");
    await capture("registration-1024");
    await clickMatch("Back to Database instances");
    await clickMatch("Back to Project A");
    await until("return focus", async () => await focus() === "manage-instances");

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
    assert.deepEqual(exceptions, []);
    console.log("PASS secondary packages panel, project menu, creation, scoped operations, Site drafts, SQLite and settings");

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
