//! Native Site workflow with explicitly selected, already-installed runtimes.

use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::Duration;

use stackyard_core::configuration::{ConfigSite, SiteInspection};
use stackyard_core::{roundtrip, Command as Request, Outcome};

struct Fixture {
    root: PathBuf,
    data: PathBuf,
    engine: Option<thread::JoinHandle<stackyard_core::Result<()>>>,
}

impl Fixture {
    async fn start() -> Self {
        let root = stackyard_core::disposable_dir("site-workflow");
        let data = stackyard_core::prepare_data_dir(&root.join("engine")).unwrap();
        let owned = data.clone();
        let engine = thread::spawn(move || stackyard_engine::serve(&owned));
        let fixture = Self {
            root,
            data,
            engine: Some(engine),
        };
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while roundtrip(&fixture.data, Request::FrontStatus)
            .await
            .is_err()
        {
            assert!(
                tokio::time::Instant::now() < deadline,
                "engine did not start"
            );
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        fixture
    }

    async fn call(&self, request: Request) -> Outcome {
        roundtrip(&self.data, request).await.unwrap()
    }

    async fn record(&self, role: &str, path: &Path) {
        self.call(Request::UseExisting {
            role: role.into(),
            path: path.display().to_string(),
        })
        .await;
    }

    async fn import(&self, name: &str, manifest: &str, files: &[(&str, &str)]) -> PathBuf {
        let path = self.root.join(name);
        fs::create_dir_all(&path).unwrap();
        fs::write(path.join("stackyard.toml"), manifest).unwrap();
        for (name, content) in files {
            let target = path.join(name);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, content).unwrap();
        }
        self.call(Request::ImportProject {
            path: path.display().to_string(),
        })
        .await;
        path
    }

    async fn inspect(&self, project: &str) -> SiteInspection {
        let Outcome::SiteInspection { inspection } = self
            .call(Request::InspectProjectSite {
                project_id: project.into(),
            })
            .await
        else {
            panic!("expected a site configuration");
        };
        inspection
    }

    async fn publish(&self, project: &str, revision: &str) -> Outcome {
        self.call(Request::PublishReviewedSite {
            project_id: project.into(),
            revision: revision.into(),
        })
        .await
    }

    async fn start_project(&self, id: &str) {
        self.call(Request::StartProject {
            project_id: id.into(),
        })
        .await;
        let deadline = tokio::time::Instant::now() + Duration::from_secs(12);
        loop {
            let Outcome::Project { project } = self
                .call(Request::ProjectStatus {
                    project_id: id.into(),
                })
                .await
            else {
                panic!("expected project status");
            };
            if project
                .services
                .iter()
                .all(|service| service.state == "running")
            {
                return;
            }
            assert!(
                project
                    .services
                    .iter()
                    .all(|service| service.state != "failed"),
                "{project:?}"
            );
            assert!(tokio::time::Instant::now() < deadline, "{project:?}");
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if thread::panicking() {
            for path in ["apache/logs/error.log", "logs/apache.log"] {
                if let Ok(log) = fs::read_to_string(self.data.join(path)) {
                    for line in log
                        .lines()
                        .rev()
                        .take(12)
                        .collect::<Vec<_>>()
                        .into_iter()
                        .rev()
                    {
                        eprintln!("{path}: {line}");
                    }
                }
            }
        }
        let data = self.data.clone();
        let _ = thread::spawn(move || {
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .unwrap();
            let _ = runtime.block_on(roundtrip(&data, Request::Stop));
        })
        .join();
        if let Some(engine) = self.engine.take() {
            let _ = engine.join();
        }
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn request(host: &str, port: u16, path: &str, ca: Option<&Path>, extra: &[&str]) -> String {
    String::from_utf8(request_bytes(host, port, path, ca, extra)).unwrap()
}

fn request_bytes(host: &str, port: u16, path: &str, ca: Option<&Path>, extra: &[&str]) -> Vec<u8> {
    let scheme = if ca.is_some() { "https" } else { "http" };
    let mut curl = Command::new("curl");
    curl.args([
        "--noproxy",
        "*",
        "--silent",
        "--show-error",
        "--max-time",
        "4",
        "--resolve",
    ])
    .arg(format!("{host}:{port}:127.0.0.1"));
    if let Some(ca) = ca {
        curl.arg("--cacert").arg(ca);
    }
    let output = curl
        .args(extra)
        .arg(format!("{scheme}://{host}:{port}{path}"))
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "curl {path}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    output.stdout
}

#[tokio::test]
async fn native_site_edits_apply_independently_of_live_apache_routes() {
    let (Some(apache), Some(node), Some(python)) = (
        std::env::var_os("STACKYARD_TEST_APACHE"),
        std::env::var_os("STACKYARD_TEST_SCOPE_NODE"),
        std::env::var_os("STACKYARD_TEST_SCOPE_PYTHON"),
    ) else {
        eprintln!(
            "Native site workflow requires explicitly selected Apache, Node and Python fixtures."
        );
        return;
    };
    let fixture = Fixture::start().await;
    fixture.record("apache", Path::new(&apache)).await;
    fixture.record("node", Path::new(&node)).await;
    fixture.record("python", Path::new(&python)).await;
    let reserve = || TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let pair = [reserve(), reserve()];
    let http = pair[0].local_addr().unwrap().port();
    let https = pair[1].local_addr().unwrap().port();
    drop(pair);
    fixture
        .call(Request::SetFrontPorts {
            http_port: http,
            https_port: https,
        })
        .await;

    fixture
        .import(
            "static-site",
            "schema = 1\nname = \"static-site\"\n[site]\nroot = \"public\"\n",
            &[
                ("public/index.html", "static-start"),
                ("public/rewrite.txt", "static-rewrite"),
                (
                    "public/.htaccess",
                    "RewriteEngine On\nRewriteRule ^routed$ rewrite.txt [L]\n",
                ),
            ],
        )
        .await;
    let static_site = fixture.inspect("static-site").await;
    let boot = fixture.publish("static-site", &static_site.revision).await;
    let Outcome::Front { state, ca_path, .. } = boot else {
        panic!("expected Apache status")
    };
    assert_eq!(state, "running");
    let ca = Path::new(&ca_path);
    assert!(stackyard_engine::Front::new(fixture.data.clone())
        .install_config_text("Listen invalid\n")
        .is_err());
    assert!(
        request("static-site.localhost", https, "/routed", Some(ca), &[])
            .contains("static-rewrite")
    );

    let node_manifest = r#"schema = 2
name = "studio"
[[scope]]
id = "app"
directory = "."
runtime = "node"
manager = "npm"
lockfile_root = "."
[[service]]
id = "web"
scope = "app"
command = ["node", "server.mjs"]
endpoint = { protocol = "http", port = "auto" }
readiness = { kind = "tcp", timeout_secs = 5 }
# This comment survives Site edits
[[service]]
id = "other"
scope = "app"
command = ["node", "server.mjs"]
endpoint = { protocol = "http", port = "auto" }
readiness = { kind = "tcp", timeout_secs = 5 }
[site]
service = "web"
"#;
    let node_dir = fixture.import("studio", node_manifest, &[("server.mjs", r#"import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const port = Number(process.env.PORT);
const server = createServer((req, res) => {
  if (req.url === '/go') { res.writeHead(302, {Location: 'http://127.0.0.1:' + port + '/land'}); res.end(); return; }
  let body = '';
  req.on('data', (chunk) => body += chunk);
  req.on('end', () => res.end(process.env.STACKYARD_SERVICE + ' ' + (req.headers['x-forwarded-proto'] ?? 'direct') + ' ' + body));
});
server.on('upgrade', (req, socket) => {
  const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ' + key + '\r\n\r\n');
  socket.write(Buffer.from([0x81, 2, 111, 107]));
  setTimeout(() => socket.end(), 400);
});
server.listen(port, '127.0.0.1');
"#)]).await;
    fixture.start_project("studio").await;
    let inspected = fixture.inspect("studio").await;
    assert_eq!(inspected.services.len(), 2);
    fixture.publish("studio", &inspected.revision).await;
    assert!(request("studio.localhost", http, "/", None, &[]).contains("web http"));
    assert!(request(
        "studio.localhost",
        https,
        "/",
        Some(ca),
        &["--data-binary", "posted"]
    )
    .contains("web https posted"));
    let redirect = request("studio.localhost", https, "/go", Some(ca), &["-i"]);
    assert!(
        redirect.contains(&format!("https://studio.localhost:{https}/land")),
        "{redirect}"
    );
    let upgrade = request_bytes(
        "studio.localhost",
        http,
        "/socket",
        None,
        &[
            "--http1.1",
            "-i",
            "-H",
            "Connection: Upgrade",
            "-H",
            "Upgrade: websocket",
            "-H",
            "Sec-WebSocket-Version: 13",
            "-H",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
        ],
    );
    assert!(upgrade.starts_with(b"HTTP/1.1 101 Switching Protocols"));
    assert!(upgrade.ends_with(&[0x81, 2, b'o', b'k']));

    let next = ConfigSite {
        host: "studio-next.localhost".into(),
        handler: "proxy".into(),
        service: "other".into(),
        root: String::new(),
    };
    let Outcome::SiteInspection { inspection: saved } = fixture
        .call(Request::SaveProjectSite {
            project_id: "studio".into(),
            revision: inspected.revision.clone(),
            site: Some(next.clone()),
        })
        .await
    else {
        panic!("expected saved site");
    };
    assert!(fs::read_to_string(node_dir.join("stackyard.toml"))
        .unwrap()
        .contains("# This comment survives Site edits"));
    let stale = roundtrip(
        &fixture.data,
        Request::PublishReviewedSite {
            project_id: "studio".into(),
            revision: inspected.revision,
        },
    )
    .await;
    assert!(stale.is_err());
    assert!(request("studio.localhost", http, "/", None, &[]).contains("web http"));

    let python_manifest = r#"schema = 2
name = "python-site"
[[scope]]
id = "app"
directory = "."
runtime = "python"
manager = "pip"
lockfile_root = "."
environment = "managed"
[[service]]
id = "api"
scope = "app"
command = ["python", "server.py"]
endpoint = { protocol = "http", port = "auto" }
readiness = { kind = "tcp", timeout_secs = 5 }
[site]
service = "api"
"#;
    fixture
        .import(
            "python-site",
            python_manifest,
            &[(
                "server.py",
                r#"import http.server, os
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'python-ready')
http.server.ThreadingHTTPServer(('127.0.0.1', int(os.environ['PORT'])), Handler).serve_forever()
"#,
            )],
        )
        .await;
    fixture.start_project("python-site").await;
    let python_site = fixture.inspect("python-site").await;
    fixture.publish("python-site", &python_site.revision).await;
    assert!(request("python-site.localhost", https, "/", Some(ca), &[]).contains("python-ready"));
    assert!(request("studio.localhost", http, "/", None, &[]).contains("web http"));

    let bad_root = ConfigSite {
        host: "invalid.localhost".into(),
        handler: "static".into(),
        service: String::new(),
        root: "../outside".into(),
    };
    assert!(roundtrip(
        &fixture.data,
        Request::SaveProjectSite {
            project_id: "studio".into(),
            revision: saved.revision.clone(),
            site: Some(bad_root),
        }
    )
    .await
    .is_err());
    assert!(request("studio.localhost", http, "/", None, &[]).contains("web http"));

    let occupied = reserve();
    let held_port = occupied.local_addr().unwrap().port();
    assert!(roundtrip(
        &fixture.data,
        Request::SetFrontPorts {
            http_port: http,
            https_port: held_port
        }
    )
    .await
    .is_err());
    assert!(TcpListener::bind(("127.0.0.1", held_port)).is_err());
    assert!(
        request("static-site.localhost", https, "/routed", Some(ca), &[])
            .contains("static-rewrite")
    );

    let Outcome::Front { sites, .. } = fixture.publish("studio", &saved.revision).await else {
        panic!("expected Apache status");
    };
    let active = sites
        .iter()
        .find(|site| site.project_id == "studio")
        .unwrap();
    assert_eq!(active.service_id, "other");
    assert_eq!(
        active.http_url,
        format!("http://studio-next.localhost:{http}/")
    );
    assert_eq!(
        active.https_url,
        format!("https://studio-next.localhost:{https}/")
    );
    assert!(request("studio-next.localhost", http, "/", None, &[]).contains("other http"));
    assert!(request("studio.localhost", http, "/", None, &["-w", "%{http_code}"]).contains("404"));

    fixture
        .import(
            "php-site",
            r#"schema = 2
name = "php-site"
[[scope]]
id = "app"
directory = "."
runtime = "php"
manager = "composer"
lockfile_root = "."
[[service]]
id = "cgi"
scope = "app"
command = ["php-cgi"]
endpoint = { protocol = "fastcgi", port = "auto" }
readiness = { kind = "tcp", timeout_secs = 5 }
[site]
handler = "php"
service = "cgi"
root = "public"
"#,
            &[("public/index.php", "<?php echo 'fixture-source';")],
        )
        .await;
    let php_site = fixture.inspect("php-site").await;
    assert_eq!(php_site.services[0].handler, "php");
    fixture.publish("php-site", &php_site.revision).await;
    let no_backend = request(
        "php-site.localhost",
        https,
        "/index.php",
        Some(ca),
        &["-w", "%{http_code}"],
    );
    assert!(no_backend.ends_with("503"));
    assert!(!no_backend.contains("fixture-source"));

    fixture
        .call(Request::UnpublishProject {
            project_id: "studio".into(),
        })
        .await;
    assert!(request("python-site.localhost", https, "/", Some(ca), &[]).contains("python-ready"));
    assert_eq!(fixture.inspect("studio").await.site, Some(next));
}
