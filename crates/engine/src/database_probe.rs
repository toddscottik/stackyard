//! Read-only checks for recorded project database connections.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use stackyard_core::{random_secret, write_secret, DbBindingRecord, Error, Result};

pub fn check(data_dir: &Path, binding: &DbBindingRecord, client: &Path) -> Result<()> {
    let password = fs::read_to_string(&binding.secret_path)
        .map_err(|err| Error::io("read connection password", err))?;
    let mut command = Command::new(client);
    let _mysql_defaults;
    if binding.engine == "mysql" {
        let escaped = password
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('\n', "\\n")
            .replace('\r', "\\r")
            .replace('\t', "\\t");
        let path = write_secret(
            &data_dir.join("secrets"),
            &format!("probe-{}", random_secret()?),
            &format!("[client]\npassword=\"{escaped}\"\n"),
        )?;
        command
            .arg(format!("--defaults-file={}", path.display()))
            .args([
                "--protocol=tcp",
                "--connect-timeout=3",
                "--local-infile=0",
                "--batch",
            ])
            .env_remove("MYSQL_PWD")
            .env("MYSQL_TEST_LOGIN_FILE", path.with_extension("unused"));
        _mysql_defaults = Some(ProbeDefaults(path));
        command.args([
            "--host",
            &binding.host,
            "--port",
            &binding.port.to_string(),
            "--user",
            &binding.user_name,
            "--database",
            &binding.database_name,
            "--execute",
            "SELECT 1",
        ]);
    } else {
        command
            .env_remove("PGOPTIONS")
            .env_remove("PGSERVICE")
            .env_remove("PGSERVICEFILE")
            .env("PGCONNECT_TIMEOUT", "3")
            .env("PGPASSWORD", password)
            .args([
                "-X",
                "-w",
                "-v",
                "ON_ERROR_STOP=1",
                "-h",
                &binding.host,
                "-p",
                &binding.port.to_string(),
                "-U",
                &binding.user_name,
                "-d",
                &binding.database_name,
                "-c",
                "SELECT 1",
            ]);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| Error::io("start database client", err))?;
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err(Error::OperationFailed(format!(
                "Connection check failed for {}. Verify that the server is running and the database login is correct.",
                binding.connection_id
            ))),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(25)),
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match result {
                    Err(err) => Error::io("wait for database connection check", err),
                    _ => Error::OperationFailed("Database connection check timed out".into()),
                });
            }
        }
    }
}

struct ProbeDefaults(PathBuf);

impl Drop for ProbeDefaults {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
