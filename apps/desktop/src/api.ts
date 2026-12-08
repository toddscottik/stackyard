import { invoke } from "@tauri-apps/api/core";

export type Status = {
  pid: number;
  dataDir: string;
  apiVersion: number;
  schemaVersion: number;
  lastEvent: string | null;
};

export type CatalogItem = { id: string; kind: string; name: string; version: string; target: string };
export type PackageUse = { projectId: string; scopeId: string | null; role: string; packageId: string };
export type RecipeInfo = {
  id: string;
  version: number;
  title: string;
  runtime: string;
  managers: string[];
  network: string;
  hot_reload: string;
  windows: string;
  macos: string;
};
export type ComponentChoice = { kind: "installed" | "catalog"; id: string };
export type CreateRequest = {
  parent: string;
  name: string;
  recipe: string;
  manager: string;
  runtime: ComponentChoice;
  tool: ComponentChoice | null;
};
export type CreatePlan = {
  request: CreateRequest;
  project_id?: string;
  virtual_environment?: string;
  target: string;
  fingerprint: string;
  files: string[];
  downloads: (CatalogItem & { url: string; sha256: string })[];
  install_command: string[];
  launch_command: string[];
  notes: string[];
};
export type Installed = {
  id: string;
  kind: string;
  target: string;
  removable: boolean;
  name: string;
  source: string;
  version: string;
  path: string;
  launch: string;
};
export type Service = {
  id: string;
  runtime: string;
  state: string;
  pid: number | null;
  port: number | null;
  detail: string;
  scopeId: string;
  readinessState: string;
  runtimeBlocker?: string | null;
  readiness: Readiness | null;
  httpStatus: number | null;
  endpoint: { protocol: "http" | "tcp" | "fastcgi"; requestedPort: number; resolvedPort: number | null } | null;
};
export type Scope = { id: string; directory: string; runtime: string; manager: string; managerDetail: string; selections: Selection[] };
export type Selection = {
  role: string;
  packageId: string;
  version: string;
  source: string;
  origin: "scope" | "project" | "global";
};
export type Project = {
  id: string;
  name: string;
  root: string;
  manager: string;
  managerDetail: string;
  selections: Selection[];
  services: Service[];
  scopes: Scope[];
};
export type Operation = {
  id: string;
  catalogId: string;
  state: string;
  bytes: number;
  total: number;
  message: string;
};

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function formatProgress(bytes: number, total: number): string {
  if (total > 0) {
    return `${formatSize(bytes)} / ${formatSize(total)}`;
  }
  return formatSize(bytes);
}
export type Task = { id: string; label: string; state: string; message: string; projectId?: string | null; taskKind?: string | null; scopeId?: string | null };
export type DependencyOverview = {
  manager: string;
  directory: string;
  inputs: string[];
  recovery_lockfile: string | null;
  packages: { name: string; requirement: string; group: string }[];
  note: string;
};
export type FrontSite = {
  projectId: string;
  host: string;
  mode: string;
  upstream: string;
  serviceId: string;
  documentRoot: string;
  declaredPort: number | null;
  routeChanged: boolean;
  httpUrl: string;
  httpsUrl: string;
};
export type Front = {
  state: string;
  pid: number | null;
  httpPort: number;
  httpsPort: number;
  restartImpact: string;
  caPath: string;
  resolvesLocalhost: boolean;
  sites: FrontSite[];
};
export type ProjectAction = "folder" | "editor" | "terminal" | "log_folder" | "url";
export type WebChange =
  | { kind: "ports"; httpPort: number; httpsPort: number }
  | { kind: "hosts"; path: string | null; remove: boolean }
  | { kind: "certificate"; directory: string | null; remove: boolean };
export type WebReview = {
  revision: string;
  detail:
    | { kind: "ports"; currentHttpPort: number; currentHttpsPort: number; httpPort: number; httpsPort: number; siteCount: number; reload: boolean }
    | { kind: "hosts"; path: string; system: boolean; added: string[]; removed: string[]; conflicts: string[] }
    | { kind: "certificate"; caPath: string; sha256: string; thumbprint: string; directory: string | null; changedFiles: string[]; remove: boolean };
};
export type Logs = { offset: number; nextOffset: number; text: string };
export type UpdateNotice = { kind: string; subject: string; detail: string };
export type CleanupSelection = { id: string; revision: string };
type CleanupProtection = { id: string; reason: string };
export type CleanupReview = {
  items: (CleanupSelection & { name: string; version: string; path: string; present: boolean })[];
  protected: CleanupProtection[];
};
export type CleanupResult = { removed: string[]; failures: CleanupProtection[] };
export type SettingsPath = "data" | "logs";
export type SettingsBuildInfo = {
  desktopVersion: string;
  engineVersion: string | null;
  catalogRevision: number | null;
  engineError: string | null;
  target: string;
};
export type CacheInstance = {
  id: string;
  package_id: string;
  port: number;
  state: string;
  detail: string;
};
export type CacheStatus = { instances: CacheInstance[]; managedAvailable: boolean };
export type MemcachedProbe = {
  endpoint: { address: string; port: number };
  version: string;
  roundtrip_verified: boolean;
  cleanup_verified: boolean;
};
export type DbInstance = {
  id: string;
  engine: string;
  packageId: string | null;
  port: number;
  dataDir: string;
  state: string;
  pid: number | null;
};
export type DbCreatePlan = {
  packageId: string;
  engine: string;
  version: string;
  target: string;
  port: number;
  dataDir: string;
  requiresDownload: boolean;
};
export type DbBinding = {
  projectId: string;
  connectionId: string;
  instanceId: string;
  engine: string;
  host: string;
  port: number;
  databaseName: string;
  userName: string;
  external: boolean;
};
export type SqliteFile = { projectId: string; path: string };
export type DatabaseTransfer =
  | { kind: "backup"; connectionId: string; destination: string }
  | { kind: "restore"; connectionId: string; source: string; newDatabase: string }
  | { kind: "sqlite_backup"; destination: string }
  | { kind: "sqlite_restore"; source: string; destination: string };
export type DbCredentials = { url: string; password: string };
export type DbValue = "url" | "host" | "port" | "database" | "user" | "password" | "sqlite_path";
export type DbMapping = { serviceId: string; variable: string; connectionId: string | null; value: DbValue };
export type DbDotenvPreview = {
  reviewId: string;
  path: string;
  additions: string[];
  kept: string[];
  containsCredentials: boolean;
};
export type Databases = {
  instances: DbInstance[];
  bindings: DbBinding[];
  sqlite: SqliteFile[];
  message: string;
};

export function engineAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function errorText(err: unknown): string {
  if (typeof err === "string") {
    return err;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err);
}

// Preview shares the protocol's snake_case DTOs verbatim; view adapters use camelCase.
export type PhpIdentity = {
  version: string; target: string; architecture: string; thread_safe: boolean; compiler: string;
  api: string; zend_api: string; debug: boolean; extension_build: string; zend_extension_build: string;
};
export type PhpExtensionArtifact = {
  id: string; name: string; version: string; kind: "extension" | "zend_extension";
  root: string; library: string; abi: PhpIdentity; dependencies: string[];
};
export type PhpExtensionDownload = Pick<PhpExtensionArtifact, "name" | "kind" | "abi" | "library" | "dependencies"> & {
  package: CatalogItem & { sha256: string };
};
export type PhpProject = {
  identity: PhpIdentity;
  profile: { revision: string; extensions: PhpExtensionArtifact[] } | null;
  inventory: PhpExtensionArtifact[];
  available: PhpExtensionDownload[];
  incompatible: PhpExtensionDownload[];
  restarted_workers: string[];
  limitations: string;
};
export type Diagnostic = { code: string; severity: "error" | "info"; field: string; scope_id?: string; service_id?: string; message: string };
export type Readiness = { kind: "http"; path: string; statuses: number[]; timeout_secs: number } | { kind: "tcp"; timeout_secs: number } | { kind: "process"; grace_ms: number };
export type PreviewRequest = { root: string; manifest_text: string; project_id?: string | null; selection_overrides?: { scope_id: string; role: string; package_id: string }[] };
export type ProjectPreview = {
  can_apply: boolean;
  scopes: { id: string; runtime: string; manager: string; runtime_package_id: string | null; tool_package_id: string | null; environment_state: string }[];
  services: { id: string; scope_id: string; endpoint: { protocol: "http" | "tcp" | "fastcgi"; port: number } | null; resolved_port: number | null; readiness: Readiness }[];
  diagnostics: Diagnostic[];
};

export type ConfigDiagnostic = { code: string; severity: string; field: string; message: string; service_id?: string };
export type ConfigScope = {
  id: string; directory: string; runtime: string; manager: string; lockfile_root: string; environment: string;
};
export type ConfigService = {
  id: string; scope: string; command: string[]; working_directory: string; protocol: string; port: string;
};
export type ConfigSite = { host: string; handler: string; service: string; root: string };
export type SiteInspection = {
  revision: string;
  defaultHost: string;
  site: ConfigSite | null;
  services: { id: string; handler: string; port: number }[];
};
export type ConfigForm = { name: string; scopes: ConfigScope[]; services: ConfigService[]; site: ConfigSite | null };
export type ConfigInspection = {
  root: string; project_id: string | null; revision: string; existing: boolean; form: ConfigForm | null;
  evidence: { path: string; detail: string; confidence: string }[]; diagnostics: ConfigDiagnostic[];
};
export type ConfigDraft = { root: string; revision: string; form: ConfigForm | null };
export type ConfigReview = {
  fingerprint: string; manifest_text: string;
  preview: { can_apply: boolean; diagnostics: ConfigDiagnostic[] };
};

// Native dialogs can move focus out of the webview. Restore the initiating control
// after React reenables it, stopping if the user has focused another control.
export async function withNativeFocus<T>(action: () => Promise<T>): Promise<T> {
  const active = typeof document === "undefined" ? null : document.activeElement;
  try {
    return await action();
  } finally {
    if (active !== null && active instanceof HTMLButtonElement) {
      const initiator = active;
      const deadline = performance.now() + 1000;
      function restore() {
        const current = document.activeElement;
        if (!initiator.isConnected || !initiator.getClientRects().length || initiator.closest("[inert]")) return;
        if (current === initiator || (current && current !== document.body && current !== document.documentElement)) return;
        if (!initiator.matches(":disabled")) initiator.focus({ preventScroll: true });
        else if (performance.now() < deadline) requestAnimationFrame(restore);
      }
      requestAnimationFrame(restore);
    }
  }
}

function invokeNative<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return withNativeFocus(() => invoke<T>(command, args));
}

export const api = {
  recipes: () => invoke<RecipeInfo[]>("list_recipes"),
  pickProjectParent: () => invokeNative<string | null>("pick_project_parent"),
  pickProjectFolder: () => invoke<string | null>("pick_project_folder"),
  planCreate: (request: CreateRequest) => invoke<CreatePlan>("plan_create", { request }),
  applyCreate: (plan: CreatePlan) => invoke<Task>("apply_create", { plan }),
  recordCreateRuntime: (role: string, path: string) => invoke<string>("record_create_runtime", { role, path }),
  previewProject: (draft: PreviewRequest) => invoke<ProjectPreview>("preview_project", { draft }),
  selectScopePackage: (projectId: string, scopeId: string, packageId: string) => invoke<Project>("select_scope_package", { projectId, scopeId, packageId }),
  startDependencyScoped: (projectId: string, scopeId: string, action: string, packageName = "") => invoke<Task>("start_dependency_scoped", { projectId, scopeId, action, package: packageName }),
  dependencyOverview: (projectId: string, scope: string, scopeId?: string) =>
    invoke<DependencyOverview>("dependency_overview", { projectId, scope, scopeId: scopeId ?? null }),
  phpStatusScoped: (projectId: string, scopeId: string) => invoke<PhpProject>("php_status_scoped", { projectId, scopeId }),
  phpApplyProfileScoped: (projectId: string, scopeId: string, extensions: string[]) => invoke<PhpProject>("php_apply_profile_scoped", { projectId, scopeId, extensions }),
  phpInstallExtensionScoped: (projectId: string, scopeId: string, catalogId: string) => invoke<Operation>("php_install_extension_scoped", { projectId, scopeId, catalogId }),
  status: () => invoke<Status>("engine_status"),
  probeStatus: () => invoke<Status>("probe_engine"),
  activity: () => invoke<{ operations: Operation[]; tasks: Task[] }>("list_activity"),
  followLogs: (projectId: string, serviceId: string, offset: number, generation: string | null) =>
    invoke<Logs & { generation: string; reset: boolean }>("follow_logs", { projectId, serviceId, offset, generation }),
  setting: (key: string) => invoke<string | null>("engine_setting", { key }),
  putSetting: (key: string, value: string) => invoke<void>("put_setting", { key, value }),
  packages: () => invoke<Installed[]>("list_packages"),
  packageUses: () => invoke<PackageUse[]>("list_package_uses"),
  discoverComponents: () => invoke<{ role: string; path: string }[]>("discover_components"),
  pickComponentFile: () => invokeNative<string | null>("pick_component_file"),
  pickSqliteFile: () => invokeNative<string | null>("pick_sqlite_file"),
  pickDatabaseBackup: () => invokeNative<string | null>("pick_database_backup"),
  saveDatabaseFile: (name: string) => invokeNative<string | null>("save_database_file", { name }),
  validateComponent: (role: string, path: string) => invoke<string>("validate_component", { role, path }),
  removePackage: (packageId: string) => invoke<void>("remove_package", { packageId }),
  catalog: () => invoke<CatalogItem[]>("list_catalog"),
  startInstall: (catalogId: string) => invoke<Operation>("start_install", { catalogId }),
  installStatus: (operationId: string) => invoke<Operation>("install_status", { operationId }),
  cancelInstall: (operationId: string) => invoke<Operation>("cancel_install", { operationId }),
  useExisting: (role: string, path: string) => invoke<string>("use_existing", { role, path }),
  selectPackage: (projectId: string, packageId: string) =>
    invoke<void>("select_package", { projectId, packageId }),
  projects: () => invoke<Project[]>("list_projects"),
  importProject: (path: string) => invoke<Project>("import_project", { path }),
  inspectConfig: (path: string) => invoke<ConfigInspection>("inspect_config", { path }),
  previewConfig: (draft: ConfigDraft) => invoke<ConfigReview>("preview_config", { draft }),
  applyConfig: (draft: ConfigDraft, fingerprint: string) => invoke<Project>("apply_config", { draft, fingerprint }),
  reloadProject: (id: string) => invoke<Project>("reload_project", { projectId: id }),
  forgetProject: (id: string) => invoke<void>("forget_project", { projectId: id }),
  project: (projectId: string) => invoke<Project>("project_status", { projectId }),
  startProject: (projectId: string) => invoke<Project>("start_project", { projectId }),
  stopProject: (projectId: string) => invoke<Project>("stop_project", { projectId }),
  restartProject: (projectId: string) => invoke<Project>("restart_project", { projectId }),
  cancelStart: (projectId: string) => invoke<Project>("cancel_start", { projectId }),
  logs: (projectId: string, serviceId: string, offset: number) =>
    invoke<Logs>("read_logs", { projectId, serviceId, offset }),
  startDependency: (projectId: string, action: string, packageName: string, scope: string) =>
    invoke<Task>("start_dependency", { projectId, action, package: packageName, scope }),
  task: (operationId: string) => invoke<Task>("task_status", { operationId }),
  cancelTask: (operationId: string) => invoke<Task>("cancel_task", { operationId }),
  openProject: (projectId: string, action: ProjectAction, serviceId = "", scopeId?: string) =>
    invoke<void>("open_project", { projectId, action, serviceId, scopeId }),
  front: () => invoke<Front>("front_status"),
  previewWebChange: (change: WebChange) => invoke<WebReview>("preview_web_change", { change }),
  applyWebChange: (change: WebChange, revision: string) => invoke<Front>("apply_web_change", { change, revision }),
  pickHostsFile: () => invokeNative<string | null>("pick_hosts_file"),
  pickCertificateDirectory: () => invokeNative<string | null>("pick_certificate_directory"),
  inspectProjectSite: (projectId: string) => invoke<SiteInspection>("inspect_project_site", { projectId }),
  saveProjectSite: (projectId: string, revision: string, site: ConfigSite | null) =>
    invoke<SiteInspection>("save_project_site", { projectId, revision, site }),
  publishReviewedSite: (projectId: string, revision: string) => invoke<Front>("publish_reviewed_site", { projectId, revision }),
  publish: (projectId: string) => invoke<Front>("publish_project", { projectId }),
  unpublish: (projectId: string) => invoke<Front>("unpublish_project", { projectId }),
  restartFront: () => invoke<Front>("restart_front"),
  openSite: (url: string) => invoke<void>("open_site", { url }),
  openPostgresDownloads: () => invoke<void>("open_postgres_downloads"),
  discover: () => invoke<Array<{ role: string; path: string }>>("discover_runtimes"),
  databases: () => invoke<Databases>("databases_status"),
  planDatabase: (packageId: string, port: number) => invoke<DbCreatePlan>("database_plan_create", { packageId, port }),
  createDatabase: (plan: DbCreatePlan) => invoke<Databases>("database_create", { plan }),
  startDatabase: (instanceId: string) => invoke<Databases>("database_start", { instanceId }),
  stopDatabase: (instanceId: string) => invoke<Databases>("database_stop", { instanceId }),
  addDatabase: (instanceId: string, projectId: string, name: string) => invoke<Databases>("database_add", { instanceId, projectId, name }),
  checkDatabase: (projectId: string, connectionId: string | null) => invoke<Databases>("database_check", { projectId, connectionId }),
  startDatabaseTransfer: (projectId: string, transfer: DatabaseTransfer) => invoke<Task>("start_database_transfer", { projectId, transfer }),
  databaseCredentials: (projectId: string, connectionId: string) => invoke<DbCredentials>("database_credentials", { projectId, connectionId }),
  copyDatabaseCredential: (projectId: string, connectionId: string, url: boolean) => invokeNative<void>("database_copy", { projectId, connectionId, url }),
  databaseMappings: (projectId: string) => invoke<DbMapping[]>("database_mappings", { projectId }),
  previewDatabaseDotenv: (projectId: string, serviceId: string) => invoke<DbDotenvPreview>("database_preview_dotenv", { projectId, serviceId }),
  applyDatabaseDotenv: (projectId: string, serviceId: string, reviewId: string) => invoke<number>("database_apply_dotenv", { projectId, serviceId, reviewId }),
  addDatabaseMapping: (projectId: string, mapping: DbMapping) => invoke<DbMapping[]>("database_add_mapping", { projectId, mapping }),
  removeDatabaseMapping: (projectId: string, serviceId: string, variable: string) => invoke<DbMapping[]>("database_remove_mapping", { projectId, serviceId, variable }),
  attachDatabase: (input: {
    projectId: string;
    engine: string;
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  }) => invoke<Databases>("database_attach", input),
  detachDatabase: (projectId: string, connectionId: string) =>
    invoke<Databases>("database_detach", { projectId, connectionId }),
  useSqlite: (projectId: string, path: string) => invoke<Databases>("sqlite_use", { projectId, path }),
  diagnostics: () => invoke<string>("export_diagnostics"),
  updates: () => invoke<UpdateNotice[]>("list_updates"),
  previewCleanup: () => invoke<CleanupReview>("preview_cleanup"),
  applyCleanup: (selected: CleanupSelection[]) => invoke<CleanupResult>("apply_cleanup", { selected }),
  settingsPaths: () => invoke<{ dataDir: string; logsDir: string }>("settings_paths"),
  settingsPathAction: (location: SettingsPath, copy: boolean) => invokeNative<void>("settings_path_action", { location, copy }),
  settingsBuildInfo: (connected: boolean) => invoke<SettingsBuildInfo>("settings_build_info", { connected }),
  saveDiagnostics: (report: string) => invokeNative<string | null>("save_diagnostics", { report }),
  caches: () => invoke<CacheStatus>("caches_status"),
  createCache: (packageId: string, port: number) => invoke<CacheInstance[]>("cache_create", { packageId, port }),
  startCache: (instanceId: string) => invoke<CacheInstance[]>("cache_start", { instanceId }),
  stopCache: (instanceId: string) => invoke<CacheInstance[]>("cache_stop", { instanceId }),
  forgetCache: (instanceId: string) => invoke<CacheInstance[]>("cache_forget", { instanceId }),
  probeMemcached: (address: string, port: number) => invoke<MemcachedProbe>("memcached_probe", { address, port }),
};
