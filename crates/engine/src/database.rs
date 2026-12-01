//! Managed MySQL and PostgreSQL instances, plus project SQLite files.
//!
//! A project stop does not stop a database. An external connection has no
//! process to stop. Data directories stay outside the package tree.

use std::fs;
use std::io::Write;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use stackyard_core::database_dotenv::DotenvReviews;
use stackyard_core::{
    check_sqlite, contained_sqlite, port_is_free, random_secret, read_secret, redact,
    require_empty_data_dir, require_ident, sqlite_backup, sqlite_init, sqlite_read, sqlite_write,
    write_secret, DbCreatePlan, Error, Outcome, Result, Store, DEFAULT_MYSQL_PORT,
    DEFAULT_POSTGRES_PORT,
};

use crate::group::{self, GroupProcess};

pub struct Databases {
    data_dir: PathBuf,
    running: Mutex<Vec<(String, GroupProcess)>>,
    dotenv: DotenvReviews,
}

impl Databases {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            running: Mutex::new(Vec::new()),
            dotenv: DotenvReviews::default(),
        }
    }

    pub fn preview_dotenv(&self, project: &str, service: &str) -> Result<Outcome> {
        Ok(Outcome::DbDotenvPreview {
            preview: self.dotenv.preview(&self.data_dir, project, service)?,
        })
    }

    pub fn apply_dotenv(&self, project: &str, service: &str, review: &str) -> Result<Outcome> {
        Ok(Outcome::DbDotenvApplied {
            added: self
                .dotenv
                .apply(&self.data_dir, project, service, review)?,
        })
    }

    pub fn shutdown(&self) {
        let store = Store::open(&self.data_dir).ok();
        let ids: Vec<String> = store
            .as_ref()
            .and_then(|store| store.list_db_instances().ok())
            .unwrap_or_default()
            .into_iter()
            .map(|row| row.id)
            .collect();
        for id in ids {
            let _ = self.stop(&id);
        }
    }

    pub fn list(&self) -> Result<Outcome> {
        self.reconcile_instances()?;
        self.view("databases")
    }

    pub fn migrate(&self) -> Result<Outcome> {
        Err(Error::DatabaseMigrationUnsupported)
    }

    pub fn create(&self, engine: &str, port: u16) -> Result<Outcome> {
        require_server(engine, "server")?;
        let package = self.default_package(engine)?;
        let plan = self.plan_create(&package, port)?;
        self.create_planned(&plan)
    }

    pub fn plan_create(&self, package_id: &str, port: u16) -> Result<DbCreatePlan> {
        let store = Store::open(&self.data_dir)?;
        let (engine, version, target, requires_download) =
            if let Some(package) = store.get_package(package_id)? {
                require_server(&package.name, &package.kind)?;
                self.package_binary(package_id, &package.name)?;
                (package.name, package.version, package.target, false)
            } else {
                let package = stackyard_core::catalog_for_host()?
                    .into_iter()
                    .find(|package| package.id == package_id)
                    .ok_or_else(|| Error::PackageNotFound {
                        id: package_id.into(),
                    })?;
                require_server(&package.name, &package.kind)?;
                (package.name, package.version, package.target, true)
            };
        let instances = store.list_db_instances()?;
        let available = |port| !instances.iter().any(|row| row.port == i64::from(port));
        let port = if port == 0 {
            let start = if engine == "mysql" {
                DEFAULT_MYSQL_PORT
            } else {
                DEFAULT_POSTGRES_PORT
            };
            (start..start + 20)
                .find(|port| available(*port) && port_is_free(*port))
                .ok_or_else(|| Error::InvalidMessage("no free database port".to_string()))?
        } else {
            if !(1024..65535).contains(&port) {
                return Err(Error::InvalidMessage(
                    "database port must be a high port".to_string(),
                ));
            }
            if !available(port) {
                return Err(Error::InvalidMessage(format!(
                    "port {port} belongs to a recorded database instance"
                )));
            }
            stackyard_core::require_free(port)?;
            port
        };
        let data = self
            .data_dir
            .join("databases")
            .join(format!("{engine}-{port}"))
            .join("data");
        require_empty_data_dir(&data)?;
        Ok(DbCreatePlan {
            package_id: package_id.to_string(),
            engine,
            version,
            target,
            port,
            data_dir: plain_path(&data).display().to_string(),
            requires_download,
        })
    }

    pub fn create_planned(&self, reviewed: &DbCreatePlan) -> Result<Outcome> {
        let plan = self.plan_create(&reviewed.package_id, reviewed.port)?;
        if plan.requires_download {
            return Err(Error::InvalidMessage(
                "Install the reviewed database server package first".into(),
            ));
        }
        if plan
            != (DbCreatePlan {
                requires_download: false,
                ..reviewed.clone()
            })
        {
            return Err(Error::InvalidMessage(
                "The database plan changed. Review the instance again.".into(),
            ));
        }
        let id = format!("{}-{}", plan.engine, plan.port);
        let data = PathBuf::from(&plan.data_dir);
        let server = self.package_binary(&plan.package_id, &plan.engine)?;
        fs::create_dir_all(data.parent().expect("planned database directory"))
            .map_err(|source| Error::io("create database directory", source))?;
        let secret = random_secret()?;
        let secret_path = write_secret(&self.data_dir.join("secrets"), &id, &secret)?;
        if plan.engine == "mysql" {
            init_mysql(&server, &data)?;
        } else {
            init_postgres(&server, &data, &secret_path, plan.port)?;
        }
        let mut record = stackyard_core::DbInstanceRecord {
            id: id.clone(),
            engine: plan.engine,
            port: i64::from(plan.port),
            data_dir: plan.data_dir,
            secret_path: secret_path.display().to_string(),
            state: "stopped".to_string(),
            pid: None,
            identity: None,
            package_id: Some(plan.package_id),
        };
        Store::open(&self.data_dir)?.upsert_db_instance(&record)?;
        self.start_record(&mut record)?;
        if record.engine == "mysql" {
            if let Err(error) = bootstrap_mysql(&server, &record, &secret) {
                self.stop_record(&mut record)?;
                return Err(error);
            }
        }
        self.view(&format!("created {id}"))
    }

    pub fn start(&self, id: &str) -> Result<Outcome> {
        self.reconcile_instances()?;
        let mut record = self.instance(id)?;
        self.start_record(&mut record)?;
        self.view(&format!("started {id}"))
    }

    pub fn stop(&self, id: &str) -> Result<Outcome> {
        let mut record = self.instance(id)?;
        self.stop_record(&mut record)?;
        self.view(&format!("stopped {id}"))
    }

    pub fn add(&self, instance_id: &str, project_id: &str, name: &str) -> Result<Outcome> {
        // The Stage 6 CLI smoke uses the seeded probe row during backup and restore.
        self.provision(instance_id, project_id, name)?;
        self.probe_binding(project_id, name)?;
        self.view(&format!("added {name}"))
    }

    pub fn provision(&self, instance_id: &str, project_id: &str, name: &str) -> Result<Outcome> {
        require_ident(name, "database")?;
        let instance = self.instance(instance_id)?;
        if instance.state != "running" {
            return Err(Error::InvalidMessage(format!(
                "database {instance_id} is {}",
                instance.state
            )));
        }
        let store = Store::open(&self.data_dir)?;
        store
            .get_project(project_id)?
            .ok_or_else(|| Error::ProjectNotFound {
                id: project_id.to_string(),
            })?;
        if store.list_db_bindings()?.iter().any(|row| {
            (row.project_id == project_id && row.connection_id == name)
                || (row.instance_id == instance_id && row.database_name == name)
        }) {
            return Err(Error::InvalidMessage(format!(
                "database connection {name} is already recorded"
            )));
        }
        let password = random_secret()?;
        let server = self.instance_binary(&instance)?;
        let admin = read_secret(Path::new(&instance.secret_path))?;
        if instance.engine == "mysql" {
            let sql = format!(
                "CREATE DATABASE {name}; CREATE USER '{name}'@'127.0.0.1' IDENTIFIED BY '{password}'; GRANT ALL ON {name}.* TO '{name}'@'127.0.0.1';"
            );
            mysql_sql(&server, &instance, "root", &admin, "mysql", &sql)
                .map_err(|err| Error::OperationFailed(redact(&err.to_string(), &password)))?;
        } else {
            postgres_sql(
                &server,
                &instance,
                "stackyard",
                &admin,
                "postgres",
                &format!("CREATE ROLE {name} LOGIN PASSWORD '{password}'"),
            )
            .map_err(|err| Error::OperationFailed(redact(&err.to_string(), &password)))?;
            postgres_sql(
                &server,
                &instance,
                "stackyard",
                &admin,
                "postgres",
                &format!("CREATE DATABASE {name} OWNER {name}"),
            )?;
        }
        let secret_path = write_secret(
            &self.data_dir.join("secrets"),
            &format!("{instance_id}-{name}-{}", random_secret()?),
            &password,
        )?;
        let binding = stackyard_core::DbBindingRecord {
            project_id: project_id.to_string(),
            connection_id: name.to_string(),
            instance_id: instance.id,
            engine: instance.engine,
            host: "127.0.0.1".to_string(),
            port: instance.port,
            database_name: name.to_string(),
            user_name: name.to_string(),
            secret_path: secret_path.display().to_string(),
            external: false,
        };
        // Keep the new connection record even when the client cannot verify it,
        // so a retry can check the same account without resetting its password.
        store.upsert_db_binding(&binding)?;
        self.check(project_id, Some(name))?;
        self.view(&format!("Created database and user {name}."))
    }

    pub fn probe(&self, project_id: &str, name: &str) -> Result<String> {
        self.probe_binding(project_id, name)
    }

    pub fn check(&self, project_id: &str, connection_id: Option<&str>) -> Result<Outcome> {
        let Some(id) = connection_id else {
            let selection = self.sqlite(project_id)?;
            let path = self.project_sqlite_path(project_id, &selection.path)?;
            check_sqlite(&path)?;
            return self.view("SQLite file is readable.");
        };
        let store = Store::open(&self.data_dir)?;
        let binding = store
            .list_db_bindings()?
            .into_iter()
            .find(|binding| binding.project_id == project_id && binding.connection_id == id)
            .ok_or_else(|| {
                Error::InvalidMessage(format!("database connection {id} is not on {project_id}"))
            })?;
        let names = if binding.engine == "mysql" {
            ["mysql", "mysql.exe"]
        } else {
            ["psql", "psql.exe"]
        };
        let client = if binding.external {
            store
                .list_packages()?
                .iter()
                .filter(|package| {
                    package.name == binding.engine
                        && package.target == stackyard_core::current_target()
                })
                .find_map(|package| tool_near(Path::new(&package.launch), &names).ok())
                .or_else(|| {
                    std::env::var_os("PATH").and_then(|path| {
                        std::env::split_paths(&path)
                            .filter(|path| path.is_absolute())
                            .flat_map(|dir| names.map(|name| dir.join(name)))
                            .find(|path| path.is_file())
                    })
                })
                .ok_or_else(|| {
                    Error::InvalidMessage(format!(
                        "Install or record a local {} client to check this connection.",
                        names[0]
                    ))
                })?
        } else {
            let instance = self.instance(&binding.instance_id)?;
            if instance.state != "running" {
                return Err(Error::InvalidMessage(format!(
                    "Start {} before checking this connection.",
                    instance.id
                )));
            }
            tool_near(&self.instance_binary(&instance)?, &names)?
        };
        crate::database_probe::check(&self.data_dir, &binding, &client)?;
        self.view("Connection and query succeeded.")
    }

    pub fn backup(&self, instance_id: &str, database: &str, destination: &Path) -> Result<Outcome> {
        require_ident(database, "database")?;
        let instance = self.instance(instance_id)?;
        let server = self.instance_binary(&instance)?;
        let admin = read_secret(Path::new(&instance.secret_path))?;
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)
                .map_err(|source| Error::io("create backup directory", source))?;
        }
        if instance.engine == "mysql" {
            let dump = tool_near(&server, &["mysqldump", "mysqldump.exe"])?;
            let defaults = mysql_defaults(&instance, "root", &admin)?;
            let output = Command::new(dump)
                .arg(format!("--defaults-file={}", defaults.display()))
                .arg("--protocol=tcp")
                .arg(database)
                .arg(format!("--result-file={}", destination.display()))
                .output()
                .map_err(|source| Error::io("run mysqldump", source))?;
            command_ok("mysqldump", &output, &admin)?;
        } else {
            let dump = tool_near(&server, &["pg_dump", "pg_dump.exe"])?;
            let pass = pgpass(&instance, "stackyard", &admin)?;
            let output = Command::new(dump)
                .env("PGPASSFILE", &pass)
                .arg("-h")
                .arg("127.0.0.1")
                .arg("-p")
                .arg(instance.port.to_string())
                .arg("-U")
                .arg("stackyard")
                .arg("-d")
                .arg(database)
                .arg("-f")
                .arg(destination)
                .output()
                .map_err(|source| Error::io("run pg_dump", source))?;
            command_ok("pg_dump", &output, &admin)?;
        }
        self.view(&format!("backed up {database}"))
    }

    pub fn restore(
        &self,
        instance_id: &str,
        database: &str,
        source: &Path,
        into: &str,
    ) -> Result<Outcome> {
        require_ident(database, "database")?;
        require_ident(into, "database")?;
        if database == into {
            return Err(Error::InvalidMessage(
                "restore into a new database name".to_string(),
            ));
        }
        let instance = self.instance(instance_id)?;
        let server = self.instance_binary(&instance)?;
        let admin = read_secret(Path::new(&instance.secret_path))?;
        if instance.engine == "mysql" {
            mysql_sql(
                &server,
                &instance,
                "root",
                &admin,
                "mysql",
                &format!("CREATE DATABASE {into}"),
            )?;
            let defaults = mysql_defaults(&instance, "root", &admin)?;
            let sql = fs::read(source).map_err(|err| Error::io("read mysql backup", err))?;
            let mut child = Command::new(tool_near(&server, &["mysql", "mysql.exe"])?)
                .arg(format!("--defaults-file={}", defaults.display()))
                .arg("--protocol=tcp")
                .arg(into)
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::piped())
                .spawn()
                .map_err(|err| Error::io("run mysql restore", err))?;
            child
                .stdin
                .take()
                .ok_or_else(|| Error::InvalidMessage("mysql restore had no stdin".to_string()))?
                .write_all(&sql)
                .map_err(|err| Error::io("write mysql restore", err))?;
            let output = child
                .wait_with_output()
                .map_err(|err| Error::io("wait for mysql restore", err))?;
            command_ok("mysql restore", &output, &admin)?;
        } else {
            postgres_sql(
                &server,
                &instance,
                "stackyard",
                &admin,
                "postgres",
                &format!("CREATE DATABASE {into} OWNER stackyard"),
            )?;
            let psql = tool_near(&server, &["psql", "psql.exe"])?;
            let pass = pgpass(&instance, "stackyard", &admin)?;
            let output = Command::new(psql)
                .env("PGPASSFILE", &pass)
                .arg("-h")
                .arg("127.0.0.1")
                .arg("-p")
                .arg(instance.port.to_string())
                .arg("-U")
                .arg("stackyard")
                .arg("-d")
                .arg(into)
                .arg("-f")
                .arg(source)
                .output()
                .map_err(|err| Error::io("run psql restore", err))?;
            command_ok("psql restore", &output, &admin)?;
        }
        let check = if instance.engine == "mysql" {
            mysql_sql(
                &server,
                &instance,
                "root",
                &admin,
                into,
                "SELECT note FROM stackyard_probe WHERE id = 1",
            )?
        } else {
            postgres_sql(
                &server,
                &instance,
                "stackyard",
                &admin,
                into,
                "SELECT note FROM stackyard_probe WHERE id = 1",
            )?
        };
        if !check.contains("kept") {
            return Err(Error::InvalidMessage(format!(
                "restored database {into} did not contain the saved row"
            )));
        }
        self.view(&format!("restored {database} into {into}"))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn attach(
        &self,
        project_id: &str,
        engine: &str,
        host: &str,
        port: u16,
        database: &str,
        user: &str,
        password: &str,
    ) -> Result<Outcome> {
        if !matches!(engine, "mysql" | "postgres") {
            return Err(Error::InvalidMessage(
                "an external database must be mysql or postgres".to_string(),
            ));
        }
        if host != "127.0.0.1" && host != "localhost" {
            return Err(Error::InvalidMessage(
                "an external database host must be loopback in this build".to_string(),
            ));
        }
        if port == 0 {
            return Err(Error::InvalidMessage(
                "an external database requires a port".into(),
            ));
        }
        require_ident(database, "database")?;
        require_ident(user, "user")?;
        let store = Store::open(&self.data_dir)?;
        store
            .get_project(project_id)?
            .ok_or_else(|| Error::ProjectNotFound {
                id: project_id.to_string(),
            })?;
        let connection_id = format!("external-{database}");
        if store
            .list_db_bindings()?
            .iter()
            .any(|row| row.project_id == project_id && row.connection_id == connection_id)
        {
            return Err(Error::InvalidMessage(format!(
                "database connection {connection_id} is already recorded"
            )));
        }
        let secret_path = write_secret(
            &self.data_dir.join("secrets"),
            &format!("{connection_id}-{}", random_secret()?),
            password,
        )?;
        store.upsert_db_binding(&stackyard_core::DbBindingRecord {
            project_id: project_id.to_string(),
            connection_id,
            instance_id: String::new(),
            engine: engine.to_string(),
            host: host.to_string(),
            port: i64::from(port),
            database_name: database.to_string(),
            user_name: user.to_string(),
            secret_path: secret_path.display().to_string(),
            external: true,
        })?;
        self.view("attached an external connection; it has no process to stop")
    }

    pub fn detach(&self, project_id: &str, connection_id: &str) -> Result<Outcome> {
        Store::open(&self.data_dir)?.delete_db_binding(project_id, connection_id)?;
        self.view(&format!(
            "detached {connection_id}; no database process was stopped"
        ))
    }

    pub fn sqlite_use(&self, project_id: &str, path: &str) -> Result<Outcome> {
        let file = self.project_sqlite_path(project_id, path)?;
        sqlite_init(&file)?;
        sqlite_write(&file, 1, "kept")?;
        self.record_sqlite(project_id, &file)
    }

    pub fn sqlite_select(&self, project_id: &str, path: &str) -> Result<Outcome> {
        let file = self.project_sqlite_path(project_id, path)?;
        if !file.exists() {
            if let Some(parent) = file.parent() {
                fs::create_dir_all(parent)
                    .map_err(|err| Error::io("create SQLite directory", err))?;
            }
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&file)
                .map_err(|err| Error::io("create SQLite file", err))?;
        }
        check_sqlite(&file)?;
        self.record_sqlite(project_id, &file)
    }

    fn project_sqlite_path(&self, project_id: &str, path: &str) -> Result<PathBuf> {
        let project = Store::open(&self.data_dir)?
            .get_project(project_id)?
            .ok_or_else(|| Error::ProjectNotFound {
                id: project_id.to_string(),
            })?;
        contained_sqlite(Path::new(&project.root), Path::new(path))
    }

    fn record_sqlite(&self, project_id: &str, file: &Path) -> Result<Outcome> {
        Store::open(&self.data_dir)?.upsert_sqlite(&stackyard_core::SqliteRecord {
            project_id: project_id.to_string(),
            path: file.display().to_string(),
        })?;
        self.view("sqlite file is ready")
    }

    pub fn sqlite_backup(&self, project_id: &str, destination: &Path) -> Result<Outcome> {
        let record = self.sqlite(project_id)?;
        sqlite_backup(Path::new(&record.path), destination)?;
        self.view("sqlite backup written")
    }

    pub fn sqlite_restore(
        &self,
        project_id: &str,
        source: &Path,
        destination: &Path,
    ) -> Result<Outcome> {
        let _ = self.sqlite(project_id)?;
        sqlite_backup(source, destination)?;
        let note = sqlite_read(destination, 1)?.unwrap_or_default();
        if note != "kept" {
            return Err(Error::InvalidMessage(
                "restored sqlite file did not contain the saved row".to_string(),
            ));
        }
        self.view("sqlite restore verified")
    }

    fn probe_binding(&self, project_id: &str, name: &str) -> Result<String> {
        let binding = Store::open(&self.data_dir)?
            .list_db_bindings()?
            .into_iter()
            .find(|row| row.project_id == project_id && row.connection_id == name)
            .ok_or_else(|| {
                Error::InvalidMessage(format!("database {name} is not on {project_id}"))
            })?;
        if binding.external {
            return Err(Error::InvalidMessage(
                "an external connection is not probed or stopped by Stackyard".to_string(),
            ));
        }
        let instance = self.instance(&binding.instance_id)?;
        let password = read_secret(Path::new(&binding.secret_path))?;
        let server = self.instance_binary(&instance)?;
        let sql = if instance.engine == "postgres" {
            "CREATE TABLE IF NOT EXISTS stackyard_probe (id INT PRIMARY KEY, note TEXT); INSERT INTO stackyard_probe (id, note) VALUES (1, 'kept') ON CONFLICT (id) DO UPDATE SET note = 'kept'; SELECT note FROM stackyard_probe WHERE id = 1;"
        } else {
            "CREATE TABLE IF NOT EXISTS stackyard_probe (id INT PRIMARY KEY, note VARCHAR(40)); INSERT INTO stackyard_probe (id, note) VALUES (1, 'kept') ON DUPLICATE KEY UPDATE note = 'kept'; SELECT note FROM stackyard_probe WHERE id = 1;"
        };
        let output = if instance.engine == "mysql" {
            mysql_sql(
                &server,
                &instance,
                &binding.user_name,
                &password,
                &binding.database_name,
                sql,
            )?
        } else {
            postgres_sql(
                &server,
                &instance,
                &binding.user_name,
                &password,
                &binding.database_name,
                sql,
            )?
        };
        if !output.contains("kept") {
            return Err(Error::InvalidMessage(format!(
                "database probe did not return the saved row: {}",
                redact(&output, &password)
            )));
        }
        Ok("kept".to_string())
    }

    fn start_record(&self, record: &mut stackyard_core::DbInstanceRecord) -> Result<()> {
        if self
            .running
            .lock()
            .expect("databases")
            .iter()
            .any(|(id, _)| id == &record.id)
        {
            return Ok(());
        }
        if let (Some(pid), Some(identity)) = (record.pid, record.identity.clone()) {
            if let Ok(pid) = u32::try_from(pid) {
                if group::process_identity(pid).as_deref() == Some(identity.as_str()) {
                    return Err(Error::InvalidMessage(format!(
                        "database {} is still running from a previous engine; stop it before starting another",
                        record.id
                    )));
                }
            }
        }
        let package_id = self.instance_package(record)?;
        let server = self.package_binary(&package_id, &record.engine)?;
        let data = plain_path(&PathBuf::from(&record.data_dir));
        let log = self
            .data_dir
            .join("logs")
            .join(format!("{}.log", record.id));
        if let Some(parent) = log.parent() {
            fs::create_dir_all(parent)
                .map_err(|source| Error::io("create database log dir", source))?;
        }
        let args;
        let program;
        if record.engine == "mysql" {
            program = server.clone();
            let basedir = mysql_basedir(&server);
            args = vec![
                "--no-defaults".to_string(),
                format!("--datadir={}", data.display()),
                format!("--basedir={}", basedir.display()),
                "--bind-address=127.0.0.1".to_string(),
                format!("--port={}", record.port),
                "--mysqlx=0".to_string(),
                format!(
                    "--socket={}",
                    data.parent().unwrap_or(&data).join("mysql.sock").display()
                ),
                format!(
                    "--pid-file={}",
                    data.parent().unwrap_or(&data).join("mysql.pid").display()
                ),
            ];
        } else {
            program = server.clone();
            args = vec!["-D".to_string(), data.display().to_string()];
        }
        let cwd = program.parent().unwrap_or(Path::new(".")).to_path_buf();
        let port = u16::try_from(record.port).unwrap_or(0);
        stackyard_core::require_free(port)?;
        let mut process = group::spawn_grouped(&program, &args, &cwd, &[], &log)?;
        let started = Instant::now();
        let mut open = false;
        while started.elapsed() < Duration::from_secs(30) {
            if process
                .child
                .try_wait()
                .map_err(|err| Error::io("check database startup", err))?
                .is_some()
            {
                break;
            }
            if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                open = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        if !open {
            process.request_stop();
            let _ = process.wait_timeout(Duration::from_secs(3));
            let tail = fs::read_to_string(&log).unwrap_or_default();
            return Err(Error::InvalidMessage(format!(
                "database {} did not listen on 127.0.0.1:{port}. {}",
                record.id,
                tail.chars()
                    .rev()
                    .take(800)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect::<String>()
            )));
        }
        record.state = "running".to_string();
        record.pid = Some(i64::from(process.pid));
        record.identity = Some(process.identity.clone());
        record.package_id = Some(package_id);
        Store::open(&self.data_dir)?.upsert_db_instance(record)?;
        self.running
            .lock()
            .expect("databases")
            .push((record.id.clone(), process));
        Ok(())
    }

    fn stop_record(&self, record: &mut stackyard_core::DbInstanceRecord) -> Result<()> {
        let process = {
            let mut running = self.running.lock().expect("databases");
            let index = running.iter().position(|(id, _)| id == &record.id);
            index.map(|index| running.remove(index).1)
        };
        if let Some(mut process) = process {
            process.request_stop();
            let _ = process.wait_timeout(Duration::from_secs(8));
        } else if let (Some(pid), Some(identity)) = (record.pid, record.identity.clone()) {
            if let Ok(pid) = u32::try_from(pid) {
                group::stop_recorded(pid, pid, &identity);
            }
        }
        record.state = "stopped".to_string();
        record.pid = None;
        record.identity = None;
        Store::open(&self.data_dir)?.upsert_db_instance(record)?;
        Ok(())
    }

    fn instance(&self, id: &str) -> Result<stackyard_core::DbInstanceRecord> {
        Store::open(&self.data_dir)?
            .get_db_instance(id)?
            .ok_or_else(|| Error::InvalidMessage(format!("database {id} was not found")))
    }

    fn sqlite(&self, project_id: &str) -> Result<stackyard_core::SqliteRecord> {
        Store::open(&self.data_dir)?
            .get_sqlite(project_id)?
            .ok_or_else(|| {
                Error::InvalidMessage(format!("project {project_id} has no sqlite file"))
            })
    }

    fn default_package(&self, engine: &str) -> Result<String> {
        let store = Store::open(&self.data_dir)?;
        let Some(id) = store.get_selection(stackyard_core::DEFAULT_PROJECT, engine)? else {
            let detail = if engine == "mysql" {
                "Install MySQL from the catalog first."
            } else {
                "Install PostgreSQL from the catalog first."
            };
            return Err(Error::OperationFailed(format!(
                "no {engine} server is selected. {detail}"
            )));
        };
        Ok(id)
    }

    fn instance_package(&self, record: &stackyard_core::DbInstanceRecord) -> Result<String> {
        match &record.package_id {
            Some(id) => Ok(id.clone()),
            None => self.default_package(&record.engine),
        }
    }

    fn instance_binary(&self, record: &stackyard_core::DbInstanceRecord) -> Result<PathBuf> {
        self.package_binary(&self.instance_package(record)?, &record.engine)
    }

    fn package_binary(&self, id: &str, engine: &str) -> Result<PathBuf> {
        let package = Store::open(&self.data_dir)?
            .get_package(id)?
            .ok_or_else(|| Error::PackageNotFound { id: id.into() })?;
        require_server(&package.name, &package.kind)?;
        if package.name != engine || package.target != stackyard_core::current_target() {
            return Err(Error::InvalidMessage(format!(
                "{id} is not a native {engine} server package"
            )));
        }
        let path = PathBuf::from(package.launch);
        if !path.is_file() {
            return Err(Error::ProbeFailed {
                path,
                detail: "database server executable is missing".to_string(),
            });
        }
        Ok(plain_path(&path))
    }

    fn view(&self, message: &str) -> Result<Outcome> {
        let store = Store::open(&self.data_dir)?;
        let mut instances = store.list_db_instances()?;
        for instance in &mut instances {
            instance.secret_path = "[redacted]".to_string();
        }
        let mut bindings = store.list_db_bindings()?;
        for binding in &mut bindings {
            binding.secret_path = "[redacted]".to_string();
        }
        let mut sqlite = Vec::new();
        for project in store.list_projects()? {
            if let Some(record) = store.get_sqlite(&project.id)? {
                sqlite.push(record);
            }
        }
        Ok(Outcome::Databases {
            view: stackyard_core::DbView {
                instances,
                bindings,
                sqlite,
                message: message.to_string(),
            },
        })
    }

    fn reconcile_instances(&self) -> Result<()> {
        let store = Store::open(&self.data_dir)?;
        let mut running = self.running.lock().expect("databases");
        for mut record in store
            .list_db_instances()?
            .into_iter()
            .filter(|row| row.state == "running")
        {
            if let Some(index) = running.iter().position(|(id, _)| id == &record.id) {
                if running[index]
                    .1
                    .child
                    .try_wait()
                    .map_err(|err| Error::io("check database process", err))?
                    .is_none()
                {
                    continue;
                }
                running.swap_remove(index);
            } else if let (Some(pid), Some(identity)) = (
                record.pid.and_then(|pid| u32::try_from(pid).ok()),
                record.identity.as_deref(),
            ) {
                if group::process_identity(pid).as_deref() == Some(identity) {
                    continue;
                }
            }
            record.state = "stopped".into();
            record.pid = None;
            record.identity = None;
            store.upsert_db_instance(&record)?;
        }
        Ok(())
    }
}

fn require_server(engine: &str, kind: &str) -> Result<()> {
    if kind != "server" || !matches!(engine, "mysql" | "postgres") {
        return Err(Error::InvalidMessage(
            "Choose a MySQL or PostgreSQL server package".into(),
        ));
    }
    Ok(())
}

fn init_mysql(server: &Path, data: &Path) -> Result<()> {
    let server = plain_path(server);
    let data = plain_path(data);
    let basedir = mysql_basedir(&server);
    let output = Command::new(&server)
        .arg("--no-defaults")
        .arg("--initialize-insecure")
        .arg(format!("--datadir={}", data.display()))
        .arg(format!("--basedir={}", basedir.display()))
        .output()
        .map_err(|source| Error::io("initialize mysql", source))?;
    command_ok("mysqld --initialize-insecure", &output, "")?;
    Ok(())
}

fn bootstrap_mysql(
    server: &Path,
    instance: &stackyard_core::DbInstanceRecord,
    password: &str,
) -> Result<()> {
    let sql = format!(
        "ALTER USER 'root'@'localhost' IDENTIFIED BY '{password}'; CREATE USER IF NOT EXISTS 'root'@'127.0.0.1' IDENTIFIED BY '{password}'; GRANT ALL ON *.* TO 'root'@'127.0.0.1' WITH GRANT OPTION; FLUSH PRIVILEGES;"
    );
    let client = tool_near(server, &["mysql", "mysql.exe"])?;
    let mut command = Command::new(client);
    command
        .arg("--no-defaults")
        .arg("--protocol=tcp")
        .arg("-h")
        .arg("127.0.0.1")
        .arg("-P")
        .arg(instance.port.to_string())
        .arg("-u")
        .arg("root");
    let output = command_with_stdin(command, &sql)?;
    command_ok("mysql bootstrap", &output, password)?;
    Ok(())
}

fn init_postgres(server: &Path, data: &Path, secret: &Path, port: u16) -> Result<()> {
    let server = plain_path(server);
    let data = plain_path(data);
    let secret = plain_path(secret);
    let initdb = tool_near(&server, &["initdb", "initdb.exe"])?;
    if let Some(parent) = data.parent() {
        fs::create_dir_all(parent).map_err(|source| Error::io("create postgres parent", source))?;
    }
    let mut command = Command::new(&initdb);
    if let Some(bin) = initdb.parent() {
        // initdb locates postgres.exe beside itself. A \\?\ path becomes //?/
        // and that lookup fails on Windows.
        command.current_dir(bin);
    }
    let output = command
        .arg("--no-locale")
        .arg("--encoding=UTF8")
        .arg("-D")
        .arg(&data)
        .arg("-U")
        .arg("stackyard")
        .arg(format!("--pwfile={}", secret.display()))
        .arg("--auth-host=scram-sha-256")
        .arg("--auth-local=scram-sha-256")
        .output()
        .map_err(|source| Error::io("initdb", source))?;
    command_ok("initdb", &output, "")?;
    let mut conf = fs::OpenOptions::new()
        .append(true)
        .open(data.join("postgresql.conf"))
        .map_err(|source| Error::io("open postgresql.conf", source))?;
    writeln!(
        conf,
        "\nlisten_addresses = '127.0.0.1'\nport = {port}\nunix_socket_directories = ''\n",
    )
    .map_err(|source| Error::io("write postgresql.conf", source))?;
    Ok(())
}

fn mysql_sql(
    server: &Path,
    instance: &stackyard_core::DbInstanceRecord,
    user: &str,
    password: &str,
    database: &str,
    sql: &str,
) -> Result<String> {
    let defaults = mysql_defaults(instance, user, password)?;
    let mut command = Command::new(tool_near(server, &["mysql", "mysql.exe"])?);
    command
        .arg(format!("--defaults-file={}", defaults.display()))
        .arg("--protocol=tcp")
        .arg("--batch")
        .arg(database);
    let output = command_with_stdin(command, sql)?;
    let text = command_ok("mysql", &output, password)?;
    Ok(text)
}

fn postgres_sql(
    server: &Path,
    instance: &stackyard_core::DbInstanceRecord,
    user: &str,
    password: &str,
    database: &str,
    sql: &str,
) -> Result<String> {
    let pass = pgpass(instance, user, password)?;
    let mut command = Command::new(tool_near(server, &["psql", "psql.exe"])?);
    command
        .env("PGPASSFILE", &pass)
        .arg("-h")
        .arg("127.0.0.1")
        .arg("-p")
        .arg(instance.port.to_string())
        .arg("-U")
        .arg(user)
        .arg("-d")
        .arg(database)
        .arg("-v")
        .arg("ON_ERROR_STOP=1");
    let output = command_with_stdin(command, sql)?;
    command_ok("psql", &output, password)
}

fn mysql_defaults(
    instance: &stackyard_core::DbInstanceRecord,
    user: &str,
    password: &str,
) -> Result<PathBuf> {
    let path = PathBuf::from(&instance.secret_path).with_extension(format!("client-{user}"));
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
        .map_err(|source| Error::io("create mysql defaults", source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    writeln!(
        file,
        "[client]\nprotocol=tcp\nhost=127.0.0.1\nport={}\nuser={user}\npassword={password}\n",
        instance.port
    )
    .map_err(|source| Error::io("write mysql defaults", source))?;
    Ok(path)
}

fn pgpass(
    instance: &stackyard_core::DbInstanceRecord,
    user: &str,
    password: &str,
) -> Result<PathBuf> {
    let path = PathBuf::from(&instance.secret_path).with_extension(format!("pgpass-{user}"));
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&path)
        .map_err(|source| Error::io("create pgpass", source))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
    }
    writeln!(file, "127.0.0.1:{}:*:{user}:{password}", instance.port)
        .map_err(|source| Error::io("write pgpass", source))?;
    Ok(path)
}

fn mysql_basedir(server: &Path) -> PathBuf {
    server
        .parent()
        .and_then(|bin| bin.parent())
        .unwrap_or(Path::new("/usr"))
        .to_path_buf()
}

fn plain_path(path: &Path) -> PathBuf {
    stackyard_core::plain_path(path.to_path_buf())
}

fn tool_near(server: &Path, names: &[&str]) -> Result<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = server.parent() {
        dirs.push(dir.to_path_buf());
        if let Some(parent) = dir.parent() {
            dirs.push(parent.join("bin"));
        }
    }
    dirs.push(PathBuf::from("/usr/bin"));
    dirs.push(PathBuf::from("/usr/sbin"));
    for dir in dirs {
        for name in names {
            let path = dir.join(name);
            if path.is_file() {
                return Ok(path);
            }
        }
    }
    Err(Error::InvalidMessage(format!(
        "could not find {} next to {}",
        names.join(" or "),
        server.display()
    )))
}

fn command_with_stdin(mut command: Command, sql: &str) -> Result<std::process::Output> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|source| Error::io("start database client", source))?;
    child
        .stdin
        .take()
        .ok_or_else(|| Error::InvalidMessage("database client had no stdin".to_string()))?
        .write_all(sql.as_bytes())
        .map_err(|source| Error::io("write database sql", source))?;
    child
        .wait_with_output()
        .map_err(|source| Error::io("wait for database client", source))
}

fn command_ok(name: &str, output: &std::process::Output, secret: &str) -> Result<String> {
    let mut text = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    text = redact(&text, secret);
    if output.status.success() {
        Ok(text)
    } else {
        Err(Error::OperationFailed(format!("{name} failed: {text}")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_without_a_server_leaves_no_directory() {
        let dir = stackyard_core::prepare_data_dir(&stackyard_core::disposable_dir("db-missing"))
            .expect("data dir");
        let databases = Databases::new(dir.clone());
        let message = databases
            .create("mysql", 13306)
            .expect_err("missing server")
            .to_string();
        assert!(message.contains("no mysql server is selected"), "{message}");
        assert!(!message.contains("engine reply was not valid"), "{message}");
        assert!(!dir.join("databases").exists());
        assert!(!dir.join("secrets").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
