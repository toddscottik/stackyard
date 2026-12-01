//! The shared Apache process. Configuration is generated under the data directory
//! and checked with `httpd -t` before it replaces the running file.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use stackyard_core::web_settings::{CertificatePlan, Change, Detail, HostsPlan, Review};
use stackyard_core::{
    accept_listen_port, create_ca, issue_leaf, label_resolves_to_loopback, load_project_manifest,
    module_directory, render_httpd, require_free, site_root, upstream_for, Error, HttpdSpec,
    ListenPorts, Manifest, Material, Outcome, ProjectRecord, PublicationRecord, Result, SiteKind,
    SiteView, Store, Upstream, VirtualSite, DEFAULT_HTTPS_PORT, DEFAULT_HTTP_PORT, RESTART_IMPACT,
};

use crate::group::{self, GroupProcess};

const STATE_FILE: &str = "state.txt";

pub struct Front {
    data_dir: PathBuf,
    running: Mutex<Option<GroupProcess>>,
    orphan: Mutex<Option<(u32, String)>>,
    applied: Mutex<Option<AppliedRoutes>>,
}

struct AppliedRoutes {
    ports: ListenPorts,
    upstream: HashMap<String, Upstream>,
}

impl Front {
    pub fn new(data_dir: PathBuf) -> Self {
        let front = Self {
            data_dir,
            running: Mutex::new(None),
            orphan: Mutex::new(None),
            applied: Mutex::new(None),
        };
        front.note_orphan();
        front
    }

    pub fn shutdown(&self) {
        self.stop_owned();
    }

    pub fn status(&self) -> Result<Outcome> {
        self.view()
    }

    pub fn publish(&self, project_id: &str) -> Result<Outcome> {
        let (project, manifest) = load_project_manifest(&self.data_dir, project_id)?;
        self.publish_manifest(project, manifest)
    }

    pub fn publish_reviewed(&self, project_id: &str, revision: &str) -> Result<Outcome> {
        let store = Store::open(&self.data_dir)?;
        let (project, manifest) =
            stackyard_core::configuration::reviewed_site_manifest(&store, project_id, revision)?;
        self.publish_manifest(project, manifest)
    }

    fn publish_manifest(&self, project: ProjectRecord, manifest: Manifest) -> Result<Outcome> {
        let site = manifest
            .site
            .as_ref()
            .ok_or_else(|| Error::InvalidManifest {
                detail: "this project has no [site] table".to_string(),
            })?;
        // Validate the requested route before compiling the previously published sites.
        upstream_for(&manifest, Path::new(&project.root), None)?;
        let (mode, service_id, static_dir) = match &site.kind {
            SiteKind::Proxy { service_id } => ("proxy", service_id.clone(), String::new()),
            SiteKind::Static { root } => ("static", String::new(), root.clone()),
            SiteKind::Php { service_id, root } => ("php", service_id.clone(), root.clone()),
        };
        let store = Store::open(&self.data_dir)?;
        if store
            .list_publications()?
            .iter()
            .any(|row| row.host == site.host && row.project_id != project.id)
        {
            return Err(Error::InvalidMessage(format!(
                "{} is already published by another project",
                site.host
            )));
        }
        let record = PublicationRecord {
            project_id: project.id.clone(),
            host: site.host.clone(),
            mode: mode.to_string(),
            declared_port: manifest.service(&service_id).map(|service| {
                service
                    .endpoint
                    .as_ref()
                    .map_or(service.port, |endpoint| endpoint.port)
            }),
            service_id,
            static_dir,
        };
        let previous = store.list_publications()?;
        let mut rows = previous.clone();
        rows.retain(|row| row.project_id != record.project_id);
        rows.push(record.clone());
        let ports = self.ports()?;
        self.commit(&rows, &ports)?;
        if let Err(error) = store.upsert_publication(&record) {
            self.restore_publications(&previous, &ports);
            return Err(error);
        }
        store.record_event("site_publish", &project.id)?;
        self.view()
    }

    pub fn unpublish(&self, project_id: &str) -> Result<Outcome> {
        let store = Store::open(&self.data_dir)?;
        if store.get_project(project_id)?.is_none() {
            return Err(Error::ProjectNotFound {
                id: project_id.to_string(),
            });
        }
        let previous = store.list_publications()?;
        let rows: Vec<_> = previous
            .iter()
            .filter(|row| row.project_id != project_id)
            .cloned()
            .collect();
        if previous.len() == rows.len() {
            return self.view();
        }
        let ports = self.ports()?;
        if rows.is_empty() {
            self.clear_live();
        } else {
            self.commit(&rows, &ports)?;
        }
        if let Err(error) = store.delete_publication(project_id) {
            self.restore_publications(&previous, &ports);
            return Err(error);
        }
        store.record_event("site_unpublish", project_id)?;
        self.view()
    }

    pub fn restart(&self) -> Result<Outcome> {
        let rows = Store::open(&self.data_dir)?.list_publications()?;
        if rows.is_empty() {
            return Err(Error::InvalidMessage(
                "no site is published, so Apache is not running".to_string(),
            ));
        }
        self.commit(&rows, &self.ports()?)?;
        self.view()
    }

    pub fn set_ports(&self, http_port: u16, https_port: u16) -> Result<Outcome> {
        let (current, next) = self.review_ports(http_port, https_port)?;
        if next == current {
            return self.view();
        }
        let store = Store::open(&self.data_dir)?;
        let rows = store.list_publications()?;
        let running = !rows.is_empty() && self.active_pid()?.is_some();
        if running {
            self.commit(&rows, &next)?;
        }
        if let Err(error) = store.put_front_ports(next.http, next.https) {
            if running {
                self.restore_publications(&rows, &current);
            }
            return Err(error);
        }
        self.view()
    }

    fn review_ports(&self, http_port: u16, https_port: u16) -> Result<(ListenPorts, ListenPorts)> {
        let http = accept_listen_port(http_port)?;
        let https = accept_listen_port(https_port)?;
        if http == https {
            return Err(Error::InvalidMessage(
                "The HTTP and HTTPS ports must be different.".into(),
            ));
        }
        let current = self.ports()?;
        let next = ListenPorts { http, https };
        if next != current {
            self.check_new_ports(&next, &current)?;
        }
        Ok((current, next))
    }

    fn port_review(&self, http_port: u16, https_port: u16) -> Result<Review> {
        let (current, next) = self.review_ports(http_port, https_port)?;
        let rows = Store::open(&self.data_dir)?.list_publications()?;
        let pid = self.active_pid()?;
        Review::new(
            Detail::Ports {
                current_http_port: current.http,
                current_https_port: current.https,
                http_port: next.http,
                https_port: next.https,
                site_count: rows.len(),
                reload: pid.is_some() && next != current && !rows.is_empty(),
            },
            (
                pid,
                rows.iter()
                    .map(|row| (&row.project_id, &row.host))
                    .collect::<Vec<_>>(),
            ),
        )
    }

    pub fn preview_web_change(&self, change: &Change) -> Result<Outcome> {
        let review = match change {
            Change::Ports {
                http_port,
                https_port,
            } => self.port_review(*http_port, *https_port)?,
            Change::Hosts { path, remove } => {
                self.hosts_plan(path.as_deref().map(Path::new), *remove)?
                    .review
            }
            Change::Certificate { directory, remove } => {
                self.certificate_plan(directory.as_deref().map(Path::new), *remove)?
                    .review
            }
        };
        Ok(Outcome::WebChangeReview { review })
    }

    pub fn apply_web_change(&self, change: &Change, revision: &str) -> Result<Outcome> {
        match change {
            Change::Ports {
                http_port,
                https_port,
            } => {
                self.port_review(*http_port, *https_port)?
                    .require(revision)?;
                self.set_ports(*http_port, *https_port)
            }
            Change::Hosts { path, remove } => {
                let plan = self.hosts_plan(path.as_deref().map(Path::new), *remove)?;
                plan.review.require(revision)?;
                plan.apply()?;
                self.view()
            }
            Change::Certificate { directory, remove } => {
                let directory = directory.as_deref().map(Path::new);
                let plan = self.certificate_plan(directory, *remove)?;
                plan.review.require(revision)?;
                plan.apply()?;
                self.record_certificate_change(directory, *remove)
            }
        }
    }

    fn hosts_plan(&self, path: Option<&Path>, remove: bool) -> Result<HostsPlan> {
        let mut desired = Vec::new();
        if !remove {
            let resolves = label_resolves_to_loopback("stackyard.localhost");
            for row in Store::open(&self.data_dir)?.list_publications()? {
                if row.host.ends_with(".test") || (row.host.ends_with(".localhost") && !resolves) {
                    desired.push(row.host);
                }
            }
        }
        HostsPlan::preview(path, &desired)
    }

    fn certificate_plan(&self, directory: Option<&Path>, remove: bool) -> Result<CertificatePlan> {
        CertificatePlan::preview(&self.cert_dir().join("ca.pem"), directory, remove)
    }

    fn record_certificate_change(&self, directory: Option<&Path>, remove: bool) -> Result<Outcome> {
        if let Some(directory) = directory {
            let event = if remove {
                "trust_remove"
            } else {
                "trust_install"
            };
            Store::open(&self.data_dir)?.record_event(event, &directory.display().to_string())?;
        }
        self.view()
    }

    pub fn trust_install(&self, directory: &Path) -> Result<Outcome> {
        if !directory.is_dir() {
            return Err(Error::InvalidMessage(format!(
                "{} is not a directory",
                directory.display()
            )));
        }
        self.ensure_ca()?;
        self.certificate_plan(Some(directory), false)?.apply()?;
        self.record_certificate_change(Some(directory), false)
    }

    pub fn trust_remove(&self, directory: &Path) -> Result<Outcome> {
        self.certificate_plan(Some(directory), true)?.apply()?;
        self.record_certificate_change(Some(directory), true)
    }

    pub fn write_hosts(&self, path: &Path) -> Result<Outcome> {
        self.hosts_plan(Some(path), false)?.apply()?;
        self.view()
    }

    /// Replace the live config only when `httpd -t` accepts `text`.
    pub fn install_config_text(&self, text: &str) -> Result<()> {
        self.swap_and_reload(text, &self.ports()?)
    }

    fn clear_live(&self) {
        self.stop_owned();
        *self.applied.lock().expect("applied Apache routes") = None;
        let _ = fs::remove_file(self.apache_dir().join("httpd.conf"));
    }

    fn restore_publications(&self, rows: &[PublicationRecord], ports: &ListenPorts) {
        if rows.is_empty() {
            self.clear_live();
        } else if let Err(error) = self.commit(rows, ports) {
            eprintln!("restore Apache publications: {error}");
        }
    }

    fn commit(&self, rows: &[PublicationRecord], ports: &ListenPorts) -> Result<()> {
        let (text, upstream) = self.render(rows, ports)?;
        self.swap_and_reload(&text, ports)?;
        *self.applied.lock().expect("applied Apache routes") = Some(AppliedRoutes {
            ports: ports.clone(),
            upstream,
        });
        Ok(())
    }

    fn check_new_ports(&self, ports: &ListenPorts, current: &ListenPorts) -> Result<()> {
        let active = self.active_pid()?.is_some();
        for port in [ports.http, ports.https] {
            if !active || (port != current.http && port != current.https) {
                require_free(port)?;
            }
        }
        Ok(())
    }

    fn swap_and_reload(&self, text: &str, ports: &ListenPorts) -> Result<()> {
        let httpd = self.httpd_binary()?;
        let dir = self.apache_dir();
        fs::create_dir_all(dir.join("logs"))
            .map_err(|source| Error::io("create apache log dir", source))?;
        fs::create_dir_all(dir.join("empty"))
            .map_err(|source| Error::io("create default site", source))?;
        let candidate = dir.join("candidate.conf");
        let live = dir.join("httpd.conf");
        let previous = dir.join("previous.conf");
        let previous_ports = self
            .applied
            .lock()
            .expect("applied Apache routes")
            .as_ref()
            .map(|applied| applied.ports.clone())
            .unwrap_or(self.ports()?);
        self.check_new_ports(ports, &previous_ports)?;
        fs::write(&candidate, text)
            .map_err(|source| Error::io("write candidate config", source))?;
        if let Err(err) = syntax_ok(&httpd, &candidate) {
            let _ = fs::remove_file(&candidate);
            return Err(err);
        }
        let was_active = self.active_pid()?.is_some();
        let had_live = live.is_file();
        if had_live {
            fs::copy(&live, &previous)
                .map_err(|source| Error::io("keep previous config", source))?;
        }
        if let Err(source) = fs::rename(&candidate, &live) {
            let _ = fs::remove_file(&candidate);
            return Err(Error::io("install apache config", source));
        }
        if let Err(error) = self.reload(&httpd, &live, ports) {
            if had_live {
                fs::copy(&previous, &live)
                    .map_err(|source| Error::io("restore previous Apache config", source))?;
                if was_active {
                    self.reload(&httpd, &live, &previous_ports)
                        .map_err(|rollback| {
                            Error::OperationFailed(format!(
                                "{error} Apache rollback failed: {rollback}"
                            ))
                        })?;
                }
            } else {
                let _ = fs::remove_file(&live);
            }
            return Err(error);
        }
        Ok(())
    }

    fn reload(&self, httpd: &Path, conf: &Path, ports: &ListenPorts) -> Result<()> {
        self.stop_owned();
        require_free(ports.http)?;
        require_free(ports.https)?;
        let pid_file = self.apache_dir().join("logs").join("httpd.pid");
        let _ = fs::remove_file(&pid_file);
        let log = self.data_dir.join("logs").join("apache.log");
        if let Some(parent) = log.parent() {
            fs::create_dir_all(parent)
                .map_err(|source| Error::io("create engine log dir", source))?;
        }
        let cwd = httpd.parent().unwrap_or(httpd);
        let mut process = group::spawn_grouped(
            httpd,
            &[
                "-D".to_string(),
                "FOREGROUND".to_string(),
                "-f".to_string(),
                conf.display().to_string(),
            ],
            cwd,
            &[],
            &log,
        )?;
        let started = Instant::now();
        let mut opened = false;
        while started.elapsed() < Duration::from_secs(8) {
            match process.child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => {}
                Err(source) => {
                    process.request_stop();
                    let _ = process.wait_timeout(Duration::from_secs(3));
                    return Err(Error::io("check Apache startup", source));
                }
            }
            let owned_pid = fs::read_to_string(&pid_file)
                .ok()
                .and_then(|text| text.trim().parse::<u32>().ok());
            if owned_pid == Some(process.pid)
                && TcpStream::connect(("127.0.0.1", ports.http)).is_ok()
                && TcpStream::connect(("127.0.0.1", ports.https)).is_ok()
            {
                opened = true;
                break;
            }
            thread::sleep(Duration::from_millis(40));
        }
        if !opened {
            process.request_stop();
            let _ = process.wait_timeout(Duration::from_secs(3));
            let detail = fs::read_to_string(self.apache_dir().join("logs").join("error.log"))
                .unwrap_or_default();
            let tail: String = detail
                .chars()
                .rev()
                .take(1200)
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            return Err(Error::InvalidMessage(format!(
                "Apache did not open loopback ports {} and {}. {tail}",
                ports.http, ports.https
            )));
        }
        if let Err(source) = fs::write(
            self.apache_dir().join(STATE_FILE),
            format!("{} {}", process.pid, process.identity),
        ) {
            process.request_stop();
            let _ = process.wait_timeout(Duration::from_secs(3));
            return Err(Error::io("record apache identity", source));
        }
        *self.orphan.lock().expect("orphan") = None;
        *self.running.lock().expect("apache") = Some(process);
        Ok(())
    }

    fn render(
        &self,
        rows: &[PublicationRecord],
        ports: &ListenPorts,
    ) -> Result<(String, HashMap<String, Upstream>)> {
        let httpd = self.httpd_binary()?;
        let module_dir = module_directory(&httpd).ok_or_else(|| {
            Error::InvalidMessage(format!(
                "Apache modules were not found next to {}",
                httpd.display()
            ))
        })?;
        let modules = load_lines(
            &httpd,
            &module_dir,
            rows.iter().any(|row| row.mode == "php"),
        )?;
        let dir = self.apache_dir();
        let cert_dir = self.cert_dir();
        fs::create_dir_all(&cert_dir).map_err(|source| Error::io("create cert dir", source))?;
        let ca = self.ensure_ca()?;
        issue_to_disk(&ca, &cert_dir, "default.localhost")?;
        let mut sites = Vec::new();
        let mut routes = HashMap::new();
        let store = Store::open(&self.data_dir)?;
        for row in rows {
            let Some(project) = store.get_project(&row.project_id)? else {
                continue;
            };
            issue_to_disk(&ca, &cert_dir, &row.host)?;
            let upstream = self.published_upstream(&store, row, Path::new(&project.root));
            routes.insert(row.project_id.clone(), upstream.clone());
            sites.push(VirtualSite {
                host: row.host.clone(),
                upstream,
            });
        }
        let mime = mime_types(&httpd);
        let text = render_httpd(&HttpdSpec {
            server_root: dir.clone(),
            module_dir,
            modules,
            mime_types: mime,
            ports: ports.clone(),
            log_dir: dir.join("logs"),
            empty_dir: dir.join("empty"),
            cert_dir,
            sites,
        })?;
        Ok((text, routes))
    }

    fn published_upstream(&self, store: &Store, row: &PublicationRecord, root: &Path) -> Upstream {
        if row.mode == "static" {
            return site_root(root, &row.static_dir)
                .map_or(Upstream::Unavailable, |root| Upstream::Static { root });
        }
        let fallback = row.declared_port.or_else(|| {
            // Older records use their saved service identifier for fixed-port compatibility.
            let (_, manifest) = load_project_manifest(&self.data_dir, &row.project_id).ok()?;
            let service = manifest.service(&row.service_id)?;
            Some(
                service
                    .endpoint
                    .as_ref()
                    .map_or(service.port, |endpoint| endpoint.port),
            )
        });
        let port = fallback
            .filter(|port| *port >= 1024)
            .or_else(|| live_port(store, &row.project_id, &row.service_id));
        match (row.mode.as_str(), port) {
            ("php", Some(port)) => {
                site_root(root, &row.static_dir).map_or(Upstream::Unavailable, |root| {
                    Upstream::FastCgi { port, root }
                })
            }
            ("proxy", Some(port)) => Upstream::Proxy { port },
            _ => Upstream::Unavailable,
        }
    }

    fn running_pid(&self) -> Result<Option<u32>> {
        let mut slot = self.running.lock().expect("apache");
        let Some(process) = slot.as_mut() else {
            return Ok(None);
        };
        if process
            .child
            .try_wait()
            .map_err(|source| Error::io("check Apache state", source))?
            .is_none()
        {
            Ok(Some(process.pid))
        } else {
            *slot = None;
            let _ = fs::remove_file(self.apache_dir().join(STATE_FILE));
            Ok(None)
        }
    }

    fn orphan_pid(&self) -> Option<u32> {
        self.orphan
            .lock()
            .expect("orphan")
            .as_ref()
            .filter(|(pid, identity)| {
                group::process_identity(*pid).as_deref() == Some(identity.as_str())
            })
            .map(|(pid, _)| *pid)
    }

    fn active_pid(&self) -> Result<Option<u32>> {
        Ok(self.running_pid()?.or_else(|| self.orphan_pid()))
    }

    fn view(&self) -> Result<Outcome> {
        let ports = self.ports()?;
        let store = Store::open(&self.data_dir)?;
        let running_pid = self.running_pid()?;
        let (state, pid) = if let Some(pid) = running_pid {
            ("running", Some(pid))
        } else if let Some(pid) = self.orphan_pid() {
            ("orphaned", Some(pid))
        } else {
            ("stopped", None)
        };
        let applied = self.applied.lock().expect("applied Apache routes");
        let routes = applied.as_ref().filter(|_| running_pid.is_some());
        let mut sites = Vec::new();
        for row in store.list_publications()? {
            let route = routes.and_then(|value| value.upstream.get(&row.project_id));
            let (upstream, routed_port) = match route {
                Some(Upstream::Proxy { port }) => (format!("127.0.0.1:{port}"), Some(*port)),
                Some(Upstream::FastCgi { port, .. }) => {
                    (format!("fcgi://127.0.0.1:{port}"), Some(*port))
                }
                Some(Upstream::Static { .. }) => (row.static_dir.clone(), None),
                Some(Upstream::Unavailable) => ("No upstream is routed (503)".into(), None),
                None => ("No active route confirmed".into(), None),
            };
            let live = live_port(&store, &row.project_id, &row.service_id);
            let route_changed = row.mode != "static"
                && running_pid.is_some()
                && live.is_some()
                && live != routed_port;
            sites.push(SiteView {
                project_id: row.project_id,
                host: row.host.clone(),
                mode: row.mode,
                upstream,
                service_id: row.service_id,
                document_root: row.static_dir,
                declared_port: row.declared_port,
                route_changed,
                http_url: format!("http://{}:{}/", row.host, ports.http),
                https_url: format!("https://{}:{}/", row.host, ports.https),
            });
        }
        Ok(Outcome::Front {
            state: state.into(),
            pid,
            http_port: ports.http,
            https_port: ports.https,
            restart_impact: RESTART_IMPACT.to_string(),
            ca_path: stackyard_core::plain_path(self.cert_dir().join("ca.pem"))
                .display()
                .to_string(),
            resolves_localhost: label_resolves_to_loopback("stackyard.localhost"),
            sites,
        })
    }

    fn ports(&self) -> Result<ListenPorts> {
        let store = Store::open(&self.data_dir)?;
        Ok(ListenPorts {
            http: read_port(&store, "http_port", DEFAULT_HTTP_PORT)?,
            https: read_port(&store, "https_port", DEFAULT_HTTPS_PORT)?,
        })
    }

    fn ensure_ca(&self) -> Result<Material> {
        let dir = self.cert_dir();
        fs::create_dir_all(&dir).map_err(|source| Error::io("create cert dir", source))?;
        let cert_path = dir.join("ca.pem");
        let key_path = dir.join("ca.key");
        if cert_path.is_file() && key_path.is_file() {
            return Ok(Material {
                cert_pem: fs::read_to_string(&cert_path)
                    .map_err(|source| Error::io("read CA certificate", source))?,
                key_pem: fs::read_to_string(&key_path)
                    .map_err(|source| Error::io("read CA key", source))?,
            });
        }
        let created = create_ca()?;
        write_secret(&key_path, &created.key_pem)?;
        fs::write(&cert_path, &created.cert_pem)
            .map_err(|source| Error::io("write CA certificate", source))?;
        Ok(created)
    }

    fn httpd_binary(&self) -> Result<PathBuf> {
        let store = Store::open(&self.data_dir)?;
        let Some(id) = store.get_selection(stackyard_core::DEFAULT_PROJECT, "apache")? else {
            return Err(Error::InvalidMessage(
                "no Apache is selected. Record an existing httpd, or install the Windows catalog package"
                    .to_string(),
            ));
        };
        let Some(package) = store.get_package(&id)? else {
            return Err(Error::PackageNotFound { id });
        };
        let path = PathBuf::from(package.launch);
        if !path.is_file() {
            return Err(Error::ProbeFailed {
                path,
                detail: "Apache executable is missing".to_string(),
            });
        }
        Ok(path)
    }

    fn apache_dir(&self) -> PathBuf {
        self.data_dir.join("apache")
    }

    fn cert_dir(&self) -> PathBuf {
        self.data_dir.join("certs")
    }

    fn note_orphan(&self) {
        let path = self.apache_dir().join(STATE_FILE);
        let Ok(text) = fs::read_to_string(path) else {
            return;
        };
        let mut parts = text.split_whitespace();
        let Some(pid) = parts.next().and_then(|value| value.parse().ok()) else {
            return;
        };
        let Some(identity) = parts.next() else {
            return;
        };
        if group::process_identity(pid).as_deref() == Some(identity) {
            *self.orphan.lock().expect("orphan") = Some((pid, identity.to_string()));
        }
    }

    fn stop_owned(&self) {
        if let Some(mut process) = self.running.lock().expect("apache").take() {
            process.request_stop();
            let _ = process.wait_timeout(Duration::from_secs(3));
        }
        if let Some((pid, identity)) = self.orphan.lock().expect("orphan").take() {
            group::stop_recorded(pid, pid, &identity);
        }
        let _ = fs::remove_file(self.apache_dir().join(STATE_FILE));
    }
}

fn read_port(store: &Store, key: &str, default: u16) -> Result<u16> {
    match store.get(key)? {
        Some(value) => {
            let port = value
                .parse::<u16>()
                .map_err(|_| Error::InvalidMessage(format!("setting {key} is not a port")))?;
            accept_listen_port(port)
        }
        None => Ok(default),
    }
}

fn live_port(store: &Store, project_id: &str, service_id: &str) -> Option<u16> {
    let rows = store.list_processes(project_id).ok()?;
    let row = rows.iter().find(|row| row.service_id == service_id)?;
    if !matches!(row.state.as_str(), "running" | "starting") {
        return None;
    }
    let port = u16::try_from(row.port?).ok()?;
    (port >= 1024).then_some(port)
}

fn issue_to_disk(ca: &Material, dir: &Path, host: &str) -> Result<()> {
    let cert = dir.join(format!("{host}.pem"));
    let key = dir.join(format!("{host}.key"));
    if cert.is_file() && key.is_file() {
        return Ok(());
    }
    let leaf = issue_leaf(ca, host)?;
    write_secret(&key, &leaf.key_pem)?;
    fs::write(cert, leaf.cert_pem).map_err(|source| Error::io("write leaf certificate", source))?;
    Ok(())
}

fn write_secret(path: &Path, text: &str) -> Result<()> {
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
        .map_err(|source| Error::io("create private key", source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    file.write_all(text.as_bytes())
        .map_err(|source| Error::io("write private key", source))?;
    Ok(())
}

fn mime_types(httpd: &Path) -> Option<PathBuf> {
    let packaged = httpd
        .parent()
        .and_then(|bin| bin.parent())
        .map(|root| root.join("conf").join("mime.types"));
    if let Some(path) = packaged {
        if path.is_file() {
            return Some(path);
        }
    }
    [
        PathBuf::from("/etc/mime.types"),
        PathBuf::from("/etc/apache2/mime.types"),
    ]
    .into_iter()
    .find(|path| path.is_file())
}

fn load_lines(httpd: &Path, module_dir: &Path, php_sites: bool) -> Result<Vec<(String, String)>> {
    let output = Command::new(httpd)
        .arg("-l")
        .output()
        .map_err(|source| Error::io("list compiled Apache modules", source))?;
    let compiled = String::from_utf8_lossy(&output.stdout).to_string()
        + &String::from_utf8_lossy(&output.stderr);
    let mpm = if cfg!(windows) {
        ("mpm_winnt_module", "mod_mpm_winnt.so", "mpm_winnt")
    } else {
        ("mpm_event_module", "mod_mpm_event.so", "mpm_event")
    };
    let modules = [
        mpm,
        ("unixd_module", "mod_unixd.so", "mod_unixd"),
        ("log_config_module", "mod_log_config.so", "mod_log_config"),
        ("authn_core_module", "mod_authn_core.so", "mod_authn_core"),
        ("authz_core_module", "mod_authz_core.so", "mod_authz_core"),
        ("authz_host_module", "mod_authz_host.so", "mod_authz_host"),
        ("mime_module", "mod_mime.so", "mod_mime"),
        ("alias_module", "mod_alias.so", "mod_alias"),
        ("dir_module", "mod_dir.so", "mod_dir"),
        ("rewrite_module", "mod_rewrite.so", "mod_rewrite"),
        ("proxy_module", "mod_proxy.so", "mod_proxy.c"),
        ("proxy_http_module", "mod_proxy_http.so", "mod_proxy_http"),
        ("proxy_fcgi_module", "mod_proxy_fcgi.so", "mod_proxy_fcgi"),
        (
            "proxy_wstunnel_module",
            "mod_proxy_wstunnel.so",
            "mod_proxy_wstunnel",
        ),
        ("headers_module", "mod_headers.so", "mod_headers"),
        ("filter_module", "mod_filter.so", "mod_filter"),
        ("setenvif_module", "mod_setenvif.so", "mod_setenvif"),
        (
            "socache_shmcb_module",
            "mod_socache_shmcb.so",
            "mod_socache_shmcb",
        ),
        ("ssl_module", "mod_ssl.so", "mod_ssl"),
    ];
    let required = [
        "log_config_module",
        "mime_module",
        "proxy_module",
        "proxy_http_module",
        "ssl_module",
        "rewrite_module",
        "headers_module",
        "authz_core_module",
    ];
    let mut loaded = Vec::new();
    for (name, file, hint) in modules {
        if name == "proxy_fcgi_module" && !php_sites {
            continue;
        }
        if compiled.contains(hint) {
            continue;
        }
        let path = module_dir.join(file);
        if path.is_file() {
            loaded.push((name.to_string(), file.to_string()));
        } else if required.contains(&name) || (php_sites && name == "proxy_fcgi_module") {
            return Err(Error::InvalidMessage(format!(
                "required Apache module {file} is missing from {}",
                module_dir.display()
            )));
        }
    }
    Ok(loaded)
}

fn syntax_ok(httpd: &Path, conf: &Path) -> Result<()> {
    let output = Command::new(httpd)
        .arg("-t")
        .arg("-f")
        .arg(conf)
        .output()
        .map_err(|source| Error::io("check apache config", source))?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    if output.status.success() && text.contains("Syntax OK") {
        Ok(())
    } else {
        Err(Error::InvalidMessage(format!(
            "Apache refused the new config, so the previous sites were left in place. {text}"
        )))
    }
}
