//! Logical backup and restore for managed instances and project SQLite files.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use stackyard_core::{
    check_backup_cancelled, random_secret, read_secret, require_ident, sqlite_copy,
    write_backup_file, DatabaseTransfer, DbBindingRecord, DbInstanceRecord, Error, Outcome, Result,
    Store,
};

use super::{mysql_defaults, pgpass, tool_near, Databases};
use crate::{control::spawn_task, tasks::TaskBoard};

const TRANSFER_TIMEOUT: Duration = Duration::from_secs(120);

impl Databases {
    pub fn start_transfer(
        self: &Arc<Self>,
        tasks: &Arc<TaskBoard>,
        project: &str,
        transfer: DatabaseTransfer,
    ) -> Result<Outcome> {
        let project_id = project.to_owned();
        let databases = Arc::clone(self);
        let action = match transfer {
            DatabaseTransfer::Backup { .. } | DatabaseTransfer::SqliteBackup { .. } => "backup",
            _ => "restore",
        };
        spawn_task(
            tasks,
            project,
            format!("Database {action} · {project}"),
            "database_transfer",
            None,
            move |cancel, _| match transfer {
                DatabaseTransfer::Backup {
                    connection_id,
                    destination,
                } => {
                    let binding = databases.managed_binding(&project_id, &connection_id)?;
                    databases.backup_file(
                        &binding.instance_id,
                        &binding.database_name,
                        transfer_path(&destination)?,
                        &cancel,
                    )
                }
                DatabaseTransfer::Restore {
                    connection_id,
                    source,
                    new_database,
                } => {
                    let binding = databases.managed_binding(&project_id, &connection_id)?;
                    databases.restore_file(
                        &binding.instance_id,
                        &binding.database_name,
                        transfer_path(&source)?,
                        &new_database,
                        &cancel,
                    )
                }
                DatabaseTransfer::SqliteBackup { destination } => {
                    databases.copy_sqlite_backup(&project_id, transfer_path(&destination)?, &cancel)
                }
                DatabaseTransfer::SqliteRestore {
                    source,
                    destination,
                } => databases.copy_sqlite_restore(
                    &project_id,
                    transfer_path(&source)?,
                    transfer_path(&destination)?,
                    &cancel,
                ),
            },
        )
    }

    fn managed_binding(&self, project: &str, connection: &str) -> Result<DbBindingRecord> {
        Store::open(&self.data_dir)?
            .list_db_bindings()?
            .into_iter()
            .find(|binding| {
                binding.project_id == project
                    && binding.connection_id == connection
                    && !binding.external
            })
            .ok_or_else(|| {
                Error::InvalidMessage("Choose a saved, managed database connection.".into())
            })
    }

    pub fn backup(&self, instance: &str, database: &str, destination: &Path) -> Result<Outcome> {
        self.view(&self.backup_file(instance, database, destination, &AtomicBool::new(false))?)
    }

    pub fn restore(
        &self,
        instance: &str,
        database: &str,
        source: &Path,
        target: &str,
    ) -> Result<Outcome> {
        self.view(&self.restore_file(
            instance,
            database,
            source,
            target,
            &AtomicBool::new(false),
        )?)
    }

    fn transfer_instance(&self, id: &str) -> Result<(DbInstanceRecord, PathBuf, String)> {
        let instance = self.instance(id)?;
        if instance.state != "running" {
            return Err(Error::InvalidMessage(format!(
                "Start {id} before transferring a backup."
            )));
        }
        let server = self.instance_binary(&instance)?;
        let admin = read_secret(Path::new(&instance.secret_path))?;
        Ok((instance, server, admin))
    }

    fn backup_file(
        &self,
        id: &str,
        database: &str,
        destination: &Path,
        cancel: &AtomicBool,
    ) -> Result<String> {
        require_ident(database, "database")?;
        let (instance, server, admin) = self.transfer_instance(id)?;
        let mut dump = if instance.engine == "mysql" {
            let mut command = Command::new(tool_near(&server, &["mysqldump", "mysqldump.exe"])?);
            mysql_connection(
                &mut command,
                &instance,
                "root",
                &mysql_defaults(&instance, "root", &admin)?,
            );
            command
                .args([
                    "--single-transaction",
                    "--no-tablespaces",
                    "--set-gtid-purged=OFF",
                    "--hex-blob",
                    "--routines",
                    "--events",
                ])
                .arg(database);
            command
        } else {
            let mut command = Command::new(tool_near(&server, &["pg_dump", "pg_dump.exe"])?);
            postgres_connection(
                &mut command,
                &instance,
                "stackyard",
                database,
                &pgpass(&instance, "stackyard", &admin)?,
            );
            command.arg("--format=custom");
            command
        };
        write_backup_file(destination, cancel, |_, output| {
            let output = output
                .try_clone()
                .map_err(|source| Error::io("open backup output", source))?;
            run_transfer(
                &mut dump,
                Stdio::null(),
                output.into(),
                cancel,
                "Database backup",
            )
        })?;
        Ok(format!(
            "Backed up {database} to {}.",
            destination.display()
        ))
    }

    fn restore_file(
        &self,
        id: &str,
        source_database: &str,
        source: &Path,
        target: &str,
        cancel: &AtomicBool,
    ) -> Result<String> {
        require_ident(source_database, "database")?;
        require_ident(target, "new database")?;
        if source_database == target {
            return Err(Error::InvalidMessage(
                "Choose a new database name that differs from the current database.".into(),
            ));
        }
        let (instance, server, admin) = self.transfer_instance(id)?;
        let mysql = instance.engine == "mysql";
        let input = open_backup(source, mysql)?;
        let tool = if mysql {
            tool_near(&server, &["mysql", "mysql.exe"])?
        } else {
            tool_near(&server, &["pg_restore", "pg_restore.exe"])?
        };
        check_backup_cancelled(cancel)?;
        let account = format!("sy_restore_{}", &random_secret()?[..16]);
        let password = random_secret()?;
        let mut admin_command = if mysql {
            let mut command = Command::new(&tool);
            mysql_connection(
                &mut command,
                &instance,
                "root",
                &mysql_defaults(&instance, "root", &admin)?,
            );
            command.args(["--batch", "mysql"]);
            command
        } else {
            let mut command = Command::new(tool_near(&server, &["psql", "psql.exe"])?);
            postgres_connection(
                &mut command,
                &instance,
                "stackyard",
                "postgres",
                &pgpass(&instance, "stackyard", &admin)?,
            );
            command.args(["-X", "-v", "ON_ERROR_STOP=1"]);
            command
        };
        let (create, grant, close) = if mysql {
            // Database grants treat underscores as wildcards without partial_revokes.
            let escaped = target.replace('_', "\\_");
            (
                format!("CREATE DATABASE `{target}`"),
                format!("CREATE USER '{account}'@'127.0.0.1' IDENTIFIED BY '{password}'; GRANT ALL ON `{escaped}`.* TO '{account}'@'127.0.0.1';"),
                format!("ALTER USER IF EXISTS '{account}'@'127.0.0.1' ACCOUNT LOCK"),
            )
        } else {
            (
                format!("CREATE DATABASE \"{target}\""),
                format!("CREATE ROLE {account} LOGIN PASSWORD '{password}'; ALTER DATABASE \"{target}\" OWNER TO {account};"),
                format!("ALTER ROLE {account} NOLOGIN PASSWORD NULL"),
            )
        };
        // A plain CREATE is the final no-clobber check even if clients race for the name.
        run_admin(&mut admin_command, &create).map_err(|_| Error::OperationFailed(format!(
            "Could not create {target}. Check that the database name is unused and the instance is running."
        )))?;
        let result = (|| {
            check_backup_cancelled(cancel)?;
            run_admin(&mut admin_command, &grant).map_err(|_| {
                Error::OperationFailed("Could not prepare the isolated restore account.".into())
            })?;
            let mut command = Command::new(tool);
            let credentials = if mysql {
                let path = mysql_defaults(&instance, &account, &password)?;
                mysql_connection(&mut command, &instance, &account, &path);
                command
                    .args(["--binary-mode", "--local-infile=0", "--batch"])
                    .arg(target);
                path
            } else {
                let path = pgpass(&instance, &account, &password)?;
                postgres_connection(&mut command, &instance, &account, target, &path);
                command.args([
                    "--format=custom",
                    "--single-transaction",
                    "--no-owner",
                    "--no-privileges",
                ]);
                path
            };
            let result = run_transfer(
                &mut command,
                input.into(),
                Stdio::null(),
                cancel,
                "Database restore",
            );
            let _ = fs::remove_file(credentials);
            result
        })();
        let closed = run_admin(&mut admin_command, &close);
        result.map_err(|error| match error {
            Error::Cancelled { .. } => error,
            _ => Error::OperationFailed(format!("{error} The new database {target} was left unselected. Choose a different name to retry.")),
        })?;
        closed.map_err(|_| {
            Error::OperationFailed(format!(
                "Restored into {target}, but could not disable its temporary account."
            ))
        })?;
        Ok(format!(
            "Restored into new database {target}. Existing project connections were kept."
        ))
    }

    pub fn sqlite_backup(&self, project: &str, destination: &Path) -> Result<Outcome> {
        self.view(&self.copy_sqlite_backup(project, destination, &AtomicBool::new(false))?)
    }

    pub fn sqlite_restore(
        &self,
        project: &str,
        source: &Path,
        destination: &Path,
    ) -> Result<Outcome> {
        self.view(&self.copy_sqlite_restore(
            project,
            source,
            destination,
            &AtomicBool::new(false),
        )?)
    }

    fn copy_sqlite_backup(
        &self,
        project: &str,
        destination: &Path,
        cancel: &AtomicBool,
    ) -> Result<String> {
        let selection = self.sqlite(project)?;
        let source = self.project_sqlite_path(project, &selection.path)?;
        sqlite_copy(&source, destination, cancel)?;
        Ok(format!(
            "SQLite backup written to {}.",
            destination.display()
        ))
    }

    fn copy_sqlite_restore(
        &self,
        project: &str,
        source: &Path,
        destination: &Path,
        cancel: &AtomicBool,
    ) -> Result<String> {
        if Store::open(&self.data_dir)?.get_project(project)?.is_none() {
            return Err(Error::ProjectNotFound { id: project.into() });
        }
        sqlite_copy(source, destination, cancel)?;
        Ok(format!(
            "SQLite restore verified at {}. Existing project selections were kept.",
            destination.display()
        ))
    }
}

fn transfer_path(value: &str) -> Result<&Path> {
    let path = Path::new(value);
    if !path.is_absolute() {
        return Err(Error::InvalidMessage(
            "Choose an absolute path for the database file.".into(),
        ));
    }
    Ok(path)
}

fn mysql_connection(command: &mut Command, instance: &DbInstanceRecord, user: &str, path: &Path) {
    let mut arg = std::ffi::OsString::from("--defaults-file=");
    arg.push(path);
    command
        .env(
            "MYSQL_TEST_LOGIN_FILE",
            path.with_extension("disabled-login-path"),
        )
        .env_remove("MYSQL_PWD")
        .arg(arg)
        .args(["--protocol=tcp", "--host=127.0.0.1", "--port"])
        .arg(instance.port.to_string())
        .args(["--user", user]);
}

fn postgres_connection(
    command: &mut Command,
    instance: &DbInstanceRecord,
    user: &str,
    database: &str,
    passfile: &Path,
) {
    command
        .env_remove("PGPASSWORD")
        .env_remove("PGOPTIONS")
        .env_remove("PGSERVICE")
        .env("PGCONNECT_TIMEOUT", "5")
        .env("PGPASSFILE", passfile)
        .args(["--no-password", "--host=127.0.0.1", "--port"])
        .arg(instance.port.to_string())
        .args(["--username", user, "--dbname", database]);
}

fn open_backup(path: &Path, mysql: bool) -> Result<File> {
    let metadata = path
        .metadata()
        .map_err(|source| Error::io("inspect backup file", source))?;
    if !metadata.is_file() {
        return Err(Error::InvalidMessage(
            "Choose a regular backup file.".into(),
        ));
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NONBLOCK);
    }
    let mut file = options
        .open(path)
        .map_err(|source| Error::io("open backup file", source))?;
    if !file
        .metadata()
        .map_err(|source| Error::io("inspect open backup file", source))?
        .is_file()
    {
        return Err(Error::InvalidMessage(
            "Choose a regular backup file.".into(),
        ));
    }
    let expected: &[u8] = if mysql { b"-- MySQL dump" } else { b"PGDMP" };
    let mut header = [0_u8; 13];
    let header = &mut header[..expected.len()];
    if file.read_exact(header).is_err() || header != expected {
        let format = if mysql {
            "MySQL dump (.sql)"
        } else {
            "PostgreSQL custom archive (.dump)"
        };
        return Err(Error::InvalidMessage(format!("Choose a {format} backup.")));
    }
    file.seek(SeekFrom::Start(0))
        .map_err(|source| Error::io("rewind backup file", source))?;
    Ok(file)
}

fn run_transfer(
    command: &mut Command,
    stdin: Stdio,
    stdout: Stdio,
    cancel: &AtomicBool,
    label: &str,
) -> Result<()> {
    check_backup_cancelled(cancel)?;
    let mut child = command
        .stdin(stdin)
        .stdout(stdout)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|source| Error::io("start database transfer", source))?;
    wait_transfer(&mut child, cancel, TRANSFER_TIMEOUT, label)
}

fn run_admin(command: &mut Command, sql: &str) -> Result<()> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|source| Error::io("start restore setup", source))?;
    let sent = child
        .stdin
        .take()
        .expect("restore setup pipes stdin")
        .write_all(sql.as_bytes());
    if let Err(source) = sent {
        let _ = child.kill();
        let _ = child.wait();
        return Err(Error::io("send restore setup", source));
    }
    wait_transfer(
        &mut child,
        &AtomicBool::new(false),
        Duration::from_secs(12),
        "Restore setup",
    )
}

fn wait_transfer(
    child: &mut Child,
    cancel: &AtomicBool,
    timeout: Duration,
    label: &str,
) -> Result<()> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(status)) => {
                return Err(Error::OperationFailed(format!(
                    "{label} failed ({status}). Check the backup format and database instance."
                )))
            }
            Ok(None) => {}
            Err(source) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Error::io("wait for database transfer", source));
            }
        }
        let interrupted = check_backup_cancelled(cancel);
        if interrupted.is_err() || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            interrupted?;
            return Err(Error::OperationFailed(format!(
                "{label} timed out after {} seconds.",
                timeout.as_secs()
            )));
        }
        thread::sleep(Duration::from_millis(50));
    }
}
